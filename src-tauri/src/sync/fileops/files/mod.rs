//! File and folder operations on the local sync folder.
//!
//! Split from the former flat `files.rs` into sub-domain submodules. Every item
//! the rest of the crate referenced as `crate::sync::files::X` is re-exported
//! here so external call sites (main.rs's IPC handler list, lifecycle.rs,
//! session_restore.rs, paths.rs, recent_uploads.rs) keep resolving unchanged —
//! this is a move-only refactor with no behavioral change.
//!
//! Cross-submodule private helpers (`ensure_within`, `derive_relative_name`,
//! `copy_dir_recursive`, the `synced_paths_*` reads, exclude-glob matching in
//! `exclude_match`) are `pub(super)` in their home submodule and reached by
//! siblings via `super::<mod>::<item>`; they are deliberately NOT re-exported
//! here. `dir_stats_recursive` is the exception: `pub(crate)` so billing's
//! storage-overview lag probe uses the same walk as the Files header (same
//! hidden-file skip, same cache).

mod add;
mod asset_scope;
mod delete;
mod dir_stats;
mod exclude_match;
mod export_zip;
mod listing;
// `pub(crate)` so the browsed-drive move (`remote_move`) shares its
// path checks and clash rules rather than keeping a second copy.
pub(crate) mod move_entries;
mod new_folder;
// `pub(crate)` so every walk that uploads a local tree (the remote folder
// upload, the outside-folder share scan in `shares::folder_scan`) shares
// the hidden-name and symlink rule rather than writing a second copy of it.
pub(crate) mod pathops;
mod recent;
mod refused_rows;
mod rename;
mod resolve;
mod synced_state;
// `pub(crate)` so the upload to a drive not synced here (`remote_upload`)
// applies the same clash rules as an add to a drive synced here.
pub(crate) mod upload_clash;
mod user_files;

pub use add::{AddFilesResult, AddFolderResult, add_file, add_files, add_folder};
pub use asset_scope::{allow_asset_directory, allow_asset_scope};
pub use delete::{DeleteFilesResult, FileDeleteError, FileDeleteRequest, delete_files};
pub(crate) use delete::{links_to_turn_off, turn_off_links};
pub use export_zip::export_folder_zip;
pub use listing::{FileEntry, GroupedListing, list_sync_folder, list_sync_folder_grouped, list_sync_folder_grouped_inner};
pub use move_entries::{MoveEntriesRequest, MoveEntriesResult, move_entries};
pub use new_folder::create_sync_folder;
pub use recent::{RecentFile, get_recent_files};
pub use rename::{FileRenameRequest, RenameEntryResult, rename_entry};
pub use resolve::{FilePathInfo, export_file, resolve_file_info, resolve_file_path};
pub use upload_clash::find_upload_clashes;
pub use user_files::{
    DateRangeFilter, FileFilterCriteria, LabelStats, UserFileEntry, UserFilesResult, filter_file_entries, get_user_files, search_user_files_recursive,
};

// Reachable from `crate::sync::lifecycle` as `crate::sync::files::X`, matching
// these helpers' original `pub(super)` (= `crate::sync`) visibility.
pub(in crate::sync) use add::{compute_startup_pending_summary, refuse_picked_link, sum_regular_file_bytes};
pub(crate) use dir_stats::{dir_stats_for_sync_root, dir_stats_recursive};
pub(in crate::sync) use dir_stats::{invalidate_dir_stats_after_cycle, invalidate_dir_stats_for_change, invalidate_dir_stats_under};
