//! Drive lifecycle, registration, and per-drive configuration.
//!
//! Submodules are re-exported at `crate::sync::<module>` from `sync/mod.rs`,
//! so this grouping is an organizational layer over the file tree, not a path change.

pub mod config;
pub mod control;
pub mod device;
pub mod drive_status;
pub mod empty_remote_prompt;
pub mod exclude_literal;
pub mod first_folder;
pub mod identity;
pub mod lifecycle;
pub mod lifecycle_guard;
pub mod mass_delete;
pub mod paths;
pub mod root_host;
pub mod selective;
