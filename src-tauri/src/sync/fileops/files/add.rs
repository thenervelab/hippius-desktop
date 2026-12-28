//! Adding files and folders to a sync drive (single, batch, and folder).
//!
//! Owns the upload byte/count walkers used by the startup pending summary and
//! the credit gate.

use super::delete::FileDeleteError;
use super::dir_stats::invalidate_dir_stats_for_change;
use super::move_entries::ClashChoice;
use super::pathops::{copy_dir_recursive, is_engine_hidden_name};
use super::upload_clash::{self, Placement};
use crate::error::Result;
use hcfs_client::engine::runner::trigger_sync;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter};
use tracing::{info, warn};

/// Listing-form `(drive root, destination directory)` for an add.
///
/// The drive path exactly as the frontend passed it, optionally joined with
/// the subfolder, and never canonicalized: the dir-stats cache is keyed by the
/// paths `list_sync_folder` builds, and that listing does not canonicalize, so
/// a `/private/var/…` key would never match the `/var/…` rows a macOS listing
/// wrote. The add itself still copies through the canonicalized destination —
/// this pair exists only to name the cache rows the add invalidates.
fn listing_add_paths(sync_path: &str, subfolder: Option<&str>) -> (PathBuf, PathBuf) {
    let root = PathBuf::from(sync_path);
    let dest = subfolder.map_or_else(|| root.clone(), |sub| root.join(sub));
    (root, dest)
}

/// Hidden staging sibling to copy into before `rename`ing onto a dest.
///
/// The live file watcher fires on every write into a watched tree.
/// hcfs-client skips `.*` names in `collect_files`, so a 35 GB copy
/// into `.hippius-incoming-*` is not hashed mid-flight; `rename`
/// then makes the result visible complete, in one atomic step.
///
/// Always a sibling — same directory, therefore same filesystem — because
/// that is what makes the `rename` atomic rather than a copy.
fn incoming_staging_path(dest: &Path) -> PathBuf {
    let parent = dest.parent().unwrap_or(dest);
    let stem = dest.file_name().and_then(|n| n.to_str()).unwrap_or("folder");
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_nanos());
    parent.join(format!(".hippius-incoming-{stem}-{unique}"))
}

/// Copy `source` onto `dest`.
///
/// New dest: copy into a hidden sibling then `rename` into place so the
/// watcher does not scan a growing tree. Existing dest: in-place merge
/// (two uploads of the same folder name).
async fn copy_tree_into_sync_dest(source: &Path, dest: &Path) -> Result<()> {
    if tokio::fs::try_exists(dest).await.unwrap_or(false) {
        return copy_dir_recursive(source, dest, 0).await;
    }
    let staging = incoming_staging_path(dest);
    match copy_dir_recursive(source, &staging, 0).await {
        Ok(()) => match tokio::fs::rename(&staging, dest).await {
            Ok(()) => Ok(()),
            Err(e) => {
                let _ = tokio::fs::remove_dir_all(&staging).await;
                Err(crate::error::AppError::Io(e))
            }
        },
        Err(e) => {
            let _ = tokio::fs::remove_dir_all(&staging).await;
            Err(e)
        }
    }
}

async fn create_dir_all_spawn(path: PathBuf) -> Result<()> {
    tokio::task::spawn_blocking(move || std::fs::create_dir_all(path))
        .await
        .map_err(|e| crate::error::AppError::Other(format!("Join error creating dir: {e}")))??;
    Ok(())
}

/// Pure file-copy implementation, no eligibility check. The check is
/// performed at the IPC boundary by `add_file` (single-file path) or
/// `add_files` (batch path), and the inner helper is called from both
/// without re-checking — see the call sites for the rationale.
///
/// Takes an already-canonicalized parent directory so a batch caller can
/// canonicalize once outside the loop instead of paying the `realpath`
/// syscall per file (10–100 ms each on slow filesystems).
// Error-taxonomy convention for this module: rejected name/path input (bad name,
// traversal, path-escape, self-add, unconfirmed overwrite) is `Validation` (the FE
// renders the message); filesystem faults (copy / canonicalize / create_dir) are
// `Io` (#[from], via `?` where control flow allows, else `Io(e)` in a
// cleanup-then-return arm).
fn already_exists_message(name: &str) -> String {
    format!("A file named \"{name}\" already exists in this folder")
}

/// Refuse to clobber an existing dest unless the caller asked to replace.
///
/// `try_exists` failing is fail-closed: we do not overwrite when we cannot
/// tell whether the dest is there (H-097).
async fn refuse_unconfirmed_overwrite(dest: &Path, name: &str, overwrite: bool) -> Result<()> {
    if overwrite {
        return Ok(());
    }
    match tokio::fs::try_exists(dest).await {
        Ok(false) => Ok(()),
        Ok(true) => Err(crate::error::AppError::Validation(already_exists_message(name))),
        Err(e) => Err(crate::error::AppError::Io(e)),
    }
}

/// Why a picked symlink is not added. A copy would follow the link and put
/// the bytes of whatever it points at into the drive, a file the person did
/// not pick; folder uploads already skip links for the same reason.
fn symlink_refused_message(name: &str) -> String {
    format!("\"{name}\" is a shortcut to another file, so it wasn't added. Add the file it points to instead.")
}

/// The folder counterpart of [`symlink_refused_message`]: copying through a
/// linked folder would upload everything under its target, which can sit
/// anywhere on disk (F-24).
fn symlinked_folder_refused_message(name: &str) -> String {
    format!("\"{name}\" is a shortcut to another folder, so it wasn't added. Add the folder it points to instead.")
}

/// `path` with trailing separators and `.` parts folded away, for an lstat
/// that must not follow a link. The OS resolves a link spelled `Photos/` or
/// `Photos/.` before `lstat` sees it, so a link picked that way would read
/// as a plain folder; `Path::components` drops both, and is also how
/// `file_name` and the copy name the pick.
fn link_probe_path(path: &Path) -> PathBuf {
    path.components().collect()
}

/// Refuse a picked path that is itself a symlink (or, on Windows, a
/// junction: std reports both as `is_symlink`). Every add path calls this on
/// what the person picked, before sizing or copying, so no link is ever
/// followed out of the picked location. Links INSIDE a picked folder are
/// skipped by the walkers and by hcfs `copy_dir_recursive`, never followed.
///
/// The wording follows the link's target: a folder link says "folder", a file
/// or dangling link says "file". `symlink_metadata` does not follow the link;
/// a stat failure is left for the copy to report in its own words.
pub(in crate::sync) async fn refuse_picked_link(source: &Path) -> Result<()> {
    match tokio::fs::symlink_metadata(link_probe_path(source)).await {
        Ok(meta) if meta.file_type().is_symlink() => {
            let name = source
                .file_name()
                .map_or_else(|| source.to_string_lossy().into_owned(), |n| n.to_string_lossy().into_owned());
            let points_at_folder = tokio::fs::metadata(source).await.is_ok_and(|m| m.is_dir());
            let message = if points_at_folder {
                symlinked_folder_refused_message(&name)
            } else {
                symlink_refused_message(&name)
            };
            Err(crate::error::AppError::Validation(message))
        }
        _ => Ok(()),
    }
}

/// The byte size `add_file` gates on: the picked file itself, never a
/// symlink's target. A symlink is refused here, before the gate, so the
/// quota pre-flight never sees a size the upload would not carry. A stat
/// failure sizes as 0 (see `add_file`).
async fn picked_file_upload_bytes(file_path: &str) -> Result<u64> {
    let path = Path::new(file_path);
    refuse_picked_link(path).await?;
    match tokio::fs::symlink_metadata(path).await {
        Ok(meta) => Ok(meta.len()),
        Err(e) => {
            warn!(file = %file_path, error = %e, "could not size file for credit gate; falling back to legacy >0 floor");
            Ok(0)
        }
    }
}

/// The name a picked file is added under: its own last part, refused when it
/// could name anything but a plain entry in the destination folder.
fn picked_file_name(file_path: &str) -> Result<String> {
    let name = Path::new(file_path)
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(crate::error::AppError::Validation("Invalid file name".into()))?
        .to_string();

    // Reject names containing path separators or traversal components
    if name.contains('/') || name.contains('\\') || name == ".." || name == "." {
        return Err(crate::error::AppError::Validation("Invalid file name".into()));
    }
    Ok(name)
}

async fn add_file_internal(canonical_parent: &Path, file_path: &str, overwrite: bool) -> Result<String> {
    let name = picked_file_name(file_path)?;
    copy_file_as(canonical_parent, file_path, &name, overwrite).await
}

/// Copy the picked file into `canonical_parent` under `name`: its own, or
/// the Keep both name its clash choice gave it. `overwrite` replaces a file
/// already there; the old one stays in place until the new copy is whole,
/// then one `rename` swaps them.
async fn copy_file_as(canonical_parent: &Path, file_path: &str, name: &str, overwrite: bool) -> Result<String> {
    let source = Path::new(file_path);
    let name = name.to_string();
    if name.contains('/') || name.contains('\\') || name == ".." || name == "." || name.is_empty() {
        return Err(crate::error::AppError::Validation("Invalid file name".into()));
    }

    let canonical_dest = canonical_parent.join(&name);
    if !canonical_dest.starts_with(canonical_parent) {
        return Err(crate::error::AppError::Validation("Path escapes sync folder".into()));
    }

    refuse_picked_link(source).await?;
    refuse_unconfirmed_overwrite(&canonical_dest, &name, overwrite).await?;

    // Stage then rename, rather than writing the destination directly.
    //
    // `fs::copy` onto an EXISTING path truncates it and then fills it, so the
    // watcher can hash a file that is momentarily shorter than what is already
    // synced. hcfs used to hold such a file back for a cycle, but that guard
    // was removed in #367 — it could not tell a stalled copy from a finished
    // smaller edit, so it delayed every legitimate shrink — and hcfs's accepted
    // residual names this staging as where the case is closed instead.
    //
    // A hidden sibling is skipped by hcfs's `collect_files` while it grows, and
    // the `rename` onto the destination is atomic and replaces in one step, so
    // no scan can observe a partial or truncated file at all. This matters most
    // exactly where the old guard did: a large overwrite from a slow source.
    let staging = incoming_staging_path(&canonical_dest);
    if let Err(e) = tokio::fs::copy(source, &staging).await {
        let _ = tokio::fs::remove_file(&staging).await;
        return Err(crate::error::AppError::Io(e));
    }
    // Re-check immediately before the replace. Two concurrent adds of a
    // new name can both see missing at the first check; Unix rename would
    // then clobber. Remaining TOCTOU is the rename itself (H-097 review).
    if let Err(e) = refuse_unconfirmed_overwrite(&canonical_dest, &name, overwrite).await {
        let _ = tokio::fs::remove_file(&staging).await;
        return Err(e);
    }
    if let Err(e) = tokio::fs::rename(&staging, &canonical_dest).await {
        let _ = tokio::fs::remove_file(&staging).await;
        return Err(crate::error::AppError::Io(e));
    }

    Ok(name)
}

/// Validate a drive-relative subfolder path and ensure every existing ancestor
/// stays within `sync_root` before creating any missing subdirectories.
async fn resolve_safe_subfolder(sync_root: &Path, sub: &str) -> Result<PathBuf> {
    use std::path::Component;

    let rel = Path::new(sub);
    if rel.is_absolute() {
        return Err(crate::error::AppError::Validation("Subfolder path must be relative".into()));
    }
    let mut clean_parts = Vec::new();
    for component in rel.components() {
        match component {
            Component::Normal(part) => clean_parts.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(crate::error::AppError::Validation("Subfolder path contains traversal component".into()));
            }
        }
    }

    let canonical_root = tokio::fs::canonicalize(sync_root).await?;
    let mut probe = sync_root.to_path_buf();
    for part in &clean_parts {
        probe.push(part);
        if tokio::fs::symlink_metadata(&probe).await.is_ok() {
            let canonical_probe = tokio::fs::canonicalize(&probe)
                .await
                .map_err(|_| crate::error::AppError::Validation("Subfolder escapes sync folder".into()))?;
            if !canonical_probe.starts_with(&canonical_root) {
                return Err(crate::error::AppError::Validation("Subfolder escapes sync folder".into()));
            }
        } else {
            break;
        }
    }

    let mut target = sync_root.to_path_buf();
    for part in clean_parts {
        target.push(part);
    }
    if !tokio::fs::try_exists(&target).await.unwrap_or(false) {
        create_dir_all_spawn(target.clone()).await?;
    }
    let canonical_target = tokio::fs::canonicalize(&target).await?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err(crate::error::AppError::Validation("Subfolder escapes sync folder".into()));
    }
    Ok(target)
}

/// Add file to sync folder (Drive auto-syncs)
///
/// The three add commands are generic over the runtime only so
/// `tests/picked_links_journey.rs` can run them, body and all, under
/// tauri's mock runtime; the app registers them for `Wry` as before.
#[tauri::command]
pub async fn add_file<R: tauri::Runtime>(
    state: tauri::State<'_, crate::app_state::AppState>,
    app: tauri::AppHandle<R>,
    sync_path: String,
    file_path: String,
    overwrite: Option<bool>,
) -> Result<String> {
    // Enforce credit eligibility at the IPC boundary, priced by actual
    // file size. The FE may still hit a 402 from hcfs-server if the
    // balance drops between gate and upload (concurrent device or
    // billing tick), but this gate prevents the common case where the
    // user obviously cannot afford the upload — addresses sync-402
    // plan Task 3.1.
    //
    // A `metadata` failure (file removed between picker and IPC,
    // permission denied, broken symlink) gates with `bytes = 0` so the
    // legacy `> 0` floor still applies — the subsequent `copy_dir_recursive`
    // / `tokio::fs::copy` will surface the I/O error to the user with
    // its native message. Don't `?`-bail here: a missing-file diagnostic
    // is clearer than "insufficient credits because we couldn't size it".
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    let owner = crate::auth::account_key::account_key(&account_id);
    super::resolve::require_registered_sync_path(pool, &owner, &sync_path).await?;
    // A stat failure falls back to bytes=0, which collapses the byte-priced
    // credit gate to the legacy `> 0` floor (intentional — see above). Log it
    // so the under-pricing is observable instead of silent; the server 402
    // path remains the real backstop. A symlink is refused before the gate.
    let bytes = picked_file_upload_bytes(&file_path).await?;
    // A drive shared WITH this account is paid for by its owner, so the gate
    // names it; see `member_drive_for_sync_path`.
    let drive = crate::billing::eligibility::member_drive_for_sync_path(&state, &account_id, &sync_path).await;
    crate::billing::eligibility::require_eligible_for_drive(
        &state,
        &account_id,
        crate::billing::eligibility::InsufficientCreditsAction::FileUpload,
        bytes,
        drive.as_ref(),
    )
    .await?;

    // Resolve the local sync-root path to its drive label. The
    // banner state is per-label (Task 4.1) so an active banner on
    // drive A no longer suppresses drive B's preparing widget. If
    // the row is gone (race with a drive removal) `label_opt` is
    // `None` and every banner write becomes a no-op for this IPC.
    let label_opt = crate::sync::paths::label_for_sync_path(pool, &account_id, &sync_path)
        .await
        .ok()
        .flatten();

    // Mark the processing window. Released either by the first upload
    // chunk of the NEXT sync cycle (success path, gated by
    // `sync_session_epoch` in `handle_transfer_progress`) or by the
    // error guard below (failure path — IPC failed before any cycle
    // ran, so unconditional `reset` is correct).
    let epoch = state.sync_session_epoch.load(std::sync::atomic::Ordering::SeqCst);
    if let Some(label) = label_opt.as_deref() {
        state.upload_processing.begin(&app, label, 1, epoch);
    }

    // Canonicalize the sync path once and pass it to the internal helper
    // so the helper can be cheap when called per-file from the batch path.
    //
    // We can't use `?` after `begin` because we must release the banner
    // (`reset`) BEFORE returning the error — otherwise it would sit there
    // until the watchdog timeout if the IPC fails before any sync cycle
    // can start.
    let canonical_parent = match tokio::fs::canonicalize(Path::new(&sync_path)).await {
        Ok(p) => p,
        Err(e) => {
            if let Some(label) = label_opt.as_deref() {
                state.upload_processing.reset(&app, label);
            }
            return Err(crate::error::AppError::Io(e));
        }
    };
    match add_file_internal(&canonical_parent, &file_path, overwrite.unwrap_or(false)).await {
        Ok(name) => {
            // The drive root's own mtime does move for a root-level add, but
            // the cache is keyed on the listing path, so drop the row rather
            // than trusting the two forms to agree.
            let (root, dest) = listing_add_paths(&sync_path, None);
            invalidate_dir_stats_for_change(&root, &dest.join(&name));
            Ok(name)
        }
        Err(e) => {
            if let Some(label) = label_opt.as_deref() {
                state.upload_processing.reset(&app, label);
            }
            Err(e)
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AddFolderResult {
    pub name: String,
    /// UTF-8 dotfiles the engine will not upload. The FE toasts this so
    /// Drive is not a silent omit (H-063).
    pub skipped_hidden: u64,
}

/// Add folder to sync folder
#[tauri::command]
pub async fn add_folder<R: tauri::Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, crate::app_state::AppState>,
    sync_path: String,
    folder_path: String,
    subfolder: Option<String>,
    // The answer to the name clash dialog when a folder of this name is
    // already there: Keep both adds it as "Name (1)". None merges into the
    // folder that is there, as before.
    on_clash: Option<ClashChoice>,
) -> Result<AddFolderResult> {
    // Enforce credit eligibility at the IPC boundary — same rationale
    // as `add_file`, but priced by the recursive byte total of the
    // source folder. A folder with permission-denied subdirectories
    // returns a best-effort lower bound (see `sum_regular_file_bytes`),
    // which under-charges rather than over-charging the user — the
    // server's 402 path is still the last line of defense.
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    let owner = crate::auth::account_key::account_key(&account_id);
    super::resolve::require_registered_sync_path(pool, &owner, &sync_path).await?;
    // A picked folder that is a link is refused before the walk below, which
    // would otherwise size the link's target for the gate.
    refuse_picked_link(Path::new(&folder_path)).await?;
    // Skip is answered by not adding the folder at all.
    if on_clash == Some(ClashChoice::Skip) {
        return Ok(AddFolderResult {
            name: upload_clash::picked_name(&folder_path).unwrap_or_default(),
            skipped_hidden: 0,
        });
    }
    // One walk of the source tree for BOTH the credit-gate byte total and the
    // banner file count (previously two separate full traversals). The byte
    // total is a best-effort lower bound on permission-denied subdirs, which
    // under-charges rather than over-charges — the server 402 is the backstop.
    let walk = walk_regular_files_stats(Path::new(&folder_path)).await;
    let bytes = walk.bytes;
    let count = walk.count;
    let drive = crate::billing::eligibility::member_drive_for_sync_path(&state, &account_id, &sync_path).await;
    crate::billing::eligibility::require_eligible_for_drive(
        &state,
        &account_id,
        crate::billing::eligibility::InsufficientCreditsAction::FolderUpload,
        bytes,
        drive.as_ref(),
    )
    .await?;

    // Resolve `sync_path` → drive label so the banner state can be
    // scoped per-label (Task 4.1). Banner writes degrade to no-op
    // when the row is absent (drive removed mid-IPC race).
    let label_opt = crate::sync::paths::label_for_sync_path(pool, &account_id, &sync_path)
        .await
        .ok()
        .flatten();

    // Pre-walk the source tree so the banner shows an accurate count.
    // Cheap relative to the full copy (no file-content reads).
    //
    // Skip `begin` when the walk found zero files. The walk swallows
    // per-subdir I/O errors and returns a best-effort lower bound, so
    // count == 0 means either the folder is genuinely empty or every
    // subdir was unreadable — in both cases we should not raise a
    // banner that the sync engine will never clear (an empty plan
    // can complete without firing `SyncCompleted` in some hcfs-client
    // configurations).
    if count > 0
        && let Some(label) = label_opt.as_deref()
    {
        let epoch = state.sync_session_epoch.load(std::sync::atomic::Ordering::SeqCst);
        state.upload_processing.begin(&app, label, count, epoch);
    }

    let result = add_folder_with_app_inner(&sync_path, &folder_path, subfolder.as_deref(), on_clash.unwrap_or_default()).await;
    match result {
        Ok(name) => {
            // Same mtime hole as a nested delete: creating `root/sub/New`
            // stamps `root/sub` and nothing above it, so `root` would keep
            // reporting the pre-upload size for the `sub` folder row.
            let (root, dest) = listing_add_paths(&sync_path, subfolder.as_deref());
            invalidate_dir_stats_for_change(&root, &dest.join(&name));

            // Trigger sync so the uploaded folder gets synced
            use tauri::Manager;
            let s = app.state::<crate::app_state::AppState>().sync.clone();
            let _ = trigger_sync(&s).await;
            Ok(AddFolderResult {
                name,
                skipped_hidden: walk.skipped_hidden,
            })
        }
        Err(e) => {
            // IPC failed before any sync cycle ran — unconditional
            // reset is correct (no cycle epoch to gate on). No-op
            // when no label resolved or when `begin` was skipped.
            if let Some(label) = label_opt.as_deref() {
                state.upload_processing.reset(&app, label);
            }
            Err(e)
        }
    }
}

/// Validation + copy logic for `add_folder`, factored out so the public
/// command can wrap the result in begin/clear-on-Err bookkeeping for
/// the upload-processing banner without nesting too deeply.
async fn add_folder_with_app_inner(sync_path: &str, folder_path: &str, subfolder: Option<&str>, on_clash: ClashChoice) -> Result<String> {
    let source = Path::new(folder_path);
    let name = source
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(crate::error::AppError::Validation("Invalid folder name".into()))?
        .to_string();

    // Reject names containing path separators or traversal components
    if name.contains('/') || name.contains('\\') || name == ".." || name == "." {
        return Err(crate::error::AppError::Validation("Invalid folder name".into()));
    }

    refuse_picked_link(source).await?;

    // Resolve target directory (with optional subfolder)
    let sync_root = Path::new(sync_path);
    let target_dir = if let Some(sub) = subfolder {
        resolve_safe_subfolder(sync_root, sub).await?
    } else {
        sync_root.to_path_buf()
    };

    // Validate destination is within the sync folder BEFORE writing.
    let canonical_parent = tokio::fs::canonicalize(&target_dir).await?;
    // Keep both gives a folder whose name is taken the first free
    // "Name (N)"; with no answer it merges into the folder that is there.
    // Replace never deletes a folder, so `place` keeps both instead.
    let name = if matches!(on_clash, ClashChoice::KeepBoth | ClashChoice::Replace) {
        let taken = upload_clash::Taken::new(upload_clash::list_local(&canonical_parent).await?);
        match upload_clash::place(&name, true, on_clash, &taken)? {
            Placement::As(target) | Placement::Replace(target) => target,
            Placement::Skip => name,
        }
    } else {
        name
    };
    let canonical_dest = canonical_parent.join(&name);
    if !canonical_dest.starts_with(&canonical_parent) {
        return Err(crate::error::AppError::Validation("Path escapes sync folder".into()));
    }

    // Reject self-/ancestor-source picks at the IPC boundary so the dialog
    // can render a domain-specific message instead of letting `copy_dir_recursive`
    // run 64 levels of self-similar copies before erroring. See the
    // `add_folder_rejects_*` tests in hcfs-client for the bug that motivated
    // this guard.
    let canonical_source = tokio::fs::canonicalize(source).await?;
    if canonical_dest.starts_with(&canonical_source) {
        return Err(crate::error::AppError::Validation(
            "Cannot add the sync folder (or one of its ancestors) to itself".into(),
        ));
    }

    copy_tree_into_sync_dest(source, &canonical_dest).await?;

    Ok(name)
}

/// Count regular files (non-directory, non-symlink) under `root`,
/// recursively. Used by `add_folder` and `add_files` to size the
/// `begin` count for the upload-processing banner.
///
/// Returns a best-effort lower bound: per-subdirectory I/O errors
/// (e.g. permission-denied) are silently skipped via `continue`, so
/// the count is the number of regular files we successfully
/// enumerated, not the total. A wholly-unreadable root produces 0.
/// Symlinks are not followed and are not counted (consistent with
/// `tokio::fs::DirEntry::file_type`'s `lstat`-equivalent behavior).
///
/// Iterative depth-first walk via an explicit stack to avoid recursive
/// async-fn boxing. Does not read file contents — only iterates
/// directory entries — so the cost is bounded by what `copy_dir_recursive`
/// is about to do anyway.
#[derive(Clone, Copy, Default)]
struct FileWalkStats {
    bytes: u64,
    count: u64,
    skipped_hidden: u64,
}

/// Single-pass walk returning billed bytes/count plus hidden files the
/// engine will skip. Folder uploads previously walked the identical tree
/// TWICE — once for the credit-gate byte total and once for the banner
/// count — before `copy_dir_recursive` walked it a third time; this
/// collapses the first two into one traversal. Same invariants as
/// [`sum_regular_file_bytes`]: symlinks are not followed, per-subdir I/O
/// errors are skipped, the stack is capped at
/// [`FOLDER_BYTE_WALK_MAX_DEPTH`], and both accumulators use `saturating_add`.
async fn walk_regular_files_stats(root: &std::path::Path) -> FileWalkStats {
    let root = root.to_path_buf();
    tokio::task::spawn_blocking(move || walk_regular_files_stats_std(&root))
        .await
        .unwrap_or_default()
}

/// Failed-download artifacts (`downloaded_<hex>`) and 0-byte encrypted-name
/// stubs (`file_<hex>`) that `list_sync_folder_inner` removes-and-skips.
/// Dot-prefix names are skipped separately so a hidden directory is never
/// pushed onto the walk stack. Copy still writes these names onto disk;
/// this skip is the File No counter only. Do not add `DEFAULT_EXCLUDE_PATTERNS`.
fn is_unlisted_regular_file(name: &str, file_len: u64) -> bool {
    hcfs_client::engine::classify::is_failed_download_artifact(name).is_some()
        || (hcfs_client::engine::classify::is_encrypted_name_stub(name).is_some() && file_len == 0)
}

/// One `DirEntry::metadata` per entry (lstat-shaped, does not follow
/// symlinks) so we do not pay `file_type` + `metadata` on every file.
///
/// Skips the same names Drive listing hides so the File No banner cannot
/// count a file the table will omit (H-082: 130 visible + 2 hidden used
/// to banner 132). A hidden directory is skipped before it reaches the
/// stack, so its whole subtree is excluded — matching both the listing and
/// the engine scan, which drop the subtree the same way.
fn walk_regular_files_stats_std(root: &std::path::Path) -> FileWalkStats {
    let mut stats = FileWalkStats::default();
    let mut stack: Vec<std::path::PathBuf> = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if stack.len() > FOLDER_BYTE_WALK_MAX_DEPTH {
            break;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Ok(meta) = entry.metadata() else { continue };
            if is_engine_hidden_name(&name) {
                // One unit per skipped name. Descending a hidden dir
                // (`.git`) for a file count would walk the tree twice
                // before eligibility/copy.
                if meta.is_file() || meta.is_dir() {
                    stats.skipped_hidden = stats.skipped_hidden.saturating_add(1);
                }
                continue;
            }
            if meta.is_dir() {
                stack.push(entry.path());
            } else if meta.is_file() {
                if is_unlisted_regular_file(&name.to_string_lossy(), meta.len()) {
                    continue;
                }
                stats.count = stats.count.saturating_add(1);
                stats.bytes = stats.bytes.saturating_add(meta.len());
            }
        }
    }
    stats
}

/// Sum the byte size of regular files (non-directory, non-symlink) under
/// `root`, recursively. Used by the credit-eligibility gate in
/// `add_folder`, `add_files`, and `add_local_sync_folder` to compute the
/// total upload payload BEFORE invoking
/// `crate::billing::eligibility::require_eligible`.
///
/// Same invariants as [`count_regular_files`]:
/// - Iterative depth-first walk via explicit stack (no recursive async
///   boxing); cap depth at [`FOLDER_BYTE_WALK_MAX_DEPTH`] entries on the
///   stack to defend against symlink-cycle pathological cases. The cap
///   bounds the stack, not the total file count; the walk reads only
///   directory entries (no file content), so the I/O cost is the same
///   as `copy_dir_recursive` is already about to pay.
/// - Per-subdirectory I/O errors (permission denied, hardware faults)
///   are silently skipped via `continue` so the gate doesn't fail an
///   upload because ONE unreadable subdir made the byte-sum
///   undercount — the legitimate uploads still get gated on the
///   surviving bytes. A wholly-unreadable root returns `0`, which
///   correctly falls back to the static `> 0` threshold floor.
/// - Symlinks are NOT followed (`DirEntry::file_type` is lstat-shaped),
///   matching `count_regular_files` and avoiding loops.
/// - Each per-file size comes from `DirEntry::metadata`, which calls
///   `stat` on the entry itself (NOT the symlink target, since `ft`
///   already classified it as a regular file). Sizes are summed via
///   `saturating_add` so a malicious sparse file or `u64::MAX` length
///   can't panic.
pub(in crate::sync) async fn sum_regular_file_bytes(root: &std::path::Path) -> u64 {
    walk_regular_files_stats(root).await.bytes
}

/// Stack-depth cap for [`sum_regular_file_bytes`]. Sized to match the
/// 64-level cap that `copy_dir_recursive` already enforces — a folder
/// deeper than this would fail the subsequent copy anyway, so refusing
/// to walk further is consistent with the rest of the module.
const FOLDER_BYTE_WALK_MAX_DEPTH: usize = 4096;

/// Fast, LOCAL "pending upload" summary for a drive at startup: the count and
/// byte total of on-disk files under `sync_root` that are NOT yet in the drive's
/// synced baseline (`sync_state.json` in `folder_dir`).
///
/// Reads the baseline directly off disk and deserializes it — deliberately NOT
/// via the drive manager's `load_sync_state`, which needs the per-drive lock the
/// sync loop grabs at init (we'd lose that race at cold start) and waits on the
/// remote reconcile (the slow window we're front-running). A missing/unreadable
/// baseline yields an EMPTY synced set, so a never-synced drive correctly
/// reports all of its files as pending.
///
/// This is a PROVISIONAL estimate, shown only during the startup "preparing"
/// window: it ignores exclude patterns (rare; a handful of files at most) and
/// the download direction (server-only files are unknowable without a fetch).
/// The authoritative live `ProgressSnapshot` supersedes it the moment the
/// engine's first cycle reaches the FE. The rel-path key is built by joining
/// `Component::Normal` segments with '/' to match hcfs-client's
/// `relative_path.to_string_lossy()` index keys cross-platform.
pub(in crate::sync) async fn compute_startup_pending_summary(folder_dir: &std::path::Path, sync_root: &std::path::Path) -> (u64, u64) {
    let folder_dir = folder_dir.to_path_buf();
    let sync_root = sync_root.to_path_buf();
    tokio::task::spawn_blocking(move || compute_startup_pending_summary_std(&folder_dir, &sync_root))
        .await
        .unwrap_or((0, 0))
}

fn compute_startup_pending_summary_std(folder_dir: &std::path::Path, sync_root: &std::path::Path) -> (u64, u64) {
    // 1. Load the synced baseline (sync_state.json, .bak fallback) → key set.
    let synced: std::collections::HashSet<String> = {
        let raw = std::fs::read_to_string(folder_dir.join("sync_state.json"))
            .ok()
            .or_else(|| std::fs::read_to_string(folder_dir.join("sync_state.json.bak")).ok());
        match raw.and_then(|s| serde_json::from_str::<hcfs_client::sync::SyncState>(&s).ok()) {
            Some(state) => hcfs_client::engine::types::build_synced_paths_from_state(&state).into_keys().collect(),
            None => std::collections::HashSet::new(),
        }
    };

    // 2. Walk on-disk files; count + sum those absent from the synced set.
    let mut files: u64 = 0;
    let mut bytes: u64 = 0;
    let mut stack: Vec<std::path::PathBuf> = vec![sync_root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if stack.len() > FOLDER_BYTE_WALK_MAX_DEPTH {
            break;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            // Hidden entries are never uploaded, so they never enter
            // `sync_state.json`; without this skip a macOS `.DS_Store` (never
            // synced) is counted as pending on every launch, painting a
            // spurious "N files · Preparing" the engine then never transfers.
            // Skipping a hidden dir here means its whole subtree is never
            // pushed, so descendants are excluded too — matching the engine.
            if is_engine_hidden_name(&entry.file_name()) {
                continue;
            }
            let Ok(meta) = entry.metadata() else { continue };
            let path = entry.path();
            if meta.is_dir() {
                stack.push(path);
            } else if meta.is_file() {
                let Ok(rel_path) = path.strip_prefix(sync_root) else { continue };
                let rel: String = rel_path
                    .components()
                    .filter_map(|c| match c {
                        std::path::Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
                        _ => None,
                    })
                    .collect::<Vec<_>>()
                    .join("/");
                if rel.is_empty() || synced.contains(&rel) {
                    continue;
                }
                files = files.saturating_add(1);
                bytes = bytes.saturating_add(meta.len());
            }
        }
    }
    (files, bytes)
}

/// Single pass over a heterogeneous batch of paths (a mix of regular files and
/// directories) returning `(total_bytes, regular_file_count)`. Used by
/// `add_files` for both the credit-eligibility byte total and the banner count
/// — previously two separate passes that each walked every directory. Each
/// path is classified via `symlink_metadata` (a picked link, to a file or a
/// folder, is sized 0 and not counted: the copy refuses it); each directory is walked once via
/// [`walk_regular_files_stats`]. Per-path metadata failures degrade to zero so
/// a missing/unreadable entry doesn't reject the rest of the batch — the copy
/// loop surfaces the real I/O error.
async fn sum_and_count_batch(paths: &[String]) -> (u64, u64) {
    let paths = paths.to_vec();
    tokio::task::spawn_blocking(move || sum_and_count_batch_std(&paths))
        .await
        .unwrap_or((0, 0))
}

fn sum_and_count_batch_std(paths: &[String]) -> (u64, u64) {
    let mut bytes: u64 = 0;
    let mut count: u64 = 0;
    for fp in paths {
        let p = std::path::Path::new(fp);
        // `symlink_metadata`: a picked link, to a file or a folder, is
        // refused by the copy, so it carries no bytes and no banner count,
        // and its target's size never reaches the gate.
        match std::fs::symlink_metadata(link_probe_path(p)) {
            Ok(meta) if meta.file_type().is_symlink() => {}
            Ok(meta) if meta.is_dir() => {
                let walk = walk_regular_files_stats_std(p);
                bytes = bytes.saturating_add(walk.bytes);
                // Floor a directory's count at 1 so an unwalkable subdir still
                // raises the banner (mirrors the prior `count_regular_files().max(1)`).
                count = count.saturating_add(walk.count.max(1));
            }
            Ok(meta) => {
                bytes = bytes.saturating_add(meta.len());
                count = count.saturating_add(1);
            }
            Err(_) => count = count.saturating_add(1),
        }
    }
    (bytes, count)
}

/// Internal folder copy — no sync trigger (caller handles it).
///
/// Takes an already-canonicalized parent so the batch caller can canonicalize
/// once outside the loop instead of per-folder.
async fn add_folder_internal(canonical_parent: &Path, folder_path: &str, target_name: Option<&str>) -> Result<String> {
    let source = Path::new(folder_path);
    let own_name = source
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(crate::error::AppError::Validation("Invalid folder name".into()))?;
    // A Keep both name replaces the folder's own; both pass the same check.
    let name = target_name.unwrap_or(own_name).to_string();

    if name.contains('/') || name.contains('\\') || name == ".." || name == "." || name.is_empty() {
        return Err(crate::error::AppError::Validation("Invalid folder name".into()));
    }

    let canonical_dest = canonical_parent.join(&name);
    if !canonical_dest.starts_with(canonical_parent) {
        return Err(crate::error::AppError::Validation("Path escapes sync folder".into()));
    }

    // `copy_dir_recursive` skips links inside the tree but reads through the
    // top-level path it is given, so the picked folder itself must not be one.
    refuse_picked_link(source).await?;

    // Same guard as `add_folder_with_app_inner` — see that function for the
    // bug that motivated this check. `add_files` reaches this helper when
    // the batch contains directories, so the protection has to live here too.
    let canonical_source = tokio::fs::canonicalize(source).await?;
    if canonical_dest.starts_with(&canonical_source) {
        return Err(crate::error::AppError::Validation(
            "Cannot add the sync folder (or one of its ancestors) to itself".into(),
        ));
    }

    copy_tree_into_sync_dest(source, &canonical_dest).await?;
    Ok(name)
}

/// One more entry of an `add_files` batch is done (added, failed or skipped).
fn emit_add_progress<R: tauri::Runtime>(app: &AppHandle<R>, index: usize, total: usize) {
    let _ = app.emit(
        "add_files_progress",
        serde_json::json!({
            "completed": index + 1,
            "total": total,
        }),
    );
}

/// Add multiple files to the sync folder in one call.
///
/// Copies each file into `sync_path` and triggers sync once at the end.
/// Add multiple files/folders to the sync folder. Collects errors instead
/// of aborting on the first failure. Always triggers sync at the end so
/// successfully added files get uploaded even if some failed.
#[derive(Serialize)]
pub struct AddFilesResult {
    pub added: Vec<String>,
    pub failed: Vec<FileDeleteError>,
}

/// Batch file/folder add operation. Used by both the loose multi-file
/// upload path (`useFilesUpload::upload` — drag/drop, multi-select) and
/// the folder-upload path (`UploadFilesFlow::uploadFilesFolder`).
///
/// The `for_folder` parameter classifies the batch so the credit
/// eligibility check uses the right action. FE callers MUST set it
/// correctly:
///
/// - `false` for loose multi-file uploads → `FileUpload` action
/// - `true` for folder uploads (the entire folder is one billable
///   unit) → `FolderUpload` action
///
/// The thresholds for both actions are identical today (`> 0`), but
/// pricing for folder uploads can diverge in the future and the gate
/// would silently use the wrong threshold if the FE classified
/// incorrectly.
#[tauri::command]
pub async fn add_files<R: tauri::Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, crate::app_state::AppState>,
    sync_path: String,
    file_paths: Vec<String>,
    subfolder: Option<String>,
    for_folder: bool,
    overwrite: Option<bool>,
    // Keep both / Replace / Skip per picked path, answered in the name clash
    // dialog after `find_upload_clashes`. A path with no answer is added as
    // before: a file of a taken name is refused, a folder merges.
    on_clash: Option<HashMap<String, ClashChoice>>,
) -> Result<AddFilesResult> {
    // Enforce credit eligibility once for the whole batch at the IPC
    // boundary. The per-file `add_file_internal` calls inside the loop
    // below do NOT re-check — there's no point hammering the billing
    // API once per file when the batch is treated as a single unit.
    //
    // One pass over the batch yields BOTH the credit-gate byte total and the
    // banner file count (previously two passes that each walked every directory
    // in the batch). Each file path counts as 1; each directory contributes its
    // recursive count floored at 1 so an unwalkable subdir still raises the
    // banner. Per-path metadata failures degrade to 0 so a missing entry
    // doesn't reject the rest — the copy loop surfaces the real I/O error. An
    // empty `file_paths` yields count 0, which skips `begin` so an empty IPC
    // doesn't raise a banner nothing will clear.
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    let owner = crate::auth::account_key::account_key(&account_id);
    super::resolve::require_registered_sync_path(pool, &owner, &sync_path).await?;
    let action = if for_folder {
        crate::billing::eligibility::InsufficientCreditsAction::FolderUpload
    } else {
        crate::billing::eligibility::InsufficientCreditsAction::FileUpload
    };
    let (total_bytes, total_count) = sum_and_count_batch(&file_paths).await;
    let drive = crate::billing::eligibility::member_drive_for_sync_path(&state, &account_id, &sync_path).await;
    crate::billing::eligibility::require_eligible_for_drive(&state, &account_id, action, total_bytes, drive.as_ref()).await?;

    // Resolve `sync_path` → drive label once before any banner write
    // so the per-label state (Task 4.1) can route every `begin`/`reset`
    // for this IPC to the right drive. Banner writes degrade to no-op
    // when the row is absent.
    let label_opt = crate::sync::paths::label_for_sync_path(pool, &account_id, &sync_path)
        .await
        .ok()
        .flatten();

    if total_count > 0
        && let Some(label) = label_opt.as_deref()
    {
        let epoch = state.sync_session_epoch.load(std::sync::atomic::Ordering::SeqCst);
        state.upload_processing.begin(&app, label, total_count, epoch);
    }

    // Reset helper: scoped to the resolved label, no-op when none.
    // Each fallible early-return path below calls this before
    // returning so the banner doesn't sit until the watchdog timeout.
    // Unconditional reset is correct here because the IPC failed
    // before any sync cycle could run.
    let reset_banner = |app: &AppHandle<R>, state: &crate::app_state::AppState| {
        if let Some(label) = label_opt.as_deref() {
            state.upload_processing.reset(app, label);
        }
    };

    // When a subfolder is specified, resolve the effective target directory.
    // This replaces the path-join logic that was previously in TypeScript.
    // Async canonicalize so a slow filesystem doesn't block the tokio worker.
    let target_path = if let Some(ref sub) = subfolder {
        match resolve_safe_subfolder(Path::new(&sync_path), sub).await {
            Ok(target) => target.to_string_lossy().to_string(),
            Err(e) => {
                reset_banner(&app, &state);
                return Err(e);
            }
        }
    } else {
        sync_path.clone()
    };

    // Canonicalize the target directory ONCE before the loop so each
    // per-file call doesn't re-pay the `realpath` syscall (which can be
    // 10–100 ms on slow filesystems and blocks the tokio worker).
    let canonical_target = match tokio::fs::canonicalize(Path::new(&target_path)).await {
        Ok(p) => p,
        Err(e) => {
            reset_banner(&app, &state);
            return Err(crate::error::AppError::Io(e));
        }
    };

    let mut added = Vec::new();
    let mut failed = Vec::new();

    // The names already in the destination, read once and only when an
    // answer needs them (Keep both picks a free name, Replace checks there is
    // a file of that name to replace). Each name this batch adds is claimed
    // in it, so two Keep both answers never pick the same name.
    let mut taken = if upload_clash::needs_listing(on_clash.as_ref()) {
        match upload_clash::list_local(&canonical_target).await {
            Ok(present) => upload_clash::Taken::new(present),
            Err(e) => {
                reset_banner(&app, &state);
                return Err(e);
            }
        }
    } else {
        upload_clash::Taken::default()
    };

    let total = file_paths.len();
    for (i, file_path) in file_paths.iter().enumerate() {
        let source = Path::new(file_path);
        let is_folder = source.is_dir();
        let choice = upload_clash::choice_for(on_clash.as_ref(), file_path);
        let placement = match upload_clash::picked_name(file_path) {
            Some(name) => upload_clash::place(&name, is_folder, choice, &taken).map(|p| (name, p)),
            None => Err(crate::error::AppError::Validation("Invalid file name".into())),
        };
        let result = match placement {
            Ok((_, Placement::Skip)) => {
                emit_add_progress(&app, i, total);
                continue;
            }
            Ok((name, Placement::As(target))) if is_folder => {
                // Pass app handle but no subfolder — subfolder already resolved into target_path.
                // Don't trigger sync per-folder — add_files triggers once at the end.
                let renamed = (target != name).then_some(target.as_str());
                add_folder_internal(&canonical_target, file_path, renamed).await
            }
            Ok((name, Placement::As(target))) => {
                // Use the internal helper that skips the per-file eligibility
                // check — the batch eligibility check at the top of `add_files`
                // covers the whole operation. The old `overwrite` flag still
                // means what it did, for the item's own name only: a Keep
                // both name is new and never overwrites.
                let overwrite = target == name && overwrite.unwrap_or(false);
                copy_file_as(&canonical_target, file_path, &target, overwrite).await
            }
            // `place` offers Replace only for a file over a file of this very
            // name; the copy swaps it in with one `rename`.
            Ok((_, Placement::Replace(target))) => copy_file_as(&canonical_target, file_path, &target, true).await,
            Err(e) => Err(e),
        };
        match result {
            Ok(name) => {
                taken.claim(&name, is_folder);
                added.push(name);
            }
            Err(e) => {
                let name = source.file_name().map_or_else(|| file_path.clone(), |n| n.to_string_lossy().to_string());
                warn!(file = %name, error = %e, "Failed to add file");
                failed.push(FileDeleteError { name, error: e.to_string() });
            }
        }
        emit_add_progress(&app, i, total);
    }

    // If the batch was a total failure (every entry errored during
    // copy), there is no work to upload. Clear the banner here so we
    // don't depend on `trigger_sync` to produce a terminal event for
    // an empty plan — hcfs-client may skip the cycle entirely if there
    // is nothing to do, leaving a `Processing N files…` banner stuck
    // until the next sync cycle (which could be minutes away).
    //
    // Unconditional `reset` is correct: the batch never produced any
    // upload work, so there is no future cycle whose epoch we need
    // to gate against. `reset` is safe even if `begin` was never
    // called (e.g. `total_count` was 0 above): the per-label `remove`
    // short-circuits when no entry exists.
    if added.is_empty() {
        reset_banner(&app, &state);
    } else {
        // Per added entry rather than once for the destination directory: a
        // folder entry may have merged into an existing tree, whose own rows
        // are then stale, but the destination's OTHER children are untouched
        // and should keep the walk they already paid for.
        let (root, dest) = listing_add_paths(&sync_path, subfolder.as_deref());
        for name in &added {
            invalidate_dir_stats_for_change(&root, &dest.join(name));
        }
    }

    // Always trigger sync so successfully added files get uploaded
    {
        use tauri::Manager;
        let s = app.state::<crate::app_state::AppState>().sync.clone();
        let _ = trigger_sync(&s).await;
    }

    info!(added = added.len(), failed = failed.len(), "Batch add completed");
    Ok(AddFilesResult { added, failed })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// One walk yields both the byte total and the regular-file count across
    /// nested directories — the single-pass replacement for the prior two
    /// separate traversals in the folder-upload credit gate + banner.
    #[tokio::test]
    async fn walk_regular_files_stats_counts_and_sizes_nested_tree() {
        let tmp = tempfile::TempDir::new().unwrap();
        let root = tmp.path();
        tokio::fs::write(root.join("a.txt"), b"hello").await.unwrap(); // 5 bytes
        tokio::fs::write(root.join("b.txt"), b"hi").await.unwrap(); // 2 bytes
        let sub = root.join("sub");
        tokio::fs::create_dir(&sub).await.unwrap();
        tokio::fs::write(sub.join("c.txt"), b"xyz").await.unwrap(); // 3 bytes

        let walk = walk_regular_files_stats(root).await;
        assert_eq!(walk.count, 3, "all three regular files counted across the nested dir");
        assert_eq!(walk.bytes, 10, "byte total summed across the nested dir (5+2+3)");
    }

    /// H-082: Drive listing and the add-folder File No banner both skip
    /// via `is_engine_hidden_name`. A 130-file folder plus two dotfiles
    /// used to banner 132, then Drive settled at 130.
    #[test]
    fn walk_regular_files_stats_skips_hidden_so_banner_matches_drive() {
        let tmp = tempfile::TempDir::new().unwrap();
        let root = tmp.path();
        for i in 0..130 {
            std::fs::write(root.join(format!("visible-{i:03}.txt")), b"v").unwrap();
        }
        std::fs::write(root.join(".DS_Store"), b"mac").unwrap();
        std::fs::write(root.join(".hidden"), b"dot").unwrap();

        let walk = walk_regular_files_stats_std(root);
        assert_eq!(walk.count, 130, "hidden files must not inflate the File No banner");
        assert_eq!(walk.bytes, 130, "each visible file is 1 byte; hidden bytes must not be summed");
        assert_eq!(walk.skipped_hidden, 2, "H-063 toast counts the two dotfiles");
    }

    /// The rest of listing's skip set: a hidden directory's children, a
    /// `downloaded_<file id>` artifact, and a 0-byte `file_<hex>` stub. A
    /// non-zero stub and a `downloaded_` name that is not a full 64-hex file
    /// id stay counted (`downloaded_deadbeef` is a user's file since hcfs
    /// #505 tightened the matcher, and listing hides what it matches).
    #[test]
    fn walk_regular_files_stats_skips_hidden_dirs_artifacts_and_zero_byte_stubs() {
        let tmp = tempfile::TempDir::new().unwrap();
        let root = tmp.path();
        std::fs::write(root.join("keep.txt"), b"ok").unwrap();
        let hidden_dir = root.join(".git");
        std::fs::create_dir(&hidden_dir).unwrap();
        std::fs::write(hidden_dir.join("objects"), b"blob").unwrap();
        let artifact = format!("downloaded_{}", "deadbeef".repeat(8));
        std::fs::write(root.join(artifact), b"artifact").unwrap();
        std::fs::write(root.join("downloaded_deadbeef"), b"usr").unwrap();
        std::fs::write(root.join("file_0123456789abcdef"), b"").unwrap();
        std::fs::write(root.join("file_0123456789abcdee"), b"data").unwrap();
        std::fs::write(root.join("downloaded_notes.txt"), b"xy").unwrap();

        let walk = walk_regular_files_stats_std(root);
        assert_eq!(walk.count, 4, "keep.txt + non-zero stub + the two user downloaded_ files");
        assert_eq!(walk.bytes, 11, "2 + 4 + 3 + 2; hidden-dir / artifact / 0-byte stub omitted");
        assert_eq!(walk.skipped_hidden, 1, ".git is one skipped hidden directory");
    }

    /// This PR is the counter: listing skip must not be copied into
    /// `copy_dir_recursive`. A hidden source file still lands on disk.
    #[tokio::test]
    async fn add_folder_still_copies_hidden_files_onto_disk() {
        let tmp = tempfile::TempDir::new().unwrap();
        let sync = tmp.path().join("sync");
        let src = tmp.path().join("photos");
        tokio::fs::create_dir(&sync).await.unwrap();
        tokio::fs::create_dir(&src).await.unwrap();
        tokio::fs::write(src.join("a.txt"), b"hi").await.unwrap();
        tokio::fs::write(src.join(".hidden"), b"dot").await.unwrap();

        let name = add_folder_with_app_inner(sync.to_str().unwrap(), src.to_str().unwrap(), None, ClashChoice::Ask)
            .await
            .unwrap();
        assert_eq!(name, "photos");
        assert_eq!(tokio::fs::read(sync.join("photos/a.txt")).await.unwrap(), b"hi");
        assert_eq!(
            tokio::fs::read(sync.join("photos/.hidden")).await.unwrap(),
            b"dot",
            "copy must still write hidden names; only the File No walker skips them"
        );
        assert_eq!(walk_regular_files_stats_std(&src).count, 1);
        assert_eq!(walk_regular_files_stats_std(&src).skipped_hidden, 1);
    }

    /// Extract the body of the function whose signature contains `sig` — a
    /// whole-file substring would pass if the call lived in a test.
    ///
    /// The end is the first `\n}\n`: rustfmt closes a top-level item's brace at
    /// column 0 and indents every brace inside it, so this needs no brace
    /// counting — and brace counting is what would silently overrun the body
    /// (and then match a LATER function's call) the day a comment or string
    /// literal in here carries an unbalanced brace.
    fn fn_body<'a>(src: &'a str, sig: &str) -> &'a str {
        let sig_idx = src.find(sig).unwrap_or_else(|| panic!("`{sig}` declaration present"));
        let rest = &src[sig_idx..];
        let end = rest.find("\n}\n").unwrap_or_else(|| panic!("`{sig}` body never closes at column 0"));
        &rest[..end]
    }

    /// Wiring pin, not a behaviour test: the cache drop has no observable
    /// effect from a unit test (the IPC needs `tauri::State`), and losing the
    /// call is silent — the listing just serves a pre-copy file count until
    /// some later change ticks the directory mtime.
    #[test]
    fn every_add_path_invalidates_listing_dir_stats() {
        let src = include_str!("add.rs");
        for sig in [
            "pub async fn add_file<R: tauri::Runtime>(",
            "pub async fn add_folder<R: tauri::Runtime>(",
            "pub async fn add_files<R: tauri::Runtime>(",
        ] {
            assert!(
                fn_body(src, sig).contains("invalidate_dir_stats_for_change"),
                "`{sig}` must drop the listing dir-stats cache after a copy"
            );
        }

        // Guard the extractor itself, so the assertions above cannot pass
        // vacuously on an over-long slice: `add_file` deliberately leaves the
        // upload to the watcher, so a body that ran on into `add_folder`
        // would carry that function's `trigger_sync`.
        assert!(
            !fn_body(src, "pub async fn add_file<R: tauri::Runtime>(").contains("trigger_sync"),
            "fn_body over-ran `add_file` — the wiring assertions above prove nothing"
        );
    }

    /// A hidden directory is skipped WHOLESALE at any depth: its visible
    /// children, and their visible subdirectories, never reach the count.
    /// The root-level `.git` case would also pass a per-entry-only skip that
    /// still descended nested hidden dirs, so this pins the subtree rule.
    /// Sizes are distinct powers of two so a wrong total names its culprit.
    #[test]
    fn walk_regular_files_stats_skips_hidden_subtrees_at_depth() {
        let tmp = tempfile::TempDir::new().unwrap();
        let root = tmp.path();
        std::fs::write(root.join("top.txt"), b"1").unwrap(); // 1

        let visible = root.join("project");
        std::fs::create_dir(&visible).unwrap();
        std::fs::write(visible.join("keep.txt"), b"22").unwrap(); // 2

        // Hidden dir nested under a VISIBLE dir, with a visible file and a
        // visible sub-subtree inside it.
        let nested_hidden = visible.join(".cache");
        std::fs::create_dir_all(nested_hidden.join("blobs")).unwrap();
        std::fs::write(nested_hidden.join("index.bin"), b"4444").unwrap();
        std::fs::write(nested_hidden.join("blobs/a.bin"), b"88888888").unwrap();

        // Hidden dir at the root whose children are entirely visible.
        let top_hidden = root.join(".git");
        std::fs::create_dir_all(top_hidden.join("objects")).unwrap();
        std::fs::write(top_hidden.join("HEAD"), b"1616161616161616").unwrap();
        std::fs::write(top_hidden.join("objects/pack"), b"32").unwrap();

        let walk = walk_regular_files_stats_std(root);
        assert_eq!(walk.count, 2, "only top.txt and project/keep.txt are engine-visible");
        assert_eq!(walk.bytes, 3, "1 + 2; no byte from either hidden subtree may be summed");
        assert_eq!(
            walk.skipped_hidden, 2,
            ".cache and .git each count as one skipped name, not every file inside"
        );
    }

    /// hcfs's `should_skip_path` is `to_str()`-gated, so a non-UTF-8 name that
    /// happens to start with `.` is NOT skipped and the engine uploads it. The
    /// counter must agree, or the banner under-counts real upload work.
    ///
    /// Linux-only: APFS and HFS+ reject filenames that are not valid UTF-8, so
    /// the case cannot be staged on macOS at all.
    #[cfg(target_os = "linux")]
    #[test]
    fn walk_regular_files_stats_counts_non_utf8_dot_name_like_the_engine() {
        use std::os::unix::ffi::OsStrExt;

        let tmp = tempfile::TempDir::new().unwrap();
        let root = tmp.path();
        std::fs::write(root.join("plain.txt"), b"z").unwrap();
        let raw = std::ffi::OsStr::from_bytes(b".caf\xe9");
        std::fs::write(root.join(raw), b"xy").unwrap();

        let walk = walk_regular_files_stats_std(root);
        assert_eq!(walk.count, 2, "a non-UTF-8 `.`-name is uploaded by the engine, so it must be counted");
        assert_eq!(walk.bytes, 3);
    }

    #[test]
    fn listing_add_paths_joins_the_subfolder_without_canonicalizing() {
        let (root, dest) = listing_add_paths("/sync/drive", Some("photos/2024"));
        assert_eq!(root, PathBuf::from("/sync/drive"));
        assert_eq!(dest, PathBuf::from("/sync/drive/photos/2024"));

        let (root, dest) = listing_add_paths("/sync/drive", None);
        assert_eq!(dest, root, "a root-level add lands in the drive root itself");
    }

    /// The add side of H-068. Uploading into `root/sub` stamps `root/sub` and
    /// nothing above it, so the drive root's warmed row still validates by
    /// mtime and the `sub` folder row would keep showing the pre-upload size.
    ///
    /// Exercised through the same `listing_add_paths` + invalidate pair the
    /// three `add_*` commands use; `add_file` itself needs a live `AppState`.
    #[tokio::test]
    async fn adding_into_a_subfolder_refreshes_the_root_total() {
        let _cache_guard = super::super::dir_stats::CACHE_TEST_LOCK.lock().await;
        let tmp = tempfile::TempDir::new().unwrap();
        let root = tmp.path();
        let sub = root.join("sub");
        tokio::fs::create_dir(&sub).await.unwrap();
        tokio::fs::write(sub.join("a.txt"), b"12345").await.unwrap();

        let (size, _) = super::super::dir_stats::dir_stats_recursive(root, None).await;
        assert_eq!(size, 5, "warm the cache for root and root/sub");

        let sync_path = root.to_string_lossy().to_string();
        tokio::fs::write(sub.join("b.txt"), b"6789").await.unwrap();
        let (listing_root, dest) = listing_add_paths(&sync_path, Some("sub"));
        invalidate_dir_stats_for_change(&listing_root, &dest.join("b.txt"));

        let (size, count) = super::super::dir_stats::dir_stats_recursive(root, None).await;
        assert_eq!((size, count), (9, 2), "the root total must pick up a file added under sub");
    }

    /// Replace swaps the new bytes in with one rename: no staging sibling is
    /// left, and the name keeps exactly one file.
    #[tokio::test]
    async fn replace_swaps_the_new_file_in_whole() {
        let tmp = tempfile::TempDir::new().unwrap();
        let drive = tmp.path().join("drive");
        tokio::fs::create_dir(&drive).await.unwrap();
        tokio::fs::write(drive.join("report.pdf"), b"old").await.unwrap();
        let picked = tmp.path().join("report.pdf");
        tokio::fs::write(&picked, b"new bytes").await.unwrap();
        let parent = tokio::fs::canonicalize(&drive).await.unwrap();

        let name = copy_file_as(&parent, picked.to_str().unwrap(), "report.pdf", true).await.unwrap();
        assert_eq!(name, "report.pdf");
        assert_eq!(tokio::fs::read(drive.join("report.pdf")).await.unwrap(), b"new bytes");
        let names: Vec<_> = std::fs::read_dir(&drive).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(names.len(), 1, "no staging copy left behind: {names:?}");
    }

    /// A failed copy leaves the file it was to replace exactly as it was.
    #[tokio::test]
    async fn a_failed_replace_keeps_the_old_file() {
        let tmp = tempfile::TempDir::new().unwrap();
        let drive = tmp.path().join("drive");
        tokio::fs::create_dir(&drive).await.unwrap();
        tokio::fs::write(drive.join("report.pdf"), b"old").await.unwrap();
        let parent = tokio::fs::canonicalize(&drive).await.unwrap();
        let missing = tmp.path().join("gone").join("report.pdf");

        copy_file_as(&parent, missing.to_str().unwrap(), "report.pdf", true)
            .await
            .expect_err("nothing to copy");
        assert_eq!(tokio::fs::read(drive.join("report.pdf")).await.unwrap(), b"old");
    }

    /// Keep both adds the file under the free name and leaves the one there.
    #[tokio::test]
    async fn keep_both_adds_beside_the_file_that_is_there() {
        let tmp = tempfile::TempDir::new().unwrap();
        let drive = tmp.path().join("drive");
        tokio::fs::create_dir(&drive).await.unwrap();
        tokio::fs::write(drive.join("report.pdf"), b"old").await.unwrap();
        let picked = tmp.path().join("report.pdf");
        tokio::fs::write(&picked, b"new").await.unwrap();
        let parent = tokio::fs::canonicalize(&drive).await.unwrap();

        let taken = upload_clash::Taken::new(upload_clash::list_local(&parent).await.unwrap());
        let Placement::As(target) = upload_clash::place("report.pdf", false, ClashChoice::KeepBoth, &taken).unwrap() else {
            panic!("keep both names it");
        };
        let name = copy_file_as(&parent, picked.to_str().unwrap(), &target, false).await.unwrap();
        assert_eq!(name, "report (1).pdf");
        assert_eq!(tokio::fs::read(drive.join("report.pdf")).await.unwrap(), b"old");
        assert_eq!(tokio::fs::read(drive.join("report (1).pdf")).await.unwrap(), b"new");
    }

    /// A Keep both name taken in between is never written over.
    #[tokio::test]
    async fn a_keep_both_name_taken_meanwhile_is_not_overwritten() {
        let tmp = tempfile::TempDir::new().unwrap();
        let drive = tmp.path().join("drive");
        tokio::fs::create_dir(&drive).await.unwrap();
        tokio::fs::write(drive.join("a (1).txt"), b"theirs").await.unwrap();
        let picked = tmp.path().join("a.txt");
        tokio::fs::write(&picked, b"mine").await.unwrap();
        let parent = tokio::fs::canonicalize(&drive).await.unwrap();

        copy_file_as(&parent, picked.to_str().unwrap(), "a (1).txt", false)
            .await
            .expect_err("refused");
        assert_eq!(tokio::fs::read(drive.join("a (1).txt")).await.unwrap(), b"theirs");
    }

    /// A folder kept both is added whole under "Name (1)"; the folder there
    /// is untouched rather than merged into.
    #[tokio::test]
    async fn a_folder_kept_both_is_added_beside_the_one_there() {
        let tmp = tempfile::TempDir::new().unwrap();
        let sync = tmp.path().join("sync");
        std::fs::create_dir_all(sync.join("Photos")).unwrap();
        std::fs::write(sync.join("Photos").join("a.jpg"), b"old").unwrap();
        let src = tmp.path().join("pick").join("Photos");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::write(src.join("a.jpg"), b"new").unwrap();

        let name = add_folder_with_app_inner(sync.to_str().unwrap(), src.to_str().unwrap(), None, ClashChoice::KeepBoth)
            .await
            .unwrap();
        assert_eq!(name, "Photos (1)");
        assert_eq!(std::fs::read(sync.join("Photos").join("a.jpg")).unwrap(), b"old");
        assert_eq!(std::fs::read(sync.join("Photos (1)").join("a.jpg")).unwrap(), b"new");

        // Replace never deletes a folder: it keeps both too.
        let again = add_folder_with_app_inner(sync.to_str().unwrap(), src.to_str().unwrap(), None, ClashChoice::Replace)
            .await
            .unwrap();
        assert_eq!(again, "Photos (2)");
        assert_eq!(std::fs::read(sync.join("Photos").join("a.jpg")).unwrap(), b"old");
    }

    #[test]
    fn incoming_staging_path_is_hidden_and_stays_in_the_parent() {
        let dest = PathBuf::from("/sync/Photos");
        let staging = incoming_staging_path(&dest);
        let name = staging.file_name().and_then(|n| n.to_str()).unwrap();
        assert!(
            name.starts_with(".hippius-incoming-Photos-"),
            "staging name must be skipped by hcfs-client collect_files: {name}"
        );
        assert_eq!(staging.parent(), dest.parent());
    }

    #[tokio::test]
    async fn copy_tree_into_sync_dest_renames_staging_away() {
        let tmp = tempfile::TempDir::new().unwrap();
        let src = tmp.path().join("src");
        tokio::fs::create_dir(&src).await.unwrap();
        tokio::fs::write(src.join("a.txt"), b"hi").await.unwrap();
        let dest = tmp.path().join("Photos");
        copy_tree_into_sync_dest(&src, &dest).await.unwrap();
        assert_eq!(tokio::fs::read(dest.join("a.txt")).await.unwrap(), b"hi");
        let leftovers: Vec<_> = std::fs::read_dir(tmp.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(".hippius-incoming-"))
            .collect();
        assert!(leftovers.is_empty(), "staging sibling must be renamed away, left {leftovers:?}");
    }

    /// A single-file add must stage too, not just a folder add.
    ///
    /// `fs::copy` onto an existing path truncates before it refills, so writing
    /// the destination directly lets a scan hash a file shorter than the synced
    /// copy. hcfs dropped the guard that used to absorb that (it delayed every
    /// legitimate smaller edit) and named this staging as the replacement, so
    /// the overwrite has to reach the destination as one atomic rename.
    /// Asserted on the INODE, not on the resulting bytes.
    ///
    /// Content alone cannot tell the two implementations apart — a direct
    /// `fs::copy` onto the destination also ends with the right bytes and also
    /// leaves no staging file, so a content-and-residue test passes just as
    /// happily on the truncate-in-place version this replaced.
    ///
    /// Replacing the destination by `rename` gives it a NEW inode; truncating
    /// and refilling it in place keeps the old one. That is precisely the
    /// difference that makes a partly-written overwrite unobservable to a scan,
    /// so it is the thing worth pinning.
    #[cfg(unix)]
    #[tokio::test]
    async fn add_file_internal_replaces_an_existing_file_rather_than_rewriting_it() {
        use std::os::unix::fs::MetadataExt;

        let tmp = tempfile::TempDir::new().unwrap();
        let sync_root = tmp.path().join("sync");
        let src_dir = tmp.path().join("src");
        tokio::fs::create_dir(&sync_root).await.unwrap();
        tokio::fs::create_dir(&src_dir).await.unwrap();

        // A synced file LONGER than its replacement — the shape the removed
        // shrink guard existed for, and the one where a truncate-in-place
        // overwrite is briefly a short file on disk.
        let dest = sync_root.join("note.txt");
        tokio::fs::write(&dest, b"the original, considerably longer contents").await.unwrap();
        let before = std::fs::metadata(&dest).unwrap().ino();

        let src = src_dir.join("note.txt");
        tokio::fs::write(&src, b"short").await.unwrap();

        let name = add_file_internal(&sync_root, src.to_str().unwrap(), true).await.unwrap();
        assert_eq!(name, "note.txt");
        assert_eq!(tokio::fs::read(&dest).await.unwrap(), b"short");

        assert_ne!(
            std::fs::metadata(&dest).unwrap().ino(),
            before,
            "the destination kept its inode, so it was truncated and refilled in place — a scan \
             landing mid-copy would hash the short prefix, which is the case hcfs stopped guarding"
        );

        let leftovers: Vec<_> = std::fs::read_dir(&sync_root)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(".hippius-incoming-"))
            .collect();
        assert!(leftovers.is_empty(), "staging sibling must be renamed away, left {leftovers:?}");
    }

    /// Same-name upload without an explicit replace must not clobber the
    /// dest (H-097). The previous body was lost silently: File No stayed
    /// put, size changed, no dialog.
    #[tokio::test]
    async fn add_file_internal_refuses_an_unconfirmed_overwrite() {
        let tmp = tempfile::TempDir::new().unwrap();
        let sync_root = tmp.path().join("sync");
        let src_dir = tmp.path().join("src");
        tokio::fs::create_dir(&sync_root).await.unwrap();
        tokio::fs::create_dir(&src_dir).await.unwrap();

        let dest = sync_root.join("qa-new.txt");
        tokio::fs::write(&dest, b"original-13b").await.unwrap();
        let src = src_dir.join("qa-new.txt");
        tokio::fs::write(&src, b"qa-new-OVERWRITE").await.unwrap();

        let err = add_file_internal(&sync_root, src.to_str().unwrap(), false)
            .await
            .expect_err("an existing dest without overwrite must fail closed");
        assert!(
            matches!(&err, crate::error::AppError::Validation(m) if m == &already_exists_message("qa-new.txt")),
            "collision is Validation with the pinned message, got {err:?}"
        );
        assert_eq!(
            tokio::fs::read(&dest).await.unwrap(),
            b"original-13b",
            "the existing file must be left untouched"
        );

        let leftovers: Vec<_> = std::fs::read_dir(&sync_root)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(".hippius-incoming-"))
            .collect();
        assert!(
            leftovers.is_empty(),
            "a refused overwrite must not leave a staging sibling, left {leftovers:?}"
        );
    }

    /// A failed single-file add must not leave a hidden partial behind.
    ///
    /// The staging name is skipped by hcfs's `collect_files`, so a leaked one
    /// is never synced and never cleaned — it just consumes disk inside the
    /// user's sync folder, invisibly, once per failed add.
    #[tokio::test]
    async fn add_file_internal_cleans_staging_when_the_copy_fails() {
        let tmp = tempfile::TempDir::new().unwrap();
        let parent = tmp.path().to_path_buf();
        let missing = tmp.path().join("no-such-source.txt");

        let result = add_file_internal(&parent, missing.to_str().unwrap(), false).await;
        assert!(result.is_err(), "a missing source must fail the add");
        assert!(!parent.join("no-such-source.txt").exists(), "a failed add must not create the dest");

        let leftovers: Vec<_> = std::fs::read_dir(&parent)
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(".hippius-incoming-"))
            .collect();
        assert!(leftovers.is_empty(), "failed copy must remove the staging sibling, left {leftovers:?}");
    }

    #[tokio::test]
    async fn copy_tree_into_sync_dest_cleans_staging_when_copy_fails() {
        let tmp = tempfile::TempDir::new().unwrap();
        let src = tmp.path().join("missing-src");
        let dest = tmp.path().join("Photos");
        let err = copy_tree_into_sync_dest(&src, &dest).await;
        assert!(err.is_err(), "missing source must fail the copy");
        assert!(!dest.exists(), "failed add must not leave a dest folder");
        let leftovers: Vec<_> = std::fs::read_dir(tmp.path())
            .unwrap()
            .flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with(".hippius-incoming-"))
            .collect();
        assert!(leftovers.is_empty(), "failed copy must remove the staging sibling, left {leftovers:?}");
    }

    #[tokio::test]
    async fn copy_tree_into_sync_dest_merges_into_existing_dest() {
        let tmp = tempfile::TempDir::new().unwrap();
        let src = tmp.path().join("src");
        tokio::fs::create_dir(&src).await.unwrap();
        tokio::fs::write(src.join("new.txt"), b"n").await.unwrap();
        let dest = tmp.path().join("Photos");
        tokio::fs::create_dir(&dest).await.unwrap();
        tokio::fs::write(dest.join("old.txt"), b"o").await.unwrap();
        copy_tree_into_sync_dest(&src, &dest).await.unwrap();
        assert_eq!(tokio::fs::read(dest.join("old.txt")).await.unwrap(), b"o");
        assert_eq!(tokio::fs::read(dest.join("new.txt")).await.unwrap(), b"n");
    }

    /// A picked symlink to a large file outside the picked location is refused
    /// with the Rust-owned message, its target's size never reaches the quota
    /// gate (single and batch), and nothing lands in the drive.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_symlinked_file_is_refused_and_never_sized_as_its_target() {
        let tmp = tempfile::TempDir::new().unwrap();
        let sync_root = tmp.path().join("sync");
        let picked = tmp.path().join("picked");
        let elsewhere = tmp.path().join("elsewhere");
        for dir in [&sync_root, &picked, &elsewhere] {
            tokio::fs::create_dir(dir).await.unwrap();
        }
        let target = elsewhere.join("big.bin");
        std::fs::File::create(&target).unwrap().set_len(5 * 1024 * 1024).unwrap();
        let link = picked.join("report.pdf");
        std::os::unix::fs::symlink(&target, &link).unwrap();
        let real = picked.join("notes.txt");
        tokio::fs::write(&real, b"hello").await.unwrap();
        let link_str = link.to_str().unwrap().to_string();

        let err = picked_file_upload_bytes(&link_str)
            .await
            .expect_err("a symlink is refused before the gate");
        assert!(
            matches!(&err, crate::error::AppError::Validation(m) if m == &symlink_refused_message("report.pdf")),
            "got {err:?}"
        );
        assert_eq!(picked_file_upload_bytes(real.to_str().unwrap()).await.unwrap(), 5);

        let (bytes, count) = sum_and_count_batch_std(&[link_str.clone(), real.to_str().unwrap().to_string()]);
        assert_eq!((bytes, count), (5, 1), "the batch gate sees only the real file");

        let err = add_file_internal(&sync_root, &link_str, false)
            .await
            .expect_err("the copy refuses it too");
        assert!(matches!(&err, crate::error::AppError::Validation(m) if m == &symlink_refused_message("report.pdf")));
        assert_eq!(std::fs::read_dir(&sync_root).unwrap().count(), 0, "nothing lands in the drive");
        assert_eq!(std::fs::metadata(&target).unwrap().len(), 5 * 1024 * 1024);
    }

    /// A tree outside anything the person picked, and a picked folder that
    /// is a link to it. Returns `(tmp, sync_root, link)`.
    #[cfg(unix)]
    fn folder_link_fixture() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let tmp = tempfile::TempDir::new().unwrap();
        let sync_root = tmp.path().join("sync");
        let picked = tmp.path().join("picked");
        let elsewhere = tmp.path().join("elsewhere");
        for dir in [&sync_root, &picked, &elsewhere] {
            std::fs::create_dir(dir).unwrap();
        }
        std::fs::create_dir(elsewhere.join("nested")).unwrap();
        std::fs::write(elsewhere.join("secret.txt"), b"not picked").unwrap();
        std::fs::write(elsewhere.join("nested/deep.txt"), b"also not").unwrap();
        let link = picked.join("Photos");
        std::os::unix::fs::symlink(&elsewhere, &link).unwrap();
        (tmp, sync_root, link)
    }

    fn is_folder_link_refusal(err: &crate::error::AppError, name: &str) -> bool {
        matches!(err, crate::error::AppError::Validation(m) if m == &symlinked_folder_refused_message(name))
    }

    /// A picked folder that is a link is refused by every add path (batch
    /// copy, `add_folder` copy, the gate's sizing), with the folder wording,
    /// and nothing under its target reaches the drive or the gate (F-24).
    #[cfg(unix)]
    #[tokio::test]
    async fn a_picked_folder_link_is_refused_and_never_walked() {
        let (_tmp, sync_root, link) = folder_link_fixture();
        let link_str = link.to_str().unwrap().to_string();

        // `add_files` routes a link to a folder to `add_folder_internal`.
        let err = add_folder_internal(&sync_root, &link_str, None).await.expect_err("batch copy refuses it");
        assert!(is_folder_link_refusal(&err, "Photos"), "got {err:?}");

        let err = add_folder_with_app_inner(sync_root.to_str().unwrap(), &link_str, None, ClashChoice::Ask)
            .await
            .expect_err("add_folder refuses it");
        assert!(is_folder_link_refusal(&err, "Photos"), "got {err:?}");

        // `add_file` handed a folder link names it as a folder too.
        let err = picked_file_upload_bytes(&link_str).await.expect_err("add_file refuses it");
        assert!(is_folder_link_refusal(&err, "Photos"), "got {err:?}");
        let err = add_file_internal(&sync_root, &link_str, false)
            .await
            .expect_err("add_file copy refuses it");
        assert!(is_folder_link_refusal(&err, "Photos"), "got {err:?}");

        assert_eq!(
            sum_and_count_batch_std(std::slice::from_ref(&link_str)),
            (0, 0),
            "the batch gate never sizes the link's target"
        );
        assert_eq!(std::fs::read_dir(&sync_root).unwrap().count(), 0, "nothing lands in the drive");
    }

    /// A folder link spelled with a trailing `/` or `/.` is still a link:
    /// the OS would resolve it before a plain `lstat` saw it.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_folder_link_with_a_trailing_separator_is_still_refused() {
        let (_tmp, sync_root, link) = folder_link_fixture();
        for spelled in [format!("{}/", link.display()), format!("{}/.", link.display())] {
            let err = add_folder_internal(&sync_root, &spelled, None).await.expect_err("batch copy refuses it");
            assert!(is_folder_link_refusal(&err, "Photos"), "{spelled}: got {err:?}");
            let err = add_folder_with_app_inner(sync_root.to_str().unwrap(), &spelled, None, ClashChoice::Ask)
                .await
                .expect_err("add_folder refuses it");
            assert!(is_folder_link_refusal(&err, "Photos"), "{spelled}: got {err:?}");
            assert_eq!(sum_and_count_batch_std(std::slice::from_ref(&spelled)), (0, 0), "{spelled}");
        }
        assert_eq!(std::fs::read_dir(&sync_root).unwrap().count(), 0, "nothing lands in the drive");
    }

    /// `add_folder` refuses the link BEFORE the pre-gate walk, which reads
    /// through its root and would otherwise price the link's target.
    #[test]
    fn add_folder_refuses_a_link_before_sizing_it() {
        let src = include_str!("add.rs");
        let body = fn_body(src, "pub async fn add_folder<R: tauri::Runtime>(");
        let refuse = body.find("refuse_picked_link(").expect("add_folder refuses a picked link");
        let walk = body.find("walk_regular_files_stats(").expect("add_folder sizes the folder");
        assert!(refuse < walk, "the link check must run before the sizing walk");
    }

    /// Links inside a picked real folder, to a folder or a file outside it,
    /// are not followed by the upload copy, matching the gate's walk.
    #[cfg(unix)]
    #[tokio::test]
    async fn links_inside_a_picked_folder_are_not_followed() {
        let (tmp, sync_root, _) = folder_link_fixture();
        let elsewhere = tmp.path().join("elsewhere");
        let real = tmp.path().join("Trip");
        std::fs::create_dir_all(real.join("day1")).unwrap();
        std::fs::write(real.join("day1/a.jpg"), b"abc").unwrap();
        std::os::unix::fs::symlink(&elsewhere, real.join("linked-dir")).unwrap();
        std::os::unix::fs::symlink(elsewhere.join("secret.txt"), real.join("day1/linked.txt")).unwrap();

        let walk = walk_regular_files_stats_std(&real);
        assert_eq!((walk.count, walk.bytes), (1, 3), "the gate sees only the real file");

        let name = add_folder_internal(&sync_root, real.to_str().unwrap(), None)
            .await
            .expect("a real folder is added");
        let dest = sync_root.join(&name);
        assert_eq!(std::fs::read(dest.join("day1/a.jpg")).unwrap(), b"abc");
        assert!(
            std::fs::symlink_metadata(dest.join("linked-dir")).is_err(),
            "inner folder link not copied"
        );
        assert!(
            std::fs::symlink_metadata(dest.join("day1/linked.txt")).is_err(),
            "inner file link not copied"
        );
    }

    /// A plain picked folder still goes through every add path.
    #[tokio::test]
    async fn a_plain_picked_folder_is_still_added() {
        let tmp = tempfile::TempDir::new().unwrap();
        let sync_root = tmp.path().join("sync");
        let real = tmp.path().join("Docs");
        std::fs::create_dir_all(real.join("sub")).unwrap();
        std::fs::create_dir(&sync_root).unwrap();
        std::fs::write(real.join("sub/x.txt"), b"xy").unwrap();
        let real_str = real.to_str().unwrap().to_string();

        assert!(refuse_picked_link(&real).await.is_ok());
        assert_eq!(sum_and_count_batch_std(std::slice::from_ref(&real_str)), (2, 1));
        let name = add_folder_with_app_inner(sync_root.to_str().unwrap(), &real_str, None, ClashChoice::Ask)
            .await
            .unwrap();
        assert_eq!(name, "Docs");
        assert_eq!(std::fs::read(sync_root.join("Docs/sub/x.txt")).unwrap(), b"xy");
    }

    /// A Windows junction is a link too: refused with the folder wording.
    #[cfg(windows)]
    #[tokio::test]
    async fn a_picked_junction_is_refused() {
        let tmp = tempfile::TempDir::new().unwrap();
        let sync_root = tmp.path().join("sync");
        let elsewhere = tmp.path().join("elsewhere");
        std::fs::create_dir(&sync_root).unwrap();
        std::fs::create_dir(&elsewhere).unwrap();
        std::fs::write(elsewhere.join("secret.txt"), b"not picked").unwrap();
        let junction = tmp.path().join("Photos");
        let status = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(&junction)
            .arg(&elsewhere)
            .status()
            .unwrap();
        assert!(status.success(), "mklink /J failed");
        let junction_str = junction.to_str().unwrap().to_string();

        let err = add_folder_internal(&sync_root, &junction_str, None)
            .await
            .expect_err("a junction is refused");
        assert!(is_folder_link_refusal(&err, "Photos"), "got {err:?}");
        assert_eq!(sum_and_count_batch_std(std::slice::from_ref(&junction_str)), (0, 0));
        assert_eq!(std::fs::read_dir(&sync_root).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn walk_regular_files_stats_skips_symlinks() {
        let tmp = tempfile::TempDir::new().unwrap();
        let root = tmp.path();
        tokio::fs::write(root.join("real.txt"), b"abc").await.unwrap();
        std::os::unix::fs::symlink(root.join("real.txt"), root.join("link.txt")).unwrap();

        let walk = walk_regular_files_stats(root).await;
        assert_eq!(walk.count, 1, "symlink must not be counted as a regular file");
        assert_eq!(walk.bytes, 3);
    }

    /// No baseline on disk → empty synced set → ALL on-disk files are pending.
    /// Also pins the nested-walk byte/count totals and the graceful missing-file
    /// behavior (a never-synced or freshly-added drive reports everything).
    #[tokio::test]
    async fn pending_summary_no_baseline_counts_all_files() {
        let folder_dir = tempfile::TempDir::new().unwrap(); // empty: no sync_state.json
        let sync_root = tempfile::TempDir::new().unwrap();
        let root = sync_root.path();
        tokio::fs::write(root.join("a.bin"), b"hello").await.unwrap(); // 5
        let sub = root.join("ui/shell");
        tokio::fs::create_dir_all(&sub).await.unwrap();
        tokio::fs::write(sub.join("c.bin"), b"xyz").await.unwrap(); // 3

        let (files, bytes) = compute_startup_pending_summary(folder_dir.path(), root).await;
        assert_eq!(files, 2);
        assert_eq!(bytes, 8);
    }

    #[tokio::test]
    async fn pending_summary_empty_folder_is_zero() {
        let folder_dir = tempfile::TempDir::new().unwrap();
        let sync_root = tempfile::TempDir::new().unwrap();
        let (files, bytes) = compute_startup_pending_summary(folder_dir.path(), sync_root.path()).await;
        assert_eq!((files, bytes), (0, 0));
    }

    /// A VALID (default/empty) `sync_state.json` parses, yields an empty synced
    /// set, so files still count as pending — proving the deserialize +
    /// `build_synced_paths_from_state` path works end to end (not just the
    /// missing-file fallback).
    #[tokio::test]
    async fn pending_summary_valid_empty_baseline_still_pending() {
        let folder_dir = tempfile::TempDir::new().unwrap();
        let json = serde_json::to_string(&hcfs_client::sync::SyncState::default()).unwrap();
        tokio::fs::write(folder_dir.path().join("sync_state.json"), json).await.unwrap();
        let sync_root = tempfile::TempDir::new().unwrap();
        tokio::fs::write(sync_root.path().join("a.bin"), b"data").await.unwrap(); // 4
        let (files, bytes) = compute_startup_pending_summary(folder_dir.path(), sync_root.path()).await;
        assert_eq!((files, bytes), (1, 4));
    }

    /// A corrupt baseline must NOT panic or error — it degrades to an empty
    /// synced set (everything pending), the graceful path the startup seed needs.
    #[tokio::test]
    async fn pending_summary_corrupt_baseline_degrades_gracefully() {
        let folder_dir = tempfile::TempDir::new().unwrap();
        tokio::fs::write(folder_dir.path().join("sync_state.json"), b"{ not json").await.unwrap();
        let sync_root = tempfile::TempDir::new().unwrap();
        tokio::fs::write(sync_root.path().join("a.bin"), b"data").await.unwrap();
        let (files, _bytes) = compute_startup_pending_summary(folder_dir.path(), sync_root.path()).await;
        assert_eq!(files, 1);
    }

    /// Hidden entries — a macOS `.DS_Store`, a generic dotfile, and a hidden
    /// directory's entire subtree — are skipped, mirroring hcfs-client's
    /// `should_skip_path` (the rule its real scan applies). Regression for the
    /// spurious "1 file · 8 KB · Preparing" flash on every launch: a `.DS_Store`
    /// is never uploaded, so it must never be counted as pending. A normal
    /// unsynced file alongside them is still counted, proving the skip is scoped
    /// to hidden names only (and does not swallow real pending work).
    #[tokio::test]
    async fn pending_summary_skips_hidden_entries() {
        let folder_dir = tempfile::TempDir::new().unwrap(); // no baseline: every non-hidden file is pending
        let sync_root = tempfile::TempDir::new().unwrap();
        let root = sync_root.path();
        // A real file the engine WOULD upload — the only thing that should count.
        tokio::fs::write(root.join("real.bin"), b"hello").await.unwrap(); // 5 bytes
        // macOS Finder metadata + a generic dotfile at the root — both skipped.
        tokio::fs::write(root.join(".DS_Store"), b"12345678").await.unwrap(); // 8 bytes
        tokio::fs::write(root.join(".hidden"), b"x").await.unwrap();
        // A hidden directory whose contents must NOT be walked at all (the
        // subtree-exclusion half of the skip).
        let hidden_dir = root.join(".hippius");
        tokio::fs::create_dir(&hidden_dir).await.unwrap();
        tokio::fs::write(hidden_dir.join("state.json"), b"deep").await.unwrap();

        let (files, bytes) = compute_startup_pending_summary(folder_dir.path(), root).await;
        assert_eq!(files, 1, "only the non-hidden file is pending");
        assert_eq!(bytes, 5, "only the non-hidden file's bytes are summed");
    }

    // --- add_folder overlap check ---
    //
    // Regression: `add_folder_with_app_inner` and `add_folder_internal` used
    // to forward whatever the user picked in the OS folder dialog straight to
    // `copy_dir_recursive`. Picking the sync root itself (or any ancestor)
    // resulted in 64 levels of nested duplicate folders before
    // `MAX_COPY_DEPTH` finally tripped. The IPC layer now rejects the call
    // with an `AppError::Validation` so the dialog can render a clear message.

    #[tokio::test]
    async fn add_folder_with_app_inner_rejects_sync_root_as_source() {
        let sync_dir = tempfile::tempdir().unwrap();
        tokio::fs::write(sync_dir.path().join("sentinel.txt"), b"x").await.unwrap();

        let sync_path = sync_dir.path().to_string_lossy().to_string();
        let err = add_folder_with_app_inner(&sync_path, &sync_path, None, ClashChoice::Ask)
            .await
            .expect_err("must reject sync root as source");
        // Pin the taxonomy: a self-add reject is Validation, not the old Other.
        assert!(
            matches!(err, crate::error::AppError::Validation(_)),
            "self-add must be Validation, got {err:?}"
        );
        let msg = err.to_string();
        assert!(msg.contains("Cannot add the sync folder"), "unexpected error message: {msg}");

        let nested = sync_dir.path().join(sync_dir.path().file_name().unwrap());
        assert!(!nested.exists(), "no recursive child must be created");
    }

    #[tokio::test]
    async fn add_folder_with_app_inner_rejects_ancestor_of_sync_root() {
        let outer = tempfile::tempdir().unwrap();
        let sync_dir = outer.path().join("sync");
        tokio::fs::create_dir(&sync_dir).await.unwrap();
        let sync_path = sync_dir.to_string_lossy().to_string();
        let outer_path = outer.path().to_string_lossy().to_string();

        let err = add_folder_with_app_inner(&sync_path, &outer_path, None, ClashChoice::Ask)
            .await
            .expect_err("must reject ancestor as source");
        let msg = err.to_string();
        assert!(msg.contains("Cannot add the sync folder"), "unexpected error message: {msg}");

        let outer_name = outer.path().file_name().unwrap();
        assert!(!sync_dir.join(outer_name).exists());
    }

    #[tokio::test]
    async fn add_folder_internal_rejects_sync_root_as_source() {
        let sync_dir = tempfile::tempdir().unwrap();
        let canonical_sync = tokio::fs::canonicalize(sync_dir.path()).await.unwrap();
        let folder_path = sync_dir.path().to_string_lossy().to_string();

        let err = add_folder_internal(&canonical_sync, &folder_path, None)
            .await
            .expect_err("must reject sync root as source");
        let msg = err.to_string();
        assert!(msg.contains("Cannot add the sync folder"), "unexpected error message: {msg}");
    }

    #[tokio::test]
    async fn resolve_safe_subfolder_rejects_absolute_and_traversal_before_creating_dirs() {
        let outer = tempfile::tempdir().unwrap();
        let sync_dir = outer.path().join("sync");
        tokio::fs::create_dir(&sync_dir).await.unwrap();
        let outside_dir = outer.path().join("outside_created");

        let abs = outside_dir.to_string_lossy().to_string();
        for bad in [abs.as_str(), "../outside_created", "a/../../outside_created"] {
            let err = resolve_safe_subfolder(&sync_dir, bad).await.expect_err("must reject");
            assert!(matches!(err, crate::error::AppError::Validation(_)), "bad={bad:?} got {err:?}");
            assert!(!outside_dir.exists(), "must not create directory outside sync root for {bad:?}");
        }

        let ok = resolve_safe_subfolder(&sync_dir, "nested/child").await.expect("valid subfolder");
        assert!(ok.is_dir());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn resolve_safe_subfolder_rejects_symlink_ancestor_before_creating_dirs() {
        let outer = tempfile::tempdir().unwrap();
        let sync_dir = outer.path().join("sync");
        let outside = outer.path().join("outside");
        tokio::fs::create_dir(&sync_dir).await.unwrap();
        tokio::fs::create_dir(&outside).await.unwrap();
        std::os::unix::fs::symlink(&outside, sync_dir.join("escape")).unwrap();

        let err = resolve_safe_subfolder(&sync_dir, "escape/child")
            .await
            .expect_err("must reject escaping symlink ancestor");
        assert!(matches!(err, crate::error::AppError::Validation(_)), "got {err:?}");
        assert!(
            !outside.join("child").exists(),
            "must not create child directory through an escaping symlink ancestor"
        );
    }
}
