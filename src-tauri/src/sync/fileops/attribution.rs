//! Server-backed uploader attribution for locally synced shared drives.
//!
//! Local disk listings (`get_user_files`, `list_sync_folder`,
//! `list_sync_folder_grouped`, `search_user_files_recursive`) read the local
//! filesystem plus `hcfs-client`'s `SyncedFileInfo`, neither of which carries
//! who uploaded each file. On a remote (browsed) drive `/browse` supplies
//! `uploaded_by` / `uploaded_by_name` / `uploaded_by_email`; on a locally
//! synced shared drive every file previously fell back to `None` (rendered as
//! muted `Owner` or `—`).
//!
//! This module enriches local listings for **shared** drives only, fetching
//! uploader metadata from the directory-scoped `GET /browse` endpoint
//! (`O(level)`, never walking the whole drive) and caching it per
//! `(label, wire_ss58, wire_folder_hash, subfolder)` for [`ATTRIBUTION_TTL`].
//!
//! Design properties:
//! - **Non-blocking local listings.** Listings NEVER wait on HTTP requests:
//!   they apply whatever is currently in the in-memory cache (including
//!   stale-while-revalidate entries) and return immediately. Cache misses and
//!   stale levels schedule a single-flight background refresh task that emits
//!   `hcfs_attribution_updated` only when attribution actually changed or
//!   populated, so mounted UI views re-read from the warm cache.
//! - **Zero `/browse` traffic for solo private drives.** Member drives are
//!   known locally from `sync_paths` (`is_member == true`). Owned shared
//!   drives (`member_count > 0`) are tracked via a cached account-wide set of
//!   shared folder hashes, populated for free whenever
//!   `list_owned_drive_sharing` runs and probed lazily in the background (at
//!   most one `GET /list_folders/{account}` per [`OWNED_SHARING_TTL`]) on cold
//!   start.
//! - **Stale-while-revalidate on sync.** `SyncCompleted` only marks a drive
//!   stale when the cycle actually changed files, retaining previously cached
//!   uploader names while refreshing in the background so active shared drives
//!   never flash blank. `SyncStopped` drops the drive's slots; `SyncReset` and
//!   logout wipe everything and advance a generation counter so in-flight
//!   background fetches from an earlier session cannot write back stale data.
//! - **Offline-safe and bounded.** Short per-request ([`REQUEST_TIMEOUT`]) and
//!   per-level ([`LEVEL_FETCH_BUDGET`]) timeouts, a page cap
//!   ([`MAX_ATTRIBUTION_PAGES`]), and a 60-second failure cooldown
//!   ([`FAILURE_TTL`]) ensure an unreachable server never stalls listings or
//!   spams background retries.

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use hcfs_shared::network::RemoteFileEntry;
use tracing::debug;

use crate::app_state::AppState;
use crate::auth::tokens::get_api_token;
use crate::error::{AppError, Result};
use crate::sync::files::{FileEntry, UserFileEntry};
use crate::sync::identity::{DriveIdentity, lookup_drive_identity};
use crate::sync::remote::{BROWSE_PAGE_LIMIT, BrowsePage, build_browse_url, get_server_url, present_email};
use crate::sync::tauri_bridge::TauriSyncBridge;

/// How long one level's attribution map serves listings without re-fetching.
const ATTRIBUTION_TTL: Duration = Duration::from_mins(1);

/// How long the account-wide set of shared own folder hashes stays fresh.
const OWNED_SHARING_TTL: Duration = Duration::from_mins(1);

/// Cooldown after a failed background fetch so an offline device does not
/// repeatedly hit an unreachable server on every listing.
const FAILURE_TTL: Duration = Duration::from_mins(1);

/// Maximum cached `(drive, subfolder)` levels kept in memory at once.
const MAX_LEVELS: usize = 64;

/// Per-request HTTP timeout for background local-listing enrichment.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);

/// Total wall-clock budget for paginating a single directory level in the
/// background.
const LEVEL_FETCH_BUDGET: Duration = Duration::from_secs(8);

/// Maximum `/browse` pages read per directory level (`25 * 200 = 5,000` rows).
const MAX_ATTRIBUTION_PAGES: usize = 25;

/// Maximum uncached parent folders refreshed in the background for one
/// recursive local search.
const MAX_SEARCH_ENRICH_FOLDERS: usize = 10;

/// Uploader attribution for one file on a shared drive, normalized with the
/// same rules as `sync::remote::append_browse_page` and `recent_uploads`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FileUploader {
    pub uploaded_by: Option<String>,
    pub uploaded_by_name: Option<String>,
    pub uploaded_by_email: Option<String>,
}

impl FileUploader {
    /// Normalize attribution from a `/browse` `RemoteFileEntry`.
    ///
    /// Returns `None` when the server provided no usable attribution (blank
    /// `uploaded_by`, blank `uploaded_by_name`, and absent/placeholder email)
    /// so we don't store empty shells in the cache.
    pub(crate) fn from_remote(entry: &RemoteFileEntry) -> Option<Self> {
        let uploaded_by = entry.uploaded_by.as_deref().map(str::trim).filter(|s| !s.is_empty()).map(str::to_string);
        let uploaded_by_name = entry
            .uploaded_by_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let uploaded_by_email = present_email(entry.uploaded_by_email.as_deref());
        if uploaded_by.is_none() && uploaded_by_name.is_none() && uploaded_by_email.is_none() {
            return None;
        }
        Some(Self {
            uploaded_by,
            uploaded_by_name,
            uploaded_by_email,
        })
    }
}

/// Cache key for one directory level of one synced drive.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct LevelKey {
    /// Local drive label — the unit marked stale on `SyncCompleted` and
    /// removed on `SyncStopped`.
    label: String,
    /// Wire namespace owner (session account for own drives, owner for member drives).
    ss58: String,
    /// Wire folder hash on `hcfs-server`.
    folder_hash: String,
    /// Normalized drive-relative subfolder (`""` for drive root).
    subfolder: String,
}

struct CachedLevel {
    fetched_at: Instant,
    /// Set by `mark_drive_stale` after a file-changing `SyncCompleted` cycle:
    /// existing names keep serving listings immediately while one background
    /// refresh fetches the latest attribution.
    stale: bool,
    /// Keyed by lowercase hex `path_hash` (matching `FileEntry.arion_hash`).
    by_path_hash: Arc<HashMap<String, FileUploader>>,
}

#[derive(Default)]
struct LevelSlotData {
    cached: Option<CachedLevel>,
    failed_at: Option<Instant>,
    refreshing: bool,
    /// Bumped by every `mark_drive_stale`. A refresh records the value it saw
    /// when it claimed the slot (`claimed_stale_epoch`) and only clears
    /// `stale` if no mark landed while it was in flight, so a sync that
    /// changes files mid-refresh still gets its own refresh.
    stale_epoch: u64,
    claimed_stale_epoch: u64,
}

/// Per-level state behind a fast synchronous mutex (never held across `.await`)
/// so local listings can always read cached/stale names in nanoseconds even
/// while a background refresh is in flight.
#[derive(Default)]
struct LevelSlotInner {
    data: Mutex<LevelSlotData>,
}

impl LevelSlotInner {
    fn lock_data(&self) -> std::sync::MutexGuard<'_, LevelSlotData> {
        self.data.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

type LevelSlot = Arc<LevelSlotInner>;

/// RAII guard clearing `LevelSlotData::refreshing` even if a spawned task is
/// cancelled or panics.
struct LevelRefreshGuard {
    slot: LevelSlot,
}

impl Drop for LevelRefreshGuard {
    fn drop(&mut self) {
        self.slot.lock_data().refreshing = false;
    }
}

/// Cached set of folder hashes for own drives that have joined members
/// (`member_count > 0`), scoped to a single account so account switches never
/// bleed.
#[derive(Default)]
struct OwnedSharedData {
    account_id: Option<String>,
    fetched_at: Option<Instant>,
    failed_at: Option<Instant>,
    refreshing: bool,
    hashes: HashSet<String>,
}

/// RAII guard clearing `OwnedSharedData::refreshing` even if a spawned probe
/// task is cancelled or panics.
struct OwnedProbeGuard {
    cache: Arc<UploaderAttributionCache>,
    generation: u64,
}

impl Drop for OwnedProbeGuard {
    fn drop(&mut self) {
        let mut owned = self.cache.lock_owned();
        // After `clear_all` the flag belongs to the new generation's probe.
        if self.cache.generation.load(Ordering::Acquire) == self.generation {
            owned.refreshing = false;
        }
    }
}

/// Non-blocking cache read for one level.
struct LevelPeek {
    map: Option<Arc<HashMap<String, FileUploader>>>,
    needs_refresh: bool,
}

/// Non-blocking cache read for own-drive shared status.
struct OwnedSharedPeek {
    is_shared: bool,
    needs_probe: bool,
}

/// Per-level uploader attribution cache plus owned-shared-drive index.
pub struct UploaderAttributionCache {
    levels: Mutex<HashMap<LevelKey, (Instant, LevelSlot)>>,
    owned_shared_data: Mutex<OwnedSharedData>,
    /// Monotonic generation bumped on `clear_all()` so an in-flight background
    /// task from an earlier account/session cannot write back after logout or
    /// `SyncReset`.
    generation: AtomicU64,
    ttl: Duration,
    owned_sharing_ttl: Duration,
    failure_ttl: Duration,
    max_levels: usize,
}

impl std::fmt::Debug for UploaderAttributionCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UploaderAttributionCache")
            .field("ttl", &self.ttl)
            .field("max_levels", &self.max_levels)
            .finish_non_exhaustive()
    }
}

impl Default for UploaderAttributionCache {
    fn default() -> Self {
        Self::with_limits(ATTRIBUTION_TTL, OWNED_SHARING_TTL, FAILURE_TTL, MAX_LEVELS)
    }
}

impl UploaderAttributionCache {
    fn with_limits(ttl: Duration, owned_sharing_ttl: Duration, failure_ttl: Duration, max_levels: usize) -> Self {
        Self {
            levels: Mutex::new(HashMap::new()),
            owned_shared_data: Mutex::new(OwnedSharedData::default()),
            generation: AtomicU64::new(0),
            ttl,
            owned_sharing_ttl,
            failure_ttl,
            max_levels: max_levels.max(1),
        }
    }

    fn lock_levels(&self) -> std::sync::MutexGuard<'_, HashMap<LevelKey, (Instant, LevelSlot)>> {
        self.levels.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn lock_owned(&self) -> std::sync::MutexGuard<'_, OwnedSharedData> {
        self.owned_shared_data.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Record the complete account-wide set of shared own folder hashes
    /// (`member_count > 0`, e.g. from `list_owned_drive_sharing` after
    /// `http_list_owner_folders`).
    pub fn record_owned_shared_hashes(&self, account_id: &str, hashes: HashSet<String>) {
        let mut owned = self.lock_owned();
        owned.account_id = Some(account_id.to_string());
        owned.fetched_at = Some(Instant::now());
        owned.failed_at = None;
        owned.hashes = hashes;
    }

    /// Mark the owned-shared-drive set as due for a re-probe (called after a
    /// member is removed). The known hashes keep serving listings until the
    /// background probe answers, so shared drives never flash a blank
    /// "Added by" while it runs, or for the cooldown if it fails. Invites do
    /// not call this: "shared" means joined members only.
    pub fn invalidate_owned_sharing(&self) {
        let mut owned = self.lock_owned();
        owned.fetched_at = None;
        owned.failed_at = None;
    }

    /// Mark every cached level belonging to `label` as stale while keeping the
    /// existing uploader maps intact (stale-while-revalidate). Called on
    /// `SyncCompleted` when the cycle actually changed files.
    pub fn mark_drive_stale(&self, label: &str) {
        let slots: Vec<LevelSlot> = {
            let map = self.lock_levels();
            map.iter().filter(|(k, _)| k.label == label).map(|(_, (_, s))| Arc::clone(s)).collect()
        };
        for slot in slots {
            let mut data = slot.lock_data();
            if let Some(cached) = &mut data.cached {
                cached.stale = true;
            }
            data.stale_epoch = data.stale_epoch.wrapping_add(1);
            data.failed_at = None;
        }
    }

    /// Drop every cached level belonging to `label`. Called on `SyncStopped`
    /// (pause / drive removal).
    pub fn invalidate_drive(&self, label: &str) {
        self.lock_levels().retain(|key, _| key.label != label);
    }

    /// Drop every cached level and the owned-shared set. Called on `SyncReset`
    /// and logout.
    pub fn clear_all(&self) {
        {
            // Bump under the owned lock so a probe claim or result is either
            // wholly before or wholly after the reset. `refreshing` resets too:
            // an earlier generation's probe must not block the new account's
            // first probe.
            let mut owned = self.lock_owned();
            self.generation.fetch_add(1, Ordering::AcqRel);
            *owned = OwnedSharedData::default();
        }
        self.lock_levels().clear();
    }

    /// Non-blocking check of whether `folder_hash` is a shared own drive for
    /// `account_id`, plus whether a background probe should be started.
    fn peek_own_drive_shared(&self, account_id: &str, folder_hash: &str) -> OwnedSharedPeek {
        let owned = self.lock_owned();
        let same_account = owned.account_id.as_deref() == Some(account_id);
        let is_shared = same_account && owned.hashes.contains(folder_hash);
        let is_fresh = same_account && owned.fetched_at.is_some_and(|at| at.elapsed() < self.owned_sharing_ttl);
        let in_cooldown = same_account && owned.failed_at.is_some_and(|at| at.elapsed() < self.failure_ttl);
        let needs_probe = !owned.refreshing && !is_fresh && !in_cooldown;
        OwnedSharedPeek { is_shared, needs_probe }
    }

    /// Atomically claim the single-flight owned-shared probe slot if one is
    /// needed. Returns `None` if already fresh, in cooldown, or refreshing.
    fn try_begin_owned_probe(self: &Arc<Self>, account_id: &str) -> Option<(u64, OwnedProbeGuard)> {
        let mut owned = self.lock_owned();
        let generation = self.generation.load(Ordering::Acquire);
        let same_account = owned.account_id.as_deref() == Some(account_id);
        let is_fresh = same_account && owned.fetched_at.is_some_and(|at| at.elapsed() < self.owned_sharing_ttl);
        let in_cooldown = same_account && owned.failed_at.is_some_and(|at| at.elapsed() < self.failure_ttl);
        if owned.refreshing || is_fresh || in_cooldown {
            return None;
        }
        owned.refreshing = true;
        Some((
            generation,
            OwnedProbeGuard {
                cache: Arc::clone(self),
                generation,
            },
        ))
    }

    /// Record the result of a background owned-shared probe.
    ///
    /// Returns `(discovered_new_shared, hashes)` where `discovered_new_shared`
    /// is `true` only if the probe succeeded, the generation is still current,
    /// and the set of shared own drives now contains hashes that were not
    /// previously cached for this account.
    fn finish_owned_probe<E: std::fmt::Display>(
        &self,
        account_id: &str,
        start_gen: u64,
        result: std::result::Result<HashSet<String>, E>,
    ) -> (bool, HashSet<String>) {
        let mut owned = self.lock_owned();
        if self.generation.load(Ordering::Acquire) != start_gen {
            return (false, HashSet::new());
        }
        match result {
            Ok(hashes) => {
                let same_account = owned.account_id.as_deref() == Some(account_id);
                let discovered_new_shared = if same_account {
                    hashes.iter().any(|h| !owned.hashes.contains(h))
                } else {
                    !hashes.is_empty()
                };
                owned.account_id = Some(account_id.to_string());
                owned.fetched_at = Some(Instant::now());
                owned.failed_at = None;
                owned.hashes.clone_from(&hashes);
                (discovered_new_shared, hashes)
            }
            Err(err) => {
                debug!(error = %err, "Owned shared-drive probe failed; backing off");
                if owned.account_id.as_deref() != Some(account_id) {
                    owned.fetched_at = None;
                    owned.hashes.clear();
                }
                owned.account_id = Some(account_id.to_string());
                owned.failed_at = Some(Instant::now());
                (false, HashSet::new())
            }
        }
    }

    /// Non-blocking read of one cached level (fresh OR stale-while-revalidate),
    /// plus whether a background refresh should be started.
    fn peek_level(&self, key: &LevelKey) -> LevelPeek {
        let slot = {
            let mut map = self.lock_levels();
            match map.get_mut(key) {
                Some((last_used, slot)) => {
                    *last_used = Instant::now();
                    Arc::clone(slot)
                }
                None => {
                    return LevelPeek {
                        map: None,
                        needs_refresh: true,
                    };
                }
            }
        };

        let data = slot.lock_data();
        let map = data.cached.as_ref().map(|c| Arc::clone(&c.by_path_hash));
        let is_fresh = data.cached.as_ref().is_some_and(|c| !c.stale && c.fetched_at.elapsed() < self.ttl);
        let in_cooldown = data.failed_at.is_some_and(|at| at.elapsed() < self.failure_ttl);
        let needs_refresh = !data.refreshing && !is_fresh && !in_cooldown;
        LevelPeek { map, needs_refresh }
    }

    /// Atomically claim the single-flight refresh slot for `key` if a refresh
    /// is still needed. Returns `None` if already fresh, in cooldown, or
    /// currently refreshing.
    fn try_begin_level_refresh(&self, key: LevelKey) -> Option<(u64, LevelSlot, LevelRefreshGuard)> {
        let generation = self.generation.load(Ordering::Acquire);
        let slot = self.slot(key);
        let mut data = slot.lock_data();
        let is_fresh = data.cached.as_ref().is_some_and(|c| !c.stale && c.fetched_at.elapsed() < self.ttl);
        let in_cooldown = data.failed_at.is_some_and(|at| at.elapsed() < self.failure_ttl);
        if data.refreshing || is_fresh || in_cooldown {
            return None;
        }
        data.refreshing = true;
        data.claimed_stale_epoch = data.stale_epoch;
        drop(data);
        Some((generation, Arc::clone(&slot), LevelRefreshGuard { slot }))
    }

    /// Store the result of a background `/browse` level fetch if the slot and
    /// cache generation are still live.
    ///
    /// Returns `true` only when the attribution map actually changed (new
    /// non-empty attribution on a cold miss, or different uploader entries on a
    /// refresh) so the caller emits `hcfs_attribution_updated` only when UI
    /// rows will actually change.
    fn finish_level_refresh<E: std::fmt::Display>(
        &self,
        key: &LevelKey,
        start_gen: u64,
        slot: &LevelSlot,
        result: std::result::Result<HashMap<String, FileUploader>, E>,
    ) -> bool {
        if self.generation.load(Ordering::Acquire) != start_gen {
            return false;
        }
        let still_live = {
            let map = self.lock_levels();
            map.get(key).is_some_and(|(_, current)| Arc::ptr_eq(current, slot))
        };
        if !still_live {
            return false;
        }

        let mut data = slot.lock_data();
        match result {
            Ok(by_path_hash) => {
                let changed = data
                    .cached
                    .as_ref()
                    .map_or(!by_path_hash.is_empty(), |prev| *prev.by_path_hash != by_path_hash);
                // A `mark_drive_stale` that landed while this fetch was in
                // flight may describe files this result never saw: keep the
                // level stale so the next listing refreshes it again.
                let marked_during_refresh = data.stale_epoch != data.claimed_stale_epoch;
                data.failed_at = None;
                data.cached = Some(CachedLevel {
                    fetched_at: Instant::now(),
                    stale: marked_during_refresh,
                    by_path_hash: Arc::new(by_path_hash),
                });
                changed
            }
            Err(err) => {
                debug!(label = %key.label, subfolder = %key.subfolder, error = %err, "Attribution browse fetch failed; backing off");
                data.failed_at = Some(Instant::now());
                false
            }
        }
    }

    /// Obtain or allocate the slot for `key`, evicting stale entries first and
    /// then the least-recently-used slot when at capacity.
    fn slot(&self, key: LevelKey) -> LevelSlot {
        let now = Instant::now();
        let mut slots = self.lock_levels();
        if let Some((last_used, slot)) = slots.get_mut(&key) {
            *last_used = now;
            return Arc::clone(slot);
        }
        if slots.len() >= self.max_levels {
            slots.retain(|_, (last_used, _)| last_used.elapsed() < self.ttl);
        }
        if slots.len() >= self.max_levels
            && let Some(oldest_key) = slots.iter().min_by_key(|(_, (last_used, _))| *last_used).map(|(k, _)| k.clone())
        {
            slots.remove(&oldest_key);
        }
        let slot = Arc::new(LevelSlotInner::default());
        slots.insert(key, (now, Arc::clone(&slot)));
        slot
    }
}

/// Normalize a subfolder path for `/browse` (`""` for root, no leading or
/// trailing slashes, NFC-normalized because macOS APFS hands back NFD names
/// while `hcfs-server` stores NFC relative paths).
pub(crate) fn normalize_subfolder(subfolder: Option<&str>) -> String {
    use unicode_normalization::UnicodeNormalization;
    subfolder.map_or_else(String::new, |s| s.trim_matches('/').nfc().collect())
}

/// Extract the drive-relative parent directory of a relative file path
/// (`"a/b/c.txt"` → `"a/b"`, `"c.txt"` → `""`), NFC-normalized for `/browse`.
pub(crate) fn parent_subfolder_of(rel_path: &str) -> String {
    use unicode_normalization::UnicodeNormalization;
    rel_path
        .trim_matches('/')
        .rsplit_once('/')
        .map_or_else(String::new, |(parent, _)| parent.nfc().collect())
}

/// Fetch one directory level's uploader attribution map directly from `/browse`,
/// paginating up to [`MAX_ATTRIBUTION_PAGES`] within [`LEVEL_FETCH_BUDGET`].
pub(crate) async fn fetch_level_attribution_http(
    http: &reqwest::Client,
    base_url: &str,
    bearer: &str,
    ss58: &str,
    folder_hash: &str,
    subfolder: &str,
) -> Result<HashMap<String, FileUploader>> {
    tokio::time::timeout(LEVEL_FETCH_BUDGET, async {
        let mut by_path_hash: HashMap<String, FileUploader> = HashMap::new();
        let mut offset: u32 = 0;

        for _ in 0..MAX_ATTRIBUTION_PAGES {
            let url = build_browse_url(base_url, ss58, folder_hash, subfolder, offset, BROWSE_PAGE_LIMIT, None, None)?;
            let resp = http
                .get(url)
                .header("Authorization", format!("Bearer {bearer}"))
                .header("Accept", "application/json")
                .timeout(REQUEST_TIMEOUT)
                .send()
                .await
                .map_err(|e| AppError::Hcfs(format!("attribution browse request failed: {e}")))?;

            let status = resp.status();
            let body = resp.text().await.unwrap_or_default();
            let parsed: hcfs_shared::network::NetworkResponse<BrowsePage> =
                serde_json::from_str(&body).map_err(|e| AppError::Hcfs(format!("attribution browse parse failed (status {status}): {e}")))?;

            let page = match parsed {
                hcfs_shared::network::NetworkResponse::Success(page) => page,
                hcfs_shared::network::NetworkResponse::Conflict(_) => {
                    return Err(AppError::Hcfs("unexpected conflict from browse".into()));
                }
                hcfs_shared::network::NetworkResponse::Error(err) => {
                    return Err(AppError::Hcfs(format!("attribution browse error (status {status}): {}", err.message)));
                }
            };

            let returned = page.folders.len().saturating_add(page.files.len());
            for file in &page.files {
                if let Some(uploader) = FileUploader::from_remote(file) {
                    by_path_hash.insert(hex::encode(file.path_hash), uploader);
                }
            }

            if !page.has_more || returned == 0 {
                break;
            }
            let step = u32::try_from(returned).unwrap_or(BROWSE_PAGE_LIMIT);
            offset = offset.saturating_add(step);
        }

        Ok(by_path_hash)
    })
    .await
    .map_err(|_| AppError::Hcfs("attribution browse budget exceeded".into()))?
}

/// Resolve `(base_url, bearer_token)` for HCFS HTTP calls once per background
/// refresh task.
async fn resolve_hcfs_http_target(ctx: &BackgroundCtx) -> Result<(String, String)> {
    let server_url = get_server_url(&ctx.pool, &ctx.account_id).await?;
    let base = ctx.region.base_url(&ctx.http, &server_url).await;
    let token = get_api_token(&ctx.pool, &ctx.account_id)
        .await?
        .ok_or_else(|| AppError::Auth("No authentication token".into()))?;
    Ok((base, token))
}

/// Owned handles cloned into detached background refresh tasks so local
/// listings return immediately without borrowing `&AppState`.
struct BackgroundCtx {
    cache: Arc<UploaderAttributionCache>,
    sync_bridge: Arc<TauriSyncBridge>,
    http: reqwest::Client,
    region: Arc<crate::sync::region::RegionCache>,
    pool: sqlx::SqlitePool,
    account_id: String,
}

impl BackgroundCtx {
    fn from_state(state: &AppState, pool: &sqlx::SqlitePool, account_id: &str) -> Self {
        Self {
            cache: Arc::clone(&state.uploader_attribution),
            sync_bridge: Arc::clone(&state.sync_bridge),
            http: state.api_client.clone(),
            region: Arc::clone(&state.hcfs_region),
            pool: pool.clone(),
            account_id: account_id.to_string(),
        }
    }
}

/// Fetch one or more uncached/stale levels in a single detached background task
/// and emit `hcfs_attribution_updated` once if any level's attribution changed.
fn spawn_levels_refresh(ctx: BackgroundCtx, label: String, identity: DriveIdentity, subfolders: Vec<String>) {
    let mut claimed = Vec::new();
    for subfolder in subfolders {
        let key = LevelKey {
            label: label.clone(),
            ss58: identity.wire_ss58.clone(),
            folder_hash: identity.wire_folder_hash.clone(),
            subfolder,
        };
        if let Some((start_gen, slot, guard)) = ctx.cache.try_begin_level_refresh(key.clone()) {
            claimed.push((key, start_gen, slot, guard));
        }
    }
    if claimed.is_empty() {
        return;
    }

    tokio::spawn(async move {
        let target = resolve_hcfs_http_target(&ctx).await;
        let mut any_changed = false;
        match target {
            Ok((base_url, token)) => {
                let results = futures_util::future::join_all(claimed.into_iter().map(|(key, start_gen, slot, guard)| {
                    let http = &ctx.http;
                    let base_url = &base_url;
                    let token = &token;
                    async move {
                        let res = fetch_level_attribution_http(http, base_url, token, &key.ss58, &key.folder_hash, &key.subfolder).await;
                        (key, start_gen, slot, guard, res)
                    }
                }))
                .await;

                for (key, start_gen, slot, guard, res) in results {
                    if ctx.cache.finish_level_refresh(&key, start_gen, &slot, res) {
                        any_changed = true;
                    }
                    drop(guard);
                }
            }
            Err(err) => {
                let msg = err.to_string();
                for (key, start_gen, slot, guard) in claimed {
                    ctx.cache
                        .finish_level_refresh(&key, start_gen, &slot, Err::<HashMap<String, FileUploader>, _>(&msg));
                    drop(guard);
                }
            }
        }

        if any_changed {
            ctx.sync_bridge.emit_attribution_updated(label);
        }
    });
}

/// Probe `GET /list_folders/{account}` in a detached background task on cold
/// start (or after TTL expiry), record own drives with `member_count > 0`, and
/// — if the requested drive turns out to be shared — immediately chain its
/// `/browse` refresh inside the same background task.
fn spawn_owned_probe(ctx: BackgroundCtx, label: String, identity: DriveIdentity, subfolders: Vec<String>) {
    let Some((start_gen, probe_guard)) = ctx.cache.try_begin_owned_probe(&ctx.account_id) else {
        return;
    };

    tokio::spawn(async move {
        let target = resolve_hcfs_http_target(&ctx).await;
        let probe_res: Result<(HashSet<String>, String, String)> = match target {
            Ok((base, token)) => match tokio::time::timeout(
                REQUEST_TIMEOUT,
                crate::shared_drives::commands::http_list_owner_folders(&ctx.http, &base, &token, &ctx.account_id),
            )
            .await
            {
                Ok(Ok(folders)) => {
                    let hashes = folders.into_iter().filter(|f| f.member_count > 0).map(|f| f.folder_hash).collect();
                    Ok((hashes, base, token))
                }
                Ok(Err(e)) => Err(e),
                Err(_) => Err(AppError::Hcfs("list-folders timed out".into())),
            },
            Err(e) => Err(e),
        };

        let (discovered_new_shared, hashes, creds) = match probe_res {
            Ok((hashes, base, token)) => {
                let (changed, saved) = ctx.cache.finish_owned_probe(&ctx.account_id, start_gen, Ok::<_, AppError>(hashes));
                (changed, saved, Some((base, token)))
            }
            Err(err) => {
                let (changed, saved) = ctx.cache.finish_owned_probe(&ctx.account_id, start_gen, Err::<HashSet<String>, _>(err));
                (changed, saved, None)
            }
        };
        drop(probe_guard);

        let mut any_changed = false;
        let this_drive_is_shared = hashes.contains(&identity.wire_folder_hash);
        if this_drive_is_shared && let Some((base, token)) = creds {
            let mut claimed = Vec::new();
            for subfolder in subfolders {
                let key = LevelKey {
                    label: label.clone(),
                    ss58: identity.wire_ss58.clone(),
                    folder_hash: identity.wire_folder_hash.clone(),
                    subfolder,
                };
                if let Some((lvl_gen, slot, guard)) = ctx.cache.try_begin_level_refresh(key.clone()) {
                    claimed.push((key, lvl_gen, slot, guard));
                }
            }
            if !claimed.is_empty() {
                let results = futures_util::future::join_all(claimed.into_iter().map(|(key, lvl_gen, slot, guard)| {
                    let http = &ctx.http;
                    let base = &base;
                    let token = &token;
                    async move {
                        let res = fetch_level_attribution_http(http, base, token, &key.ss58, &key.folder_hash, &key.subfolder).await;
                        (key, lvl_gen, slot, guard, res)
                    }
                }))
                .await;
                for (key, lvl_gen, slot, guard, res) in results {
                    if ctx.cache.finish_level_refresh(&key, lvl_gen, &slot, res) {
                        any_changed = true;
                    }
                    drop(guard);
                }
            }
        }

        // Also notify if the probe discovered OTHER shared own drives (e.g. a
        // sibling drive in `get_user_files` that saw `refreshing == true` while
        // this drive ran the single-flight probe) so they can fetch their own
        // `/browse` attribution on the next cached re-read.
        let other_shared_discovered = discovered_new_shared && hashes.iter().any(|h| h != &identity.wire_folder_hash);
        if any_changed || other_shared_discovered {
            ctx.sync_bridge.emit_attribution_updated(label);
        }
    });
}

/// Apply a level's attribution map onto `entries`, leaving folders and
/// unmatched/pending entries untouched.
fn apply_to_file_entries(entries: &mut [FileEntry], map: &HashMap<String, FileUploader>) {
    for entry in entries {
        if entry.is_folder || entry.arion_hash.is_empty() {
            continue;
        }
        if let Some(uploader) = map.get(&entry.arion_hash) {
            entry.uploaded_by.clone_from(&uploader.uploaded_by);
            entry.uploaded_by_name.clone_from(&uploader.uploaded_by_name);
            entry.uploaded_by_email.clone_from(&uploader.uploaded_by_email);
        }
    }
}

/// Enrich a single directory level's [`FileEntry`] slice with cached
/// server-side uploader attribution when `(account_id, label)` is a shared
/// drive, and schedule a non-blocking background refresh on cache miss / stale
/// entry.
///
/// Never blocks on network I/O. No-ops immediately if there are no synced
/// non-folder entries or if the drive is a known solo private drive.
pub(crate) async fn enrich_file_entries(state: &AppState, account_id: &str, label: &str, subfolder: Option<&str>, entries: &mut [FileEntry]) {
    if !entries.iter().any(|e| !e.is_folder && !e.arion_hash.is_empty()) {
        return;
    }
    let Ok(pool) = state.pool() else {
        return;
    };
    let Some(identity) = lookup_drive_identity(pool, account_id, label).await.ok().flatten() else {
        return;
    };
    let normalized = normalize_subfolder(subfolder);

    if identity.is_member {
        let key = LevelKey {
            label: label.to_string(),
            ss58: identity.wire_ss58.clone(),
            folder_hash: identity.wire_folder_hash.clone(),
            subfolder: normalized.clone(),
        };
        let peek = state.uploader_attribution.peek_level(&key);
        if let Some(map) = peek.map {
            apply_to_file_entries(entries, &map);
        }
        if peek.needs_refresh {
            spawn_levels_refresh(
                BackgroundCtx::from_state(state, pool, account_id),
                label.to_string(),
                identity,
                vec![normalized],
            );
        }
        return;
    }

    let owned_peek = state.uploader_attribution.peek_own_drive_shared(account_id, &identity.wire_folder_hash);
    if owned_peek.is_shared {
        let key = LevelKey {
            label: label.to_string(),
            ss58: identity.wire_ss58.clone(),
            folder_hash: identity.wire_folder_hash.clone(),
            subfolder: normalized.clone(),
        };
        let peek = state.uploader_attribution.peek_level(&key);
        if let Some(map) = peek.map {
            apply_to_file_entries(entries, &map);
        }
        if peek.needs_refresh {
            spawn_levels_refresh(
                BackgroundCtx::from_state(state, pool, account_id),
                label.to_string(),
                identity.clone(),
                vec![normalized.clone()],
            );
        }
    }
    if owned_peek.needs_probe {
        spawn_owned_probe(
            BackgroundCtx::from_state(state, pool, account_id),
            label.to_string(),
            identity,
            vec![normalized],
        );
    }
}

/// Enrich recursive-search [`UserFileEntry`] results for one drive from cached
/// parent-folder attribution maps, scheduling non-blocking background refreshes
/// for up to [`MAX_SEARCH_ENRICH_FOLDERS`] uncached/stale parent folders.
pub(crate) async fn enrich_user_file_entries(state: &AppState, account_id: &str, label: &str, entries: &mut [UserFileEntry]) {
    if !entries.iter().any(|e| !e.is_folder && !e.arion_hash.is_empty()) {
        return;
    }
    let Ok(pool) = state.pool() else {
        return;
    };
    let Some(identity) = lookup_drive_identity(pool, account_id, label).await.ok().flatten() else {
        return;
    };

    let mut distinct_parents: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for entry in entries.iter() {
        if entry.is_folder || entry.arion_hash.is_empty() {
            continue;
        }
        let parent = parent_subfolder_of(&entry.actual_file_name);
        if seen.insert(parent.clone()) {
            distinct_parents.push(parent);
        }
    }

    let (is_shared, needs_probe) = if identity.is_member {
        (true, false)
    } else {
        let p = state.uploader_attribution.peek_own_drive_shared(account_id, &identity.wire_folder_hash);
        (p.is_shared, p.needs_probe)
    };

    if is_shared {
        let mut maps: HashMap<String, Arc<HashMap<String, FileUploader>>> = HashMap::new();
        let mut to_refresh: Vec<String> = Vec::new();
        for parent in &distinct_parents {
            let key = LevelKey {
                label: label.to_string(),
                ss58: identity.wire_ss58.clone(),
                folder_hash: identity.wire_folder_hash.clone(),
                subfolder: parent.clone(),
            };
            let peek = state.uploader_attribution.peek_level(&key);
            if let Some(map) = peek.map {
                maps.insert(parent.clone(), map);
            }
            if peek.needs_refresh && to_refresh.len() < MAX_SEARCH_ENRICH_FOLDERS {
                to_refresh.push(parent.clone());
            }
        }

        for entry in entries.iter_mut() {
            if entry.is_folder || entry.arion_hash.is_empty() {
                continue;
            }
            let parent = parent_subfolder_of(&entry.actual_file_name);
            if let Some(uploader) = maps.get(&parent).and_then(|m| m.get(&entry.arion_hash)) {
                entry.uploaded_by.clone_from(&uploader.uploaded_by);
                entry.uploaded_by_name.clone_from(&uploader.uploaded_by_name);
                entry.uploaded_by_email.clone_from(&uploader.uploaded_by_email);
            }
        }

        if !to_refresh.is_empty() {
            spawn_levels_refresh(
                BackgroundCtx::from_state(state, pool, account_id),
                label.to_string(),
                identity.clone(),
                to_refresh,
            );
        }
    }

    if needs_probe {
        let capped: Vec<String> = distinct_parents.into_iter().take(MAX_SEARCH_ENRICH_FOLDERS).collect();
        spawn_owned_probe(BackgroundCtx::from_state(state, pool, account_id), label.to_string(), identity, capped);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::account_key::account_key;
    use hcfs_client::engine::types::SyncedFileInfo;
    use sqlx::sqlite::SqlitePoolOptions;
    use std::sync::atomic::AtomicUsize;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn make_remote_file(path_hash: [u8; 32], uploaded_by: Option<&str>, name: Option<&str>, email: Option<&str>) -> RemoteFileEntry {
        RemoteFileEntry {
            path_hash: hcfs_shared::path_hash::PathHash::from_bytes(path_hash),
            salted_hash: hcfs_shared::salted_hash::SaltedHash::from_bytes([0u8; 32]),
            size_bytes: 100,
            revision_seq: 1,
            revision_id: hcfs_shared::revision_id::RevisionId::from_bytes([0u8; 32]),
            uploaded_by: uploaded_by.map(str::to_string),
            uploaded_by_name: name.map(str::to_string),
            uploaded_by_email: email.map(str::to_string),
            encrypted_path: Vec::new(),
            file_name: Some("doc.pdf".to_string()),
            relative_path: Some("doc.pdf".to_string()),
            arion_hash: Some("cid1".to_string()),
            chunk_hashes: None,
            created_at: 1_700_000_000,
            updated_at: 1_700_000_000,
            device_id: None,
            backup_id: None,
            backup_asset_key: None,
            backup_hint: None,
            source_taken_at: None,
            source_modified_at: None,
            capture_kind: None,
            favorite: None,
            moved_from: None,
        }
    }

    async fn test_state_with_server(account_id: &str, server_url: &str) -> AppState {
        // SAFETY: test-only, unconditionally set to the same value so tests
        // never touch the developer's OS keychain.
        unsafe {
            std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        }
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("sqlite memory pool");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        sqlx::query("INSERT INTO hcfs_config (owner, server_url, drive_password) VALUES (?, ?, '')")
            .bind(account_key(account_id))
            .bind(server_url)
            .execute(&pool)
            .await
            .expect("insert hcfs_config");
        sqlx::query("INSERT INTO objectstore_auth_scoped (owner, temp_auth_key) VALUES (?, ?)")
            .bind(account_id)
            .bind("test-bearer-token")
            .execute(&pool)
            .await
            .expect("insert auth token");

        let state = AppState::new();
        state.set_pool(pool);
        state
    }

    fn make_file_entry(name: &str, is_folder: bool, arion_hash: &str) -> FileEntry {
        FileEntry {
            name: name.to_string(),
            is_folder,
            size: 10,
            modified: Some(100),
            sync_status: if arion_hash.is_empty() { "pending" } else { "synced" }.to_string(),
            arion_hash: arion_hash.to_string(),
            arion_cid: String::new(),
            file_count: 0,
            uploaded_at: 100,
            updated_at: 100,
            uploaded_by: None,
            uploaded_by_name: None,
            uploaded_by_email: None,
            favorite: None,
        }
    }

    fn make_user_file_entry(actual_file_name: &str, arion_hash: &str, label: &str) -> UserFileEntry {
        let name = actual_file_name.rsplit('/').next().unwrap_or(actual_file_name).to_string();
        UserFileEntry {
            name,
            actual_file_name: actual_file_name.to_string(),
            size: 10,
            created_at: 100,
            arion_hash: arion_hash.to_string(),
            arion_cid: String::new(),
            file_id: String::new(),
            source: format!("/tmp/{actual_file_name}"),
            miner_ids: Vec::new(),
            is_assigned: true,
            last_charged_at: 100,
            is_folder: false,
            file_type: "private".to_string(),
            is_erasure_coded: false,
            main_req_hash: String::new(),
            sync_status: "synced".to_string(),
            label: label.to_string(),
            file_count: None,
            deleted: false,
            uploaded_by: None,
            uploaded_by_name: None,
            uploaded_by_email: None,
            favorite: None,
        }
    }

    /// Wait until a level slot finishes its background refresh and populates a
    /// non-stale cached map (bounded so a bug fails loudly instead of hanging).
    async fn wait_for_level_fresh(cache: &UploaderAttributionCache, key: &LevelKey) {
        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            let peek = cache.peek_level(key);
            if peek.map.is_some() && !peek.needs_refresh {
                return;
            }
            assert!(Instant::now() < deadline, "timed out waiting for level {key:?} to warm");
            tokio::time::sleep(Duration::from_millis(10)).await;
        }
    }

    #[test]
    fn from_remote_normalizes_and_filters_placeholders() {
        let normal = make_remote_file([1; 32], Some("5Member"), Some("  Ada Lovelace  "), Some(" ada@example.com "));
        assert_eq!(
            FileUploader::from_remote(&normal),
            Some(FileUploader {
                uploaded_by: Some("5Member".into()),
                uploaded_by_name: Some("Ada Lovelace".into()),
                uploaded_by_email: Some("ada@example.com".into()),
            })
        );

        let placeholder_email = make_remote_file([2; 32], Some("5Key"), Some("   "), Some("user_key@hippius.local"));
        assert_eq!(
            FileUploader::from_remote(&placeholder_email),
            Some(FileUploader {
                uploaded_by: Some("5Key".into()),
                uploaded_by_name: None,
                uploaded_by_email: None,
            })
        );

        let empty = make_remote_file([3; 32], Some(""), Some("  "), Some(""));
        assert_eq!(FileUploader::from_remote(&empty), None);
    }

    #[test]
    fn subfolder_normalization_and_parent_extraction() {
        assert_eq!(normalize_subfolder(None), "");
        assert_eq!(normalize_subfolder(Some("")), "");
        assert_eq!(normalize_subfolder(Some("/Docs/2026/")), "Docs/2026");

        assert_eq!(parent_subfolder_of("report.pdf"), "");
        assert_eq!(parent_subfolder_of("/report.pdf"), "");
        assert_eq!(parent_subfolder_of("Docs/report.pdf"), "Docs");
        assert_eq!(parent_subfolder_of("Docs/2026/report.pdf"), "Docs/2026");

        // macOS APFS NFD ("Cafe\u{0301}") must normalize to NFC ("Caf\u{00e9}") for `/browse`.
        assert_eq!(normalize_subfolder(Some("/Cafe\u{0301}/2026/")), "Caf\u{00e9}/2026");
        assert_eq!(parent_subfolder_of("Cafe\u{0301}/note.txt"), "Caf\u{00e9}");
    }

    #[test]
    fn default_offline_cooldown_is_at_least_60_seconds() {
        assert!(
            FAILURE_TTL >= Duration::from_mins(1),
            "offline failure cooldown must not hammer unreachable servers every few seconds"
        );
    }

    #[test]
    fn level_cache_single_flight_and_stale_while_revalidate() {
        let cache = UploaderAttributionCache::with_limits(Duration::from_mins(1), Duration::from_mins(1), Duration::from_mins(1), 4);
        let key = LevelKey {
            label: "team".into(),
            ss58: "5Owner".into(),
            folder_hash: "abcdef0123456789".into(),
            subfolder: String::new(),
        };

        // Cold miss: peek reports no map and needs_refresh.
        let p0 = cache.peek_level(&key);
        assert!(p0.map.is_none());
        assert!(p0.needs_refresh);

        // Single-flight claim: first succeeds, second is suppressed while refreshing.
        let (gen1, slot1, guard1) = cache.try_begin_level_refresh(key.clone()).expect("first claim");
        assert!(cache.try_begin_level_refresh(key.clone()).is_none(), "concurrent claim suppressed");
        assert!(!cache.peek_level(&key).needs_refresh, "peek does not spawn while refreshing");

        let alice = FileUploader {
            uploaded_by: Some("5Alice".into()),
            uploaded_by_name: Some("Alice".into()),
            uploaded_by_email: None,
        };
        let changed = cache.finish_level_refresh(&key, gen1, &slot1, Ok::<_, &str>(HashMap::from([("aa".into(), alice.clone())])));
        drop(guard1);
        assert!(changed, "populating from cold miss reports changed");

        // Warm hit: map returned, no refresh needed.
        let p1 = cache.peek_level(&key);
        assert_eq!(p1.map.as_ref().and_then(|m| m.get("aa")), Some(&alice));
        assert!(!p1.needs_refresh);

        // `mark_drive_stale` preserves existing names (stale-while-revalidate)
        // while flagging the level for background refresh.
        cache.mark_drive_stale("team");
        let p2 = cache.peek_level(&key);
        assert_eq!(p2.map.as_ref().and_then(|m| m.get("aa")), Some(&alice), "stale read retains old names");
        assert!(p2.needs_refresh, "stale level schedules background refresh");

        // While the stale refresh is in flight, reads STILL see Alice (no blank flash).
        let (gen2, slot2, guard2) = cache.try_begin_level_refresh(key.clone()).expect("stale refresh claim");
        let p_in_flight = cache.peek_level(&key);
        assert_eq!(p_in_flight.map.as_ref().and_then(|m| m.get("aa")), Some(&alice));
        assert!(!p_in_flight.needs_refresh);

        // Finishing with identical attribution reports `changed == false` (no redundant UI refresh).
        let changed_same = cache.finish_level_refresh(&key, gen2, &slot2, Ok::<_, &str>(HashMap::from([("aa".into(), alice.clone())])));
        drop(guard2);
        assert!(!changed_same, "identical refresh must not trigger redundant event");

        // Finishing with updated attribution reports `changed == true`.
        cache.mark_drive_stale("team");
        let (gen3, slot3, guard3) = cache.try_begin_level_refresh(key.clone()).expect("third claim");
        let bob = FileUploader {
            uploaded_by: Some("5Bob".into()),
            uploaded_by_name: Some("Bob".into()),
            uploaded_by_email: None,
        };
        let changed_bob = cache.finish_level_refresh(&key, gen3, &slot3, Ok::<_, &str>(HashMap::from([("aa".into(), bob.clone())])));
        drop(guard3);
        assert!(changed_bob);
        assert_eq!(cache.peek_level(&key).map.as_ref().and_then(|m| m.get("aa")), Some(&bob));

        // Hard invalidation (`SyncStopped`) drops the slot completely.
        cache.invalidate_drive("team");
        let p_dropped = cache.peek_level(&key);
        assert!(p_dropped.map.is_none());
        assert!(p_dropped.needs_refresh);
    }

    #[test]
    fn level_cache_cooldown_and_clear_all_generation_guard() {
        let cache = UploaderAttributionCache::with_limits(Duration::from_mins(1), Duration::from_mins(1), Duration::from_mins(1), 4);
        let key = LevelKey {
            label: "team".into(),
            ss58: "5Owner".into(),
            folder_hash: "abcdef0123456789".into(),
            subfolder: String::new(),
        };

        // Failure puts the slot into cooldown.
        let (gen1, slot1, guard1) = cache.try_begin_level_refresh(key.clone()).expect("claim");
        let changed = cache.finish_level_refresh(&key, gen1, &slot1, Err::<HashMap<String, FileUploader>, _>("offline"));
        drop(guard1);
        assert!(!changed);
        assert!(!cache.peek_level(&key).needs_refresh, "failure cooldown suppresses immediate retry");
        assert!(cache.try_begin_level_refresh(key.clone()).is_none());

        // `clear_all` during an in-flight refresh prevents stale data from writing back.
        cache.clear_all();
        let (gen2, slot2, guard2) = cache.try_begin_level_refresh(key.clone()).expect("post-clear claim");
        cache.clear_all();
        let wrote = cache.finish_level_refresh(
            &key,
            gen2,
            &slot2,
            Ok::<_, &str>(HashMap::from([(
                "aa".into(),
                FileUploader {
                    uploaded_by: Some("5OldAccount".into()),
                    uploaded_by_name: None,
                    uploaded_by_email: None,
                },
            )])),
        );
        drop(guard2);
        assert!(!wrote, "in-flight fetch from previous generation must not write back after clear_all");
        assert!(cache.peek_level(&key).map.is_none());
    }

    #[test]
    fn owned_shared_cache_isolates_accounts_and_suppresses_retry_in_cooldown() {
        let cache = Arc::new(UploaderAttributionCache::default());

        cache.record_owned_shared_hashes("5AccountA", HashSet::from(["hash_shared".to_string()]));
        let a_shared = cache.peek_own_drive_shared("5AccountA", "hash_shared");
        assert!(a_shared.is_shared);
        assert!(!a_shared.needs_probe);

        let a_solo = cache.peek_own_drive_shared("5AccountA", "hash_solo");
        assert!(!a_solo.is_shared);
        assert!(!a_solo.needs_probe);

        // Account B does not inherit Account A's shared set; if its probe fails,
        // stale Account A hashes are cleared and cooldown suppresses retries.
        let b0 = cache.peek_own_drive_shared("5AccountB", "hash_shared");
        assert!(!b0.is_shared);
        assert!(b0.needs_probe);

        let (gen_b, guard_b) = cache.try_begin_owned_probe("5AccountB").expect("claim B");
        assert!(cache.try_begin_owned_probe("5AccountB").is_none(), "single-flight probe");
        let (changed, _) = cache.finish_owned_probe("5AccountB", gen_b, Err::<HashSet<String>, _>("offline"));
        drop(guard_b);
        assert!(!changed);

        let b1 = cache.peek_own_drive_shared("5AccountB", "hash_shared");
        assert!(!b1.is_shared, "must not leak AccountA hashes after failed probe");
        assert!(!b1.needs_probe, "cooldown suppresses immediate retry");

        // Account C gets a fresh probe and records its own empty set cleanly.
        let (gen_c, guard_c) = cache.try_begin_owned_probe("5AccountC").expect("claim C");
        let (changed_c, _) = cache.finish_owned_probe("5AccountC", gen_c, Ok::<_, &str>(HashSet::new()));
        drop(guard_c);
        assert!(!changed_c, "empty shared set for solo account emits nothing");
        let c1 = cache.peek_own_drive_shared("5AccountC", "hash_shared");
        assert!(!c1.is_shared);
        assert!(!c1.needs_probe);
    }

    #[test]
    fn invalidate_owned_sharing_keeps_known_shared_drives_while_revalidating() {
        let cache = Arc::new(UploaderAttributionCache::default());
        cache.record_owned_shared_hashes("5AccountA", HashSet::from(["hash_shared".to_string()]));

        // Removing a member asks for a re-probe but keeps the drive shared in
        // the meantime, so "Added by" never blanks.
        cache.invalidate_owned_sharing();
        let p = cache.peek_own_drive_shared("5AccountA", "hash_shared");
        assert!(p.is_shared, "known shared drive stays shared until the probe answers");
        assert!(p.needs_probe, "invalidation schedules a background re-probe");

        // A failed re-probe keeps the known set for the whole cooldown.
        let (gen_a, guard_a) = cache.try_begin_owned_probe("5AccountA").expect("claim re-probe");
        let (changed, _) = cache.finish_owned_probe("5AccountA", gen_a, Err::<HashSet<String>, _>("offline"));
        drop(guard_a);
        assert!(!changed);
        let after_failure = cache.peek_own_drive_shared("5AccountA", "hash_shared");
        assert!(after_failure.is_shared, "failed re-probe must not blank a shared drive");
        assert!(!after_failure.needs_probe, "cooldown suppresses immediate retry");

        // A successful re-probe that no longer lists the drive unshares it.
        cache.invalidate_owned_sharing();
        let (gen_b, guard_b) = cache.try_begin_owned_probe("5AccountA").expect("claim second re-probe");
        let _ = cache.finish_owned_probe("5AccountA", gen_b, Ok::<_, &str>(HashSet::new()));
        drop(guard_b);
        assert!(!cache.peek_own_drive_shared("5AccountA", "hash_shared").is_shared);
    }

    #[test]
    fn mark_drive_stale_during_in_flight_refresh_is_not_lost() {
        let cache = UploaderAttributionCache::with_limits(Duration::from_mins(1), Duration::from_mins(1), Duration::from_mins(1), 4);
        let key = LevelKey {
            label: "team".into(),
            ss58: "5Owner".into(),
            folder_hash: "abcdef0123456789".into(),
            subfolder: String::new(),
        };
        let alice = FileUploader {
            uploaded_by: Some("5Alice".into()),
            uploaded_by_name: Some("Alice".into()),
            uploaded_by_email: None,
        };

        // Cold refresh in flight; a sync that changed files lands mid-fetch.
        let (gen1, slot1, guard1) = cache.try_begin_level_refresh(key.clone()).expect("claim");
        cache.mark_drive_stale("team");
        let changed = cache.finish_level_refresh(&key, gen1, &slot1, Ok::<_, &str>(HashMap::from([("aa".into(), alice.clone())])));
        drop(guard1);
        assert!(changed);
        let p = cache.peek_level(&key);
        assert_eq!(p.map.as_ref().and_then(|m| m.get("aa")), Some(&alice), "result still serves listings");
        assert!(p.needs_refresh, "mark during refresh keeps the level stale");

        // Same for a stale-while-revalidate refresh of a warm level.
        let (gen2, slot2, guard2) = cache.try_begin_level_refresh(key.clone()).expect("second claim");
        cache.mark_drive_stale("team");
        let _ = cache.finish_level_refresh(&key, gen2, &slot2, Ok::<_, &str>(HashMap::from([("aa".into(), alice.clone())])));
        drop(guard2);
        assert!(cache.peek_level(&key).needs_refresh, "second mark during refresh is not lost");

        // A refresh with no mark in flight clears `stale` as before.
        let (gen3, slot3, guard3) = cache.try_begin_level_refresh(key.clone()).expect("third claim");
        let _ = cache.finish_level_refresh(&key, gen3, &slot3, Ok::<_, &str>(HashMap::from([("aa".into(), alice.clone())])));
        drop(guard3);
        assert!(!cache.peek_level(&key).needs_refresh, "quiet refresh leaves the level fresh");
    }

    #[test]
    fn clear_all_lets_new_account_probe_while_old_probe_runs() {
        let cache = Arc::new(UploaderAttributionCache::default());

        // Account A's probe is still in flight when the user logs out.
        let (gen_a, guard_a) = cache.try_begin_owned_probe("5AccountA").expect("claim A");
        cache.clear_all();

        // Account B's first probe is not blocked by A's.
        assert!(cache.peek_own_drive_shared("5AccountB", "hash_b").needs_probe);
        let (gen_b, guard_b) = cache.try_begin_owned_probe("5AccountB").expect("claim B while A runs");

        // A finishing late writes nothing and does not release B's claim.
        let (changed_a, _) = cache.finish_owned_probe("5AccountA", gen_a, Ok::<_, &str>(HashSet::from(["hash_a".to_string()])));
        drop(guard_a);
        assert!(!changed_a);
        assert!(cache.try_begin_owned_probe("5AccountB").is_none(), "B's probe is still single-flight");

        let (changed_b, _) = cache.finish_owned_probe("5AccountB", gen_b, Ok::<_, &str>(HashSet::from(["hash_b".to_string()])));
        drop(guard_b);
        assert!(changed_b);
        assert!(cache.peek_own_drive_shared("5AccountB", "hash_b").is_shared);
        assert!(
            !cache.peek_own_drive_shared("5AccountB", "hash_a").is_shared,
            "A's late result never lands"
        );
    }

    #[tokio::test]
    async fn fetch_level_attribution_http_paginates_browse_and_maps_hashes() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let hash1 = [0x11u8; 32];
        let hash2 = [0x22u8; 32];
        let file1 = serde_json::to_value(make_remote_file(hash1, Some("5Alice"), Some("Alice"), Some("alice@example.com"))).expect("serialize file1");
        let file2 =
            serde_json::to_value(make_remote_file(hash2, Some("5Bob"), Some("  Bob  "), Some("user_x@hippius.local"))).expect("serialize file2");

        let server = tokio::spawn(async move {
            for expected_offset in [0usize, 2usize] {
                let (mut sock, _) = listener.accept().await.expect("accept");
                let mut buf = [0u8; 2048];
                let n = sock.read(&mut buf).await.expect("read");
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(
                    req.contains(&format!("offset={expected_offset}")),
                    "expected offset={expected_offset}, got: {req}"
                );
                assert!(req.contains("path=Docs"), "expected path=Docs, got: {req}");

                let body = if expected_offset == 0 {
                    serde_json::json!({
                        "Success": {
                            "folders": [{ "name": "Sub", "file_count": 1, "total_bytes": 10 }],
                            "files": [file1],
                            "total_count": 3,
                            "has_more": true
                        }
                    })
                } else {
                    serde_json::json!({
                        "Success": {
                            "folders": [],
                            "files": [file2],
                            "total_count": 3,
                            "has_more": false
                        }
                    })
                };
                let body_str = body.to_string();
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body_str.len(),
                    body_str
                );
                sock.write_all(resp.as_bytes()).await.expect("write");
            }
        });

        let client = reqwest::Client::new();
        let map = fetch_level_attribution_http(&client, &format!("http://{addr}"), "tok", "5Owner", "abcdef0123456789", "Docs")
            .await
            .expect("browse attribution");
        tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .expect("mock server timed out")
            .expect("server task");

        assert_eq!(map.len(), 2);
        assert_eq!(
            map.get(&hex::encode(hash1)),
            Some(&FileUploader {
                uploaded_by: Some("5Alice".into()),
                uploaded_by_name: Some("Alice".into()),
                uploaded_by_email: Some("alice@example.com".into()),
            })
        );
        assert_eq!(
            map.get(&hex::encode(hash2)),
            Some(&FileUploader {
                uploaded_by: Some("5Bob".into()),
                uploaded_by_name: Some("Bob".into()),
                uploaded_by_email: None,
            })
        );
    }

    /// End-to-end test: a locally synced MEMBER shared drive returns its first
    /// local listing immediately without blocking on `/browse`, warms the cache
    /// in the background, and serves subsequent listings populated from cache
    /// with zero extra HTTP requests.
    #[tokio::test]
    async fn list_sync_folder_grouped_warms_member_drive_in_background_and_caches() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let browse_hits = Arc::new(AtomicUsize::new(0));
        let hits_clone = Arc::clone(&browse_hits);

        let file_hash = [0xab_u8; 32];
        let remote_file = serde_json::to_value(make_remote_file(
            file_hash,
            Some("5Teammate"),
            Some("Teammate One"),
            Some("teammate@example.com"),
        ))
        .expect("serialize remote file");

        let server = tokio::spawn(async move {
            let (mut sock, _) = listener.accept().await.expect("accept");
            hits_clone.fetch_add(1, Ordering::SeqCst);
            let mut buf = [0u8; 2048];
            let n = sock.read(&mut buf).await.expect("read");
            let req = String::from_utf8_lossy(&buf[..n]);
            assert!(
                req.contains("/browse/5DriveOwner/0123456789abcdef"),
                "must target owner's wire identity, got: {req}"
            );
            let body = serde_json::json!({
                "Success": {
                    "folders": [{ "name": "Subdir", "file_count": 0, "total_bytes": 0 }],
                    "files": [remote_file],
                    "total_count": 2,
                    "has_more": false
                }
            })
            .to_string();
            let resp = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                body.len(),
                body
            );
            sock.write_all(resp.as_bytes()).await.expect("write");
        });

        let tmp = tempfile::tempdir().expect("tempdir");
        std::fs::write(tmp.path().join("notes.txt"), b"hello").expect("write file");
        std::fs::create_dir(tmp.path().join("Subdir")).expect("mkdir");

        let account = "5MemberAccountAttributionTest";
        let state = test_state_with_server(account, &format!("http://{addr}")).await;
        sqlx::query(
            "INSERT INTO sync_paths (owner, path, type, label, timestamp, owner_ss58, wire_folder_hash)
             VALUES (?, ?, 'private', 'team-drive', 0, '5DriveOwner', '0123456789abcdef')",
        )
        .bind(account_key(account))
        .bind(tmp.path().to_str().unwrap())
        .execute(state.pool().expect("pool"))
        .await
        .expect("insert member sync_path");

        let mut synced = HashMap::new();
        synced.insert(
            "notes.txt".to_string(),
            SyncedFileInfo {
                path_hash: file_hash,
                arion_cid: Arc::from("cid-notes"),
                uploaded_at: 1_700_000_000,
                updated_at: 1_700_000_000,
            },
        );
        state.sync.update_synced_paths_cache("team-drive", synced);

        // First call returns immediately (cold cache -> schedules background fetch).
        let first = crate::sync::files::list_sync_folder_grouped_inner(
            &state,
            account.to_string(),
            tmp.path().to_string_lossy().to_string(),
            None,
            Some("team-drive".to_string()),
        )
        .await
        .expect("first grouped listing");
        assert_eq!(first.folders.len(), 1);
        assert_eq!(first.files.len(), 1);

        tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .expect("mock server timed out")
            .expect("server");

        let key = LevelKey {
            label: "team-drive".into(),
            ss58: "5DriveOwner".into(),
            folder_hash: "0123456789abcdef".into(),
            subfolder: String::new(),
        };
        wait_for_level_fresh(&state.uploader_attribution, &key).await;

        // Second call hits the warm cache with zero extra HTTP requests.
        let second = crate::sync::files::list_sync_folder_grouped_inner(
            &state,
            account.to_string(),
            tmp.path().to_string_lossy().to_string(),
            None,
            Some("team-drive".to_string()),
        )
        .await
        .expect("second grouped listing");
        assert_eq!(second.folders[0].uploaded_by, None, "folders stay unattributed");
        assert_eq!(second.files[0].uploaded_by.as_deref(), Some("5Teammate"));
        assert_eq!(second.files[0].uploaded_by_name.as_deref(), Some("Teammate One"));
        assert_eq!(second.files[0].uploaded_by_email.as_deref(), Some("teammate@example.com"));
        assert_eq!(browse_hits.load(Ordering::SeqCst), 1);
    }

    /// Regression for review #2: a blackholed/stalled server must NEVER delay
    /// local listings (neither `/browse` on member drives nor cold-start
    /// `/list_folders` probes on own drives).
    #[tokio::test]
    async fn local_listing_returns_immediately_when_server_hangs() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        // Accept sockets and hold them open without replying (blackholed network).
        let _blackhole = tokio::spawn(async move {
            let mut held = Vec::new();
            while let Ok((sock, _)) = listener.accept().await {
                held.push(sock);
            }
        });

        let account = "5HungServerAttributionTest";
        let state = test_state_with_server(account, &format!("http://{addr}")).await;
        sqlx::query(
            "INSERT INTO sync_paths (owner, path, type, label, timestamp, owner_ss58, wire_folder_hash)
             VALUES (?, '/tmp/hung-member', 'private', 'hung-member', 0, '5Owner', '0123456789abcdef')",
        )
        .bind(account_key(account))
        .execute(state.pool().expect("pool"))
        .await
        .expect("insert member sync_path");
        sqlx::query(
            "INSERT INTO sync_paths (owner, path, type, label, timestamp)
             VALUES (?, '/tmp/hung-own', 'private', 'hung-own', 0)",
        )
        .bind(account_key(account))
        .execute(state.pool().expect("pool"))
        .await
        .expect("insert own sync_path");

        let mut member_entries = vec![make_file_entry("a.txt", false, &hex::encode([0x11u8; 32]))];
        let mut own_entries = vec![make_file_entry("b.txt", false, &hex::encode([0x22u8; 32]))];

        let started = Instant::now();
        enrich_file_entries(&state, account, "hung-member", None, &mut member_entries).await;
        enrich_file_entries(&state, account, "hung-own", None, &mut own_entries).await;
        let elapsed = started.elapsed();

        assert!(
            elapsed < Duration::from_millis(500),
            "local listing enrichment must not block on stalled HTTP (took {elapsed:?})"
        );
    }

    /// Solo private drives must never trigger a `/browse` request.
    #[tokio::test]
    async fn solo_private_drive_skips_browse_completely() {
        let account = "5SoloAccountAttributionTest";
        let state = test_state_with_server(account, "http://127.0.0.1:1").await;
        sqlx::query(
            "INSERT INTO sync_paths (owner, path, type, label, timestamp)
             VALUES (?, '/tmp/solo', 'private', 'solo', 0)",
        )
        .bind(account_key(account))
        .execute(state.pool().expect("pool"))
        .await
        .expect("insert solo sync_path");

        state.uploader_attribution.record_owned_shared_hashes(account, HashSet::new());

        let mut entries = vec![make_file_entry("a.txt", false, &hex::encode([0x33u8; 32]))];
        enrich_file_entries(&state, account, "solo", None, &mut entries).await;
        assert_eq!(entries[0].uploaded_by, None);
    }

    /// Recursive search enrichment maps each matched file to its parent
    /// subfolder, warms root and nested folders in the background, and applies
    /// them cleanly on subsequent reads.
    #[tokio::test]
    async fn enrich_user_file_entries_handles_root_and_nested_matches() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let root_hash = [0x44u8; 32];
        let nested_hash = [0x55u8; 32];
        let root_file = serde_json::to_value(make_remote_file(root_hash, Some("5RootUser"), Some("Root User"), None)).unwrap();
        let nested_file = serde_json::to_value(make_remote_file(nested_hash, Some("5NestedUser"), Some("Nested User"), None)).unwrap();

        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut sock, _) = listener.accept().await.expect("accept");
                let mut buf = [0u8; 2048];
                let n = sock.read(&mut buf).await.expect("read");
                let req = String::from_utf8_lossy(&buf[..n]);
                let files = if req.contains("path=Projects%2FQ1") || req.contains("path=Projects/Q1") {
                    vec![nested_file.clone()]
                } else {
                    vec![root_file.clone()]
                };
                let body = serde_json::json!({
                    "Success": {
                        "folders": [],
                        "files": files,
                        "total_count": 1,
                        "has_more": false
                    }
                })
                .to_string();
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                sock.write_all(resp.as_bytes()).await.expect("write");
            }
        });

        let account = "5OwnerSearchAttributionTest";
        let state = test_state_with_server(account, &format!("http://{addr}")).await;
        sqlx::query(
            "INSERT INTO sync_paths (owner, path, type, label, timestamp)
             VALUES (?, '/tmp/team-own', 'private', 'team-own', 0)",
        )
        .bind(account_key(account))
        .execute(state.pool().expect("pool"))
        .await
        .expect("insert own sync_path");

        let own_hash = crate::sync::mnemonic::folder_hash("team-own");
        state
            .uploader_attribution
            .record_owned_shared_hashes(account, HashSet::from([own_hash.clone()]));

        let mut first_entries = vec![
            make_user_file_entry("readme.md", &hex::encode(root_hash), "team-own"),
            make_user_file_entry("Projects/Q1/spec.pdf", &hex::encode(nested_hash), "team-own"),
            make_user_file_entry("Projects/Q1/unsynced.pdf", "", "team-own"),
        ];

        enrich_user_file_entries(&state, account, "team-own", &mut first_entries).await;
        tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .expect("mock server timed out")
            .expect("server");

        for sub in ["", "Projects/Q1"] {
            wait_for_level_fresh(
                &state.uploader_attribution,
                &LevelKey {
                    label: "team-own".into(),
                    ss58: account.into(),
                    folder_hash: own_hash.clone(),
                    subfolder: sub.into(),
                },
            )
            .await;
        }

        let mut entries = vec![
            make_user_file_entry("readme.md", &hex::encode(root_hash), "team-own"),
            make_user_file_entry("Projects/Q1/spec.pdf", &hex::encode(nested_hash), "team-own"),
            make_user_file_entry("Projects/Q1/unsynced.pdf", "", "team-own"),
        ];
        enrich_user_file_entries(&state, account, "team-own", &mut entries).await;

        assert_eq!(entries[0].uploaded_by.as_deref(), Some("5RootUser"));
        assert_eq!(entries[0].uploaded_by_name.as_deref(), Some("Root User"));
        assert_eq!(entries[1].uploaded_by.as_deref(), Some("5NestedUser"));
        assert_eq!(entries[1].uploaded_by_name.as_deref(), Some("Nested User"));
        assert_eq!(entries[2].uploaded_by, None, "pending file without path_hash stays unattributed");
    }

    /// Cold-start own shared drive: when `list_owned_drive_sharing` hasn't run
    /// yet, `enrich_file_entries` schedules a background `/list_folders/{account}`
    /// probe that discovers `member_count > 0`, chains `/browse` in the
    /// background, and warms the cache for subsequent listings.
    #[tokio::test]
    async fn owned_shared_drive_probes_list_folders_on_cold_start_and_enriches() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");

        let account = "5ColdStartOwnerAttributionTest";
        let own_hash = crate::sync::mnemonic::folder_hash("team-shared");
        let file_hash = [0x66u8; 32];
        let remote_file = serde_json::to_value(make_remote_file(file_hash, Some("5Colleague"), Some("Colleague"), None)).unwrap();
        let own_hash_for_srv = own_hash.clone();

        let server = tokio::spawn(async move {
            for _ in 0..2 {
                let (mut sock, _) = listener.accept().await.expect("accept");
                let mut buf = [0u8; 2048];
                let n = sock.read(&mut buf).await.expect("read");
                let req = String::from_utf8_lossy(&buf[..n]);
                let body = if req.contains("/list_folders/") {
                    serde_json::json!({
                        "Success": {
                            "base_address": account,
                            "folders": [{
                                "folder_hash": own_hash_for_srv,
                                "label": "team-shared",
                                "file_count": 1,
                                "total_bytes": 100,
                                "created_at": 1,
                                "updated_at": 2,
                                "member_count": 2
                            }]
                        }
                    })
                    .to_string()
                } else {
                    assert!(req.contains(&format!("/browse/{account}/{own_hash_for_srv}")), "got: {req}");
                    serde_json::json!({
                        "Success": {
                            "folders": [],
                            "files": [remote_file.clone()],
                            "total_count": 1,
                            "has_more": false
                        }
                    })
                    .to_string()
                };
                let resp = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                sock.write_all(resp.as_bytes()).await.expect("write");
            }
        });

        let state = test_state_with_server(account, &format!("http://{addr}")).await;
        sqlx::query(
            "INSERT INTO sync_paths (owner, path, type, label, timestamp)
             VALUES (?, '/tmp/team-shared', 'private', 'team-shared', 0)",
        )
        .bind(account_key(account))
        .execute(state.pool().expect("pool"))
        .await
        .expect("insert own sync_path");

        let mut first = vec![make_file_entry("deck.pdf", false, &hex::encode(file_hash))];
        enrich_file_entries(&state, account, "team-shared", None, &mut first).await;

        tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .expect("mock server timed out")
            .expect("server");

        wait_for_level_fresh(
            &state.uploader_attribution,
            &LevelKey {
                label: "team-shared".into(),
                ss58: account.into(),
                folder_hash: own_hash,
                subfolder: String::new(),
            },
        )
        .await;

        let mut entries = vec![make_file_entry("deck.pdf", false, &hex::encode(file_hash))];
        enrich_file_entries(&state, account, "team-shared", None, &mut entries).await;
        assert_eq!(entries[0].uploaded_by.as_deref(), Some("5Colleague"));
        assert_eq!(entries[0].uploaded_by_name.as_deref(), Some("Colleague"));
    }

    /// Offline resilience: when the server is unreachable, local listings still
    /// succeed cleanly with `uploaded_by: None` rather than failing or blocking.
    #[tokio::test]
    async fn list_sync_folder_grouped_degrades_gracefully_when_offline() {
        let tmp = tempfile::tempdir().expect("tempdir");
        std::fs::write(tmp.path().join("offline.txt"), b"data").expect("write file");

        let account = "5OfflineMemberAttributionTest";
        let state = test_state_with_server(account, "http://127.0.0.1:1").await;
        sqlx::query(
            "INSERT INTO sync_paths (owner, path, type, label, timestamp, owner_ss58, wire_folder_hash)
             VALUES (?, ?, 'private', 'offline-team', 0, '5DriveOwner', '0123456789abcdef')",
        )
        .bind(account_key(account))
        .bind(tmp.path().to_str().unwrap())
        .execute(state.pool().expect("pool"))
        .await
        .expect("insert member sync_path");

        let mut synced = HashMap::new();
        synced.insert(
            "offline.txt".to_string(),
            SyncedFileInfo {
                path_hash: [0x77u8; 32],
                arion_cid: Arc::from("cid-offline"),
                uploaded_at: 1_700_000_000,
                updated_at: 1_700_000_000,
            },
        );
        state.sync.update_synced_paths_cache("offline-team", synced);

        let listing = crate::sync::files::list_sync_folder_grouped_inner(
            &state,
            account.to_string(),
            tmp.path().to_string_lossy().to_string(),
            None,
            Some("offline-team".to_string()),
        )
        .await
        .expect("listing must still succeed offline");

        assert_eq!(listing.files.len(), 1);
        assert_eq!(listing.files[0].name, "offline.txt");
        assert_eq!(listing.files[0].uploaded_by, None);
    }
}
