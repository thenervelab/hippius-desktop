//! Folder listing: flat (`list_sync_folder`) and grouped/overlay
//! (`list_sync_folder_grouped`). Owns `FileEntry` and the Finder name ordering.

use super::dir_stats::dir_stats_recursive;
use super::pathops::{ensure_within, is_engine_hidden_name, is_internal_hidden_name, rel_has_engine_hidden_component};
use super::refused_rows::RefusedRows;
use super::resolve::require_registered_sync_path;
use super::synced_state::{shared_sync_state_for_label, synced_paths_and_excludes_for_label};
use crate::auth::account_key::account_key;
use crate::error::Result;
use hcfs_client::engine::runner::SyncRunner;
use hcfs_client::engine::types::SyncedFileInfo;
use hcfs_client::sync::SyncState;
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Arc;
use tracing::warn;

/// What a listing reads about its drive before walking the folder. Loaded
/// once per listing, so the grouped listing's server overlay reuses what the
/// disk walk read.
struct DriveView {
    /// The drive's synced map; `None` when the drive is not available.
    synced: Option<Arc<HashMap<String, SyncedFileInfo>>>,
    /// The drive's exclude patterns.
    excludes: Vec<String>,
    /// The drive's saved refusals.
    refused: RefusedRows,
}

impl DriveView {
    /// Loads the synced map and exclude patterns in a single drives-map
    /// lock and a single per-drive lock (two acquisitions serialized
    /// listings behind any in-flight sync holding the outer lock), then
    /// the saved refusals.
    async fn load(state: &crate::app_state::AppState, label: Option<&str>) -> Self {
        let (synced, excludes) = match label {
            Some(l) => synced_paths_and_excludes_for_label(&state.sync, l).await,
            None => (None, Vec::new()),
        };
        let refused = RefusedRows::load(state, label).await;
        Self { synced, excludes, refused }
    }
}

#[derive(Serialize)]
pub struct FileEntry {
    pub name: String,
    pub is_folder: bool,
    pub size: u64,
    pub modified: Option<u64>,
    /// Sync status: "synced", "pending", "excluded", "hidden", "unknown", or
    /// "failed" (the drive has a saved refusal for the file; the reason is
    /// that row's, read by the FE through `get_drive_failures`)
    pub sync_status: String,
    /// Hex-encoded path_hash from the synced state (empty if not synced yet).
    /// File id, not the content hash — that is [`Self::arion_cid`].
    pub arion_hash: String,
    /// Arion BLAKE3 content hash from the storage backend (empty if not available)
    pub arion_cid: String,
    /// For folders: total number of files (not directories) recursively inside.
    /// For files: 0.
    pub file_count: u64,
    /// Server-side timestamp: when the file was first uploaded (Unix seconds).
    /// 0 when not available (file not yet synced).
    pub uploaded_at: i64,
    /// Server-side timestamp: when the file was last updated (Unix seconds).
    /// 0 when not available (file not yet synced).
    pub updated_at: i64,
    /// SS58 of whoever uploaded this revision, when the server attributes it.
    ///
    /// `None` covers three different things and the UI must treat them alike
    /// -- say nothing: a folder (never attributed), a file the server has no
    /// attribution for (rows predating it, admin-bearer writes), and a local
    /// disk entry that has not been uploaded from here yet. It is worth
    /// showing only on a SHARED drive, where "who put this here" has more
    /// than one possible answer.
    pub uploaded_by: Option<String>,
    /// Display name beside `uploaded_by` (hcfs #455). Absent when unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uploaded_by_name: Option<String>,
    /// The uploader's email (hcfs #455), only ever sent on the authenticated
    /// listings a drive's owner and members read. Absent when unknown; the
    /// FE shows it in the account tooltip, never as the identity key.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uploaded_by_email: Option<String>,
    /// Whether the signed-in account starred this entry, as `/browse` says.
    /// `None` is "unknown", never "not starred": a local disk entry, and a
    /// server that could not look the stars up, both leave it absent.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub favorite: Option<bool>,
}

/// List contents of sync folder.
///
/// Thin wrapper around [`list_sync_folder_inner`] that unwraps `state` —
/// callers inside Rust (notably [`list_sync_folder_grouped`]) should hit the
/// inner helper directly to avoid going through the Tauri command plumbing.
#[tauri::command]
pub async fn list_sync_folder(
    state: tauri::State<'_, crate::app_state::AppState>,
    sync_path: String,
    subfolder: Option<String>,
    label: Option<String>,
) -> Result<Vec<FileEntry>> {
    // `ensure_within` only keeps `subfolder` below `sync_path`; the base itself
    // comes from the webview, so it must be one of this account's drive roots
    // or the command lists any directory on the machine (as `export_file` was
    // closed against).
    let account_id = state.current_account_id()?;
    require_registered_sync_path(state.pool()?, &account_key(&account_id), &sync_path).await?;
    list_sync_folder_for_account(&state, Some(&account_id), sync_path, subfolder, label).await
}

/// Inner listing used by `list_sync_folder` and `get_user_files`. Enriches
/// synced non-folder entries with server-side uploader attribution when the
/// drive is shared (no-op for solo drives and offline sessions).
pub(super) async fn list_sync_folder_for_account(
    state: &crate::app_state::AppState,
    account_id: Option<&str>,
    sync_path: String,
    subfolder: Option<String>,
    label: Option<String>,
) -> Result<Vec<FileEntry>> {
    let view = DriveView::load(state, label.as_deref()).await;
    let mut entries = list_sync_folder_inner_with(state, sync_path, subfolder.clone(), label.clone(), &view).await?;
    if let (Some(acct), Some(l)) = (account_id, label.as_deref()) {
        crate::sync::attribution::enrich_file_entries(state, acct, l, subfolder.as_deref(), &mut entries).await;
    }
    Ok(entries)
}

fn disk_row_status<'a>(
    is_hidden_file: bool,
    is_excluded: bool,
    is_folder: bool,
    synced_set: Option<&'a HashMap<String, SyncedFileInfo>>,
    relative_path: &str,
) -> (&'static str, Option<&'a SyncedFileInfo>) {
    if is_hidden_file {
        return ("hidden", None);
    }
    if is_excluded {
        return ("excluded", None);
    }
    if is_folder {
        return ("synced", None);
    }
    match synced_set {
        Some(map) => match map.get(relative_path) {
            Some(i) => ("synced", Some(i)),
            None => ("pending", None),
        },
        None => ("unknown", None),
    }
}

/// Whether a file on disk may be a leftover hcfs's post-sync sweep owns,
/// which the listing hides until that sweep removes it.
///
/// Mirrors the sweep (`cleanup_failed_downloads_recursive` in hcfs
/// `engine/manager.rs`), which considers two shapes, each only when
/// untracked:
///
/// - a root-level `downloaded_<64 hex file id>`. hcfs no longer writes that
///   name; an older client saved a download it could not place there. Only
///   the root, and only a full file id: anywhere else, or `downloaded_2024`,
///   the file is a user's. The sweep also keeps one whose id its state
///   knows (`knows_downloaded_as`), the verified copy of a real file; this
///   predicate cannot see that, so the caller asks [`DriveStateLookup`]
///   before hiding one.
/// - a 0-byte `file_<hex>` stub, at any depth.
///
/// The sweep's "tracked" reads hcfs's whole state; this reads the synced
/// map, so a path it records is tracked here.
///
/// Hides, never deletes. The listing used to delete both on sight, which
/// lost a user's tracked empty `file_<hex>` file. With no synced map
/// (paused, logged out, cold) nothing is known to be tracked, so every
/// candidate is hidden and the sweep, which reads the real state, decides.
fn is_untracked_engine_artifact(
    name: &str,
    relative_path: &str,
    at_root: bool,
    len: u64,
    synced_set: Option<&HashMap<String, SyncedFileInfo>>,
) -> bool {
    let is_candidate = (at_root && hcfs_client::engine::classify::is_failed_download_artifact(name).is_some())
        || (len == 0 && hcfs_client::engine::classify::is_encrypted_name_stub(name).is_some());
    is_candidate && !synced_set.is_some_and(|synced| synced.contains_key(relative_path))
}

/// The drive's hcfs state for one listing, read only when first needed, so
/// a listing that never asks pays nothing. Asked by a root
/// `downloaded_<id>` file ([`Self::knows_downloaded_as`]) and by a saved
/// refusal whose file is missing from disk
/// ([`RefusedRows::forget_vanished`]).
///
/// When the state cannot be read (drive not loaded, or a cycle holds it)
/// every answer is "unknown", which both callers treat conservatively.
struct DriveStateLookup<'a> {
    /// The runner the drive's state is read through.
    sync: &'a SyncRunner,
    /// The drive; `None` lists a folder outside any drive.
    label: Option<&'a str>,
    /// The listing's synced map.
    synced: Option<&'a HashMap<String, SyncedFileInfo>>,
    /// The drive's state, read when first needed.
    state: StateRead,
}

/// Whether [`DriveStateLookup`] has read the drive's state yet.
enum StateRead {
    /// Not needed so far.
    NotRead,
    /// Read once; `None` when the drive's state could not be read.
    Read(Option<Arc<SyncState>>),
}

impl DriveStateLookup<'_> {
    /// The drive's state, read on the first call; `None` when unreadable.
    async fn state(&mut self) -> Option<&SyncState> {
        if matches!(self.state, StateRead::NotRead) {
            let loaded = match self.label {
                Some(label) => shared_sync_state_for_label(self.sync, label).await,
                None => None,
            };
            self.state = StateRead::Read(loaded);
        }
        match &self.state {
            StateRead::Read(Some(state)) => Some(state),
            StateRead::Read(None) | StateRead::NotRead => None,
        }
    }

    /// hcfs's `knows_downloaded_as`: whether the drive's state knows the
    /// file id a root `downloaded_<id>` names, which makes the file the
    /// verified copy of a real file rather than a leftover. The synced map
    /// is consulted first: each of its rows is in the state's synced tree,
    /// so a hit there needs no state read. Unknown reads as `false`, so the
    /// file stays hidden.
    async fn knows_downloaded_as(&mut self, hex_id: &str) -> bool {
        let mut id = [0u8; 32];
        if hex::decode_to_slice(hex_id, &mut id).is_err() {
            return false;
        }
        if self.synced.is_some_and(|synced| synced.values().any(|info| info.path_hash == id)) {
            return true;
        }
        self.state().await.is_some_and(|state| state_knows_file_id(state, &id))
    }
}

/// hcfs's `TrackedFiles::knows`: the id is in any of the state's three
/// trees.
fn state_knows_file_id(state: &SyncState, id: &[u8; 32]) -> bool {
    let id = hcfs_shared::path_hash::PathHash::from_bytes(*id);
    state.local.files.contains_key(&id) || state.remote.files.contains_key(&id) || state.synced.files.contains_key(&id)
}

async fn list_sync_folder_inner_with(
    state: &crate::app_state::AppState,
    sync_path: String,
    subfolder: Option<String>,
    label: Option<String>,
    view: &DriveView,
) -> Result<Vec<FileEntry>> {
    let base = PathBuf::from(&sync_path);
    let target = match subfolder {
        Some(ref sub) => base.join(sub),
        None => base.clone(),
    };

    // Return empty list if directory doesn't exist yet (e.g. sync still initializing after login)
    if !tokio::fs::try_exists(&target).await.unwrap_or(false) {
        return Ok(Vec::new());
    }

    // Validate subfolder stays within sync_path. Canonicalize is
    // blocking — hop off the runtime so a nested listing cannot stall
    // other IPC.
    if subfolder.is_some() {
        let parent = base.clone();
        let child = target.clone();
        tokio::task::spawn_blocking(move || ensure_within(&parent, &child))
            .await
            .map_err(|e| crate::error::AppError::Other(format!("ensure_within task panicked: {e}")))??;
    }

    let synced_set = view.synced.as_deref();
    let excluded_patterns = &view.excludes;
    let exclude_rules = super::exclude_match::rules_from_patterns(excluded_patterns);

    let mut drive_state = DriveStateLookup {
        sync: &state.sync,
        label: label.as_deref(),
        synced: synced_set,
        state: StateRead::NotRead,
    };

    let mut entries = Vec::new();
    // Every name the level holds, listed or not, for the refusal sweep below.
    let mut on_disk: HashSet<String> = HashSet::new();
    // A read_dir failure is an I/O fault → Io (#[from]).
    let mut dir = tokio::fs::read_dir(&target).await?;

    while let Some(entry) = dir.next_entry().await? {
        let os_name = entry.file_name();
        // `.hippius` and `.hippius-incoming-*` are engine-owned and stay
        // off Drive. Other UTF-8 dotfiles (`.env.qa`) are listed as
        // `hidden` so they are not a silent omit (H-063). Hidden
        // directories stay omitted so `.git` does not appear as a folder.
        if is_internal_hidden_name(&os_name) {
            continue;
        }
        let name = os_name.to_string_lossy().to_string();
        on_disk.insert(name.clone());

        let meta = entry.metadata().await?;
        let is_folder = meta.is_dir();
        let is_hidden_file = is_engine_hidden_name(&os_name);
        if is_hidden_file && is_folder {
            continue;
        }

        // Build relative path matching hcfs-client convention:
        // BLAKE3 is computed over relative_path.to_string_lossy()
        let relative_path = match subfolder {
            Some(ref sub) => format!("{sub}/{name}"),
            None => name.clone(),
        };

        let at_root = subfolder.as_deref().is_none_or(str::is_empty);
        let mut legacy_copy = false;
        if !is_folder && is_untracked_engine_artifact(&name, &relative_path, at_root, meta.len(), synced_set) {
            match hcfs_client::engine::classify::is_failed_download_artifact(&name).filter(|_| at_root) {
                Some(hex_id) if drive_state.knows_downloaded_as(hex_id).await => legacy_copy = true,
                _ => continue,
            }
        }

        // Folders don't have server-side entries — their children do.
        // Match engine globs (`*.bin` → foo.bin and dir/foo.bin), not exact
        // path equality — that left glob-excluded files Pending on Drive.
        let is_excluded = super::exclude_match::path_is_excluded(&exclude_rules, &relative_path, is_folder);
        let (mut sync_status, info) = disk_row_status(is_hidden_file, is_excluded, is_folder, synced_set, &relative_path);
        // hcfs keeps a legacy copy out of every plan while it is on disk, so
        // "pending" would promise an upload that never comes: no badge.
        if legacy_copy && sync_status == "pending" {
            sync_status = "unknown";
        }
        if !is_folder {
            sync_status = view.refused.status_for(&relative_path, sync_status);
        }

        // Folder row numbers are billed: dir_stats omits excluded children
        // (H-110) even though H-045 keeps those files as visible rows.
        // `is_counted_for_label_stats` also omits them, so File No and the
        // folder row stay one number. `base`, not `target`: the patterns
        // are drive-relative.
        //
        // An excluded folder gets no walk at all (H-045 drops that row).
        // Walking `node_modules/` for a number nothing bills is wasted.
        let (size, file_count) = if !is_folder {
            (meta.len(), 0)
        } else if is_excluded {
            (0, 0)
        } else {
            let excludes = super::dir_stats::DirStatsExcludes {
                root: &base,
                patterns: excluded_patterns,
            };
            dir_stats_recursive(&target.join(&name), Some(&excludes)).await
        };

        entries.push(FileEntry {
            name,
            is_folder,
            size,
            modified: meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_secs()),
            sync_status: sync_status.to_string(),
            arion_hash: info.map_or_else(String::new, hcfs_client::engine::types::SyncedFileInfo::path_hash_hex),
            arion_cid: info.map_or_else(String::new, |i| i.arion_cid.to_string()),
            file_count,
            uploaded_at: info.map_or(0, |i| i.uploaded_at),
            updated_at: info.map_or(0, |i| i.updated_at),
            uploaded_by: None,
            uploaded_by_name: None,
            uploaded_by_email: None,
            favorite: None,
        });
    }

    forget_vanished_refusals(view, &level_prefix(subfolder.as_deref()), &on_disk, &mut drive_state).await;
    Ok(entries)
}

/// The drive-relative prefix of a listing level: `""` at the root, else the
/// subfolder with one trailing `/`, so `starts_with` cannot match a sibling
/// that shares the name's prefix (`docs` vs `docs2/x`).
fn level_prefix(subfolder: Option<&str>) -> String {
    match subfolder {
        Some("") | None => String::new(),
        Some(sub) => format!("{}/", sub.trim_end_matches('/')),
    }
}

/// Drops this level's saved refusals whose file left both disk and server:
/// such a file can never clear by syncing. Run by the listing pass because
/// it already holds the level's names (`on_disk`); the drive's state is read
/// only when such a row exists.
async fn forget_vanished_refusals(view: &DriveView, prefix: &str, on_disk: &HashSet<String>, drive_state: &mut DriveStateLookup<'_>) {
    let missing = view.refused.missing_at_level(prefix, on_disk);
    if missing.is_empty() {
        return;
    }
    let state = drive_state.state().await;
    view.refused.forget_vanished(missing, view.synced.as_deref(), state).await;
}

/// Response for [`list_sync_folder_grouped`].
///
/// The frontend renders `folders` and `files` as two separate sections at the
/// current navigation level. `pending_backfill` gates an informational banner
/// that tells the user the server-side rel-path index is still being populated
/// — until it clears, nested directories a device hasn't downloaded yet won't
/// appear server-side-only (they only show once their on-disk copy arrives).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupedListing {
    pub folders: Vec<FileEntry>,
    pub files: Vec<FileEntry>,
    /// `true` iff `sync_paths.relative_paths_backfilled_at` is NULL for this
    /// drive. Signals to the FE that the grouped view may omit subfolders
    /// that only exist server-side on another device.
    pub pending_backfill: bool,
}

/// Render one level of the sync-folder hierarchy, overlaying on-disk entries
/// with server-registered rel-paths from `synced_paths_for_label`.
///
/// Fixes the "subfolder shows as empty / console is flat" bug: `list_sync_folder`
/// reads only from disk, so on a device that hasn't downloaded the subfolder
/// yet the tree appears empty even when the server side has every file. This
/// command treats the union of (on-disk children + server rel-paths that start
/// with `subfolder + "/"`) as authoritative and groups by the first path
/// component. The "console shows flat" symptom falls out because callers now
/// receive the group structure directly instead of flattening `get_user_files`.
///
/// `pending_backfill` is read from `sync_paths.relative_paths_backfilled_at` —
/// NULL = the one-shot backfill hasn't yet posted rel-paths for legacy rows to
/// the server, so server-only entries won't yet appear. Once set, the FE can
/// hide the "still indexing" banner.
#[tauri::command]
pub async fn list_sync_folder_grouped(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: String,
    sync_path: String,
    subfolder: Option<String>,
    label: Option<String>,
) -> Result<GroupedListing> {
    let account_id = state.require_session_account(&account_id)?;
    // Same gate as `list_sync_folder`: a drive root of this account, never an
    // arbitrary directory (each folder row also starts a recursive walk).
    require_registered_sync_path(state.pool()?, &account_key(&account_id), &sync_path).await?;
    list_sync_folder_grouped_inner(&state, account_id, sync_path, subfolder, label).await
}

/// Compare two file/folder names using macOS Finder ordering rules, which
/// match `NSString.localizedStandardCompare`:
///   1. Case-insensitive
///   2. Natural number ordering ("9" < "10", "2025" < "2026")
///   3. Primary category order: punctuation/symbols < digits < letters
///
/// This keeps `_backup` before `2025_rennsport` before `InstantUpload`,
/// matching what the user sees in Finder when sorted by name.
///
/// Implementation: normalize each name so that every non-alphanumeric char
/// becomes `'\x01'` (which sorts before all digits and letters), and
/// lowercase all letters, then compare the resulting strings with natural
/// number ordering (digit runs compared numerically, not lexicographically).
fn macos_name_cmp(a: &str, b: &str) -> std::cmp::Ordering {
    fn normalize_char(c: char) -> char {
        if c.is_ascii_digit() {
            c
        } else if let Some(lower) = c.to_lowercase().next() {
            if lower.is_alphabetic() { lower } else { '\x01' }
        } else {
            '\x01'
        }
    }

    // Walk both normalized strings simultaneously, comparing digit runs
    // numerically and all other characters by value.
    let mut ai = a.chars().map(normalize_char).peekable();
    let mut bi = b.chars().map(normalize_char).peekable();

    loop {
        match (ai.peek().copied(), bi.peek().copied()) {
            (None, None) => return std::cmp::Ordering::Equal,
            (None, Some(_)) => return std::cmp::Ordering::Less,
            (Some(_), None) => return std::cmp::Ordering::Greater,
            (Some(ac), Some(bc)) => {
                if ac.is_ascii_digit() && bc.is_ascii_digit() {
                    // Natural-sort the two digit runs by numeric value, comparing
                    // them as digit *sequences* rather than parsing into an
                    // integer: a 20+ digit run is a legal filename that overflows
                    // any fixed-width integer. The earlier u64 parse saturated
                    // every over-long run to the same u64::MAX, so two *distinct*
                    // huge runs compared Equal — a non-total order, which
                    // `slice::sort_by` documents as "May panic if `compare` does
                    // not implement a total order" (std slice sort_by). Sequence
                    // comparison stays a genuine total order with no overflow.
                    //
                    // Skip leading zeros first so "007" == "7" (numeric
                    // equality); then the run with more significant digits is the
                    // larger number, and for equal lengths the first differing
                    // digit decides.
                    while ai.peek() == Some(&'0') {
                        ai.next();
                    }
                    while bi.peek() == Some(&'0') {
                        bi.next();
                    }
                    let mut run_order = std::cmp::Ordering::Equal;
                    loop {
                        let ad = ai.peek().copied().filter(char::is_ascii_digit);
                        let bd = bi.peek().copied().filter(char::is_ascii_digit);
                        match (ad, bd) {
                            (Some(da), Some(db)) => {
                                ai.next();
                                bi.next();
                                // First differing digit at equal length decides;
                                // hold it until we know both runs are equal-length.
                                if run_order == std::cmp::Ordering::Equal {
                                    run_order = da.cmp(&db);
                                }
                            }
                            // A remaining significant digit means the longer —
                            // hence numerically larger — run.
                            (Some(_), None) => return std::cmp::Ordering::Greater,
                            (None, Some(_)) => return std::cmp::Ordering::Less,
                            (None, None) => break,
                        }
                    }
                    match run_order {
                        std::cmp::Ordering::Equal => continue,
                        ord => return ord,
                    }
                }
                ai.next();
                bi.next();
                match ac.cmp(&bc) {
                    std::cmp::Ordering::Equal => {}
                    ord => return ord,
                }
            }
        }
    }
}

/// Pure helper for [`list_sync_folder_grouped`], exposed for integration tests
/// so they can drive it against a hand-assembled [`AppState`] without going
/// through the Tauri command layer.
// Sat just under the 100-line limit before the tree was rustfmt'd; reflowing
// long lines pushed it to 103 without changing a single statement. Splitting it
// is a real refactor and does not belong in a formatting-only change — tracked
// as a follow-up rather than smuggled in here.
#[allow(clippy::too_many_lines, reason = "formatting-only line growth; extraction tracked separately")]
pub async fn list_sync_folder_grouped_inner(
    state: &crate::app_state::AppState,
    account_id: String,
    sync_path: String,
    subfolder: Option<String>,
    label: Option<String>,
) -> Result<GroupedListing> {
    // 1. On-disk entries (same rules as `list_sync_folder`). Reusing the
    // inner helper keeps the exclude/sync-status/file-count logic in one
    // place; a missing subfolder returns `Vec::new()` from there and we
    // overlay server entries below.
    // One drive read for both the on-disk listing and the server-only overlay.
    let view = DriveView::load(state, label.as_deref()).await;
    let exclude_rules = super::exclude_match::rules_from_patterns(&view.excludes);
    let disk_entries = list_sync_folder_inner_with(state, sync_path.clone(), subfolder.clone(), label.clone(), &view).await?;
    let synced_set = &view.synced;

    // 3. Build the overlay. Normalise the subfolder prefix to always end in
    // `/` so `rel.starts_with(prefix)` doesn't match a sibling whose name
    // happens to share a prefix (e.g. subfolder="docs" and rel="docs2/x").
    let prefix = level_prefix(subfolder.as_deref());
    let mut seen_names: std::collections::HashSet<String> = disk_entries.iter().map(|e| e.name.clone()).collect();
    let mut server_only_files: Vec<FileEntry> = Vec::new();
    // (file_count, first-info) for each server-only folder at this level.
    let mut server_only_folders: HashMap<String, u64> = HashMap::new();

    if let Some(map) = &synced_set {
        for (rel, info) in map.iter() {
            if !rel.starts_with(&prefix) {
                continue;
            }
            let remainder = &rel[prefix.len()..];
            if remainder.is_empty() {
                continue;
            }
            // Hidden names are omitted on disk (engine skip). If the
            // rel-path index still has one, do not resurrect it as Pending.
            if rel_has_engine_hidden_component(remainder) {
                continue;
            }
            // Nested excluded paths still contribute nothing: that is what
            // stops `vendor/node_modules/a.js` from conjuring a `vendor`
            // folder. A *direct* excluded file stays as a row (H-045).
            let file_excluded = super::exclude_match::path_is_excluded(&exclude_rules, rel, false);
            match remainder.split_once('/') {
                Some((first_component, _rest)) => {
                    if file_excluded {
                        continue;
                    }
                    // Server-known subfolder at this level. Skip if already on
                    // disk (the on-disk entry's `file_count` is authoritative
                    // for this device's view of the subfolder).
                    // `prefix` is already `""` or `"<sub>/"`, so this is the
                    // drive-relative path the exclude rules are matched on.
                    let folder_rel = format!("{prefix}{first_component}");
                    if !seen_names.contains(first_component) && !super::exclude_match::path_is_excluded(&exclude_rules, &folder_rel, true) {
                        *server_only_folders.entry(first_component.to_string()).or_insert(0) += 1;
                    }
                }
                None => {
                    if !seen_names.contains(remainder) {
                        server_only_files.push(FileEntry {
                            name: remainder.to_string(),
                            is_folder: false,
                            size: 0,
                            modified: None,
                            sync_status: view
                                .refused
                                .status_for(rel, if file_excluded { "excluded" } else { "pending" })
                                .to_string(),
                            arion_hash: info.path_hash_hex(),
                            arion_cid: info.arion_cid.to_string(),
                            file_count: 0,
                            uploaded_at: info.uploaded_at,
                            updated_at: info.updated_at,
                            uploaded_by: None,
                            uploaded_by_name: None,
                            uploaded_by_email: None,
                            favorite: None,
                        });
                        seen_names.insert(remainder.to_string());
                    }
                }
            }
        }
    }

    // 4. Assemble final `folders` + `files` from disk_entries plus server-only
    // additions. Partition disk entries by `is_folder`; append server-only
    // folders (with aggregated file counts) and server-only files.
    let mut folders: Vec<FileEntry> = Vec::new();
    let mut files: Vec<FileEntry> = Vec::new();
    for entry in disk_entries {
        // Excluded folders stay off Drive (a `node_modules/` row that
        // opens into thousands of excluded children is not useful).
        // Excluded *files* stay, tagged `excluded` (H-045): silent drop
        // with no badge was the bug. Billed File No still omits them.
        if entry.sync_status == "excluded" && entry.is_folder {
            continue;
        }
        if entry.is_folder {
            folders.push(entry);
        } else {
            files.push(entry);
        }
    }
    for (name, file_count) in server_only_folders {
        // Record the name so the empty-folder overlay (step 4b) dedups against
        // a folder already shown here from a server-only file's PARENT. Without
        // this, a folder that has both a server-only descendant file AND a
        // `folder_entries_local` row would be pushed twice — the file-derived
        // row with its real count, plus a duplicate pending(0) from the cache.
        seen_names.insert(name.clone());
        folders.push(FileEntry {
            name,
            is_folder: true,
            size: 0,
            modified: None,
            sync_status: "pending".to_string(),
            arion_hash: String::new(),
            arion_cid: String::new(),
            file_count,
            uploaded_at: 0,
            updated_at: 0,
            uploaded_by: None,
            uploaded_by_name: None,
            uploaded_by_email: None,
            favorite: None,
        });
    }
    files.extend(server_only_files);

    // 4b. Empty-folder overlay. `folder_entries_local` (Task 1.11) is this
    // device's cache of registered directories — including EMPTY ones, which
    // leave no file in the rel-path index (it's keyed by file `path_hash`) and
    // so never reach `server_only_folders`. Add each cached directory that is a
    // direct child of `subfolder`, grouped by the same first-path-component
    // rule used above, and dedup via `seen_names` so a folder already shown
    // (from disk or a file's parent) is never doubled. Owner-scoped so a second
    // account's cache can't leak in. This is what makes empty folders appear in
    // the desktop listing, matching the web console's `/browse` UNION.
    let owner = account_key(&account_id);
    if let Some(l) = &label
        && let Ok(pool) = state.pool()
    {
        let level_dir = subfolder
            .as_deref()
            .filter(|s| !s.is_empty())
            .map_or_else(|| PathBuf::from(&sync_path), |s| PathBuf::from(&sync_path).join(s));
        for entry in cache_only_folder_candidates(pool, &owner, l, &prefix, &level_dir).await {
            // An excluded folder must not come back through the cache. The
            // on-disk copy is already dropped above, and `seen_names` only
            // covers folders that exist locally — a `node_modules/` rule on a
            // drive whose tree was registered from another device would
            // otherwise reappear here as a pending folder the engine never
            // syncs.
            if super::exclude_match::path_is_excluded(&exclude_rules, &format!("{prefix}{}", entry.name), true) {
                continue;
            }
            if rel_has_engine_hidden_component(&entry.name) {
                continue;
            }
            // `HashSet::insert` returns false when the name is already shown
            // (from disk or a file's parent) — the dedup-by-name the task
            // requires, so an on-disk folder is never doubled by its cache row.
            if seen_names.insert(entry.name.clone()) {
                folders.push(entry);
            }
        }
    }

    // 4c. Enrich synced files on shared drives with server-side uploader
    // attribution (cached O(level) `/browse`, no-op for solo drives or offline).
    if let Some(l) = label.as_deref() {
        crate::sync::attribution::enrich_file_entries(state, &account_id, l, subfolder.as_deref(), &mut files).await;
    }

    // Sort both lists to match macOS Finder name ordering:
    // punctuation/symbols first, then digits, then letters, with natural
    // number ordering within digit runs.
    folders.sort_by(|a, b| macos_name_cmp(&a.name, &b.name));
    files.sort_by(|a, b| macos_name_cmp(&a.name, &b.name));

    // 5. Backfill flag. NULL on `relative_paths_backfilled_at` ⇒ pending.
    // Any DB error — missing row, pool not ready — surfaces as
    // `pending_backfill=false`: we'd rather miss the banner than block the
    // listing. The backfill task itself is the source of truth and will
    // flip the flag once it completes.
    let pending_backfill = if let Some(l) = &label {
        match state.pool() {
            Ok(pool) => !crate::sync::relative_path_backfill::is_backfilled(pool, &owner, l).await.unwrap_or(true),
            Err(_) => false,
        }
    } else {
        false
    };

    Ok(GroupedListing {
        folders,
        files,
        pending_backfill,
    })
}

/// Build the direct-child folders implied by the `folder_entries_local` cache
/// (Task 1.11) for one listing level, ready to overlay onto the grouped view.
///
/// `folder_entries_local` is this device's cache of registered directories —
/// including EMPTY ones that leave no file in the rel-path index, so they never
/// reach `server_only_folders`. This is the source that makes empty folders
/// appear, matching the web console's `/browse` UNION.
///
/// Each cached directory rel-path is grouped by the first path component under
/// `prefix` (the same rule the file overlay uses). One [`FileEntry`] is emitted
/// per DISTINCT direct-child name (deduped internally so cache rows `a` and
/// `a/b` yield `a` once). The caller is responsible for the final dedup against
/// names already shown from disk / files.
///
/// `sync_status` is `synced` when the directory is materialized on disk at this
/// level (`level_dir/<name>` exists), else `pending` — registered on another
/// device or not yet downloaded here, mirroring the not-yet-synced convention
/// `server_only_folders` uses.
///
/// The read is `owner`-scoped (the cross-account-leak guard the cache table's
/// composite PK was designed around) and degrades to an empty overlay on any DB
/// error: the listing still renders from disk + the rel-path index, the same
/// "miss the overlay rather than block the listing" trade-off `pending_backfill`
/// makes.
fn exclusive_prefix_end(prefix: &str) -> Option<String> {
    if prefix.is_empty() {
        return None;
    }
    let mut bytes = prefix.as_bytes().to_vec();
    for i in (0..bytes.len()).rev() {
        if bytes[i] < 0xFF {
            bytes[i] += 1;
            bytes.truncate(i + 1);
            return Some(String::from_utf8(bytes).unwrap_or_else(|e| String::from_utf8_lossy(e.as_bytes()).into_owned()));
        }
    }
    None
}

async fn folder_entries_for_level(
    pool: &sqlx::sqlite::SqlitePool,
    owner: &str,
    label: &str,
    prefix: &str,
) -> std::result::Result<Vec<String>, sqlx::Error> {
    if let Some(end) = exclusive_prefix_end(prefix) {
        sqlx::query_scalar::<_, String>(
            "SELECT relative_path FROM folder_entries_local
              WHERE owner = ? AND label = ?
                AND relative_path >= ? AND relative_path < ?",
        )
        .bind(owner)
        .bind(label)
        .bind(prefix)
        .bind(end)
        .fetch_all(pool)
        .await
    } else {
        sqlx::query_scalar::<_, String>("SELECT relative_path FROM folder_entries_local WHERE owner = ? AND label = ?")
            .bind(owner)
            .bind(label)
            .fetch_all(pool)
            .await
    }
}

async fn cache_only_folder_candidates(
    pool: &sqlx::sqlite::SqlitePool,
    owner: &str,
    label: &str,
    prefix: &str,
    level_dir: &std::path::Path,
) -> Vec<FileEntry> {
    // Degrade to an empty overlay on a read failure — the overlay is additive
    // and must never block the listing — but log it: a persistent failure
    // (corrupt/locked DB) would otherwise be indistinguishable from "no empty
    // folders" with no diagnostic trail.
    let rel_paths: Vec<String> = match folder_entries_for_level(pool, owner, label, prefix).await {
        Ok(rows) => rows,
        Err(e) => {
            warn!(owner = %owner, label = %label, error = %e, "folder_entries_local read failed; empty-folder overlay skipped this listing");
            Vec::new()
        }
    };

    let mut seen: HashSet<String> = HashSet::new();
    let mut names: Vec<String> = Vec::new();
    for rel in rel_paths {
        if !rel.starts_with(prefix) {
            continue;
        }
        let remainder = &rel[prefix.len()..];
        let first_component = match remainder.split_once('/') {
            Some((first, _rest)) => first,
            None => remainder,
        };
        if first_component.is_empty() || !seen.insert(first_component.to_string()) {
            continue;
        }
        names.push(first_component.to_string());
    }

    // Child count is the listing width, not the drive. One blocking
    // pass so we do not hop to the kernel per overlay name on the
    // runtime thread.
    let level = level_dir.to_path_buf();
    let names_for_stat = names.clone();
    let on_disk: HashSet<String> = tokio::task::spawn_blocking(move || names_for_stat.into_iter().filter(|name| level.join(name).is_dir()).collect())
        .await
        .unwrap_or_default();

    names
        .into_iter()
        .map(|name| {
            let synced = on_disk.contains(&name);
            FileEntry {
                name,
                is_folder: true,
                size: 0,
                modified: None,
                sync_status: if synced { "synced" } else { "pending" }.to_string(),
                arion_hash: String::new(),
                arion_cid: String::new(),
                file_count: 0,
                uploaded_at: 0,
                updated_at: 0,
                uploaded_by: None,
                uploaded_by_name: None,
                uploaded_by_email: None,
                favorite: None,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    /// Wire-contract pin for the `GroupedListing` / `FileEntry` pair returned by
    /// `list_sync_folder_grouped` and read by `use-nested-folder-listing.ts`. The
    /// casing is a DELIBERATE split the FE depends on: `GroupedListing` is
    /// `rename_all = "camelCase"` (`pendingBackfill`) but its inner `FileEntry` is
    /// plain snake_case (`is_folder`/`arion_hash`/`sync_status`). A "consistency"
    /// refactor adding `rename_all` to `FileEntry` would make every entry read
    /// `undefined` for those keys — collapsing folders to files and dropping sync
    /// status — with no compile error. This locks both halves. AUDIT gap M3.
    #[test]
    fn grouped_listing_pins_mixed_case_wire() {
        use std::collections::BTreeSet;

        let child = FileEntry {
            name: "child.txt".to_string(),
            is_folder: false,
            size: 10,
            modified: Some(1),
            sync_status: "synced".to_string(),
            arion_hash: "Qm".to_string(),
            arion_cid: "cid".to_string(),
            file_count: 0,
            uploaded_at: 2,
            updated_at: 3,
            uploaded_by: None,
            uploaded_by_name: None,
            uploaded_by_email: None,
            favorite: None,
        };
        let file_keys: BTreeSet<String> = serde_json::to_value(&child)
            .expect("serialize FileEntry")
            .as_object()
            .expect("object")
            .keys()
            .cloned()
            .collect();
        let expected_file: BTreeSet<String> = [
            "name",
            "is_folder",
            "size",
            "modified",
            "sync_status",
            "arion_hash",
            "arion_cid",
            "file_count",
            "uploaded_at",
            "updated_at",
            // Read by File Details to say who put a file in a shared drive.
            "uploaded_by",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        assert_eq!(
            expected_file, file_keys,
            "FileEntry must stay snake_case — FE use-nested-folder-listing reads is_folder/arion_hash/sync_status"
        );

        let listing = GroupedListing {
            folders: vec![],
            files: vec![child],
            pending_backfill: true,
        };
        let outer = serde_json::to_value(&listing).expect("serialize GroupedListing");
        let outer_keys: BTreeSet<String> = outer.as_object().expect("object").keys().cloned().collect();
        let expected_outer: BTreeSet<String> = ["folders", "files", "pendingBackfill"].into_iter().map(String::from).collect();
        assert_eq!(
            expected_outer, outer_keys,
            "GroupedListing outer keys drifted — FE reads pendingBackfill (camelCase)"
        );
        // The inner FileEntry stays snake_case even nested inside the camelCase outer.
        assert_eq!(outer["files"][0]["is_folder"], false, "nested FileEntry must keep snake_case is_folder");
    }

    /// Verifies that `macos_name_cmp` produces the same ordering as macOS
    /// Finder when sorting by name: symbols/punctuation < digits < letters,
    /// with natural (not lexicographic) number ordering.
    #[test]
    fn macos_name_cmp_matches_finder_order() {
        let mut names = vec![
            "wordpress",
            "2025_rennsport",
            "_notes",
            "InstantUpload",
            "_backup",
            "Photos",
            "2026_rennsport",
            "__bittensor",
            "mogmachine.memory",
            "portugal",
        ];
        names.sort_by(|a, b| macos_name_cmp(a, b));

        // Expected order matches macOS Finder:
        // underscore-prefixed → digits → letters (case-insensitive)
        assert_eq!(
            names,
            vec![
                "__bittensor",
                "_backup",
                "_notes",
                "2025_rennsport",
                "2026_rennsport",
                "InstantUpload",
                "mogmachine.memory",
                "Photos",
                "portugal",
                "wordpress",
            ]
        );
    }

    #[test]
    fn macos_name_cmp_natural_number_ordering() {
        let mut names = vec!["file10", "file2", "file1", "file20", "file9"];
        names.sort_by(|a, b| macos_name_cmp(a, b));
        assert_eq!(names, vec!["file1", "file2", "file9", "file10", "file20"]);
    }

    #[test]
    fn macos_name_cmp_case_insensitive() {
        let mut names = vec!["Zebra", "apple", "Mango", "banana"];
        names.sort_by(|a, b| macos_name_cmp(a, b));
        assert_eq!(names, vec!["apple", "banana", "Mango", "Zebra"]);
    }

    #[test]
    fn macos_name_cmp_handles_overflowing_digit_runs() {
        // Digit runs longer than 20 chars overflow u64 (39 chars overflow u128):
        // the comparator must neither panic nor lose its total order. It compares
        // runs as digit sequences, so two *distinct* over-long runs order by
        // magnitude instead of both collapsing to a saturated MAX.
        let huge9 = format!("file{}", "9".repeat(30));
        let huge8 = format!("file{}", "8".repeat(30));

        // Equal-length runs: the larger leading digit wins (9… > 8…). The old
        // u64-saturating comparator wrongly returned Equal here, making the order
        // non-total — `slice::sort_by`'s documented "May panic" territory.
        assert_eq!(macos_name_cmp(&huge9, &huge8), std::cmp::Ordering::Greater);
        assert_eq!(macos_name_cmp(&huge8, &huge9), std::cmp::Ordering::Less);
        // Identical over-long runs still compare Equal.
        assert_eq!(macos_name_cmp(&huge9, &huge9), std::cmp::Ordering::Equal);
        // More significant digits is the larger number even with smaller digits:
        // 31 ones (≥ 10^30) outranks 30 nines (< 10^30).
        let longer = format!("file{}", "1".repeat(31));
        assert_eq!(macos_name_cmp(&longer, &huge9), std::cmp::Ordering::Greater);
        // An over-long run still orders after a small number.
        assert_eq!(macos_name_cmp(&huge9, "file2"), std::cmp::Ordering::Greater);
        // Leading zeros are not significant: "007" == "7" within a run.
        assert_eq!(macos_name_cmp("file007", "file7"), std::cmp::Ordering::Equal);

        // A full sort containing over-long runs completes without panic and is
        // correctly ordered by magnitude.
        let mut names = vec![huge9.as_str(), "file2", "file1", "file10", huge8.as_str()];
        names.sort_by(|a, b| macos_name_cmp(a, b));
        assert_eq!(names, vec!["file1", "file2", "file10", huge8.as_str(), huge9.as_str()]);
    }

    /// Mirrors hcfs's `TrackedFiles::knows`: an id in any one of the three
    /// trees is known. A legacy copy whose id is only on the server (its
    /// local entry dropped, its synced base forgotten on load) still counts.
    #[test]
    fn a_file_id_in_any_tree_is_known() {
        use hcfs_client::drive::FileMetadata;

        let meta = |byte: u8| FileMetadata {
            path_hash: hcfs_shared::path_hash::PathHash::from_bytes([byte; 32]),
            salted_hash: hcfs_shared::salted_hash::SaltedHash::default(),
            size_bytes: 0,
            revision_seq: 0,
            revision_id: hcfs_shared::revision_id::RevisionId::from_bytes([0; 32]),
            encryption_nonce: [0; 24],
        };
        let mut state = SyncState::default();
        state.local.files.insert(hcfs_shared::path_hash::PathHash::from_bytes([1; 32]), meta(1));
        state.remote.files.insert(hcfs_shared::path_hash::PathHash::from_bytes([2; 32]), meta(2));
        state.synced.files.insert(hcfs_shared::path_hash::PathHash::from_bytes([3; 32]), meta(3));

        for byte in 1..=3 {
            assert!(state_knows_file_id(&state, &[byte; 32]), "tree {byte}");
        }
        assert!(!state_knows_file_id(&state, &[4; 32]));
    }

    #[test]
    fn exclusive_prefix_end_bounds_children_and_not_siblings() {
        assert!(exclusive_prefix_end("").is_none());
        let end = exclusive_prefix_end("Photos/").expect("bound");
        assert_eq!(end, "Photos0");
        let cafe = exclusive_prefix_end("café/").expect("unicode bound");
        assert_eq!(cafe, "café0");

        // Same predicate the SQLite range uses (`>= prefix AND < end`).
        let in_range = |path: &str, prefix: &str, bound: &str| path >= prefix && path < bound;
        assert!(in_range("Photos/a", "Photos/", &end));
        assert!(in_range("Photos/zzzz", "Photos/", &end));
        assert!(!in_range("Photos0", "Photos/", &end));
        assert!(!in_range("Photos2", "Photos/", &end));
        assert!(!in_range("Photot", "Photos/", &end));
        assert!(in_range("café/x", "café/", &cafe));
    }

    proptest! {
        // `macos_name_cmp` feeds `slice::sort_by`, which documents "May panic if
        // `compare` does not implement a total order". These properties pin the
        // total-order contract the old u64-saturating comparator broke for 20+
        // digit runs.

        // Antisymmetry: cmp(a, b) is always the reverse of cmp(b, a).
        #[test]
        fn macos_name_cmp_is_antisymmetric(a in "[0-9A-Za-z._-]{0,30}", b in "[0-9A-Za-z._-]{0,30}") {
            prop_assert_eq!(macos_name_cmp(&a, &b), macos_name_cmp(&b, &a).reverse());
        }

        // Reflexivity: every name compares Equal to itself.
        #[test]
        fn macos_name_cmp_is_reflexive(a in "[0-9A-Za-z._-]{0,30}") {
            prop_assert_eq!(macos_name_cmp(&a, &a), std::cmp::Ordering::Equal);
        }

        // Digit runs order by true numeric value whenever the run fits in u128 —
        // the oracle is plain integer comparison, so this is not a tautology.
        #[test]
        fn macos_name_cmp_digit_runs_match_numeric(x in any::<u128>(), y in any::<u128>()) {
            prop_assert_eq!(macos_name_cmp(&x.to_string(), &y.to_string()), x.cmp(&y));
        }

        // A sort over arbitrarily long digit runs (well past u64/u128) completes
        // without panic and yields a non-decreasing sequence under the
        // comparator — only possible if the comparator is a genuine total order.
        #[test]
        fn macos_name_cmp_sorts_long_digit_runs_total(mut names in proptest::collection::vec("[0-9]{0,40}", 0..15)) {
            names.sort_by(|a, b| macos_name_cmp(a, b));
            for pair in names.windows(2) {
                prop_assert_ne!(macos_name_cmp(&pair[0], &pair[1]), std::cmp::Ordering::Greater);
            }
        }
    }
}
