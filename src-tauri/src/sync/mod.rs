//! File synchronization system.
//!
//! Contains the HCFS drive manager, multi-drive sync engine, progress tracking,
//! file operations, and all sync-related IPC commands.
//!
//! The submodules are organized into six private sub-domain groups — `drive`,
//! `projection`, `fileops`, `migrate`, `failure`, and `shared`. Every submodule
//! is re-exported here so the established `crate::sync::<module>::<item>` paths
//! keep resolving unchanged: the grouping is an organizational layer over the
//! file tree, not a path change. Add a new submodule to its group's `<group>.rs`
//! and re-export it below.

mod drive;
mod failure;
mod fileops;
mod migrate;
mod projection;
mod shared;

pub use drive::{
    config, control, device, drive_status, empty_remote_prompt, exclude_literal, first_folder, identity, lifecycle, lifecycle_guard, mass_delete,
    paths, root_host, selective,
};
pub use failure::{
    credits_exhausted, empty_remote, error_notify, failure_commands, failure_repo, failure_tracking, folder_restore_notify, mass_delete_hold,
};
pub use fileops::{
    attribution, cloud_drive, drive_move, drive_summaries, favorites, files, folders, listing_cache, part_hashes, recent_uploads, rekey_probe,
    remote, remote_move, remote_rename, remote_upload, trash,
};
pub use migrate::{
    folder_entries_backfill, folder_entries_materialize, folder_entries_reconcile, relative_path_backfill, relative_path_backfill_reset,
    user_stopped_migration, user_stopped_reversal,
};
pub use projection::{events, intent, logic, preparing, progress, status, sync_state, tauri_bridge, upload_processing};
pub use shared::{chunk_reclaim, mnemonic, region};
