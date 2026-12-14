//! File and folder operations over synced drives.
//!
//! Submodules are re-exported at `crate::sync::<module>` from `sync/mod.rs`,
//! so this grouping is an organizational layer over the file tree, not a path change.

pub mod attribution;
pub mod cloud_drive;
pub mod drive_move;
pub mod drive_summaries;
pub mod favorites;
pub mod files;
pub mod folders;
pub mod listing_cache;
pub mod part_hashes;
pub mod recent_uploads;
pub mod rekey_probe;
pub mod remote;
pub mod remote_move;
pub mod remote_rename;
pub mod remote_upload;
pub mod trash;
