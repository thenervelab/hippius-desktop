//! In-place file/folder rename inside a sync drive.

use super::pathops::{RelativePathError, derive_relative_name, ensure_existing_ancestors_within, split_safe_relative_path};
use super::synced_state::synced_paths_for_label;
use crate::error::Result;
use hcfs_client::engine::runner::trigger_sync;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::OsStr;
use std::path::Path;
use tracing::info;

/// Request to rename a single file or folder, used by the `rename_entry` command.
///
/// Mirrors [`FileDeleteRequest`]: `name` is the drive-relative fallback
/// (`actualFileName || name` on the FE), `source` the absolute on-disk path
/// when known, `label` the drive the entry belongs to.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRenameRequest {
    pub name: String,
    pub source: Option<String>,
    pub label: Option<String>,
    pub new_name: String,
}

/// Result of a rename: where the entry now lives, relative to its drive root.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RenameEntryResult {
    pub new_relative_path: String,
}

/// Validate a user-supplied replacement basename, returning it trimmed.
///
/// The separator/traversal rejection is the invariant the whole rename path
/// relies on: a basename that cannot contain `/`, `\`, NUL, or be `.`/`..`
/// cannot move the entry out of its parent directory, so the (not yet
/// existing) destination never needs its own canonicalize-and-contain check.
pub(super) fn validate_new_name(new_name: &str) -> Result<&str> {
    let name = new_name.trim();
    // Every reject here is invalid user input → Validation (the FE renders the message).
    if name.is_empty() {
        return Err(crate::error::AppError::Validation("New name cannot be empty".into()));
    }
    // 255 bytes is the basename limit on APFS/ext4/NTFS; rejecting here gives
    // a clear message instead of an opaque OS error from `rename`.
    if name.len() > 255 {
        return Err(crate::error::AppError::Validation("New name is too long (255 bytes max)".into()));
    }
    if name.contains('/') || name.contains('\\') || name.contains('\0') || name == "." || name == ".." {
        return Err(crate::error::AppError::Validation("New name cannot contain path separators".into()));
    }
    // Cross-platform safety: drives sync to Windows devices, where ':' is
    // the NTFS alternate-data-stream separator, a trailing dot is invalid,
    // and the DOS device names are reserved even with an extension
    // ("con.txt"). Rejecting here gives a friendly message now instead of
    // an opaque sync failure on another device later. Trailing spaces are
    // already gone via the trim above.
    if name.contains(':') || name.ends_with('.') {
        return Err(crate::error::AppError::Validation("New name cannot contain ':' or end with '.'".into()));
    }
    const WINDOWS_RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5",
        "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    let stem = name.split('.').next().unwrap_or(name).to_ascii_uppercase();
    if WINDOWS_RESERVED.contains(&stem.as_str()) {
        return Err(crate::error::AppError::Validation("That name is reserved by the operating system".into()));
    }
    Ok(name)
}

/// Whether an existing destination entry is actually the same directory entry
/// as the source (a case-only or normalization-only rename on a case- or
/// normalization-insensitive filesystem), without following symlinks — both
/// metadata values must come from `symlink_metadata`.
///
/// Directories: the same device and inode is enough. A directory cannot have
/// a second hard link under another name, so a matching inode means the
/// destination path resolves to the source itself. This covers APFS, where
/// NFC "café" and NFD "cafe\u{301}" name the same folder but are not equal
/// under `to_lowercase`, and where a directory's `nlink` counts its
/// subdirectories, so the single-link test below does not apply.
///
/// Files: a hard link shares the inode under a different name, so the inode
/// match only counts when there is a single link or the names differ by case.
fn is_same_dir_entry(entry_meta: &std::fs::Metadata, dest_meta: &std::fs::Metadata, old_basename: &str, new_name: &str) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let same_inode = entry_meta.dev() == dest_meta.dev() && entry_meta.ino() == dest_meta.ino();
        if entry_meta.is_dir() && dest_meta.is_dir() {
            return same_inode;
        }
        same_inode && (entry_meta.nlink() == 1 || old_basename.to_lowercase() == new_name.to_lowercase())
    }
    #[cfg(not(unix))]
    {
        let _ = (entry_meta, dest_meta);
        old_basename.to_lowercase() == new_name.to_lowercase()
    }
}

/// Join drive-relative path segments with `/` on every platform.
///
/// The engine's synced rel-paths always use `/`, and `folder_settlement`
/// matches them by string prefix. `PathBuf::join` would use `\` on Windows,
/// so a nested folder such as `sub/folder` would never match its synced
/// children and the unsettled-folder guard would report it settled.
fn engine_rel_path<'a>(segments: impl IntoIterator<Item = &'a OsStr>) -> String {
    let mut out = String::new();
    for segment in segments {
        if !out.is_empty() {
            out.push('/');
        }
        out.push_str(&segment.to_string_lossy());
    }
    out
}

/// Rename a file or directory in place inside `sync_root`.
///
/// `old_rel` is the entry's current drive-relative path; `new_name` must be a
/// pre-validated basename (see [`validate_new_name`]). `synced_rel_paths` is
/// the drive's last-synced relative-path set when available — used only for
/// the unsettled-folder guard below. Returns the new drive-relative path.
///
/// Two checks here are load-bearing:
///
/// - **Destination pre-check**: `std::fs::rename` silently REPLACES an
///   existing destination file on Unix, so without it a name collision would
///   clobber another synced file. A case-only rename ("file.txt" →
///   "File.txt") is told apart from a real clash by [`is_same_dir_entry`] —
///   on case-insensitive filesystems (macOS default) the "existing"
///   destination IS the source. The exists→rename window is a TOCTOU gap we
///   accept for a single-user desktop UI; the sync engine reconciles either
///   outcome on the next cycle.
/// - **Unsettled-folder guard**: `synced_rel_paths` holds the paths this
///   device finished syncing in a previous cycle (the engine's `synced`
///   tree). A synced path missing on disk means the folder has local
///   changes the server has not acknowledged yet — e.g. a child deleted
///   locally, awaiting remote-delete propagation — so the rename is refused
///   conservatively until a cycle settles it. NOTE: this deliberately does
///   NOT detect children uploaded from another device that were never
///   downloaded here; those are absent from the synced set, and after a
///   folder rename the next sync re-downloads them under the OLD folder
///   name — exactly what happens for a Finder rename today. Closing that
///   gap needs an engine-side accessor for server-known paths
///   (hcfs-client `state.remote`); tracked follow-up.
async fn rename_entry_inner(sync_root: &Path, old_rel: &str, new_name: &str, synced_rel_paths: Option<&[String]>) -> Result<String> {
    let (parent_rel, file_name) = match split_safe_relative_path(old_rel) {
        Ok(parts) => parts,
        Err(RelativePathError::Empty) => {
            // Rejecting an invalid rename target (the sync root) → Validation.
            return Err(crate::error::AppError::Validation("Cannot rename the sync folder itself".into()));
        }
        Err(RelativePathError::Traversal) => {
            return Err(crate::error::AppError::Validation("Path is outside the sync folder".into()));
        }
    };

    // Canonicalizing the root or missing local parent/entry fails when the
    // drive or file is not on disk locally → NotFound, keeping the helpful
    // message rather than a raw Io error.
    let not_local = || crate::error::AppError::NotFound("File is not available on this device yet — only locally synced files can be renamed".into());
    let canonical_root = tokio::fs::canonicalize(sync_root).await.map_err(|_| not_local())?;
    let canonical_parent = if parent_rel.as_os_str().is_empty() {
        canonical_root.clone()
    } else {
        let parent_path = sync_root.join(&parent_rel);
        match tokio::fs::canonicalize(&parent_path).await {
            Ok(p) => p,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                // Reject an escaping symlink ancestor as Validation even when
                // the full path beneath it does not exist locally.
                ensure_existing_ancestors_within(sync_root, &canonical_root, &parent_rel).await?;
                return Err(not_local());
            }
            Err(_) => return Err(not_local()),
        }
    };
    if !canonical_parent.starts_with(&canonical_root) {
        return Err(crate::error::AppError::Validation("Path is outside the sync folder".into()));
    }

    // Operate on `canonical_parent.join(&file_name)` with `symlink_metadata`
    // rather than canonicalizing the entry itself, so renaming an in-drive
    // symlink renames the symlink rather than its target.
    let entry = canonical_parent.join(&file_name);
    let entry_meta = tokio::fs::symlink_metadata(&entry).await.map_err(|_| not_local())?;
    let old_basename = file_name.to_string_lossy();
    if old_basename == new_name {
        return Err(crate::error::AppError::Validation("New name is the same as the current name".into()));
    }

    let normalized_rel_str = engine_rel_path(parent_rel.iter().chain(std::iter::once(file_name.as_os_str())));

    // Rename keeps its historical posture on a missing map (`Unknown` proceeds):
    // it is a local operation the sync engine reconciles either way. Folder
    // SHARE, which reads the same helper, refuses on `Unknown` instead, because
    // it hands the folder's bytes to a third party. Only real directories (not
    // symlinks or Windows junctions, which std reports as symlinks) are checked.
    let entry_is_link = entry_meta.file_type().is_symlink();
    if !entry_is_link
        && entry_meta.is_dir()
        && matches!(
            super::synced_state::folder_settlement(sync_root, &normalized_rel_str, synced_rel_paths),
            super::synced_state::FolderSettlement::Pending
        )
    {
        // Transient mid-sync state (no MigrationInProgress-style variant fits;
        // NotReady would be FE-silenced) → documented Other, kept surfaced so
        // the user sees the "wait for sync to finish" guidance.
        return Err(crate::error::AppError::Other(
            "This folder has changes that are still syncing on this device. Wait for sync to finish, then try again".into(),
        ));
    }

    let new_abs = canonical_parent.join(new_name);
    if let Ok(dest_meta) = tokio::fs::symlink_metadata(&new_abs).await {
        let same_entry = is_same_dir_entry(&entry_meta, &dest_meta, &old_basename, new_name);
        if !same_entry {
            // The destination name is already taken — a rejected rename target → Validation.
            return Err(crate::error::AppError::Validation(format!(
                "\"{new_name}\" already exists in this folder"
            )));
        }
    }

    // The actual rename failing is an I/O fault → Io (#[from]).
    tokio::fs::rename(&entry, &new_abs).await?;

    // New rel path = normalized rel parent + new name, `/`-joined like the
    // engine's paths on every platform.
    Ok(engine_rel_path(parent_rel.iter().chain(std::iter::once(OsStr::new(new_name)))))
}

/// Resolve which drive root a rename runs in, and the label whose synced
/// state the unsettled-folder guard must consult.
///
/// An entry that names a label explicitly must rename in THAT drive: when
/// the label has no configured row this errors instead of falling back to
/// the default drive, where a same-named entry could silently be renamed
/// in its place (PR #15 review finding 3 — `delete_files` still carries the
/// old fallback; fixing it there is a joint follow-up). Only an entry with
/// no label at all uses the default drive.
pub(super) fn resolve_rename_root<'a>(label: Option<&'a str>, label_to_path: &HashMap<String, String>) -> Result<(String, &'a str)> {
    match label {
        Some(l) => match label_to_path.get(l) {
            Some(p) => Ok((p.clone(), l)),
            // The named drive has no configured row → NotFound (entity missing).
            None => Err(crate::error::AppError::NotFound(
                "This file's sync folder is no longer configured on this device".into(),
            )),
        },
        None => match label_to_path.get("default") {
            Some(p) => Ok((p.clone(), "default")),
            None => Err(crate::error::AppError::NotFound("No sync folder is configured for this file".into())),
        },
    }
}

/// Rename a file or folder inside a sync drive.
///
/// Resolves the drive root from `label` via [`resolve_rename_root`] (an
/// explicitly-named drive must exist — no silent default-drive fallback),
/// renames on disk, and triggers a sync cycle. The sync
/// engine's own rename detection propagates the change to the server as a
/// true rename (no re-upload): the hcfs-client file watcher captures the
/// `fs::rename` exactly as it would a Finder rename (Tier 1 hint), and the
/// content-hash fallback (Tier 2) covers a missed hint.
///
/// Deliberately does NOT call `SyncRunner::push_rename_hint`: the watcher
/// already produces a hint, and a duplicate would put two renames with the
/// same target into one batch — which hcfs-server's `validate_rename_batch`
/// rejects WHOLESALE, forcing every rename in the cycle into the
/// delete+re-upload fallback. Activity-log rewriting is likewise owned by
/// the watcher path (`apply_rename_to_activity`).
#[tauri::command]
pub async fn rename_entry(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: String,
    file: FileRenameRequest,
) -> Result<RenameEntryResult> {
    // Renames files under the account's drives; authorize against the session.
    let account_id = state.require_session_account(&account_id)?;
    let new_name = validate_new_name(&file.new_name)?.to_string();

    let pool = state.pool()?;
    let label_to_path: HashMap<String, String> = crate::sync::folders::get_all_sync_paths_or_warn(pool, &account_id, "rename_entry")
        .await
        .into_iter()
        .map(|sp| (sp.label, sp.path))
        .collect();
    // One resolution yields both the drive root and the guard label, so the
    // unsettled-folder guard below always queries the same drive it probes
    // paths against (PR #15 review finding 2).
    let (sync_path, guard_label) = resolve_rename_root(file.label.as_deref(), &label_to_path)?;

    let old_rel = derive_relative_name(&sync_path, file.source.as_deref(), &file.name);

    // Last-synced rel paths for the drive we actually resolved — feeds the
    // unsettled-folder guard in the inner helper. `None` (drive not loaded)
    // degrades to no guard; the disk rename is still valid, we just lose
    // the early warning.
    let synced_rel_paths: Option<Vec<String>> = synced_paths_for_label(&state.sync, guard_label)
        .await
        .map(|m| m.keys().cloned().collect());

    let new_rel = rename_entry_inner(Path::new(&sync_path), &old_rel, &new_name, synced_rel_paths.as_deref()).await?;

    // Trigger sync so the engine picks the rename up immediately instead of
    // waiting for the watcher debounce / periodic cycle.
    let _ = trigger_sync(&state.sync).await;

    info!(old = %old_rel, new = %new_rel, "Rename completed");
    Ok(RenameEntryResult { new_relative_path: new_rel })
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    #[test]
    fn validate_new_name_trims_and_accepts_plain_names() {
        assert_eq!(validate_new_name("  notes.txt ").unwrap(), "notes.txt");
        assert_eq!(validate_new_name("üñïçødé 文件.pdf").unwrap(), "üñïçødé 文件.pdf");
    }

    #[test]
    fn validate_new_name_rejects_empty_traversal_and_separators() {
        // Pin the taxonomy: every reject is Validation, not the old Other.
        for bad in ["", "   ", ".", "..", "a/b", "a\\b", "a\0b"] {
            assert!(
                matches!(validate_new_name(bad), Err(crate::error::AppError::Validation(_))),
                "{bad:?} should be rejected as Validation"
            );
        }
        // Windows-unsafe shapes: ADS colon, trailing dot, DOS device names
        // (reserved even with an extension, case-insensitively).
        for bad in ["a:b", "name.", "CON", "con.txt", "Nul", "COM7", "lpt9.log"] {
            assert!(
                matches!(validate_new_name(bad), Err(crate::error::AppError::Validation(_))),
                "{bad:?} should be rejected as Validation"
            );
        }
        // Near-misses of the reserved list must stay legal.
        for ok in ["console.txt", "common", "LPT10", "aux-cable.jpg"] {
            assert!(validate_new_name(ok).is_ok(), "{ok:?} should be accepted");
        }
        // 255 bytes is the boundary: a 255-byte name passes, 256 fails. Use a
        // multibyte char to pin "bytes, not chars" (é is 2 bytes in UTF-8).
        let ok = "é".repeat(127) + "a"; // 255 bytes
        assert_eq!(ok.len(), 255);
        assert!(validate_new_name(&ok).is_ok());
        let too_long = "é".repeat(128); // 256 bytes
        assert!(validate_new_name(&too_long).is_err());
    }

    proptest! {
        /// Any accepted name upholds the invariant `rename_entry_inner`
        /// relies on: it cannot navigate out of the parent directory.
        #[test]
        fn validate_new_name_accepted_names_are_plain_basenames(input in ".{0,300}") {
            if let Ok(name) = validate_new_name(&input) {
                prop_assert!(!name.is_empty());
                prop_assert!(name.len() <= 255);
                prop_assert!(!name.contains('/'));
                prop_assert!(!name.contains('\\'));
                prop_assert!(!name.contains('\0'));
                prop_assert!(!name.contains(':'));
                prop_assert!(!name.ends_with('.'));
                prop_assert!(name != "." && name != "..");
                // Trimming is idempotent: a returned name re-validates to itself.
                prop_assert_eq!(validate_new_name(name).unwrap(), name);
            }
        }
    }

    /// Cross-boundary drift pin: the accept/reject VERDICT of `validate_new_name`
    /// must agree with the FE `getRenameValidationError` (which returns `null`
    /// iff it accepts) on a SHARED fixture. The same JSON drives the vitest test
    /// `app/lib/__tests__/crossBoundaryContract.test.ts`, so a change to either
    /// side's rule SET fails its own CI job. We pin the verdict, not the message —
    /// the two validators word their errors differently and check in a different
    /// order by design; only "accept ⇔ accept" is the contract. The fixture
    /// probes the documented edges (axiom 110): the 255-BYTE limit on both ASCII
    /// and multibyte input (pins UTF-8-byte counting, not UTF-16 length), the
    /// exact-stem reserved check (`con` rejected, `context` accepted), NUL, and
    /// the Windows-unsafe `:`/trailing-dot shapes.
    #[test]
    fn validate_new_name_verdict_matches_shared_fixture() {
        #[derive(serde::Deserialize)]
        struct NameCase {
            input: String,
            valid: bool,
            note: String,
        }
        let cases: Vec<NameCase> = serde_json::from_str(include_str!(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/tests/fixtures/name_validation_cases.json"
        )))
        .expect("name_validation_cases.json is valid JSON");
        assert!(!cases.is_empty(), "fixture must carry cases");
        for case in &cases {
            assert_eq!(
                validate_new_name(&case.input).is_ok(),
                case.valid,
                "validate_new_name({:?}).is_ok() — {}",
                case.input,
                case.note
            );
        }
    }

    #[test]
    fn resolve_rename_root_requires_named_label_to_exist() {
        let mut map = HashMap::new();
        map.insert("default".to_string(), "/drives/default".to_string());
        map.insert("photos".to_string(), "/drives/photos".to_string());

        // Named label present → that drive, and the guard label matches it.
        let (path, guard) = resolve_rename_root(Some("photos"), &map).unwrap();
        assert_eq!((path.as_str(), guard), ("/drives/photos", "photos"));

        // Named label missing → error, NOT a silent default-drive fallback
        // (a same-named entry in the default drive must never be renamed).
        let err = resolve_rename_root(Some("gone"), &map).unwrap_err();
        assert!(err.to_string().contains("no longer configured"), "got: {err}");
        // Pin the taxonomy: a missing named drive is NotFound, not Other.
        assert!(matches!(err, crate::error::AppError::NotFound(_)), "got: {err:?}");

        // No label at all → the default drive, when configured.
        let (path, guard) = resolve_rename_root(None, &map).unwrap();
        assert_eq!((path.as_str(), guard), ("/drives/default", "default"));

        let empty: HashMap<String, String> = HashMap::new();
        assert!(resolve_rename_root(None, &empty).is_err());
    }

    #[tokio::test]
    async fn rename_entry_inner_renames_file_and_returns_new_rel_path() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        tokio::fs::create_dir_all(root.join("docs")).await.unwrap();
        tokio::fs::write(root.join("docs/a.txt"), b"hello").await.unwrap();

        let new_rel = rename_entry_inner(root, "docs/a.txt", "b.txt", None).await.unwrap();

        assert_eq!(new_rel, "docs/b.txt");
        assert!(!root.join("docs/a.txt").exists());
        assert_eq!(tokio::fs::read(root.join("docs/b.txt")).await.unwrap(), b"hello");
    }

    #[tokio::test]
    async fn rename_entry_inner_renames_top_level_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        tokio::fs::create_dir_all(root.join("old-folder")).await.unwrap();
        tokio::fs::write(root.join("old-folder/x.txt"), b"x").await.unwrap();

        let new_rel = rename_entry_inner(root, "old-folder", "new-folder", None).await.unwrap();

        assert_eq!(new_rel, "new-folder");
        assert!(root.join("new-folder/x.txt").exists());
        assert!(!root.join("old-folder").exists());
    }

    #[tokio::test]
    async fn rename_entry_inner_rejects_missing_source() {
        let tmp = tempfile::tempdir().unwrap();
        let err = rename_entry_inner(tmp.path(), "ghost.txt", "real.txt", None).await.unwrap_err();
        assert!(err.to_string().contains("not available on this device"), "got: {err}");
        // Pin the taxonomy: a locally-absent file is NotFound, not Other.
        assert!(matches!(err, crate::error::AppError::NotFound(_)), "got: {err:?}");
    }

    /// A drive whose folder is gone (unmounted volume, folder deleted) maps
    /// to the same NotFound message as a missing file, not a raw Io error.
    #[tokio::test]
    async fn rename_entry_inner_maps_missing_drive_folder_to_not_found() {
        let tmp = tempfile::tempdir().unwrap();
        let gone_root = tmp.path().join("unmounted-drive");
        let err = rename_entry_inner(&gone_root, "a.txt", "b.txt", None).await.unwrap_err();
        assert!(matches!(err, crate::error::AppError::NotFound(_)), "got: {err:?}");
        assert!(err.to_string().contains("not available on this device"), "got: {err}");
    }

    #[tokio::test]
    async fn rename_entry_inner_rejects_existing_destination_without_clobbering() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        tokio::fs::write(root.join("a.txt"), b"a").await.unwrap();
        tokio::fs::write(root.join("b.txt"), b"b").await.unwrap();

        let err = rename_entry_inner(root, "a.txt", "b.txt", None).await.unwrap_err();

        assert!(err.to_string().contains("already exists"), "got: {err}");
        // The pre-check exists because fs::rename would otherwise silently
        // replace b.txt on Unix — both files must survive intact.
        assert_eq!(tokio::fs::read(root.join("a.txt")).await.unwrap(), b"a");
        assert_eq!(tokio::fs::read(root.join("b.txt")).await.unwrap(), b"b");
    }

    #[tokio::test]
    async fn rename_entry_inner_allows_case_only_rename() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        tokio::fs::write(root.join("report.txt"), b"r").await.unwrap();

        // On a case-insensitive filesystem (macOS default) the destination
        // "exists" — the same-entry canonical check must let this through.
        // On a case-sensitive filesystem the destination is simply absent.
        // Either way the rename succeeds.
        let new_rel = rename_entry_inner(root, "report.txt", "Report.txt", None).await.unwrap();

        assert_eq!(new_rel, "Report.txt");
        assert_eq!(tokio::fs::read(root.join("Report.txt")).await.unwrap(), b"r");
    }

    #[tokio::test]
    async fn rename_entry_inner_rejects_same_name_and_root() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        tokio::fs::write(root.join("a.txt"), b"a").await.unwrap();

        let same = rename_entry_inner(root, "a.txt", "a.txt", None).await.unwrap_err();
        assert!(same.to_string().contains("same as the current name"), "got: {same}");
        // Pin the taxonomy: an operation reject is Validation, not Other.
        assert!(matches!(same, crate::error::AppError::Validation(_)), "got: {same:?}");

        let root_rename = rename_entry_inner(root, "", "new-root", None).await.unwrap_err();
        assert!(root_rename.to_string().contains("sync folder itself"), "got: {root_rename}");

        tokio::fs::create_dir_all(root.join("sub")).await.unwrap();
        let dot_err = rename_entry_inner(root, ".", "new-root", None).await.unwrap_err();
        assert!(dot_err.to_string().contains("sync folder itself"), "got: {dot_err}");
        let dotdot_err = rename_entry_inner(root, "sub/..", "new-root", None).await.unwrap_err();
        assert!(matches!(dotdot_err, crate::error::AppError::Validation(_)), "got: {dotdot_err:?}");
        assert!(root.exists(), "sync root must not be renamed");
    }

    /// A symlink living OUTSIDE the drive that points to an in-drive file must
    /// be rejected as Validation without renaming the in-drive target.
    #[cfg(unix)]
    #[tokio::test]
    async fn rename_entry_inner_refuses_outer_symlink_pointing_into_drive() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("drive");
        tokio::fs::create_dir_all(&root).await.unwrap();
        tokio::fs::write(root.join("keep.txt"), b"keep").await.unwrap();
        let outer_link = tmp.path().join("outer-link");
        std::os::unix::fs::symlink(root.join("keep.txt"), &outer_link).unwrap();

        let err = rename_entry_inner(&root, "../outer-link", "renamed.txt", None).await.unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(_)), "got: {err:?}");
        assert!(std::fs::symlink_metadata(&outer_link).is_ok(), "outer link must survive");
        assert_eq!(tokio::fs::read(root.join("keep.txt")).await.unwrap(), b"keep");
        assert!(!root.join("renamed.txt").exists());
    }

    /// Absolute paths are rejected as Validation (never mapped to NotFound).
    #[tokio::test]
    async fn rename_entry_inner_rejects_absolute_path_as_validation() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("drive");
        tokio::fs::create_dir_all(&root).await.unwrap();
        let abs = root.join("a.txt").to_string_lossy().to_string();

        let err = rename_entry_inner(&root, &abs, "b.txt", None).await.unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(_)), "got: {err:?}");
    }

    /// Renaming an in-drive symlink renames the symlink itself and leaves its
    /// target untouched (and refuses to clobber the target when given its name).
    #[cfg(unix)]
    #[tokio::test]
    async fn rename_entry_inner_renames_in_drive_symlink_not_its_target() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("drive");
        tokio::fs::create_dir_all(&root).await.unwrap();
        let real = root.join("real.txt");
        tokio::fs::write(&real, b"real-data").await.unwrap();
        let link = root.join("link.txt");
        std::os::unix::fs::symlink(&real, &link).unwrap();

        // Attempting to rename the symlink onto its own target's name must be
        // refused as a collision rather than clobbering `real.txt`.
        let clash = rename_entry_inner(&root, "link.txt", "real.txt", None).await.unwrap_err();
        assert!(matches!(clash, crate::error::AppError::Validation(_)), "got: {clash:?}");
        assert_eq!(tokio::fs::read(&real).await.unwrap(), b"real-data");

        let new_rel = rename_entry_inner(&root, "link.txt", "renamed-link.txt", None).await.unwrap();
        assert_eq!(new_rel, "renamed-link.txt");
        assert!(std::fs::symlink_metadata(&link).is_err(), "old symlink name must be gone");
        assert!(
            std::fs::symlink_metadata(root.join("renamed-link.txt")).unwrap().file_type().is_symlink(),
            "renamed entry must still be a symlink"
        );
        assert_eq!(tokio::fs::read(&real).await.unwrap(), b"real-data", "target must survive untouched");
    }

    #[tokio::test]
    async fn rename_entry_inner_folder_blocks_when_synced_children_missing_on_disk() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        tokio::fs::create_dir_all(root.join("album")).await.unwrap();
        tokio::fs::write(root.join("album/on-disk.jpg"), b"j").await.unwrap();

        // A previously-synced child is missing on disk (e.g. deleted
        // locally, remote-delete not yet propagated): the folder is in an
        // unsettled sync state, so the rename is refused conservatively.
        let synced_paths = vec!["album/on-disk.jpg".to_string(), "album/locally-deleted.jpg".to_string()];
        let err = rename_entry_inner(root, "album", "holiday", Some(&synced_paths)).await.unwrap_err();
        assert!(err.to_string().contains("still syncing"), "got: {err}");
        assert!(root.join("album").exists());

        // Every synced child present on disk → folder is settled → proceed.
        tokio::fs::write(root.join("album/locally-deleted.jpg"), b"j").await.unwrap();
        let new_rel = rename_entry_inner(root, "album", "holiday", Some(&synced_paths)).await.unwrap();
        assert_eq!(new_rel, "holiday");
        assert!(root.join("holiday/on-disk.jpg").exists());
    }

    #[test]
    fn engine_rel_path_joins_with_forward_slashes() {
        let joined = engine_rel_path(["sub", "folder", "x.txt"].map(OsStr::new));
        assert_eq!(joined, "sub/folder/x.txt");
        assert_eq!(engine_rel_path([OsStr::new("top")]), "top");
    }

    /// The settlement check matches by `/` prefix: a `\`-joined nested path
    /// (what `PathBuf::join` produces on Windows) finds no children and
    /// reports Settled, so the guard depends on `engine_rel_path`'s `/`.
    #[test]
    fn folder_settlement_needs_forward_slash_rel_path_for_nested_folders() {
        use super::super::synced_state::{FolderSettlement, folder_settlement};
        let tmp = tempfile::tempdir().unwrap();
        let synced = vec!["sub/folder/missing.txt".to_string()];
        assert_eq!(folder_settlement(tmp.path(), "sub\\folder", Some(&synced)), FolderSettlement::Settled);
        let rel = engine_rel_path(["sub", "folder"].map(OsStr::new));
        assert_eq!(folder_settlement(tmp.path(), &rel, Some(&synced)), FolderSettlement::Pending);
    }

    #[tokio::test]
    async fn rename_entry_inner_nested_folder_blocks_when_synced_children_missing() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        tokio::fs::create_dir_all(root.join("sub/folder")).await.unwrap();

        let synced_paths = vec!["sub/folder/locally-deleted.jpg".to_string()];
        let err = rename_entry_inner(root, "sub/folder", "renamed", Some(&synced_paths)).await.unwrap_err();
        assert!(err.to_string().contains("still syncing"), "got: {err}");
        assert!(root.join("sub/folder").exists());
    }

    /// Two hard links share an inode but are different directory entries;
    /// renaming one onto the other must be refused (POSIX `rename(2)` would
    /// report success and change nothing).
    #[cfg(unix)]
    #[tokio::test]
    async fn rename_entry_inner_rejects_hard_link_destination() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        std::fs::write(root.join("a.txt"), b"data").unwrap();
        std::fs::hard_link(root.join("a.txt"), root.join("b.txt")).unwrap();

        let err = rename_entry_inner(root, "a.txt", "b.txt", None).await.unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(_)), "got: {err:?}");
        assert!(root.join("a.txt").exists());
        assert!(root.join("b.txt").exists());
    }

    #[cfg(unix)]
    #[test]
    fn is_same_dir_entry_distinguishes_hard_links_from_case_only_renames() {
        use std::os::unix::fs::MetadataExt;
        let tmp = tempfile::tempdir().unwrap();
        let a = tmp.path().join("a.txt");
        std::fs::write(&a, b"data").unwrap();
        let single = std::fs::symlink_metadata(&a).unwrap();
        // Single link: same inode means the same entry, whatever the names.
        assert!(is_same_dir_entry(&single, &single, "a.txt", "A.txt"));

        std::fs::hard_link(&a, tmp.path().join("b.txt")).unwrap();
        let linked_a = std::fs::symlink_metadata(&a).unwrap();
        let linked_b = std::fs::symlink_metadata(tmp.path().join("b.txt")).unwrap();
        assert!(linked_a.nlink() > 1);
        // Hard link under a different name: a different entry.
        assert!(!is_same_dir_entry(&linked_a, &linked_b, "a.txt", "b.txt"));
        // Hard-linked file, case-only rename: still the same entry.
        assert!(is_same_dir_entry(&linked_a, &linked_a, "a.txt", "A.txt"));
    }

    /// Two paths to one directory ("dir/." and "dir") share dev/ino and are
    /// the same entry even though the names do not match case-insensitively;
    /// two different directories are not. This is the check that lets a
    /// normalization-only folder rename through on APFS, exercised here on any
    /// Unix filesystem.
    #[cfg(unix)]
    #[test]
    fn is_same_dir_entry_matches_directories_by_inode() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("caf\u{e9}");
        std::fs::create_dir(&dir).unwrap();
        std::fs::create_dir(dir.join("sub")).unwrap();
        let other = tmp.path().join("other");
        std::fs::create_dir(&other).unwrap();

        let dir_meta = std::fs::symlink_metadata(&dir).unwrap();
        let dot_meta = std::fs::symlink_metadata(dir.join(".")).unwrap();
        // The subdirectory raises the parent's link count above one, so the
        // file rule (single link or case-only) alone would refuse this pair.
        assert!(is_same_dir_entry(&dir_meta, &dot_meta, "caf\u{e9}", "cafe\u{301}"));

        let other_meta = std::fs::symlink_metadata(&other).unwrap();
        assert!(!is_same_dir_entry(&dir_meta, &other_meta, "caf\u{e9}", "other"));
    }

    /// A folder renamed between its NFC and NFD spellings is allowed. On a
    /// normalization-insensitive filesystem (APFS on macOS) the "existing"
    /// destination is the folder itself; on one that stores both spellings as
    /// distinct names (ext4, tmpfs) the destination does not exist yet, so
    /// only the outcome is asserted there.
    #[cfg(unix)]
    #[tokio::test]
    async fn rename_entry_inner_allows_normalization_only_folder_rename() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let nfc = "caf\u{e9}";
        let nfd = "cafe\u{301}";
        std::fs::create_dir(root.join(nfc)).unwrap();
        std::fs::create_dir(root.join(nfc).join("sub")).unwrap();
        std::fs::write(root.join(nfc).join("a.txt"), b"a").unwrap();
        let fs_normalizes = std::fs::symlink_metadata(root.join(nfd)).is_ok();

        let new_rel = rename_entry_inner(root, nfc, nfd, None).await.unwrap();
        assert_eq!(new_rel, nfd);
        assert!(root.join(nfd).join("a.txt").exists());
        if fs_normalizes {
            // Still exactly one folder in the root.
            assert_eq!(std::fs::read_dir(root).unwrap().count(), 1);
        }
    }

    /// Renaming onto a different, existing directory is still refused.
    #[cfg(unix)]
    #[tokio::test]
    async fn rename_entry_inner_rejects_existing_directory_destination() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        std::fs::create_dir(root.join("a")).unwrap();
        std::fs::create_dir(root.join("b")).unwrap();

        let err = rename_entry_inner(root, "a", "b", None).await.unwrap_err();
        assert!(matches!(err, crate::error::AppError::Validation(_)), "got: {err:?}");
        assert!(root.join("a").is_dir());
        assert!(root.join("b").is_dir());
    }

    #[tokio::test]
    async fn rename_entry_inner_unsettled_guard_ignores_sibling_prefix_folders() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        tokio::fs::create_dir_all(root.join("docs")).await.unwrap();
        tokio::fs::write(root.join("docs/a.txt"), b"a").await.unwrap();

        // "docs2/…" shares the "docs" string prefix but is a sibling — the
        // guard's trailing-`/` normalization must not match it.
        let synced_paths = vec!["docs/a.txt".to_string(), "docs2/not-here.txt".to_string()];
        let new_rel = rename_entry_inner(root, "docs", "papers", Some(&synced_paths)).await.unwrap();
        assert_eq!(new_rel, "papers");
    }
}
