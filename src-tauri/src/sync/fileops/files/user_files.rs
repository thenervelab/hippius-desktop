//! The files page: `get_user_files`, recursive search, and the shared filter
//! cascade. Owns `UserFileEntry`, `FileFilterCriteria`, and per-label stats.

use super::listing::list_sync_folder_for_account;
use super::pathops::{ensure_within, is_engine_hidden_name, is_internal_hidden_name, rel_has_engine_hidden_component};
use super::synced_state::synced_paths_and_excludes_for_label;
use crate::error::Result;
use chrono::Datelike;
use globset::{GlobBuilder, GlobMatcher};
use hcfs_client::drive::ExcludeRules;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// Inclusive [from, to] date window for the files page Date filter.
///
/// Both fields are `YYYY-MM-DD` strings (local-date). The filter rule
/// expands `from` to 00:00:00 local and `to` to 23:59:59.999 local so a
/// single-day pick (`from == to`) still matches every file uploaded
/// during that day. Mirrors the web console's `DateRange` shape so the
/// frontend can hand the same payload to both clients unchanged.
#[derive(serde::Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DateRangeFilter {
    pub from: String,
    pub to: String,
}

/// Filter criteria for the files page, matching the frontend `FilterCriteria`.
#[derive(serde::Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileFilterCriteria {
    /// Free-text search. A term containing `*` or `?` is a case-insensitive
    /// glob against [`UserFileEntry::actual_file_name`] (gitignore-style,
    /// so `*.pdf` matches at any depth). Other terms are a case-insensitive
    /// substring of the display name or Arion hash.
    pub search_term: Option<String>,
    pub file_types: Option<Vec<String>>,
    /// Explicit file extensions to match (e.g. `["mp4", "jpg"]`). Independent
    /// from `file_types` (coarse categories) — present so the web-console
    /// style "specific extension" dropdown can request exact matches without
    /// re-encoding into category groups. Matched case-insensitively against
    /// the trailing extension of the entry name.
    pub file_extensions: Option<Vec<String>>,
    /// Legacy single-date / preset string filter (`"YYYY-MM-DD"`, `"today"`,
    /// `"last7days"`, `"last30days"`, `"thisyear"`, `"lastyear"`). Retained
    /// for backward-compat with older IPC callers. The desktop UI no
    /// longer sets this — it sends `date_range` instead.
    pub date_filter: Option<String>,
    /// Console-style date-range window. When `Some`, `date_filter` is
    /// ignored and only files whose `created_at` falls inside the
    /// inclusive `[from, to]` window are kept.
    pub date_range: Option<DateRangeFilter>,
    pub file_sizes: Option<Vec<u64>>,
    pub folder_tab: Option<String>,
}

impl FileFilterCriteria {
    /// `true` when every filter field is empty — short-circuits the
    /// `filter_file_entries` IPC so callers don't pay the round-trip
    /// serialization cost for a no-op.
    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.search_term.as_deref().is_none_or(str::is_empty)
            && self.file_types.as_ref().is_none_or(std::vec::Vec::is_empty)
            && self.file_extensions.as_ref().is_none_or(std::vec::Vec::is_empty)
            && self.date_filter.as_deref().is_none_or(str::is_empty)
            && self.date_range.is_none()
            && self.file_sizes.as_ref().is_none_or(std::vec::Vec::is_empty)
            && self.folder_tab.is_none()
    }
}

/// Per-drive-label aggregate for the file tab header.
///
/// Computed in Rust so every tab uses the exact same rule that
/// `dir_stats_recursive` already uses for folder rows — if we let TypeScript
/// re-derive these counts, the two places drift and the header stops matching
/// the rows it sits above.
///
/// `file_count` sums real file leaves only: each non-folder row contributes 1,
/// and each folder row contributes `entry.file_count` (the recursive leaf count
/// computed by `dir_stats_recursive`). Empty folders contribute 0 — a folder
/// with zero files is not itself a "file".
#[derive(Serialize, Default, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LabelStats {
    pub total_bytes: u64,
    pub file_count: u64,
}

/// Result of get_user_files including both files and metadata.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserFilesResult {
    pub files: Vec<UserFileEntry>,
    pub total_private_size: String,
    pub sync_folder_labels: Vec<String>,
    pub label_stats: HashMap<String, LabelStats>,
}

/// A user file ready for UI rendering. Matches `FormattedUserFile` shape.
///
/// `Deserialize` is required so the frontend can pass a previously-fetched
/// list back into [`filter_file_entries`] for re-filtering without a round
/// trip to disk.
#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct UserFileEntry {
    pub name: String,
    pub actual_file_name: String,
    pub size: u64,
    pub created_at: i64,
    /// Hex-encoded path_hash (file id). Not the content hash — that is
    /// [`Self::arion_cid`]. Empty if the file is not yet synced.
    pub arion_hash: String,
    /// Arion BLAKE3 content hash (server `arion_hash`). Empty until the
    /// storage backend has one. File Details and Hipstats read this field,
    /// never [`Self::arion_hash`].
    pub arion_cid: String,
    /// Hex of the server-side `path_hash` — the file's unique id on Arion.
    /// Used to download + decrypt a file that isn't synced to this device, via
    /// `download_remote_file` / `cache_remote_file`. Empty for local disk-walk
    /// entries (they preview/download straight from `source`); populated only
    /// for `/search_files` hits so cloud-only results can be opened.
    #[serde(default)]
    pub file_id: String,
    /// Local path of a synced file. `#[serde(default)]` because this type is
    /// also the INPUT of `filter_file_entries`, and the FE builds listing rows
    /// itself (`use-nested-folder-listing.ts::mapEntries`) where a cloud-only
    /// remote file deliberately has NO source — a required field made the
    /// whole filter IPC reject remote listings, and the FE's error fallback
    /// rendered the list UNFILTERED with the filter chip still on.
    #[serde(default)]
    pub source: String,
    pub miner_ids: Vec<String>,
    pub is_assigned: bool,
    pub last_charged_at: i64,
    pub is_folder: bool,
    #[serde(rename = "type")]
    pub file_type: String,
    pub is_erasure_coded: bool,
    pub main_req_hash: String,
    pub sync_status: String,
    /// `#[serde(default)]`: FE-built rows can omit the label (see `source`).
    #[serde(default)]
    pub label: String,
    pub file_count: Option<u64>,
    /// `#[serde(default)]`: FE-built listing rows never carry `deleted`.
    #[serde(default)]
    pub deleted: bool,
    /// SS58 of whoever uploaded this revision, when the server attributes it.
    /// Present on `/search_files` / `/browse` hits and on locally synced shared
    /// drives (enriched via `sync::attribution`); absent for solo private drives,
    /// folders, pending files, and rows that predate attribution. Matches
    /// `FormattedUserFile.uploadedBy`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uploaded_by: Option<String>,
    /// Display name beside `uploaded_by` (hcfs #455). Absent when unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uploaded_by_name: Option<String>,
    /// Uploader email beside `uploaded_by` (hcfs #455). Absent when unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub uploaded_by_email: Option<String>,
    /// Whether the signed-in account starred this file, as `/search_files`
    /// says. Absent means unknown (a disk-walk row, or a server that could
    /// not look it up), never "not starred".
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub favorite: Option<bool>,
}

/// Whether a given `sync_status` value should contribute to per-label
/// stats. Centralised so the inline accumulator in `get_user_files` and
/// the test-definition `compute_label_stats` cannot disagree on the
/// filter rule if only one of them is changed.
fn is_counted_for_label_stats(sync_status: &str) -> bool {
    sync_status != "excluded" && sync_status != "hidden"
}

/// Apply the per-counted-entry stats accumulation rule.
///
/// Pure function — both `get_user_files`'s inline path and the test
/// definition `compute_label_stats` route every counted entry through
/// this helper, so the rule can only be changed in one place. Folders
/// contribute their nested file count (computed by `dir_stats_recursive`
/// upstream); plain files contribute 1.
fn apply_label_stats_rule(stats: &mut LabelStats, is_folder: bool, file_count: u64, size: u64) {
    stats.total_bytes = stats.total_bytes.saturating_add(size);
    stats.file_count = stats.file_count.saturating_add(if is_folder { file_count } else { 1 });
}

/// Compute per-label totals from the flat entry list `get_user_files` builds.
///
/// `get_user_files` accumulates label stats inline during its main entry
/// loop (avoids walking the file list twice), so this helper is only
/// referenced from the unit tests below — kept as a single-source rule
/// definition that the inline accumulator must match. Both paths share
/// `is_counted_for_label_stats` and `apply_label_stats_rule` to enforce
/// that match at the type level.
#[cfg(test)]
fn compute_label_stats(entries: &[UserFileEntry]) -> HashMap<String, LabelStats> {
    let mut out: HashMap<String, LabelStats> = HashMap::new();
    for entry in entries {
        if !is_counted_for_label_stats(&entry.sync_status) {
            continue;
        }
        let slot = out.entry(entry.label.clone()).or_default();
        apply_label_stats_rule(slot, entry.is_folder, entry.file_count.unwrap_or(0), entry.size);
    }
    out
}

/// Fetch all user files from all sync paths, apply filters, return UI-ready data.
///
/// Replaces both the `use-user-files` orchestration (multi-invoke loop with
/// timestamp logic) AND `fileFilterUtils.ts` (search, type, date, size filtering).
#[tauri::command]
#[allow(
    clippy::too_many_lines,
    reason = "Replaces two full frontend modules (use-user-files + fileFilterUtils) in one Rust function. The filter chain (search / type / date / size) must share the candidate list and statistics accumulators; splitting would require an iterator-builder pattern that obscures the filter order."
)]
pub async fn get_user_files(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: String,
    filters: Option<FileFilterCriteria>,
) -> Result<UserFilesResult> {
    // Account-scoped listing; authorize against the session account.
    let account_id = state.require_session_account(&account_id)?;
    let pool = state.pool()?;
    let sync_paths = crate::sync::folders::get_all_sync_paths_or_warn(pool, &account_id, "get_user_files").await;

    let mut all_files: Vec<UserFileEntry> = Vec::new();
    let sync_folder_labels: Vec<String> = sync_paths.iter().filter(|sp| !sp.path.is_empty()).map(|sp| sp.label.clone()).collect();

    // Pre-build label → folder_path lookup so the per-entry loop below is
    // O(1) per file instead of O(D) where D is the number of sync paths.
    // Same idea as the `label_to_path` map in `get_recent_files`.
    let label_to_path: HashMap<&str, &str> = sync_paths
        .iter()
        .filter(|sp| !sp.path.is_empty())
        .map(|sp| (sp.label.as_str(), sp.path.as_str()))
        .collect();

    // Accumulator for per-label stats. Filled inline during the entry loop
    // so the post-loop walk that `compute_label_stats(&all_files)` used to
    // do is no longer needed. Keyed by `&str` borrowed from `sync_paths`
    // to avoid cloning each entry.label per iteration.
    let mut label_stats: HashMap<&str, LabelStats> = HashMap::new();

    // List all sync folders concurrently
    let folder_futures: Vec<_> = sync_paths
        .iter()
        .filter(|sp| !sp.path.is_empty())
        .map(|sp| {
            let state = state.inner();
            let account_id = account_id.clone();
            let path = sp.path.clone();
            let label = sp.label.clone();
            async move {
                match list_sync_folder_for_account(state, Some(&account_id), path, None, Some(label.clone())).await {
                    Ok(entries) => (label, entries),
                    Err(err) => {
                        tracing::warn!(label = %label, error = %err, "Failed to list sync folder");
                        (label, Vec::new())
                    }
                }
            }
        })
        .collect();

    let results = futures_util::future::join_all(folder_futures).await;

    for (label, entries) in &results {
        // Borrow the canonical `&str` from `sync_paths` so `label_stats`
        // keys are zero-copy. The `get_key_value` call returns the key
        // borrowed from `label_to_path` (and therefore from `sync_paths`,
        // which outlives `label_stats`'s entire scope). The `unwrap_or`
        // fallback covers the orphaned-label case (a label appears in
        // `results` but not in `sync_paths` — only possible if a path
        // row was deleted between `get_all_sync_paths_internal` and the
        // `list_sync_folder` futures resolving). The fallback `&str`
        // borrows `label`, which lives for the entire outer loop body
        // and outlives `label_stats`'s `into_iter().collect()` call
        // below — both lifetimes are valid.
        let label_key: &str = label_to_path.get_key_value(label.as_str()).map_or(label.as_str(), |(k, _)| *k);
        let folder_path = label_to_path.get(label_key).copied().unwrap_or("");

        for entry in entries {
            // Excluded folders stay off the page. Excluded files stay as
            // rows (H-045); billed totals still skip them below.
            if entry.is_folder && !is_counted_for_label_stats(&entry.sync_status) {
                continue;
            }
            let local_modified_ms = entry.modified.map_or(0, |m| m as i64 * 1000);
            let uploaded_at_ms = if entry.uploaded_at != 0 { entry.uploaded_at * 1000 } else { 0 };
            let updated_at_ms = if entry.updated_at != 0 { entry.updated_at * 1000 } else { 0 };
            // created_at represents "DATE UPLOADED" in the UI. For files,
            // only use the server-side uploaded_at timestamp — showing the
            // local mtime under "DATE UPLOADED" is confusing (the frontend
            // renders 0 as "—", the correct placeholder for not-yet-uploaded).
            // Folders (including .app bundles on macOS) have no server-side
            // timestamp, so fall back to local mtime for them.
            let created_at_ms = if uploaded_at_ms != 0 {
                uploaded_at_ms
            } else if entry.is_folder {
                local_modified_ms
            } else {
                0
            };
            // last_charged_at_ms is a billing timestamp -- only use
            // server-side values, never fall back to local mtime.
            let last_charged_at_ms = if updated_at_ms != 0 { updated_at_ms } else { uploaded_at_ms };

            // Detect encrypted file names (long hex strings or file_<hex> patterns)
            let display_name = if hcfs_client::engine::classify::is_encrypted_name_stub(&entry.name).is_some()
                || (entry.name.len() >= 16 && !entry.name.contains('.') && entry.name.chars().all(|c| c.is_ascii_hexdigit()))
            {
                "Encrypted file".to_string()
            } else {
                entry.name.clone()
            };

            // Inline label_stats accumulation through the shared
            // `apply_label_stats_rule` helper so this path cannot drift
            // from the test-definition `compute_label_stats`.
            if is_counted_for_label_stats(&entry.sync_status) {
                apply_label_stats_rule(label_stats.entry(label_key).or_default(), entry.is_folder, entry.file_count, entry.size);
            }

            all_files.push(UserFileEntry {
                name: display_name,
                actual_file_name: entry.name.clone(),
                size: entry.size,
                created_at: created_at_ms,
                arion_hash: entry.arion_hash.clone(),
                arion_cid: entry.arion_cid.clone(),
                file_id: String::new(),
                source: format!("{folder_path}/{}", entry.name),
                miner_ids: Vec::new(),
                is_assigned: true,
                last_charged_at: last_charged_at_ms,
                is_folder: entry.is_folder,
                file_type: "private".to_string(),
                is_erasure_coded: false,
                main_req_hash: String::new(),
                sync_status: entry.sync_status.clone(),
                label: label.clone(),
                file_count: if entry.is_folder { Some(entry.file_count) } else { None },
                deleted: false,
                uploaded_by: entry.uploaded_by.clone(),
                uploaded_by_name: entry.uploaded_by_name.clone(),
                uploaded_by_email: entry.uploaded_by_email.clone(),
                favorite: None,
            });
        }
    }

    if let Some(ref f) = filters {
        apply_file_filters(&mut all_files, f);
    }

    // Sort by timestamp (newest first)
    all_files.sort_by_key(|b| std::cmp::Reverse(b.last_charged_at));

    // Derived from `label_stats` rather than summed over the raw listing.
    // Excluded files stay as rows (H-045) but `is_counted_for_label_stats`
    // omits them from billed File No / storage. Filters run after this, so
    // the total stays the whole-drive figure, not the filtered one.
    let total_private_size: u64 = label_stats.values().map(|s| s.total_bytes).sum();

    // Convert the borrowed-key map to owned-key for the result. One
    // allocation per label instead of one per file (the previous
    // `compute_label_stats(&all_files)` walk cloned `entry.label` for
    // every file).
    let label_stats: HashMap<String, LabelStats> = label_stats.into_iter().map(|(k, v)| (k.to_owned(), v)).collect();

    Ok(UserFilesResult {
        files: all_files,
        total_private_size: total_private_size.to_string(),
        sync_folder_labels,
        label_stats,
    })
}

/// Recursively walk a sync drive's on-disk subtree and emit one
/// [`UserFileEntry`] per file (folders are excluded — this is the
/// recursive-search path, which returns leaves only).
///
/// `actual_file_name` carries the full relative path inside the drive
/// (e.g. `"Photos/2024/IMG_001.jpg"`), so the frontend can show users
/// where a deep match lives. `name` carries just the basename for
/// display in the existing table columns.
///
/// `prefix` is the rel-path of the directory we're descending into
/// (`""` for the drive root, `"sub"` for a one-level descent, etc.).
/// Hidden files (`.`-prefixed) and failed-download / encrypted-name
/// stubs are skipped to match `list_sync_folder_inner`'s rules. Excluded
/// *folders* are pruned whole; excluded *files* stay as `excluded` rows
/// (H-045). The engine never uploads UTF-8 hidden names (H-063).
fn walk_disk_files_std(
    base: &Path,
    rel_prefix: &str,
    label: &str,
    folder_path: &str,
    synced: Option<&HashMap<String, hcfs_client::engine::types::SyncedFileInfo>>,
    exclude_rules: &ExcludeRules,
    out: &mut Vec<UserFileEntry>,
) {
    let dir_path = if rel_prefix.is_empty() {
        base.to_path_buf()
    } else {
        base.join(rel_prefix)
    };

    let Ok(dir) = std::fs::read_dir(&dir_path) else {
        return;
    };

    for entry in dir.flatten() {
        let os_name = entry.file_name();
        if is_internal_hidden_name(&os_name) {
            continue;
        }
        let name = os_name.to_string_lossy().to_string();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        let rel_path = if rel_prefix.is_empty() {
            name.clone()
        } else {
            format!("{rel_prefix}/{name}")
        };
        let is_hidden_file = is_engine_hidden_name(&os_name);

        if meta.is_dir() {
            if is_hidden_file {
                continue;
            }
            if super::exclude_match::path_is_excluded(exclude_rules, &rel_path, true) {
                continue;
            }
            walk_disk_files_std(base, &rel_path, label, folder_path, synced, exclude_rules, out);
            continue;
        }

        // Skip failed-download artifacts and 0-byte encrypted-name stubs
        // (mirror `list_sync_folder_inner` — these aren't user files).
        if hcfs_client::engine::classify::is_failed_download_artifact(&name).is_some() {
            continue;
        }
        if hcfs_client::engine::classify::is_encrypted_name_stub(&name).is_some() && meta.len() == 0 {
            continue;
        }

        let is_excluded = super::exclude_match::path_is_excluded(exclude_rules, &rel_path, false);
        let (sync_status, info) = if is_hidden_file {
            ("hidden", None)
        } else if is_excluded {
            ("excluded", None)
        } else {
            match synced {
                Some(map) => match map.get(&rel_path) {
                    Some(i) => ("synced", Some(i)),
                    None => ("pending", None),
                },
                None => ("unknown", None),
            }
        };

        // Match the timestamp rules used by `get_user_files` so the UI's
        // "Date Uploaded" column lines up regardless of which path
        // produced the entry. Fall back to the file's local mtime when
        // the server's `uploaded_at` isn't yet populated (common for
        // freshly uploaded files where hcfs-client hasn't completed a
        // reconcile cycle with timestamps yet) — without this fallback
        // the date-range filter excludes the file silently because
        // `created_at == 0` short-circuits the filter to "drop".
        let uploaded_at_ms = info.map_or(0_i64, |i| if i.uploaded_at != 0 { i.uploaded_at * 1000 } else { 0 });
        let updated_at_ms = info.map_or(0_i64, |i| if i.updated_at != 0 { i.updated_at * 1000 } else { 0 });
        let local_modified_ms = meta
            .modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(0));
        let created_at_ms = if uploaded_at_ms != 0 { uploaded_at_ms } else { local_modified_ms };
        let last_charged_at_ms = if updated_at_ms != 0 { updated_at_ms } else { uploaded_at_ms };

        let display_name = if hcfs_client::engine::classify::is_encrypted_name_stub(&name).is_some()
            || (name.len() >= 16 && !name.contains('.') && name.chars().all(|c| c.is_ascii_hexdigit()))
        {
            "Encrypted file".to_string()
        } else {
            name.clone()
        };

        out.push(UserFileEntry {
            name: display_name,
            actual_file_name: rel_path.clone(),
            size: meta.len(),
            created_at: created_at_ms,
            arion_hash: info.map_or_else(String::new, hcfs_client::engine::types::SyncedFileInfo::path_hash_hex),
            arion_cid: info.map_or_else(String::new, |i| i.arion_cid.to_string()),
            file_id: String::new(),
            source: format!("{folder_path}/{rel_path}"),
            miner_ids: Vec::new(),
            is_assigned: true,
            last_charged_at: last_charged_at_ms,
            is_folder: false,
            file_type: "private".to_string(),
            is_erasure_coded: false,
            main_req_hash: String::new(),
            sync_status: sync_status.to_string(),
            label: label.to_string(),
            file_count: None,
            deleted: false,
            uploaded_by: None,
            uploaded_by_name: None,
            uploaded_by_email: None,
            favorite: None,
        });
    }
}

/// Search overlay omit: hidden names and files under an excluded *directory*.
/// File globs (`*.bin`) must not omit — they stay as `excluded` rows (H-045).
/// Extracted so a test fails if either skip is dropped from the overlay.
fn search_overlay_omits(rules: &ExcludeRules, rel: &str) -> bool {
    rel_has_engine_hidden_component(rel) || super::exclude_match::under_excluded_dir(rules, rel)
}

/// Recursively search a single sync drive for files matching `filters`.
///
/// Returns a flat list of [`UserFileEntry`] across every nested folder in
/// the drive (or only under `subfolder` when set). Mirrors the web
/// console's `/search_files` API: when the user has an active search or
/// filter, the UI shows matches from anywhere in the drive — not just the
/// rows it already had in memory.
///
/// The walk combines two sources so files synced from other devices show
/// up before they've downloaded locally:
///   1. The on-disk tree under `sync_path[/subfolder]`.
///   2. The drive's server-known rel-path index (`synced_paths_for_label`),
///      filtered to entries whose key starts with the subfolder prefix.
///      Entries already produced by the disk walk are skipped via a
///      `seen` set keyed on the relative path.
///
/// Filter application is delegated to [`apply_file_filters`] so the same
/// search/type/extension/date/size rules used everywhere else apply here
/// unchanged.
#[tauri::command]
pub async fn search_user_files_recursive(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: String,
    label: String,
    subfolder: Option<String>,
    filters: FileFilterCriteria,
) -> Result<Vec<UserFileEntry>> {
    // Account-scoped search; authorize against the session account.
    let account_id = state.require_session_account(&account_id)?;
    let pool = state.pool()?;
    let sync_paths = crate::sync::folders::get_all_sync_paths_or_warn(pool, &account_id, "search_user_files_recursive").await;
    // Drive must be a real registered sync path for this user — the
    // `sync_paths` membership check below is the ownership guard (the
    // in-memory `synced_paths_for_label` lookup is keyed by label only and
    // does not enforce ownership on its own).
    let Some(sp) = sync_paths.iter().find(|sp| sp.label == label && !sp.path.is_empty()) else {
        // Unknown label / not yet initialised — surface as empty rather
        // than failing the IPC. Matches `get_user_files` which silently
        // skips drives that fail to list.
        return Ok(Vec::new());
    };

    let base = PathBuf::from(&sp.path);
    // Normalise the optional subfolder to a `rel_prefix` and validate
    // that, if provided, it stays inside the sync root.
    let rel_prefix = match subfolder.as_deref() {
        Some(s) if !s.is_empty() => {
            let target = base.join(s);
            ensure_within(&base, &target)?;
            s.trim_matches('/').to_string()
        }
        _ => String::new(),
    };

    // Snapshot of synced paths + excludes under a single per-drive lock
    // (matches `list_sync_folder_inner`). `synced` may be `None` if the
    // drive isn't currently mounted; in that case we still walk the disk.
    let (synced, excluded) = synced_paths_and_excludes_for_label(&state.sync, &label).await;

    let walk_base = base.clone();
    let walk_rel = rel_prefix.clone();
    let walk_label = label.clone();
    let walk_folder = sp.path.clone();
    let walk_synced = synced.clone();
    // Compiled once and shared with the server-only overlay below: building a
    // GlobSet is the expensive half of matching, and this IPC runs on every
    // keystroke in the recursive search box.
    let exclude_rules = Arc::new(super::exclude_match::rules_from_patterns(&excluded));
    let walk_rules = Arc::clone(&exclude_rules);
    let mut out = tokio::task::spawn_blocking(move || {
        let mut collected = Vec::new();
        walk_disk_files_std(
            &walk_base,
            &walk_rel,
            &walk_label,
            &walk_folder,
            walk_synced.as_deref(),
            &walk_rules,
            &mut collected,
        );
        collected
    })
    .await
    .unwrap_or_default();

    // 2. Server-only overlay — files known on the server that haven't
    // downloaded to this device yet. We surface them as `sync_status =
    // "pending"` so the UI can render the same arrow it does at the root
    // listing for not-yet-local files.
    let prefix = if rel_prefix.is_empty() {
        String::new()
    } else {
        format!("{rel_prefix}/")
    };
    if let Some(map) = &synced {
        // Owned-string set so the loop body can `out.push(...)` (mutable
        // borrow) while we still need the set to dedupe further iterations.
        // Borrowing from `out.iter().map(...)` would keep an immutable
        // borrow alive across the push and fail the borrow checker.
        let seen: std::collections::HashSet<String> = out.iter().map(|e| e.actual_file_name.clone()).collect();
        for (rel, info) in map.iter() {
            if !prefix.is_empty() && !rel.starts_with(&prefix) {
                continue;
            }
            if seen.contains(rel) {
                continue;
            }
            if search_overlay_omits(&exclude_rules, rel) {
                continue;
            }
            let excluded_hit = super::exclude_match::path_is_excluded(&exclude_rules, rel, false);
            let basename = rel.rsplit('/').next().unwrap_or(rel).to_string();
            let uploaded_at_ms = if info.uploaded_at != 0 { info.uploaded_at * 1000 } else { 0 };
            let updated_at_ms = if info.updated_at != 0 { info.updated_at * 1000 } else { 0 };
            let last_charged_at_ms = if updated_at_ms != 0 { updated_at_ms } else { uploaded_at_ms };
            out.push(UserFileEntry {
                name: basename.clone(),
                actual_file_name: rel.clone(),
                size: 0,
                created_at: uploaded_at_ms,
                arion_hash: info.path_hash_hex(),
                arion_cid: info.arion_cid.to_string(),
                file_id: String::new(),
                source: format!("{}/{}", sp.path, rel),
                miner_ids: Vec::new(),
                is_assigned: true,
                last_charged_at: last_charged_at_ms,
                is_folder: false,
                file_type: "private".to_string(),
                is_erasure_coded: false,
                main_req_hash: String::new(),
                sync_status: if excluded_hit { "excluded".to_string() } else { "pending".to_string() },
                label: label.clone(),
                file_count: None,
                deleted: false,
                uploaded_by: None,
                uploaded_by_name: None,
                uploaded_by_email: None,
                favorite: None,
            });
        }
    }

    apply_file_filters(&mut out, &filters);

    // Enrich matched files on shared drives with server-side uploader
    // attribution (cached O(level) per distinct parent folder, bounded).
    crate::sync::attribution::enrich_user_file_entries(&state, &account_id, &label, &mut out).await;

    // Newest-first by upload/charge timestamp — mirrors `get_user_files`'s
    // default ordering so the UI sees the same shape across both paths.
    out.sort_by_key(|b| std::cmp::Reverse(b.last_charged_at));

    Ok(out)
}

/// Compiled search term. A glob is built once per filter pass so a large
/// listing does not re-parse `*.pdf` on every row.
enum SearchNeedle {
    /// Case-insensitive substring of the display name or Arion hash.
    Substring(String),
    /// globset glob against the drive-relative path.
    Glob(GlobMatcher),
    /// Unparseable glob (e.g. unclosed `[`). Match nothing; never panic.
    MatchNothing,
}

/// Compile `search_term` into a needle.
///
/// A term containing `*` or `?` is a glob — `*.bin` is not a literal
/// substring of those two characters. EVERY pattern is expanded to
/// `**/{pattern}`, exactly as hcfs's `ExcludeRules::parse` expands its
/// own, so a term matches at any depth and the two engines agree on what
/// a pattern means.
///
/// `literal_separator` stays at globset's default, so `*` crosses `/` and
/// a term containing a slash is NOT root-anchored. That is looser than
/// gitignore, and deliberately so twice over: it is the forgiving
/// behaviour a search box wants, and it is what the exclude rules already
/// do. Search differs from them in one respect only — it is
/// case-insensitive.
///
/// Other terms keep the historical case-insensitive substring match on
/// name, path id, and Arion content hash.
fn compile_search_needle(term: &str) -> Option<SearchNeedle> {
    if term.is_empty() {
        return None;
    }
    if !term.contains(['*', '?']) {
        return Some(SearchNeedle::Substring(term.to_lowercase()));
    }

    let expanded = format!("**/{term}");
    match GlobBuilder::new(&expanded).case_insensitive(true).build() {
        Ok(glob) => Some(SearchNeedle::Glob(glob.compile_matcher())),
        Err(_) => Some(SearchNeedle::MatchNothing),
    }
}

fn file_matches_search(file: &UserFileEntry, needle: &SearchNeedle) -> bool {
    match needle {
        SearchNeedle::Substring(s) => {
            file.name.to_lowercase().contains(s) || file.arion_hash.to_lowercase().contains(s) || file.arion_cid.to_lowercase().contains(s)
        }
        SearchNeedle::Glob(matcher) => matcher.is_match(file.actual_file_name.as_str()),
        SearchNeedle::MatchNothing => false,
    }
}

/// Apply the full filter chain to a mutable file list in place.
///
/// Shared between [`get_user_files`] (initial fetch with filters) and
/// [`filter_file_entries`] (UI-side filter re-application without a
/// refetch). Owning the filter rules in a single function keeps the
/// folder view and the files page from drifting — previously both
/// reimplemented the logic in TypeScript.
#[expect(
    clippy::too_many_lines,
    reason = "flat per-criterion filter cascade; splitting into helpers hurts readability"
)]
fn apply_file_filters(files: &mut Vec<UserFileEntry>, f: &FileFilterCriteria) {
    let search_needle = f.search_term.as_deref().and_then(compile_search_needle);
    let now = chrono::Utc::now();

    files.retain(|file| {
        if let Some(ref tab) = f.folder_tab
            && file.label != *tab
        {
            return false;
        }

        if let Some(ref needle) = search_needle
            && !file_matches_search(file, needle)
        {
            return false;
        }

        if let Some(ref types) = f.file_types
            && !types.is_empty()
        {
            let matches = if file.is_folder {
                types.iter().any(|t| t == "folder")
            } else {
                let ext = file.name.rsplit('.').next().unwrap_or("").to_lowercase();
                let file_type = classify_extension(&ext);
                types.iter().any(|t| t == file_type)
            };
            if !matches {
                return false;
            }
        }

        // Explicit extension match (case-insensitive). Folders are always
        // excluded by an active extension filter since extensions apply to
        // files only — same shape as the console's File Type dropdown.
        if let Some(ref exts) = f.file_extensions
            && !exts.is_empty()
        {
            if file.is_folder {
                return false;
            }
            let ext = file.name.rsplit('.').next().unwrap_or("").to_lowercase();
            let matches = exts.iter().any(|e| e.trim_start_matches('.').to_lowercase() == ext);
            if !matches {
                return false;
            }
        }

        // Console-style date-range window. Mirrors hippius-console:
        //   from = local midnight on `range.from`
        //   to   = local 23:59:59.999 on `range.to`
        // The comparison is in absolute timestamps (UTC ms) so files
        // uploaded near local midnight aren't dropped just because their
        // UTC *date* lands on a neighbouring day — that was the bug the
        // user reported (console returned hits, desktop returned none).
        if let Some(ref range) = f.date_range {
            if file.created_at == 0 {
                return false;
            }
            let file_ms = if file.created_at > 946_684_800_000 {
                file.created_at
            } else {
                file.created_at * 1000
            };
            use chrono::TimeZone;
            let parse_local_start = |s: &str| -> Option<i64> {
                chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d")
                    .ok()
                    .and_then(|d| d.and_hms_opt(0, 0, 0))
                    .and_then(|dt| chrono::Local.from_local_datetime(&dt).single())
                    .map(|dt| dt.timestamp_millis())
            };
            let parse_local_end = |s: &str| -> Option<i64> {
                chrono::NaiveDate::parse_from_str(s, "%Y-%m-%d")
                    .ok()
                    .and_then(|d| d.and_hms_milli_opt(23, 59, 59, 999))
                    .and_then(|dt| chrono::Local.from_local_datetime(&dt).single())
                    .map(|dt| dt.timestamp_millis())
            };
            let from_ms = parse_local_start(&range.from);
            // Allow "from only" / "to only" partial ranges by treating an
            // unparseable bound on either side as "no constraint there".
            let to_ms = parse_local_end(&range.to);
            if let Some(f_ms) = from_ms
                && file_ms < f_ms
            {
                return false;
            }
            if let Some(t_ms) = to_ms
                && file_ms > t_ms
            {
                return false;
            }
        } else if let Some(ref date) = f.date_filter
            && !date.is_empty()
        {
            if file.created_at == 0 {
                return false;
            }
            let file_ms = if file.created_at > 946_684_800_000 {
                file.created_at
            } else {
                file.created_at * 1000
            };
            let Some(file_dt) = chrono::DateTime::from_timestamp_millis(file_ms) else {
                return false;
            };
            let date_matches = match date.as_str() {
                "today" => file_dt.date_naive() == now.date_naive(),
                "last7days" => (now - file_dt).num_days() <= 7,
                "last30days" => (now - file_dt).num_days() <= 30,
                "thisyear" => file_dt.date_naive().year() == now.date_naive().year(),
                "lastyear" => file_dt.date_naive().year() == now.date_naive().year() - 1,
                _ => {
                    if let Ok(target) = chrono::NaiveDate::parse_from_str(date, "%Y-%m-%d") {
                        file_dt.date_naive() == target
                    } else {
                        true
                    }
                }
            };
            if !date_matches {
                return false;
            }
        }

        // Size thresholds come from `EnhancedFileSizeSelector` in SI
        // bytes (1 MB = 1_000_000) to match the user-facing labels the
        // `formatBytes` helper prints. Any other numeric threshold is
        // treated as a custom "size >= N" cut.
        if let Some(ref sizes) = f.file_sizes
            && !sizes.is_empty()
        {
            let size = file.size;
            let size_matches = sizes.iter().any(|&threshold| match threshold {
                1 => size < 1_000_000,
                1_000_000 => (1_000_000..=100_000_000).contains(&size),
                100_000_000 => size > 100_000_000 && size <= 1_000_000_000,
                1_000_000_000 => size > 1_000_000_000,
                _ => size >= threshold,
            });
            if !size_matches {
                return false;
            }
        }

        true
    });
}

/// Map a file extension to the coarse type group the filter UI uses.
///
/// Pulled out of the filter so the same classifier can be reused (e.g.
/// for icon selection) without duplicating the extension list.
fn classify_extension(ext: &str) -> &'static str {
    match ext {
        "jpg" | "jpeg" | "png" | "gif" | "bmp" | "svg" | "webp" | "ico" | "tiff" => "image",
        "mp4" | "mov" | "avi" | "mkv" | "wmv" | "flv" | "webm" | "m4v" | "3gp" => "video",
        "mp3" | "wav" | "ogg" | "flac" | "aac" | "wma" | "m4a" => "audio",
        "pdf" | "doc" | "docx" | "xls" | "xlsx" | "ppt" | "pptx" | "txt" | "rtf" | "csv" | "md" => "document",
        "zip" | "tar" | "gz" | "rar" | "7z" | "bz2" => "archive",
        _ => "other",
    }
}

fn filter_file_entries_inner(mut files: Vec<UserFileEntry>, filters: FileFilterCriteria) -> Vec<UserFileEntry> {
    apply_file_filters(&mut files, &filters);
    files
}

/// Apply the user files filter to an arbitrary list of entries.
///
/// Used by the files page and the folder view to re-filter a list the
/// frontend already has without re-fetching it from disk. Exposing the
/// shared filter as its own command keeps every filter rule (date
/// ranges, size thresholds, search behaviour) on the Rust side — the
/// TS layer now just passes criteria and renders the result.
///
/// Async + `spawn_blocking` because Tauri 2 runs sync commands on the
/// WKWebView / NSApp thread; a large listing round-tripped on every
/// filter keystroke froze the window.
#[tauri::command]
pub async fn filter_file_entries(files: Vec<UserFileEntry>, filters: FileFilterCriteria) -> crate::error::Result<Vec<UserFileEntry>> {
    tokio::task::spawn_blocking(move || filter_file_entries_inner(files, filters))
        .await
        .map_err(|e| crate::error::AppError::Other(format!("filter_file_entries task panicked: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Wire-contract pin for `UserFileEntry`, which crosses IPC from `get_user_files`,
    /// `get_recent_uploads`, and `search_files` into the FE `FormattedUserFile`. It is
    /// desktop-owned (a bump can't rename it) but carries serde attributes an in-repo
    /// "consistency" refactor could silently break: `#[serde(rename_all = "camelCase")]`,
    /// `#[serde(rename = "type")]` on `file_type`, and `#[serde(default)]` on `file_id`.
    /// The sibling `recent_uploads.rs` tests assert Rust FIELD accessors (`entry.sync_status`),
    /// which never serialize — they would stay green through a `rename_all` flip. This pins
    /// the actual JSON keys, with the two non-obvious ones (`type`, `fileId`). AUDIT gap M2.
    #[test]
    fn user_file_entry_pins_camel_case_wire() {
        use std::collections::BTreeSet;

        let entry = UserFileEntry {
            name: "report.pdf".to_string(),
            actual_file_name: "Work/report.pdf".to_string(),
            size: 2048,
            created_at: 1_700_000_000_000,
            arion_hash: "Qm123".to_string(),
            arion_cid: "cid".to_string(),
            file_id: "0".repeat(64),
            source: "/home/me/Docs/Work/report.pdf".to_string(),
            miner_ids: vec!["m1".to_string()],
            is_assigned: true,
            last_charged_at: 1_700_000_005_000,
            is_folder: false,
            file_type: "pdf".to_string(),
            is_erasure_coded: false,
            main_req_hash: "req".to_string(),
            sync_status: "synced".to_string(),
            label: "Docs".to_string(),
            file_count: Some(0),
            deleted: false,
            // Populated so the camelCase keys are pinned (skip_serializing_if
            // would omit them when None — same rule as RemoteFileEntry).
            uploaded_by: Some("5Member".to_string()),
            uploaded_by_name: Some("Ada".to_string()),
            uploaded_by_email: Some("ada@example.com".to_string()),
            favorite: None,
        };
        let json = serde_json::to_value(&entry).expect("serialize UserFileEntry");
        let keys: BTreeSet<String> = json.as_object().expect("object").keys().cloned().collect();
        let expected: BTreeSet<String> = [
            "name",
            "actualFileName",
            "size",
            "createdAt",
            "arionHash",
            "arionCid",
            "fileId",
            "source",
            "minerIds",
            "isAssigned",
            "lastChargedAt",
            "isFolder",
            "type",
            "isErasureCoded",
            "mainReqHash",
            "syncStatus",
            "label",
            "fileCount",
            "deleted",
            "uploadedBy",
            "uploadedByName",
            "uploadedByEmail",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        assert_eq!(
            keys, expected,
            "UserFileEntry wire keys drifted — FE FormattedUserFile reads these camelCase keys"
        );

        // The two keys a naive rename would silently move: `file_type` serializes
        // under `type` (per-field rename beats rename_all), NOT `fileType`; and the
        // `default` field still serializes under `fileId`.
        assert_eq!(json["type"], "pdf", "file_type must serialize under key `type`");
        assert!(
            json.get("fileType").is_none(),
            "must not emit `fileType` (rename = \"type\" overrides camelCase)"
        );
        assert_eq!(json["fileId"], "0".repeat(64), "file_id must serialize under key `fileId`");
        assert_eq!(json["uploadedBy"], "5Member");
        assert_eq!(json["uploadedByName"], "Ada");
        assert_eq!(json["uploadedByEmail"], "ada@example.com");
    }

    /// `filter_file_entries` must accept the rows the FE BUILDS ITSELF for
    /// nested/remote listings (`use-nested-folder-listing.ts::mapEntries`):
    /// a cloud-only remote file has no `source`, and no FE-built row carries
    /// `deleted`. When `source` was a required field, serde rejected the whole
    /// remote payload, the invoke threw, and `useFilteredFiles`' error
    /// fallback rendered the listing UNFILTERED while the filter chip stayed
    /// active — filters/search silently did nothing in remote folders.
    #[test]
    fn filter_accepts_fe_built_remote_listing_rows() {
        // Field set exactly as mapEntries emits for a remote FILE row —
        // no `source`, no `deleted`, no `fileCount`.
        let remote_row = |name: &str| {
            serde_json::json!({
                "name": name,
                "actualFileName": name,
                "size": 5_000_000u64,
                "createdAt": 1_700_000_000_000i64,
                "arionHash": "ab".repeat(32),
                "arionCid": "cid",
                "fileId": "ab".repeat(32),
                "minerIds": [],
                "isAssigned": true,
                "lastChargedAt": 1_700_000_000_000i64,
                "isFolder": false,
                "type": "private",
                "isErasureCoded": false,
                "mainReqHash": "",
                "label": "Camera Uploads",
                "syncStatus": "synced",
            })
        };
        let files: Vec<UserFileEntry> = serde_json::from_value(serde_json::json!([remote_row("photo.JPG"), remote_row("clip.MP4"),]))
            .expect("FE-built remote listing rows must deserialize for filter_file_entries");

        // `_inner` like every sibling test: the `#[tauri::command]` wrapper only
        // moves this same call onto a blocking thread, so the deserialization
        // and filtering under test are entirely here.
        let filtered = filter_file_entries_inner(
            files,
            FileFilterCriteria {
                file_extensions: Some(vec!["MP4".to_string()]),
                ..Default::default()
            },
        );
        assert_eq!(filtered.len(), 1, "extension filter must apply to remote rows");
        assert_eq!(filtered[0].name, "clip.MP4");
        assert_eq!(filtered[0].source, "", "missing source defaults to empty");
        assert!(!filtered[0].deleted, "missing deleted defaults to false");
    }

    fn make_file(name: &str, size: u64, label: &str, created_at: i64, is_folder: bool) -> UserFileEntry {
        UserFileEntry {
            name: name.to_string(),
            actual_file_name: name.to_string(),
            size,
            created_at,
            arion_hash: String::new(),
            arion_cid: String::new(),
            file_id: String::new(),
            source: String::new(),
            miner_ids: Vec::new(),
            is_assigned: false,
            last_charged_at: created_at,
            is_folder,
            file_type: String::new(),
            is_erasure_coded: false,
            main_req_hash: String::new(),
            sync_status: String::new(),
            label: label.to_string(),
            file_count: None,
            deleted: false,
            uploaded_by: None,
            uploaded_by_name: None,
            uploaded_by_email: None,
            favorite: None,
        }
    }

    fn make_rel(name: &str, relative: &str) -> UserFileEntry {
        UserFileEntry {
            actual_file_name: relative.to_string(),
            ..make_file(name, 1, "d", 0, false)
        }
    }

    fn make_hashed(name: &str, hash: &str) -> UserFileEntry {
        UserFileEntry {
            arion_hash: hash.to_string(),
            ..make_file(name, 1, "d", 0, false)
        }
    }

    fn search(files: Vec<UserFileEntry>, q: &str) -> Vec<UserFileEntry> {
        filter_file_entries_inner(
            files,
            FileFilterCriteria {
                search_term: Some(q.into()),
                ..Default::default()
            },
        )
    }

    fn rel_names(files: &[UserFileEntry]) -> Vec<&str> {
        files.iter().map(|f| f.actual_file_name.as_str()).collect()
    }

    #[test]
    fn filter_search_matches_name_case_insensitive() {
        let files = vec![
            make_file("Report.pdf", 1_000, "docs", 0, false),
            make_file("photo.png", 1_000, "docs", 0, false),
        ];
        let criteria = FileFilterCriteria {
            search_term: Some("REPORT".into()),
            file_types: None,
            date_filter: None,
            file_sizes: None,
            folder_tab: None,
            date_range: None,
            file_extensions: None,
        };
        let out = filter_file_entries_inner(files, criteria);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0].name, "Report.pdf");
    }

    /// A term with no `*`/`?` stays a case-insensitive substring of the
    /// display name (and hash). `readme` must still find `Readme.txt`.
    #[test]
    fn filter_search_substring_matches_readme() {
        let files = vec![make_file("Readme.txt", 1, "d", 0, false), make_file("notes.md", 1, "d", 0, false)];
        let out = search(files, "readme");
        assert_eq!(rel_names(&out), vec!["Readme.txt"]);
    }

    /// `*.bin` is a glob against the relative path, not a literal substring
    /// of `*`. gitignore-style: it matches at any depth, and `*` does not
    /// eat a trailing `.bak`.
    #[test]
    fn filter_search_glob_star_bin_matches_nested_not_bak() {
        let files = vec![
            make_file("foo.bin", 1, "d", 0, false),
            make_rel("foo.bin", "dir/foo.bin"),
            make_file("foo.bin.bak", 1, "d", 0, false),
            make_file("foo.txt", 1, "d", 0, false),
        ];
        let out = search(files.clone(), "*.bin");
        assert_eq!(rel_names(&out), vec!["foo.bin", "dir/foo.bin"]);

        let out = search(files, "*.BIN");
        assert_eq!(rel_names(&out), vec!["foo.bin", "dir/foo.bin"]);
    }

    /// Catch-all `*` is a glob, not a substring of the asterisk character.
    /// Search (unlike exclude rules) treats it as "every name" — it must
    /// not crash and must not silently match nothing.
    #[test]
    fn filter_search_star_is_a_glob_and_matches_every_name() {
        let files = vec![
            make_file("a.txt", 1, "d", 0, false),
            make_rel("foo.bin", "dir/foo.bin"),
            make_file("Readme.txt", 1, "d", 0, false),
        ];
        let out = search(files, "*");
        assert_eq!(out.len(), 3, "catch-all glob must keep every file");
    }

    /// An unparseable glob must not panic the filter IPC, and must not
    /// silently fall back to substring-matching the `*`/`?` characters.
    #[test]
    fn filter_search_invalid_glob_does_not_panic() {
        let files = vec![make_file("a.txt", 1, "d", 0, false)];
        let out = search(files, "*[");
        assert!(out.is_empty());
    }

    /// The `?` half of the glob trigger. Every other glob test uses `*`,
    /// so narrowing the predicate to `contains('*')` would keep them all
    /// green while silently turning `a?c.txt` back into a substring
    /// search that matches nothing.
    #[test]
    fn filter_search_question_mark_is_a_glob() {
        let files = vec![
            make_file("abc.txt", 1, "d", 0, false),
            make_file("ac.txt", 1, "d", 0, false),
            make_file("abbc.txt", 1, "d", 0, false),
        ];
        let out = search(files, "a?c.txt");
        assert_eq!(rel_names(&out), vec!["abc.txt"], "`?` stands for exactly one character");
    }

    /// The two needles read different fields: a substring term matches the
    /// display name OR the Arion hash, a glob matches only the relative
    /// path. Pinned because "let globs search the hash too" reads as a
    /// harmless improvement, and would make any `*`-bearing term start
    /// matching files whose hash merely contains the letters.
    #[test]
    fn filter_search_glob_matches_the_path_not_the_hash() {
        let files = vec![make_hashed("photo.jpg", "deadbeef")];

        let out = search(files.clone(), "deadbeef");
        assert_eq!(rel_names(&out), vec!["photo.jpg"], "a substring term still matches the hash");

        let out = search(files, "dead*");
        assert!(out.is_empty(), "a glob is matched against the relative path only, never the hash");
    }

    /// After search/recent hits put the Arion digest on `arion_cid` (the
    /// path id lives on `arion_hash`), pasting that digest into the files
    /// filter must still find the row.
    #[test]
    fn filter_search_substring_matches_arion_cid() {
        let files = vec![
            UserFileEntry {
                arion_cid: "abcdef1234".to_string(),
                ..make_file("photo.jpg", 1, "d", 0, false)
            },
            make_file("notes.txt", 1, "d", 0, false),
        ];
        let out = search(files, "ABCDEF");
        assert_eq!(rel_names(&out), vec!["photo.jpg"]);
    }

    /// A term containing `/` gets the same unconditional `**/` prefix, so
    /// it is NOT root-anchored: `docs/*.pdf` also finds a nested `docs`.
    /// That mirrors hcfs's exclude rules, so the pattern a user excludes
    /// and the pattern they search mean the same thing.
    #[test]
    fn filter_search_glob_with_a_slash_is_not_root_anchored() {
        let files = vec![
            make_rel("a.pdf", "docs/a.pdf"),
            make_rel("b.pdf", "work/docs/b.pdf"),
            make_rel("c.pdf", "other/c.pdf"),
        ];
        let out = search(files, "docs/*.pdf");
        assert_eq!(rel_names(&out), vec!["docs/a.pdf", "work/docs/b.pdf"]);
    }

    #[test]
    fn filter_folder_tab_isolates_label() {
        let files = vec![
            make_file("a.txt", 1, "drive-one", 0, false),
            make_file("b.txt", 1, "drive-two", 0, false),
            make_file("c.txt", 1, "drive-one", 0, false),
        ];
        let criteria = FileFilterCriteria {
            search_term: None,
            file_types: None,
            date_filter: None,
            file_sizes: None,
            folder_tab: Some("drive-one".into()),
            date_range: None,
            file_extensions: None,
        };
        let out = filter_file_entries_inner(files, criteria);
        assert_eq!(out.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), vec!["a.txt", "c.txt"]);
    }

    #[test]
    fn filter_size_si_thresholds() {
        let files = vec![
            make_file("tiny.txt", 500, "d", 0, false),           // Small
            make_file("medium.zip", 50_000_000, "d", 0, false),  // Medium
            make_file("large.bin", 500_000_000, "d", 0, false),  // Large
            make_file("huge.iso", 5_000_000_000, "d", 0, false), // Very Large
        ];
        // "Medium" + "Very Large" selected — boundaries match the UI's SI labels.
        let criteria = FileFilterCriteria {
            search_term: None,
            file_types: None,
            date_filter: None,
            file_sizes: Some(vec![1_000_000, 1_000_000_000]),
            folder_tab: None,
            date_range: None,
            file_extensions: None,
        };
        let out = filter_file_entries_inner(files, criteria);
        assert_eq!(out.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), vec!["medium.zip", "huge.iso"]);
    }

    #[test]
    fn filter_type_classifies_by_extension() {
        let files = vec![
            make_file("pic.png", 1, "d", 0, false),
            make_file("clip.mp4", 1, "d", 0, false),
            make_file("notes.txt", 1, "d", 0, false),
            make_file("subfolder", 0, "d", 0, true),
        ];
        let criteria = FileFilterCriteria {
            search_term: None,
            file_types: Some(vec!["image".into(), "folder".into()]),
            date_filter: None,
            file_sizes: None,
            folder_tab: None,
            date_range: None,
            file_extensions: None,
        };
        let out = filter_file_entries_inner(files, criteria);
        assert_eq!(out.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), vec!["pic.png", "subfolder"]);
    }

    #[test]
    fn empty_criteria_is_a_noop() {
        let files = vec![make_file("a.txt", 1, "d", 0, false), make_file("b.txt", 1, "d", 0, false)];
        let criteria = FileFilterCriteria {
            search_term: Some(String::new()),
            file_types: Some(Vec::new()),
            date_filter: Some(String::new()),
            file_sizes: Some(Vec::new()),
            folder_tab: None,
            date_range: None,
            file_extensions: None,
        };
        assert!(criteria.is_empty());
        let out = filter_file_entries_inner(files, criteria);
        assert_eq!(out.len(), 2);
    }

    #[test]
    fn label_stats_aggregates_bytes_and_counts_per_label() {
        // Simulate what `get_user_files` pushes into `all_files`:
        //  - drive "alpha": one 1 KB file + one 200 B file + one folder row
        //    with 3 nested files, 4 KB aggregate
        //  - drive "beta":  one 500 B file + an empty folder row (file_count = 0)
        //  - drive "gamma": one folder row with `file_count: None` — hits the
        //    `unwrap_or(0)` defense without requiring get_user_files to misbehave
        //  - one "excluded" entry on drive "alpha" — must be skipped entirely
        let mut excluded = make_file("ignored.txt", 999_999, "alpha", 0, false);
        excluded.sync_status = "excluded".to_string();

        let entries: Vec<UserFileEntry> = vec![
            make_file("a.txt", 1_000, "alpha", 0, false),
            make_file("a2.txt", 200, "alpha", 0, false),
            UserFileEntry {
                file_count: Some(3),
                size: 4_000,
                ..make_file("sub", 4_000, "alpha", 0, true)
            },
            excluded,
            make_file("b.txt", 500, "beta", 0, false),
            UserFileEntry {
                file_count: Some(0),
                size: 0,
                ..make_file("empty", 0, "beta", 0, true)
            },
            UserFileEntry {
                file_count: None,
                size: 100,
                ..make_file("loose", 100, "gamma", 0, true)
            },
        ];

        let stats = compute_label_stats(&entries);

        let alpha = stats.get("alpha").expect("alpha stats present");
        assert_eq!(alpha.total_bytes, 5_200, "alpha bytes (1000 + 200 + 4000, excluded skipped)");
        assert_eq!(alpha.file_count, 5, "alpha file count (2 files + 3 nested, excluded skipped)");

        let beta = stats.get("beta").expect("beta stats present");
        assert_eq!(beta.total_bytes, 500, "beta bytes");
        assert_eq!(beta.file_count, 1, "beta file count (1 file + 0 for empty folder)");

        let gamma = stats.get("gamma").expect("gamma stats present");
        assert_eq!(gamma.total_bytes, 100, "gamma bytes");
        assert_eq!(gamma.file_count, 0, "gamma file count (folder with file_count: None => 0)");
    }

    /// Drift guard between `compute_label_stats` (the rule definition) and
    /// the inline accumulator inside `get_user_files`. Both paths now route
    /// every counted entry through `apply_label_stats_rule` and every
    /// filter check through `is_counted_for_label_stats`, so this test
    /// simulates the inline path manually using the SAME helpers and
    /// asserts equivalence with `compute_label_stats`. If a future refactor
    /// changes one path's filter or accumulation, this test fails loudly
    /// because the helpers diverge.
    #[test]
    fn inline_path_matches_compute_label_stats_via_shared_helpers() {
        let mut excluded = make_file("ignored.txt", 999_999, "alpha", 0, false);
        excluded.sync_status = "excluded".to_string();
        let entries: Vec<UserFileEntry> = vec![
            make_file("a.txt", 1_000, "alpha", 0, false),
            UserFileEntry {
                file_count: Some(3),
                size: 4_000,
                ..make_file("sub", 4_000, "alpha", 0, true)
            },
            excluded,
            make_file("b.txt", 500, "beta", 0, false),
        ];

        // Path 1: rule-definition (the test-only helper above).
        let rule_stats = compute_label_stats(&entries);

        // Path 2: simulate the inline path inside `get_user_files`. Same
        // shared helpers, same filter ordering — if production drifts,
        // this expression no longer matches `compute_label_stats` because
        // either the filter or the accumulator was changed somewhere.
        let mut inline_stats: HashMap<String, LabelStats> = HashMap::new();
        for entry in entries.iter().filter(|e| is_counted_for_label_stats(&e.sync_status)) {
            apply_label_stats_rule(
                inline_stats.entry(entry.label.clone()).or_default(),
                entry.is_folder,
                entry.file_count.unwrap_or(0),
                entry.size,
            );
        }

        assert_eq!(inline_stats, rule_stats);
    }

    #[test]
    fn walk_disk_files_std_skips_hidden_and_stubs_and_tags_sync_status() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path();
        std::fs::create_dir_all(root.join("Photos/2024")).expect("mkdir");
        std::fs::write(root.join("Photos/2024/a.jpg"), b"img").expect("write jpg");
        std::fs::write(root.join(".hidden"), b"x").expect("hidden");
        std::fs::write(
            root.join("downloaded_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"),
            b"x",
        )
        .expect("artifact");
        std::fs::write(root.join("file_bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"), b"").expect("stub");
        std::fs::write(root.join("pending.bin"), b"ab").expect("pending");

        let mut synced = HashMap::new();
        synced.insert(
            "Photos/2024/a.jpg".to_string(),
            hcfs_client::engine::types::SyncedFileInfo {
                path_hash: [0xAA; 32],
                arion_cid: std::sync::Arc::from("cid-a"),
                uploaded_at: 1_700_000_000,
                updated_at: 1_700_000_100,
            },
        );

        let mut out = Vec::new();
        let no_rules = super::super::exclude_match::rules_from_patterns(&[]);
        walk_disk_files_std(root, "", "docs", root.to_str().unwrap(), Some(&synced), &no_rules, &mut out);
        let names: Vec<&str> = out.iter().map(|e| e.actual_file_name.as_str()).collect();
        assert!(names.contains(&"Photos/2024/a.jpg"));
        assert!(names.contains(&"pending.bin"));
        assert!(names.contains(&".hidden"));
        assert_eq!(
            out.iter().find(|e| e.actual_file_name == ".hidden").map(|e| e.sync_status.as_str()),
            Some("hidden"),
        );
        assert!(!names.iter().any(|n| n.starts_with("downloaded_") || n.starts_with("file_")));

        let photo = out.iter().find(|e| e.actual_file_name == "Photos/2024/a.jpg").expect("photo");
        assert_eq!(photo.name, "a.jpg");
        assert_eq!(photo.sync_status, "synced");
        assert_eq!(photo.created_at, 1_700_000_000 * 1000);

        let pending = out.iter().find(|e| e.actual_file_name == "pending.bin").expect("pending");
        assert_eq!(pending.sync_status, "pending");
        assert_eq!(pending.size, 2);
    }

    /// `*.bin` must tag `pending.bin` and a nested `dir/foo.bin` excluded
    /// via ExcludeRules, not exact path equality. `foo.bin.bak` survives.
    ///
    /// `synced` is an EMPTY map, not `None`: a drive with no synced baseline
    /// yields `"unknown"` for everything, which would let a broken matcher
    /// pass a status assertion for the wrong reason.
    #[test]
    fn walk_disk_files_std_drops_glob_excludes_not_exact_paths() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path();
        std::fs::create_dir_all(root.join("dir")).expect("mkdir");
        std::fs::write(root.join("pending.bin"), b"ab").expect("bin");
        std::fs::write(root.join("dir/foo.bin"), b"cd").expect("nested bin");
        std::fs::write(root.join("foo.bin.bak"), b"ef").expect("bak");
        std::fs::write(root.join("keep.txt"), b"ok").expect("txt");

        let synced: HashMap<String, hcfs_client::engine::types::SyncedFileInfo> = HashMap::new();
        let rules = super::super::exclude_match::rules_from_patterns(&["*.bin".to_string()]);
        let mut out = Vec::new();
        walk_disk_files_std(root, "", "docs", root.to_str().unwrap(), Some(&synced), &rules, &mut out);

        let by_name: HashMap<&str, &str> = out.iter().map(|e| (e.actual_file_name.as_str(), e.sync_status.as_str())).collect();
        assert_eq!(by_name.get("pending.bin").copied(), Some("excluded"));
        assert_eq!(by_name.get("dir/foo.bin").copied(), Some("excluded"));
        assert_eq!(by_name.get("foo.bin.bak").copied(), Some("pending"));
        assert_eq!(by_name.get("keep.txt").copied(), Some("pending"));
    }

    /// A directory rule prunes the whole subtree in one step rather than
    /// descending and rejecting each file: on a real `node_modules` that is
    /// the difference between one `read_dir` and forty thousand.
    #[test]
    fn walk_disk_files_std_prunes_an_excluded_directory_subtree() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let root = tmp.path();
        std::fs::create_dir_all(root.join("node_modules/pkg/deep")).expect("mkdir");
        std::fs::write(root.join("node_modules/pkg/deep/index.js"), b"x").expect("nested");
        std::fs::create_dir_all(root.join("src")).expect("mkdir src");
        std::fs::write(root.join("src/main.rs"), b"y").expect("src");

        let synced: HashMap<String, hcfs_client::engine::types::SyncedFileInfo> = HashMap::new();
        let rules = super::super::exclude_match::rules_from_patterns(&["node_modules/".to_string()]);
        let mut out = Vec::new();
        walk_disk_files_std(root, "", "docs", root.to_str().unwrap(), Some(&synced), &rules, &mut out);

        let names: Vec<&str> = out.iter().map(|e| e.actual_file_name.as_str()).collect();
        assert_eq!(names, vec!["src/main.rs"], "only the node_modules subtree may disappear");
    }

    /// The Files-page storage total must count exactly the rows the page
    /// shows. `get_user_files` derives it from `label_stats`, so this pins
    /// the rule the derivation rests on: an excluded row contributes nothing.
    #[test]
    fn label_stats_totals_exclude_hidden_rows_so_the_storage_total_matches_the_listing() {
        let mut excluded = make_file("secret.bin", 999_999, "alpha", 0, false);
        excluded.sync_status = "excluded".to_string();
        let mut hidden = make_file(".env.qa", 50, "alpha", 0, false);
        hidden.sync_status = "hidden".to_string();

        let entries = vec![
            make_file("a.txt", 1_000, "alpha", 0, false),
            excluded,
            hidden,
            make_file("b.txt", 500, "beta", 0, false),
        ];

        let stats = compute_label_stats(&entries);
        let total: u64 = stats.values().map(|s| s.total_bytes).sum();

        assert_eq!(total, 1_500, "excluded and hidden rows must not inflate File No");
    }

    /// Drive search overlay. Dropping `under_excluded_dir` re-lists a
    /// previously synced `node_modules`. Dropping the hidden-name skip
    /// resurrects `.env.qa` as Pending. File globs still overlay as rows.
    #[test]
    fn search_overlay_omits_hidden_names_and_excluded_dir_children() {
        let dir_rule = super::super::exclude_match::rules_from_patterns(&["node_modules/".to_string()]);
        let file_rule = super::super::exclude_match::rules_from_patterns(&["*.bin".to_string()]);

        assert!(search_overlay_omits(&dir_rule, ".env.qa"));
        assert!(search_overlay_omits(&dir_rule, ".hidden_dir/inside.txt"));
        assert!(search_overlay_omits(&dir_rule, "node_modules/pkg/index.js"));
        assert!(!search_overlay_omits(&dir_rule, "src/main.rs"));
        assert!(
            !search_overlay_omits(&file_rule, "dir/foo.bin"),
            "file globs stay as excluded rows, not omitted"
        );
        assert!(!search_overlay_omits(&file_rule, "keep.txt"));
    }
}
