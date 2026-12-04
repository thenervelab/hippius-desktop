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
//! - **Zero `/browse` traffic for solo private drives.** Member drives are
//!   known locally from `sync_paths` (`is_member == true`). Owned shared
//!   drives are tracked via a cached account-wide set of shared folder hashes,
//!   populated for free whenever `list_owned_drive_sharing` runs and refreshed
//!   lazily (at most one `GET /list_folders/{account}` per [`OWNED_SHARING_TTL`])
//!   on cold start.
//! - **Single-flight deduplication.** Concurrent listings for the same level
//!   share one `/browse` walk via a per-level async mutex.
//! - **Offline-safe and bounded.** Short per-request ([`REQUEST_TIMEOUT`]) and
//!   per-level ([`LEVEL_FETCH_BUDGET`]) timeouts, a page cap
//!   ([`MAX_ATTRIBUTION_PAGES`]), and a short failure cooldown
//!   ([`FAILURE_TTL`]) ensure an unreachable server never fails or stalls a
//!   local listing.
//! - **Lifecycle-aligned invalidation.** Invalidated per drive on
//!   `SyncCompleted` and `SyncStopped`, and wiped on `SyncReset` and logout —
//!   matching [`crate::sync::listing_cache::RemoteListingCache`].

use std::collections::{HashMap, HashSet};
use std::future::Future;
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

/// How long one level's attribution map serves listings without re-fetching.
const ATTRIBUTION_TTL: Duration = Duration::from_secs(60);

/// How long the account-wide set of shared own folder hashes stays fresh.
const OWNED_SHARING_TTL: Duration = Duration::from_secs(60);

/// Cooldown after a failed fetch so an offline device does not stall repeated
/// listings against an unreachable server.
const FAILURE_TTL: Duration = Duration::from_secs(5);

/// Maximum cached `(drive, subfolder)` levels kept in memory at once.
const MAX_LEVELS: usize = 64;

/// Per-request HTTP timeout for optional local-listing enrichment. Shorter
/// than `AppState::api_client`'s 30s default so a blackholed network never
/// makes a local folder appear frozen.
const REQUEST_TIMEOUT: Duration = Duration::from_secs(5);

/// Total wall-clock budget for paginating a single directory level.
const LEVEL_FETCH_BUDGET: Duration = Duration::from_secs(8);

/// Maximum `/browse` pages read per directory level (`25 * 200 = 5,000` rows).
const MAX_ATTRIBUTION_PAGES: usize = 25;

/// Maximum uncached parent folders fetched during one recursive local search.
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
    /// strings and `@hippius.local` system placeholder emails are dropped).
    pub(crate) fn from_remote(entry: &RemoteFileEntry) -> Option<Self> {
        let uploaded_by = entry.uploaded_by.as_deref().filter(|s| !s.is_empty()).map(str::to_string);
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
    /// Local drive label — the unit invalidated on `SyncCompleted` / `SyncStopped`.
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
    /// Keyed by lowercase hex `path_hash` (matching `FileEntry.arion_hash`).
    by_path_hash: Arc<HashMap<String, FileUploader>>,
}

#[derive(Default)]
struct LevelSlotData {
    cached: Option<CachedLevel>,
    failed_at: Option<Instant>,
}

type LevelSlot = Arc<tokio::sync::Mutex<LevelSlotData>>;

/// Cached set of folder hashes for own drives that are shared (have members or
/// invites), scoped to a single account so account switches never bleed.
#[derive(Default)]
struct OwnedSharedData {
    account_id: Option<String>,
    fetched_at: Option<Instant>,
    failed_at: Option<Instant>,
    hashes: HashSet<String>,
}

/// Per-level uploader attribution cache plus owned-shared-drive index.
pub struct UploaderAttributionCache {
    levels: Mutex<HashMap<LevelKey, (Instant, LevelSlot)>>,
    owned_shared_data: Mutex<OwnedSharedData>,
    owned_shared_fetch: tokio::sync::Mutex<()>,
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
            owned_shared_fetch: tokio::sync::Mutex::new(()),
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

    /// Record the complete account-wide set of shared own folder hashes (e.g.
    /// from `list_owned_drive_sharing` after `http_list_owner_folders`).
    pub fn record_owned_shared_hashes(&self, account_id: &str, hashes: HashSet<String>) {
        let mut owned = self.lock_owned();
        owned.account_id = Some(account_id.to_string());
        owned.fetched_at = Some(Instant::now());
        owned.failed_at = None;
        owned.hashes = hashes;
    }

    /// Drop the cached owned-shared-drive set (called after invite/member
    /// mutations so the next listing picks up the new sharing state).
    pub fn invalidate_owned_sharing(&self) {
        let mut owned = self.lock_owned();
        owned.fetched_at = None;
        owned.failed_at = None;
        owned.hashes.clear();
    }

    /// Drop every cached level belonging to `label`. Called on `SyncCompleted`
    /// and `SyncStopped` (pause / drive removal).
    pub fn invalidate_drive(&self, label: &str) {
        self.lock_levels().retain(|key, _| key.label != label);
    }

    /// Drop every cached level and the owned-shared set. Called on `SyncReset`
    /// and logout.
    pub fn clear_all(&self) {
        self.lock_levels().clear();
        let mut owned = self.lock_owned();
        *owned = OwnedSharedData::default();
    }

    /// Check whether `folder_hash` is a shared own drive for `account_id`,
    /// fetching the account's folder list with `fetch` only when the cache is
    /// empty/stale and outside [`Self::failure_ttl`].
    async fn is_own_drive_shared<F, Fut, E>(&self, account_id: &str, folder_hash: &str, fetch: F) -> bool
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = std::result::Result<HashSet<String>, E>>,
        E: std::fmt::Display,
    {
        // Fast path: check cached set without awaiting the fetch mutex.
        if let Some(answer) = self.cached_own_drive_shared(account_id, folder_hash) {
            return answer;
        }

        let _guard = self.owned_shared_fetch.lock().await;
        // Re-check under single-flight guard in case a sibling just fetched.
        if let Some(answer) = self.cached_own_drive_shared(account_id, folder_hash) {
            return answer;
        }

        match fetch().await {
            Ok(hashes) => {
                let is_shared = hashes.contains(folder_hash);
                self.record_owned_shared_hashes(account_id, hashes);
                is_shared
            }
            Err(err) => {
                debug!(error = %err, "Owned shared-drive probe failed; skipping attribution enrichment");
                let mut owned = self.lock_owned();
                if owned.account_id.as_deref() != Some(account_id) {
                    owned.fetched_at = None;
                    owned.hashes.clear();
                }
                owned.account_id = Some(account_id.to_string());
                owned.failed_at = Some(Instant::now());
                false
            }
        }
    }

    /// Returns `Some(bool)` if the owned-shared cache already has a fresh
    /// answer (or is inside failure cooldown) for `account_id`.
    fn cached_own_drive_shared(&self, account_id: &str, folder_hash: &str) -> Option<bool> {
        let owned = self.lock_owned();
        if owned.account_id.as_deref() != Some(account_id) {
            return None;
        }
        if owned.fetched_at.is_some_and(|at| at.elapsed() < self.owned_sharing_ttl) {
            return Some(owned.hashes.contains(folder_hash));
        }
        if owned.failed_at.is_some_and(|at| at.elapsed() < self.failure_ttl) {
            return Some(false);
        }
        None
    }

    /// Non-fetching read of one cached level, if present and still fresh.
    fn get_cached_level(&self, label: &str, ss58: &str, folder_hash: &str, subfolder: &str) -> Option<Arc<HashMap<String, FileUploader>>> {
        let key = LevelKey {
            label: label.to_string(),
            ss58: ss58.to_string(),
            folder_hash: folder_hash.to_string(),
            subfolder: subfolder.to_string(),
        };
        let slot = {
            let mut map = self.lock_levels();
            let entry = map.get_mut(&key)?;
            entry.0 = Instant::now();
            Arc::clone(&entry.1)
        };
        let guard = slot.try_lock().ok()?;
        guard
            .cached
            .as_ref()
            .filter(|c| c.fetched_at.elapsed() < self.ttl)
            .map(|c| Arc::clone(&c.by_path_hash))
    }

    /// Get the attribution map for one directory level, calling `fetch` at
    /// most once per concurrent wave on cache miss.
    async fn get_or_fetch_level<F, Fut, E>(
        &self,
        label: &str,
        ss58: &str,
        folder_hash: &str,
        subfolder: &str,
        fetch: F,
    ) -> Option<Arc<HashMap<String, FileUploader>>>
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = std::result::Result<HashMap<String, FileUploader>, E>>,
        E: std::fmt::Display,
    {
        let key = LevelKey {
            label: label.to_string(),
            ss58: ss58.to_string(),
            folder_hash: folder_hash.to_string(),
            subfolder: subfolder.to_string(),
        };
        let slot = self.slot(key);
        let mut held = slot.lock().await;

        if let Some(cached) = held.cached.as_ref().filter(|c| c.fetched_at.elapsed() < self.ttl) {
            return Some(Arc::clone(&cached.by_path_hash));
        }
        if held.failed_at.is_some_and(|at| at.elapsed() < self.failure_ttl) {
            return None;
        }

        match fetch().await {
            Ok(by_path_hash) => {
                let by_path_hash = Arc::new(by_path_hash);
                held.failed_at = None;
                held.cached = Some(CachedLevel {
                    fetched_at: Instant::now(),
                    by_path_hash: Arc::clone(&by_path_hash),
                });
                Some(by_path_hash)
            }
            Err(err) => {
                debug!(label = %label, subfolder = %subfolder, error = %err, "Attribution browse fetch failed");
                held.failed_at = Some(Instant::now());
                None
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
        let slot = Arc::new(tokio::sync::Mutex::new(LevelSlotData::default()));
        slots.insert(key, (now, Arc::clone(&slot)));
        slot
    }
}

/// Normalize a subfolder path for `/browse` (`""` for root, no leading or
/// trailing slashes, NFC-normalized because macOS APFS hands back NFD names
/// while `hcfs-server` stores NFC relative paths).
pub(crate) fn normalize_subfolder(subfolder: Option<&str>) -> String {
    use unicode_normalization::UnicodeNormalization;
    subfolder.map_or_default(|s| s.trim_matches('/').nfc().collect())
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

/// Resolve the wire identity of `(account_id, label)` if — and only if — it is
/// a shared drive (either a member drive or an own drive that has been shared).
/// Returns `None` for solo private drives or if the drive/DB isn't ready.
async fn resolve_shared_drive_identity(state: &AppState, account_id: &str, label: &str) -> Option<DriveIdentity> {
    let pool = state.pool().ok()?;
    let identity = lookup_drive_identity(pool, account_id, label).await.ok().flatten()?;
    if identity.is_member {
        return Some(identity);
    }

    let is_shared = state
        .uploader_attribution
        .is_own_drive_shared(account_id, &identity.wire_folder_hash, || async {
            let server_url = get_server_url(pool, account_id).await?;
            let base = crate::sync::region::resolve_base_url(&server_url);
            let token = get_api_token(pool, account_id)
                .await?
                .ok_or_else(|| AppError::Auth("No authentication token".into()))?;
            let folders = tokio::time::timeout(
                REQUEST_TIMEOUT,
                crate::shared_drives::commands::http_list_owner_folders(&state.api_client, base, &token, account_id),
            )
            .await
            .map_err(|_| AppError::Hcfs("list-folders timed out".into()))??;
            Ok::<HashSet<String>, AppError>(folders.into_iter().filter(|f| f.member_count > 0).map(|f| f.folder_hash).collect())
        })
        .await;

    is_shared.then_some(identity)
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

/// Resolve `(base_url, bearer_token)` for HCFS HTTP calls once per operation.
async fn resolve_hcfs_http_target(state: &AppState, account_id: &str) -> Result<(String, String)> {
    let pool = state.pool()?;
    let server_url = get_server_url(pool, account_id).await?;
    let base = crate::sync::region::resolve_base_url(&server_url).to_string();
    let token = get_api_token(pool, account_id)
        .await?
        .ok_or_else(|| AppError::Auth("No authentication token".into()))?;
    Ok((base, token))
}

/// Fetch (or read from cache) one directory level's attribution map for an
/// already-resolved shared `DriveIdentity`.
async fn level_attribution_map(
    state: &AppState,
    account_id: &str,
    label: &str,
    identity: &DriveIdentity,
    subfolder: &str,
) -> Option<Arc<HashMap<String, FileUploader>>> {
    state
        .uploader_attribution
        .get_or_fetch_level(label, &identity.wire_ss58, &identity.wire_folder_hash, subfolder, || async {
            let (base, token) = resolve_hcfs_http_target(state, account_id).await?;
            fetch_level_attribution_http(
                &state.api_client,
                &base,
                &token,
                &identity.wire_ss58,
                &identity.wire_folder_hash,
                subfolder,
            )
            .await
        })
        .await
}

/// Same as [`level_attribution_map`], reusing a pre-resolved `(base_url, token)`
/// pair so a multi-folder fan-out resolves credentials only once.
async fn level_attribution_map_with_target(
    state: &AppState,
    base_url: &str,
    token: &str,
    label: &str,
    identity: &DriveIdentity,
    subfolder: &str,
) -> Option<Arc<HashMap<String, FileUploader>>> {
    state
        .uploader_attribution
        .get_or_fetch_level(label, &identity.wire_ss58, &identity.wire_folder_hash, subfolder, || async {
            fetch_level_attribution_http(
                &state.api_client,
                base_url,
                token,
                &identity.wire_ss58,
                &identity.wire_folder_hash,
                subfolder,
            )
            .await
        })
        .await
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

/// Enrich a single directory level's [`FileEntry`] slice with server-side
/// uploader attribution when `(account_id, label)` is a shared drive.
///
/// No-ops immediately if there are no synced non-folder entries, if the drive
/// is a solo private drive, or if the server cannot be reached.
pub(crate) async fn enrich_file_entries(state: &AppState, account_id: &str, label: &str, subfolder: Option<&str>, entries: &mut [FileEntry]) {
    if !entries.iter().any(|e| !e.is_folder && !e.arion_hash.is_empty()) {
        return;
    }
    let Some(identity) = resolve_shared_drive_identity(state, account_id, label).await else {
        return;
    };
    let normalized = normalize_subfolder(subfolder);
    if let Some(map) = level_attribution_map(state, account_id, label, &identity, &normalized).await {
        apply_to_file_entries(entries, &map);
    }
}

/// Enrich recursive-search [`UserFileEntry`] results for one drive by looking
/// up each matched file's parent subfolder (reading cached levels for free and
/// fetching at most [`MAX_SEARCH_ENRICH_FOLDERS`] uncached folders in parallel).
pub(crate) async fn enrich_user_file_entries(state: &AppState, account_id: &str, label: &str, entries: &mut [UserFileEntry]) {
    if !entries.iter().any(|e| !e.is_folder && !e.arion_hash.is_empty()) {
        return;
    }
    let Some(identity) = resolve_shared_drive_identity(state, account_id, label).await else {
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

    let mut maps: HashMap<String, Arc<HashMap<String, FileUploader>>> = HashMap::new();
    let mut to_fetch: Vec<String> = Vec::new();
    for parent in distinct_parents {
        if let Some(cached) = state
            .uploader_attribution
            .get_cached_level(label, &identity.wire_ss58, &identity.wire_folder_hash, &parent)
        {
            maps.insert(parent, cached);
        } else if to_fetch.len() < MAX_SEARCH_ENRICH_FOLDERS {
            to_fetch.push(parent);
        }
    }

    if !to_fetch.is_empty()
        && let Ok((base_url, token)) = resolve_hcfs_http_target(state, account_id).await
    {
        let fetched = futures_util::future::join_all(to_fetch.into_iter().map(|parent| {
            let identity = identity.clone();
            let base_url = &base_url;
            let token = &token;
            async move {
                let map = level_attribution_map_with_target(state, base_url, token, label, &identity, &parent).await;
                (parent, map)
            }
        }))
        .await;
        for (parent, map) in fetched {
            if let Some(m) = map {
                maps.insert(parent, m);
            }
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
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::auth::account_key::account_key;
    use hcfs_client::engine::types::SyncedFileInfo;
    use sqlx::sqlite::SqlitePoolOptions;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    fn make_remote_file(path_hash: [u8; 32], uploaded_by: Option<&str>, name: Option<&str>, email: Option<&str>) -> RemoteFileEntry {
        RemoteFileEntry {
            path_hash,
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

    #[tokio::test]
    async fn level_cache_dedupes_concurrent_fetches_and_respects_invalidation() {
        let cache = Arc::new(UploaderAttributionCache::with_limits(
            Duration::from_secs(30),
            Duration::from_secs(30),
            Duration::from_secs(5),
            4,
        ));
        let calls = Arc::new(AtomicUsize::new(0));
        let gate = Arc::new(tokio::sync::Notify::new());

        let c1 = Arc::clone(&cache);
        let calls1 = Arc::clone(&calls);
        let g1 = Arc::clone(&gate);
        let t1 = tokio::spawn(async move {
            c1.get_or_fetch_level("team", "5Owner", "abcdef0123456789", "", || async {
                calls1.fetch_add(1, Ordering::SeqCst);
                g1.notified().await;
                Ok::<_, &str>(HashMap::from([(
                    "aa".to_string(),
                    FileUploader {
                        uploaded_by: Some("5Alice".into()),
                        uploaded_by_name: Some("Alice".into()),
                        uploaded_by_email: None,
                    },
                )]))
            })
            .await
        });

        // Let t1 enter the fetch and hold the per-level slot lock.
        tokio::task::yield_now().await;

        let c2 = Arc::clone(&cache);
        let calls2 = Arc::clone(&calls);
        let t2 = tokio::spawn(async move {
            c2.get_or_fetch_level("team", "5Owner", "abcdef0123456789", "", || async {
                calls2.fetch_add(1, Ordering::SeqCst);
                Ok::<_, &str>(HashMap::new())
            })
            .await
        });

        tokio::task::yield_now().await;
        gate.notify_one();

        let r1 = t1.await.unwrap().expect("t1 result");
        let r2 = t2.await.unwrap().expect("t2 result");
        assert_eq!(calls.load(Ordering::SeqCst), 1, "concurrent callers share one fetch");
        assert_eq!(r1.get("aa").and_then(|u| u.uploaded_by.as_deref()), Some("5Alice"));
        assert_eq!(r2.get("aa").and_then(|u| u.uploaded_by.as_deref()), Some("5Alice"));

        // Invalidating the drive forces a fresh fetch on the next lookup.
        cache.invalidate_drive("team");
        let r3 = cache
            .get_or_fetch_level("team", "5Owner", "abcdef0123456789", "", || async {
                calls.fetch_add(1, Ordering::SeqCst);
                Ok::<_, &str>(HashMap::from([(
                    "aa".to_string(),
                    FileUploader {
                        uploaded_by: Some("5Bob".into()),
                        uploaded_by_name: Some("Bob".into()),
                        uploaded_by_email: None,
                    },
                )]))
            })
            .await
            .expect("r3 result");
        assert_eq!(calls.load(Ordering::SeqCst), 2);
        assert_eq!(r3.get("aa").and_then(|u| u.uploaded_by.as_deref()), Some("5Bob"));
    }

    #[tokio::test]
    async fn level_cache_cooldown_suppresses_immediate_retry_after_failure() {
        let cache = UploaderAttributionCache::with_limits(Duration::from_secs(30), Duration::from_secs(30), Duration::from_secs(5), 4);
        let calls = AtomicUsize::new(0);

        let first = cache
            .get_or_fetch_level("team", "5Owner", "abcdef0123456789", "", || async {
                calls.fetch_add(1, Ordering::SeqCst);
                Err::<HashMap<String, FileUploader>, _>("offline")
            })
            .await;
        assert!(first.is_none());

        let second = cache
            .get_or_fetch_level("team", "5Owner", "abcdef0123456789", "", || async {
                calls.fetch_add(1, Ordering::SeqCst);
                Ok::<_, &str>(HashMap::new())
            })
            .await;
        assert!(second.is_none());
        assert_eq!(calls.load(Ordering::SeqCst), 1, "failure cooldown skips second fetch");
    }

    #[tokio::test]
    async fn owned_shared_cache_isolates_accounts_and_skips_fetch_when_recorded() {
        let cache = UploaderAttributionCache::default();
        let calls = AtomicUsize::new(0);

        cache.record_owned_shared_hashes("5AccountA", HashSet::from(["hash_shared".to_string()]));
        assert!(
            cache
                .is_own_drive_shared("5AccountA", "hash_shared", || async {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Ok::<_, &str>(HashSet::new())
                })
                .await
        );
        assert!(
            !cache
                .is_own_drive_shared("5AccountA", "hash_solo", || async {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Ok::<_, &str>(HashSet::new())
                })
                .await
        );
        assert_eq!(calls.load(Ordering::SeqCst), 0, "recorded set answers without fetching");

        // Different account cannot inherit AccountA's shared set even if its own
        // probe fails (stale fetched_at/hashes must be cleared on account switch).
        assert!(
            !cache
                .is_own_drive_shared("5AccountB", "hash_shared", || async {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Err::<HashSet<String>, _>("offline")
                })
                .await
        );
        assert!(
            !cache
                .is_own_drive_shared("5AccountB", "hash_shared", || async {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Ok::<_, &str>(HashSet::new())
                })
                .await,
            "second call during cooldown must not leak AccountA's hashes to AccountB"
        );
        assert_eq!(calls.load(Ordering::SeqCst), 1, "failure cooldown skips second fetch");

        // Different account succeeds cleanly once fetched.
        assert!(
            !cache
                .is_own_drive_shared("5AccountC", "hash_shared", || async {
                    calls.fetch_add(1, Ordering::SeqCst);
                    Ok::<_, &str>(HashSet::new())
                })
                .await
        );
        assert_eq!(calls.load(Ordering::SeqCst), 2, "different account fetches its own set");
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

    /// End-to-end test: a locally synced MEMBER shared drive enriches synced
    /// files in `list_sync_folder_grouped_inner` via `/browse`, leaves folders
    /// unattributed, and serves the second listing from cache with zero extra
    /// HTTP requests.
    #[tokio::test]
    async fn list_sync_folder_grouped_enriches_synced_member_drive_and_caches() {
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

        let first = crate::sync::files::list_sync_folder_grouped_inner(
            &state,
            account.to_string(),
            tmp.path().to_string_lossy().to_string(),
            None,
            Some("team-drive".to_string()),
        )
        .await
        .expect("first grouped listing");

        tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .expect("mock server timed out")
            .expect("server");

        assert_eq!(first.folders.len(), 1);
        assert_eq!(first.folders[0].uploaded_by, None, "folders stay unattributed");
        assert_eq!(first.files.len(), 1);
        assert_eq!(first.files[0].uploaded_by.as_deref(), Some("5Teammate"));
        assert_eq!(first.files[0].uploaded_by_name.as_deref(), Some("Teammate One"));
        assert_eq!(first.files[0].uploaded_by_email.as_deref(), Some("teammate@example.com"));
        assert_eq!(browse_hits.load(Ordering::SeqCst), 1);

        // Second call hits the cache (server task has already exited, so any
        // network attempt would fail — yet attribution is still returned).
        let second = crate::sync::files::list_sync_folder_grouped_inner(
            &state,
            account.to_string(),
            tmp.path().to_string_lossy().to_string(),
            None,
            Some("team-drive".to_string()),
        )
        .await
        .expect("second grouped listing");
        assert_eq!(second.files[0].uploaded_by.as_deref(), Some("5Teammate"));
        assert_eq!(browse_hits.load(Ordering::SeqCst), 1);
    }

    /// Solo private drives must never trigger a `/browse` request.
    #[tokio::test]
    async fn solo_private_drive_skips_browse_completely() {
        let account = "5SoloAccountAttributionTest";
        // Point at an unreachable port; if any HTTP request were attempted the
        // test still wouldn't stall, and we also pre-populate empty shared set
        // to prove zero network traffic for solo drives.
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
    /// subfolder and enriches files across root and nested folders.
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
        state.uploader_attribution.record_owned_shared_hashes(account, HashSet::from([own_hash]));

        let mut entries = vec![
            make_user_file_entry("readme.md", &hex::encode(root_hash), "team-own"),
            make_user_file_entry("Projects/Q1/spec.pdf", &hex::encode(nested_hash), "team-own"),
            make_user_file_entry("Projects/Q1/unsynced.pdf", "", "team-own"),
        ];

        enrich_user_file_entries(&state, account, "team-own", &mut entries).await;
        tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .expect("mock server timed out")
            .expect("server");

        assert_eq!(entries[0].uploaded_by.as_deref(), Some("5RootUser"));
        assert_eq!(entries[0].uploaded_by_name.as_deref(), Some("Root User"));
        assert_eq!(entries[1].uploaded_by.as_deref(), Some("5NestedUser"));
        assert_eq!(entries[1].uploaded_by_name.as_deref(), Some("Nested User"));
        assert_eq!(entries[2].uploaded_by, None, "pending file without path_hash stays unattributed");
    }

    /// Cold-start own shared drive: when `list_owned_drive_sharing` hasn't run
    /// yet, `enrich_file_entries` probes `/list_folders/{account}` once, sees
    /// `member_count > 0`, and enriches via `/browse`.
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

        let mut entries = vec![make_file_entry("deck.pdf", false, &hex::encode(file_hash))];
        enrich_file_entries(&state, account, "team-shared", None, &mut entries).await;
        tokio::time::timeout(Duration::from_secs(5), server)
            .await
            .expect("mock server timed out")
            .expect("server");

        assert_eq!(entries[0].uploaded_by.as_deref(), Some("5Colleague"));
        assert_eq!(entries[0].uploaded_by_name.as_deref(), Some("Colleague"));
    }

    /// Offline resilience: when the server is unreachable, local listings still
    /// succeed cleanly with `uploaded_by: None` rather than failing.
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
