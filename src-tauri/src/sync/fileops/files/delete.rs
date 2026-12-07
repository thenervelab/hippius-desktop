//! Batch file/folder deletion.

use super::pathops::{RelativePathError, derive_relative_name, ensure_existing_ancestors_within, split_safe_relative_path};
use crate::error::Result;
use hcfs_client::engine::runner::trigger_sync;
use hcfs_client::engine::types::{SyncActivityAction, SyncActivityItem};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::AppHandle;
use tracing::{info, warn};

/// Request to delete a single file, used by the `delete_files` batch command.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDeleteRequest {
    pub name: String,
    pub source: Option<String>,
    pub label: Option<String>,
    pub size: u64,
    /// The share links to turn off once this file is deleted: "Also turn
    /// off its links" on a capture's delete. Empty for everything else.
    #[serde(default)]
    pub turn_off_links: Vec<String>,
    /// The file's id on Hippius when the row was listed from the server.
    /// Only Delete forever reads it (`trash::TrashFileRequest::file_id`).
    #[serde(default)]
    pub file_id: Option<String>,
}

/// Per-file error from a batch delete.
#[derive(Serialize)]
pub struct FileDeleteError {
    pub name: String,
    pub error: String,
}

/// Result of a batch file deletion.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeleteFilesResult {
    pub deleted: u32,
    pub failed: Vec<FileDeleteError>,
    /// Links turned off after their file was deleted.
    pub links_turned_off: u32,
    /// Links that should have been turned off but could not be; the user is
    /// sent to Shared Links for them.
    pub links_failed: u32,
}

/// The links to turn off after a batch: those of the files that were
/// deleted (`deleted[i]` for `files[i]`), each once. A file that could not
/// be deleted keeps its links: the link still has a file to show.
pub(crate) fn links_to_turn_off(files: &[FileDeleteRequest], deleted: &[bool]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    files
        .iter()
        .zip(deleted)
        .filter(|(_, ok)| **ok)
        .flat_map(|(file, _)| file.turn_off_links.iter())
        .filter(|token| !token.is_empty() && seen.insert(token.as_str()))
        .cloned()
        .collect()
}

/// Delete multiple files in one call, resolving paths internally.
///
/// For each file: resolves sync_path + relative_name via label/source,
/// calls the existing `remove_file` logic, and aggregates results.
/// Triggers sync once at the end. Replaces the per-file loop that was
/// in `use-delete-file/index.tsx`.
#[tauri::command]
pub async fn delete_files(
    state: tauri::State<'_, crate::app_state::AppState>,
    app: AppHandle,
    account_id: String,
    files: Vec<FileDeleteRequest>,
) -> Result<DeleteFilesResult> {
    // Deletes files under the account's drives; authorize against the session.
    let account_id = state.require_session_account(&account_id)?;
    let pool = state.pool()?;
    // Resolve every drive's label→path ONCE (a single query) instead of one
    // (often two, via the default fallback) SELECT per file in the batch.
    let label_to_path: std::collections::HashMap<String, String> =
        crate::sync::folders::get_all_sync_paths_or_warn(pool, &account_id, "delete_files")
            .await
            .into_iter()
            .map(|sp| (sp.label, sp.path))
            .collect();
    let default_path = label_to_path.get("default").cloned();

    let mut deleted = 0u32;
    let mut failed = Vec::new();
    // Which files were deleted, for the links to turn off afterwards.
    let mut deleted_flags = Vec::with_capacity(files.len());
    // Drive labels whose on-disk DIRECTORY tree changed in this batch. Folder
    // entities are a side-channel the file sync plan doesn't model, so they need
    // their own reconcile trigger (see `folder_entity_sync_labels`).
    let mut dirs_removed_for: Vec<Option<String>> = Vec::new();

    for file in &files {
        // Resolve the drive root. An explicitly-named label MUST exist — never
        // fall back to the default drive (audit H-3: under the old fallback a
        // delete aimed at a removed/renamed drive retargeted the default drive
        // and `remove_dir_all` recursively deleted a same-named entry there).
        // Mirrors `resolve_rename_root`; only a label-less entry uses default.
        let resolved = match file.label.as_deref() {
            Some(l) => label_to_path.get(l).cloned(),
            None => default_path.clone(),
        };
        let Some(sync_path) = resolved else {
            let error = if file.label.is_some() {
                "This file's sync folder is no longer configured on this device"
            } else {
                "No sync folder is configured for this file"
            };
            failed.push(FileDeleteError {
                name: file.name.clone(),
                error: error.into(),
            });
            deleted_flags.push(false);
            continue;
        };

        let relative_name = derive_relative_name(&sync_path, file.source.as_deref(), &file.name);

        match remove_and_invalidate(Path::new(&sync_path), &relative_name).await {
            Ok((kind, size_bytes)) => {
                if kind == RemovedKind::Directory {
                    dirs_removed_for.push(file.label.clone());
                }
                if let Some(lbl) = &file.label {
                    state.sync.update_state(lbl, |st| {
                        st.add_activity(SyncActivityItem {
                            file_name: std::sync::Arc::from(relative_name.as_str()),
                            action: SyncActivityAction::Deleted,
                            timestamp: chrono::Utc::now().timestamp(),
                            size_bytes,
                            label: std::sync::Arc::from(lbl.as_str()),
                        });
                    });
                }
                deleted += 1;
                deleted_flags.push(true);
            }
            Err(e) => {
                warn!(file = %file.name, error = %e, "Failed to delete file");
                failed.push(FileDeleteError {
                    name: file.name.clone(),
                    error: e.to_string(),
                });
                deleted_flags.push(false);
            }
        }
    }

    // "Also turn off its links": only now that the files are gone.
    let (links_turned_off, links_failed) = turn_off_links(&state, &account_id, links_to_turn_off(&files, &deleted_flags)).await;

    // Trigger sync so server picks up the deletions
    {
        use tauri::Manager;
        let s = app.state::<crate::app_state::AppState>().sync.clone();
        let _ = trigger_sync(&s).await;
    }

    // Deleting a DIRECTORY also drops folder entities, which the file sync plan
    // does not model: a folder with no file content to propagate ends the
    // triggered cycle `NoChanges`, hcfs-client emits no `SyncCompleted`, and the
    // routine per-cycle reconcile — the only thing that unregisters the folder
    // server-side and evicts its `folder_entries_local` row — never runs. Until
    // it does, the deleted folder keeps coming back in `list_sync_folder_grouped`
    // via the cache overlay. Force the reconcile here instead of waiting for a
    // cycle that may never complete. Fire-and-forget: a failed run is retried by
    // the next eligible cycle, so it must not fail the user's delete.
    //
    // While a mass delete is held on the server side, the forced run unregisters
    // nothing: it reaches the same hold gate as every run, so a deliberate folder
    // delete waits for the large-delete prompt's answer like the files do (Remove
    // lifts it; Restore puts the folder back). Consistent by design: the folder
    // job cannot tell this delete apart from the unmounted-folder case it guards.
    for label in folder_entity_sync_labels(&dirs_removed_for) {
        crate::sync::folder_entries_materialize::spawn_folder_entity_sync(
            app.clone(),
            account_id.clone(),
            label,
            crate::sync::folder_entries_materialize::FolderEntitySyncTrigger::Forced,
        );
    }

    info!(deleted, failed = failed.len(), links_turned_off, links_failed, "Batch delete completed");
    Ok(DeleteFilesResult {
        deleted,
        failed,
        links_turned_off,
        links_failed,
    })
}

/// Turn off share links whose files were just deleted: each link's chat
/// preview first (it is reached by the link's token), then the link
/// itself. A failure is counted for the user, never raised: the files are
/// deleted either way. Returns (turned off, failed).
pub(crate) async fn turn_off_links(state: &tauri::State<'_, crate::app_state::AppState>, account_id: &str, tokens: Vec<String>) -> (u32, u32) {
    let mut links_turned_off = 0u32;
    let mut links_failed = 0u32;
    for token in tokens {
        if let Err(e) = crate::shares::preview::remove(state, account_id, &token).await {
            warn!(error = %e, "chat preview not removed before turning off a deleted file's link");
        }
        match crate::shares::commands::hcfs_revoke_share(state.clone(), token).await {
            Ok(()) => links_turned_off += 1,
            Err(e) => {
                warn!(error = %e, "a deleted file's link could not be turned off");
                links_failed += 1;
            }
        }
    }
    (links_turned_off, links_failed)
}

/// What a single delete actually removed.
///
/// The caller needs the distinction because a removed DIRECTORY additionally
/// invalidates the drive's folder-entity set, while a removed file does not.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RemovedKind {
    Directory,
    File,
    /// Already gone — treated as success (delete is idempotent).
    Missing,
}

/// Resolve `relative_name` under `sync_root`, remove it, and drop the cached
/// folder totals the removal makes stale.
///
/// Relative path components are validated upfront (`..`, root dirs, and
/// Windows prefixes are refused; `.` and trailing separators are stripped),
/// then `sync_root` and the parent directory are canonicalized asynchronously
/// so `entry = canonical_parent.join(file_name)` is guaranteed free of trailing
/// `/` or `/.` and intermediate `..`. Symlinks and Windows NTFS junctions are
/// unlinked in place without following their targets.
///
/// The cache invalidation deliberately uses the unresolved listing-form path
/// instead of the canonicalized path: `list_sync_folder` keys the stats cache
/// by the drive path exactly as stored in the DB, so on macOS the canonical
/// `/private/var/…` form would miss every row a `/var/…` listing wrote and the
/// folder size would stay stale anyway.
///
/// Keeping resolve + remove + invalidate in one function is what makes the
/// wiring testable; `delete_files` itself needs a live `AppState`.
async fn remove_and_invalidate(sync_root: &Path, relative_name: &str) -> Result<(RemovedKind, u64)> {
    let (parent_rel, file_name) = match split_safe_relative_path(relative_name) {
        Ok(parts) => parts,
        Err(RelativePathError::Empty) => {
            return Err(crate::error::AppError::Validation("Cannot delete the sync folder itself".into()));
        }
        Err(RelativePathError::Traversal) => {
            return Err(crate::error::AppError::Validation("Path is outside the sync folder".into()));
        }
    };

    let canonical_root = tokio::fs::canonicalize(sync_root).await?;
    let canonical_parent = if parent_rel.as_os_str().is_empty() {
        canonical_root.clone()
    } else {
        let parent_path = sync_root.join(&parent_rel);
        match tokio::fs::canonicalize(&parent_path).await {
            Ok(p) => p,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Verify no existing ancestor is a symlink escaping the drive
                // before treating a missing parent as an idempotent delete.
                ensure_existing_ancestors_within(sync_root, &canonical_root, &parent_rel).await?;
                return Ok((RemovedKind::Missing, 0));
            }
            Err(e) => return Err(crate::error::AppError::Io(e)),
        }
    };
    if !canonical_parent.starts_with(&canonical_root) {
        return Err(crate::error::AppError::Validation("Path is outside the sync folder".into()));
    }

    // `entry` has no trailing `/` or `/.` and no intermediate `..`, so
    // `symlink_metadata` inspects the directory entry itself rather than
    // following a directory symlink.
    let entry = canonical_parent.join(&file_name);
    let listing_target = if parent_rel.as_os_str().is_empty() {
        sync_root.join(&file_name)
    } else {
        sync_root.join(&parent_rel).join(&file_name)
    };

    let meta = match tokio::fs::symlink_metadata(&entry).await {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            super::dir_stats::invalidate_dir_stats_for_change(sync_root, &listing_target);
            return Ok((RemovedKind::Missing, 0));
        }
        Err(e) => return Err(crate::error::AppError::Io(e)),
    };

    // A symlink (or Windows NTFS junction) is judged by WHERE IT LIVES, not
    // where it points: its parent is inside the drive, so unlink the link
    // itself without touching its target (whether the target is inside the
    // drive, the drive root itself, or outside the drive). On Windows std's
    // `FileType::is_symlink` is true for every name-surrogate reparse point,
    // junctions included (`library/std/src/sys/fs/windows.rs`, `FileType::new`),
    // while cloud-files placeholders are not name surrogates and stay files.
    if meta.file_type().is_symlink() {
        remove_symlink(&entry).await.map_err(crate::error::AppError::Io)?;
        super::dir_stats::invalidate_dir_stats_for_change(sync_root, &listing_target);
        return Ok((RemovedKind::File, 0));
    }

    let removed = remove_entry(&entry).await.map_err(crate::error::AppError::Io)?;

    super::dir_stats::invalidate_dir_stats_for_change(sync_root, &listing_target);
    Ok(removed)
}

/// Remove a symlink without touching its target. Windows directory links
/// (symlinks and junctions) are removed with `remove_dir`; `remove_file`
/// refuses them.
async fn remove_symlink(link: &Path) -> std::io::Result<()> {
    match tokio::fs::remove_file(link).await {
        Err(e) if cfg!(windows) => tokio::fs::remove_dir(link).await.map_err(|_| e),
        other => other,
    }
}

/// Remove one resolved target, reporting what it was and, for a file, how many
/// bytes it held (for the sync activity entry).
///
/// Both probes — "is this a directory?" and the file's size — happen BEFORE the
/// removal, because afterwards the path no longer exists: `is_dir()` would
/// answer `false` for the directory just deleted, silently dropping the
/// folder-entity reconcile the caller owes for it, and `metadata()` would fail.
/// Keeping the order in one function is what makes that invariant testable.
async fn remove_entry(target: &Path) -> std::io::Result<(RemovedKind, u64)> {
    match tokio::fs::symlink_metadata(target).await {
        Ok(meta) if meta.is_dir() => {
            tokio::fs::remove_dir_all(target).await?;
            Ok((RemovedKind::Directory, 0))
        }
        Ok(meta) => {
            let size_bytes = meta.len();
            tokio::fs::remove_file(target).await?;
            Ok((RemovedKind::File, size_bytes))
        }
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok((RemovedKind::Missing, 0)),
        Err(e) => Err(e),
    }
}

/// Resolve the drive labels needing a forced folder-entity reconcile from the
/// per-request labels of the directories this batch removed.
///
/// A label-less request targets the `default` drive — the same fallback the
/// delete loop's root resolution uses, so the reconcile is aimed at the drive
/// the directory was actually removed from. Returns a deduped, ordered set so a
/// batch deleting ten folders from one drive spawns ONE reconcile, not ten.
fn folder_entity_sync_labels(dirs_removed_for: &[Option<String>]) -> std::collections::BTreeSet<String> {
    dirs_removed_for
        .iter()
        .map(|label| label.clone().unwrap_or_else(|| DEFAULT_DRIVE_LABEL.to_string()))
        .collect()
}

/// Label of the implicit drive a label-less request resolves to.
const DEFAULT_DRIVE_LABEL: &str = "default";

#[cfg(test)]
mod tests {
    use super::*;

    fn request(name: &str, links: &[&str]) -> FileDeleteRequest {
        FileDeleteRequest {
            name: name.into(),
            source: None,
            label: Some("Hippius Captures".into()),
            size: 1,
            turn_off_links: links.iter().map(|t| (*t).to_string()).collect(),
            file_id: None,
        }
    }

    /// Links are turned off only for files that were deleted, each once: a
    /// file that could not be deleted keeps its links.
    #[test]
    fn only_a_deleted_files_links_are_turned_off() {
        let files = [
            request("Recording 1.mp4", &["tok-a", "tok-b"]),
            request("Screenshot 2.png", &["tok-c"]),
            request("Recording 3.mp4", &["tok-a", ""]),
            request("notes.txt", &[]),
        ];
        assert_eq!(links_to_turn_off(&files, &[true, false, true, true]), vec!["tok-a", "tok-b"]);
        assert!(links_to_turn_off(&files, &[false, false, false, false]).is_empty());
    }

    /// The webview sends the links per file in camelCase; a request without
    /// them (every delete but a capture's) still parses.
    #[test]
    fn the_links_to_turn_off_are_optional_on_the_wire() {
        let with: FileDeleteRequest =
            serde_json::from_value(serde_json::json!({ "name": "a.mp4", "source": null, "label": "L", "size": 3, "turnOffLinks": ["tok"] })).unwrap();
        assert_eq!(with.turn_off_links, vec!["tok"]);
        let without: FileDeleteRequest =
            serde_json::from_value(serde_json::json!({ "name": "a.mp4", "source": null, "label": "L", "size": 3 })).unwrap();
        assert!(without.turn_off_links.is_empty());
        let result = serde_json::to_value(DeleteFilesResult {
            deleted: 1,
            failed: Vec::new(),
            links_turned_off: 2,
            links_failed: 1,
        })
        .unwrap();
        assert_eq!(result["linksTurnedOff"], 2);
        assert_eq!(result["linksFailed"], 1);
    }

    /// The regression this guards: classifying the target AFTER `remove_dir_all`
    /// reports `File`/`Missing` for a directory, so `delete_files` never queues
    /// the folder-entity reconcile and the deleted folder lives on server-side.
    #[tokio::test]
    async fn removing_a_directory_reports_directory() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let target = dir.path().join("Nested");
        std::fs::create_dir(&target).expect("create dir");
        std::fs::write(target.join("child.txt"), b"data").expect("write child");

        let (kind, size) = remove_entry(&target).await.expect("remove");
        assert_eq!(kind, RemovedKind::Directory);
        assert_eq!(size, 0, "directory sizes are not reported as transferred bytes");
        assert!(!target.exists(), "a non-empty directory is removed recursively");
    }

    #[tokio::test]
    async fn removing_a_file_reports_its_size() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let target = dir.path().join("note.txt");
        std::fs::write(&target, b"hello").expect("write");

        let (kind, size) = remove_entry(&target).await.expect("remove");
        assert_eq!(kind, RemovedKind::File);
        assert_eq!(size, 5, "the size is read before the file is unlinked");
        assert!(!target.exists());
    }

    /// Delete is idempotent: an entry the sync engine already removed must not
    /// fail the batch, and must not be mistaken for a directory.
    #[tokio::test]
    async fn removing_an_absent_entry_succeeds_as_missing() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let (kind, size) = remove_entry(&dir.path().join("gone.txt")).await.expect("remove");
        assert_eq!(kind, RemovedKind::Missing);
        assert_eq!(size, 0);
    }

    #[test]
    fn no_directory_deletes_means_no_reconcile() {
        assert!(folder_entity_sync_labels(&[]).is_empty());
    }

    #[test]
    fn labels_are_deduped_so_one_batch_spawns_one_reconcile_per_drive() {
        let labels = folder_entity_sync_labels(&[Some("docs".to_string()), Some("docs".to_string()), Some("photos".to_string())]);
        assert_eq!(labels, ["docs".to_string(), "photos".to_string()].into_iter().collect());
    }

    #[test]
    fn label_less_requests_reconcile_the_default_drive() {
        // Mirrors the loop's root resolution: no label ⇒ the `default` drive.
        // Aiming the reconcile anywhere else would leave the stale folder entity
        // on the drive the directory actually came from.
        let labels = folder_entity_sync_labels(&[None, Some("docs".to_string()), None]);
        assert_eq!(labels, ["default".to_string(), "docs".to_string()].into_iter().collect());
    }

    /// Static wiring guard, mirroring the completion-funnel pin in
    /// `folder_entries_reconcile`: the delete command must keep spawning the
    /// forced folder-entity sync. Without it, deleting an empty folder is never
    /// propagated to the server and the row survives in the listing overlay.
    #[test]
    fn delete_files_spawns_a_forced_folder_entity_sync() {
        let src = include_str!("delete.rs");
        assert!(
            src.contains("spawn_folder_entity_sync"),
            "delete_files must trigger the folder-entity reconcile after removing a directory"
        );
        assert!(
            src.contains("FolderEntitySyncTrigger::Forced"),
            "the delete-triggered reconcile must bypass the interval throttle; a routine trigger can be skipped for 30s and the deleting cycle may never complete"
        );
    }

    /// H-068. A parent directory's mtime does not move when a descendant two
    /// levels down is deleted, so the drive root keeps serving its pre-delete
    /// total until the delete path drops the ancestor rows itself.
    ///
    /// The assertion is on the SIZE the next listing would report, not on the
    /// presence of a call: reverting the invalidation, or narrowing it to the
    /// immediate parent, both leave this at the stale 9 B.
    #[tokio::test]
    async fn deleting_a_file_two_levels_down_refreshes_the_root_total() {
        let _cache_guard = super::super::dir_stats::CACHE_TEST_LOCK.lock().await;
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let root = tmp.path();
        let deep = root.join("sub").join("deep");
        std::fs::create_dir_all(&deep).expect("mkdir deep");
        std::fs::write(deep.join("a.txt"), b"123456789").expect("write 9 bytes");

        let (size, _) = super::super::dir_stats::dir_stats_recursive(root, None).await;
        assert_eq!(size, 9, "warm the cache for root, root/sub and root/sub/deep");

        remove_and_invalidate(root, "sub/deep/a.txt").await.expect("delete");

        // Unlinking `root/sub/deep/a.txt` stamps `root/sub/deep` and nothing
        // above it, so the warmed row for `root` still validates by mtime.
        // Only the explicit ancestor drop can make this re-walk.
        let (size, count) = super::super::dir_stats::dir_stats_recursive(root, None).await;
        assert_eq!((size, count), (0, 0), "the root total must not survive a nested delete");
    }

    /// The invalidation must key off the path the LISTING builds (drive path
    /// from the DB + relative name), not the canonicalized target used for the
    /// removal. On macOS a temp dir lives under the `/var` -> `/private/var`
    /// symlink, so canonicalizing would write `/private/var/…` keys that no
    /// `/var/…` listing ever reads — the folder size would stay stale.
    #[tokio::test]
    async fn invalidation_uses_the_listing_path_not_the_canonical_one() {
        let _cache_guard = super::super::dir_stats::CACHE_TEST_LOCK.lock().await;
        let tmp = tempfile::TempDir::new().expect("tempdir");
        // The uncanonicalized path is what `get_all_sync_paths` hands the
        // delete loop; `dir_stats_recursive` is called with the same form.
        let root = tmp.path();
        let sub = root.join("sub");
        std::fs::create_dir(&sub).expect("mkdir sub");
        std::fs::write(sub.join("a.txt"), b"12345").expect("write 5 bytes");
        std::fs::write(sub.join("b.txt"), b"67").expect("write 2 bytes");

        let (size, _) = super::super::dir_stats::dir_stats_recursive(root, None).await;
        assert_eq!(size, 7);

        remove_and_invalidate(root, "sub/a.txt").await.expect("delete");

        let (size, count) = super::super::dir_stats::dir_stats_recursive(root, None).await;
        assert_eq!((size, count), (2, 1), "the listing-form key must be the one that was dropped");
    }

    /// Containment is still enforced on the way in, and a rejected path must
    /// not be reported as a delete.
    #[tokio::test]
    async fn remove_and_invalidate_rejects_an_escaping_relative_name() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let root = tmp.path().join("drive");
        std::fs::create_dir(&root).expect("mkdir drive");
        std::fs::write(tmp.path().join("outside.txt"), b"x").expect("write");

        let err = remove_and_invalidate(&root, "../outside.txt").await.expect_err("must reject");
        assert!(matches!(err, crate::error::AppError::Validation(_)), "got {err:?}");
        assert!(tmp.path().join("outside.txt").exists(), "the escaping target must survive");
    }

    #[tokio::test]
    async fn remove_and_invalidate_refuses_sync_root_itself() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let root = tmp.path().join("drive");
        let sub = root.join("sub");
        std::fs::create_dir_all(&sub).expect("mkdir sub");
        std::fs::write(sub.join("keep.txt"), b"x").expect("write");

        for rel in ["", ".", "sub/.."] {
            let err = remove_and_invalidate(&root, rel).await.expect_err("must reject sync root");
            assert!(matches!(err, crate::error::AppError::Validation(_)), "rel={rel:?} got {err:?}");
        }
        assert!(sub.join("keep.txt").exists(), "sync root contents must survive");
    }

    /// A link inside the drive that points outside it is deletable: the link
    /// goes, the file it points at is untouched.
    #[cfg(unix)]
    #[tokio::test]
    async fn remove_and_invalidate_unlinks_a_symlink_pointing_outside_the_drive() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let root = tmp.path().join("drive");
        std::fs::create_dir_all(root.join("sub")).expect("mkdir");
        let outside = tmp.path().join("outside.txt");
        std::fs::write(&outside, b"keep").expect("write");
        std::os::unix::fs::symlink(&outside, root.join("sub/link")).expect("symlink");

        let removed = remove_and_invalidate(&root, "sub/link").await.expect("link must be removable");

        assert_eq!(removed, (RemovedKind::File, 0));
        assert!(std::fs::symlink_metadata(root.join("sub/link")).is_err(), "the link itself must be gone");
        assert_eq!(std::fs::read(&outside).unwrap(), b"keep", "the link target must survive");
    }

    /// A link to the drive root is a link, not the root: deleting it unlinks
    /// it and leaves the drive's contents alone.
    #[cfg(unix)]
    #[tokio::test]
    async fn remove_and_invalidate_unlinks_a_symlink_to_the_drive_root() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let root = tmp.path().join("drive");
        std::fs::create_dir_all(&root).expect("mkdir");
        std::fs::write(root.join("keep.txt"), b"x").expect("write");
        std::os::unix::fs::symlink(&root, root.join("root-link")).expect("symlink");

        remove_and_invalidate(&root, "root-link").await.expect("link must be removable");

        assert!(std::fs::symlink_metadata(root.join("root-link")).is_err(), "the link itself must be gone");
        assert!(root.join("keep.txt").exists(), "drive contents must survive");
    }

    /// A link that lives OUTSIDE the drive is still refused, even when it is
    /// reached through a relative name.
    #[cfg(unix)]
    #[tokio::test]
    async fn remove_and_invalidate_refuses_a_symlink_outside_the_drive() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let root = tmp.path().join("drive");
        std::fs::create_dir_all(&root).expect("mkdir");
        std::fs::write(root.join("keep.txt"), b"x").expect("write");
        let outer_link = tmp.path().join("outer-link");
        std::os::unix::fs::symlink(root.join("keep.txt"), &outer_link).expect("symlink");

        let err = remove_and_invalidate(&root, "../outer-link").await.expect_err("must reject");

        assert!(matches!(err, crate::error::AppError::Validation(_)), "got {err:?}");
        assert!(std::fs::symlink_metadata(&outer_link).is_ok(), "a link outside the drive must survive");
        assert!(root.join("keep.txt").exists(), "the in-drive file it points at must survive");
    }

    /// Trailing `/` or `/.` on an in-drive directory symlink must unlink the
    /// symlink itself — never follow it and `remove_dir_all` the real target.
    #[cfg(unix)]
    #[tokio::test]
    async fn remove_and_invalidate_trailing_slash_or_dot_unlinks_in_drive_dir_symlink() {
        for rel in ["dir_link/", "dir_link/."] {
            let tmp = tempfile::TempDir::new().expect("tempdir");
            let root = tmp.path().join("drive");
            let real_dir = root.join("real_dir");
            std::fs::create_dir_all(&real_dir).expect("mkdir real_dir");
            std::fs::write(real_dir.join("important.txt"), b"precious").expect("write");
            let link = root.join("dir_link");
            std::os::unix::fs::symlink(&real_dir, &link).expect("symlink");

            let removed = remove_and_invalidate(&root, rel).await.expect("symlink must be unlinked");

            assert_eq!(removed, (RemovedKind::File, 0), "rel={rel:?}");
            assert!(std::fs::symlink_metadata(&link).is_err(), "rel={rel:?}: symlink must be gone");
            assert!(real_dir.is_dir(), "rel={rel:?}: real_dir must survive");
            assert_eq!(
                std::fs::read(real_dir.join("important.txt")).unwrap(),
                b"precious",
                "rel={rel:?}: target contents must survive"
            );
        }
    }

    /// Trailing `/` on an out-of-drive directory symlink must unlink the link
    /// itself and leave the outside directory and its files intact.
    #[cfg(unix)]
    #[tokio::test]
    async fn remove_and_invalidate_trailing_slash_unlinks_out_of_drive_dir_symlink() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let root = tmp.path().join("drive");
        std::fs::create_dir_all(&root).expect("mkdir drive");
        let outside_dir = tmp.path().join("outside_dir");
        std::fs::create_dir_all(&outside_dir).expect("mkdir outside_dir");
        std::fs::write(outside_dir.join("keep.txt"), b"outside").expect("write");
        let link = root.join("dir_link");
        std::os::unix::fs::symlink(&outside_dir, &link).expect("symlink");

        let removed = remove_and_invalidate(&root, "dir_link/").await.expect("symlink must be unlinked");

        assert_eq!(removed, (RemovedKind::File, 0));
        assert!(std::fs::symlink_metadata(&link).is_err(), "symlink must be gone");
        assert_eq!(std::fs::read(outside_dir.join("keep.txt")).unwrap(), b"outside");
    }

    /// A child reached through a symlinked parent directory that points outside
    /// the drive must be rejected as Validation without touching outside files.
    #[cfg(unix)]
    #[tokio::test]
    async fn remove_and_invalidate_rejects_child_under_escaping_dir_symlink() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let root = tmp.path().join("drive");
        std::fs::create_dir_all(&root).expect("mkdir drive");
        let outside_dir = tmp.path().join("outside_dir");
        std::fs::create_dir_all(&outside_dir).expect("mkdir outside_dir");
        std::fs::write(outside_dir.join("keep.txt"), b"keep").expect("write");
        std::os::unix::fs::symlink(&outside_dir, root.join("escape")).expect("symlink");

        for rel in ["escape/keep.txt", "escape/missing_sub/keep.txt"] {
            let err = remove_and_invalidate(&root, rel).await.expect_err("must reject");
            assert!(matches!(err, crate::error::AppError::Validation(_)), "rel={rel:?} got {err:?}");
        }
        assert_eq!(std::fs::read(outside_dir.join("keep.txt")).unwrap(), b"keep");
    }
}
