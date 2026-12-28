//! Making a synced drive's folder agree with a committed move, with no
//! second transfer.
//!
//! After the commit the server holds each copy in the destination and no
//! longer holds its source. A sync engine left alone would get there too:
//! the source drive's engine deletes each local source (remote delete), and
//! the destination's downloads each copy (remote add). That costs a full
//! download of everything moved, can trip the mass-delete hold on a large
//! move, and asks "Drive empty on Hippius?" when the move emptied a drive.
//!
//! So the desktop does on disk exactly what those cycles would end in, while
//! it holds the drives' sync locks (no cycle runs in between):
//!
//! - the destination file is put in place from plaintext already on this
//!   computer (the source file itself, or the copy downloaded to re-encrypt
//!   it). Its content is the copy's, so the destination engine's next scan
//!   finds local and remote with the same content hash, which hcfs's planner
//!   classifies as "both created, same content": no transfer, and the merge
//!   base is written with the server's revision (`update_synced_tree`);
//! - the source file is removed. Local and remote are then both gone, which
//!   the planner classifies as "both deleted": nothing to do, and the merge
//!   base entry is dropped.
//!
//! Every step is one the engines would take themselves, so stopping half
//! way (the app quits, a disk error) loses nothing: whatever was not done
//! here, the next cycles do. A source file that changed after it was read is
//! never touched (its engine raises the usual "changed here, deleted on
//! Hippius" question), and a destination path that is already taken is never
//! overwritten (its engine reconciles it against the server's copy).
//! Pinned against the pinned engine by `tests/drive_move_local_sync.rs`.
//!
//! Every plan path is joined onto a drive folder through [`join_plan_path`],
//! because the paths come from the server's listing: a file or folder whose
//! path is not plain segments under the drive is refused and nothing is done
//! on disk for it.

use crate::sync::migrate::folder_entries_materialize::safe_join_under_root;
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// Whether `rel` is a drive-relative path of plain `/`-separated names: not
/// empty, no leading `/`, no empty, `.` or `..` segment, no NUL.
///
/// Deliberately looser than `normalize_drive_path` (which also refuses `\`
/// and an `X:` start in a path the person typed): those are legal in a
/// macOS or Linux file name, and on Windows [`safe_join_under_root`] refuses
/// the components they would form.
pub(crate) fn is_plain_plan_path(rel: &str) -> bool {
    !rel.is_empty() && !rel.contains('\0') && rel.split('/').all(|seg| !seg.is_empty() && seg != "." && seg != "..")
}

/// `root` joined with a drive-relative plan path, or `None` when the path
/// is not [plain](is_plain_plan_path), has an absolute root or drive
/// prefix, or runs through a folder below `root` that is a symlink (or a
/// Windows junction).
///
/// [`safe_join_under_root`] checks components, and `Path::components`
/// silently folds `a//b` and `a/./b` into `a/b`, so the raw segments are
/// checked first: the server never names a path that way, and a path it
/// did not mean is not one to act on. The link check is because the path
/// text alone says nothing about where a linked folder leads: reading,
/// writing or removing through one would act outside the drive.
pub(crate) fn join_plan_path(root: &Path, rel: &str) -> Option<PathBuf> {
    if !is_plain_plan_path(rel) {
        return None;
    }
    let joined = safe_join_under_root(root, rel)?;
    (!runs_through_a_link(root, &joined)).then_some(joined)
}

/// Whether any existing entry between `root` (exclusive) and `path`
/// (inclusive) is a symlink. `root` itself may sit under a linked folder
/// (`/tmp` on macOS); that is the drive's own location, not a detour.
/// Entries that do not exist yet are created as real folders later.
fn runs_through_a_link(root: &Path, path: &Path) -> bool {
    let Ok(below) = path.strip_prefix(root) else { return true };
    let mut at = root.to_path_buf();
    for component in below.components() {
        at.push(component);
        match at.symlink_metadata() {
            Ok(meta) if meta.file_type().is_symlink() => return true,
            Ok(_) => {}
            Err(_) => return false,
        }
    }
    false
}

/// What a file looked like when its bytes were read for the copy. A file
/// that no longer looks like this has changed since and is left alone.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct FileStamp {
    pub len: u64,
    pub modified: Option<SystemTime>,
}

impl FileStamp {
    pub fn of(path: &Path) -> Option<Self> {
        let meta = std::fs::symlink_metadata(path).ok()?;
        meta.is_file().then(|| Self {
            len: meta.len(),
            modified: meta.modified().ok(),
        })
    }
}

/// One moved file, as far as this computer is concerned.
#[derive(Clone, Debug)]
pub struct LocalFile {
    /// The source file's path in the source drive's folder, when its bytes
    /// were read from there, and how it looked then.
    pub source: Option<(String, FileStamp)>,
    /// The plaintext downloaded to re-encrypt it, when it was not read from
    /// the source folder.
    pub downloaded: Option<PathBuf>,
    /// The copy's path in the destination drive.
    pub dest_rel: String,
}

/// What [`place_after_commit`] did, for the log.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct PlacementReport {
    /// Files put in place in the destination folder.
    pub placed: usize,
    /// Source files removed from the source folder.
    pub removed: usize,
    /// Files left for the engines (changed since read, or a taken path).
    pub left: usize,
    /// Files and folders whose path would leave its drive's folder (`..`,
    /// an absolute path, an empty segment, a linked folder on the way):
    /// nothing was done for them.
    pub refused: usize,
}

/// The local side of a committed move. Either root may be absent (that
/// drive is not synced here). `moved_folders` are source-relative folders
/// the move carried whole; the ones left empty are removed.
pub fn place_after_commit(source_root: Option<&Path>, dest_root: Option<&Path>, files: &[LocalFile], moved_folders: &[String]) -> PlacementReport {
    let mut report = PlacementReport::default();
    for file in files {
        // Both sides resolved before anything is touched: a file with
        // either path outside its drive is refused whole.
        let source_path = source_root
            .zip(file.source.as_ref())
            .map(|(root, (rel, stamp))| (join_plan_path(root, rel), *stamp));
        let dest_abs = dest_root.map(|root| join_plan_path(root, &file.dest_rel));
        if matches!(source_path, Some((None, _))) || matches!(dest_abs, Some(None)) {
            report.refused += 1;
            continue;
        }
        let source_path = source_path.and_then(|(abs, stamp)| abs.map(|abs| (abs, stamp)));
        let dest_abs = dest_abs.flatten();
        // The source as it was read, or nothing to act on.
        let source_abs = source_path.and_then(|(abs, stamp)| (FileStamp::of(&abs) == Some(stamp)).then_some(abs));
        let changed_source = file.source.is_some() && source_root.is_some() && source_abs.is_none();
        if changed_source {
            report.left += 1;
        }

        if let Some(dest_abs) = dest_abs {
            let placed = if dest_abs.symlink_metadata().is_ok() {
                false
            } else if let Some(src) = &source_abs {
                put_in_place(src, &dest_abs)
            } else if let Some(downloaded) = &file.downloaded {
                put_in_place(downloaded, &dest_abs)
            } else {
                false
            };
            if placed {
                report.placed += 1;
            } else {
                report.left += 1;
            }
        }

        // Still there unless it was just moved into place: its content is on
        // Hippius as the copy, and both engines would remove it anyway.
        if let Some(src) = &source_abs
            && src.symlink_metadata().is_ok()
        {
            match std::fs::remove_file(src) {
                Ok(()) => report.removed += 1,
                Err(e) => tracing::debug!(error = %e, "drive move: could not remove a moved source file"),
            }
        } else if source_abs.is_some() {
            report.removed += 1;
        }
    }
    if let Some(root) = source_root {
        for folder in moved_folders {
            match join_plan_path(root, folder) {
                Some(dir) => remove_empty_dirs(root, &dir),
                None => report.refused += 1,
            }
        }
    }
    report
}

/// Move `from` to `to`, creating `to`'s folder. A rename when both are on
/// one volume (instant, and the bytes never move); otherwise a copy into a
/// hidden sibling the engine skips, then a rename, so a scan never sees a
/// half-written file. `from` is gone on success.
fn put_in_place(from: &Path, to: &Path) -> bool {
    let Some(dir) = to.parent() else { return false };
    if std::fs::create_dir_all(dir).is_err() {
        return false;
    }
    if std::fs::rename(from, to).is_ok() {
        return true;
    }
    let incoming = dir.join(format!(".hippius-incoming-{}", uuid::Uuid::new_v4()));
    let copied = std::fs::copy(from, &incoming).is_ok() && to.symlink_metadata().is_err() && std::fs::rename(&incoming, to).is_ok();
    if !copied {
        let _ = std::fs::remove_file(&incoming);
        return false;
    }
    let _ = std::fs::remove_file(from);
    true
}

/// Remove `dir` and the folders under it that are empty, deepest first.
/// `remove_dir` only: a folder still holding anything (a hidden file, an
/// excluded one, a file that changed) stays, with its contents.
fn remove_empty_dirs(root: &Path, dir: &Path) {
    if !dir.starts_with(root) || dir == root {
        return;
    }
    let mut stack = vec![dir.to_path_buf()];
    let mut order = Vec::new();
    while let Some(next) = stack.pop() {
        let Ok(meta) = next.symlink_metadata() else { continue };
        if !meta.is_dir() {
            continue;
        }
        if let Ok(entries) = std::fs::read_dir(&next) {
            for entry in entries.flatten() {
                if entry.file_type().is_ok_and(|t| t.is_dir()) {
                    stack.push(entry.path());
                }
            }
        }
        order.push(next);
    }
    for folder in order.into_iter().rev() {
        let _ = std::fs::remove_dir(folder);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(root: &Path, rel: &str, body: &str) -> FileStamp {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, body).unwrap();
        FileStamp::of(&path).unwrap()
    }

    #[test]
    fn synced_to_synced_moves_the_file_itself() {
        let src = tempfile::tempdir().unwrap();
        let dst = tempfile::tempdir().unwrap();
        let stamp = write(src.path(), "Trip/a.jpg", "a");
        let report = place_after_commit(
            Some(src.path()),
            Some(dst.path()),
            &[LocalFile {
                source: Some(("Trip/a.jpg".into(), stamp)),
                downloaded: None,
                dest_rel: "Albums/Trip/a.jpg".into(),
            }],
            &["Trip".into()],
        );
        assert_eq!(std::fs::read_to_string(dst.path().join("Albums/Trip/a.jpg")).unwrap(), "a");
        assert!(!src.path().join("Trip").exists(), "the emptied folder goes too");
        assert_eq!(report.placed, 1);
        assert_eq!(report.removed, 1);
    }

    #[test]
    fn a_source_changed_since_it_was_read_is_never_touched() {
        let src = tempfile::tempdir().unwrap();
        let dst = tempfile::tempdir().unwrap();
        let stamp = write(src.path(), "a.txt", "read");
        std::fs::write(src.path().join("a.txt"), "edited after the read").unwrap();
        let report = place_after_commit(
            Some(src.path()),
            Some(dst.path()),
            &[LocalFile {
                source: Some(("a.txt".into(), stamp)),
                downloaded: None,
                dest_rel: "a.txt".into(),
            }],
            &[],
        );
        assert_eq!(std::fs::read_to_string(src.path().join("a.txt")).unwrap(), "edited after the read");
        assert!(!dst.path().join("a.txt").exists(), "the destination engine downloads the copy instead");
        assert_eq!(report.removed, 0);
    }

    #[test]
    fn a_taken_destination_is_never_overwritten() {
        let src = tempfile::tempdir().unwrap();
        let dst = tempfile::tempdir().unwrap();
        let stamp = write(src.path(), "a.txt", "moved");
        write(dst.path(), "a.txt", "someone else's");
        let report = place_after_commit(
            Some(src.path()),
            Some(dst.path()),
            &[LocalFile {
                source: Some(("a.txt".into(), stamp)),
                downloaded: None,
                dest_rel: "a.txt".into(),
            }],
            &[],
        );
        assert_eq!(std::fs::read_to_string(dst.path().join("a.txt")).unwrap(), "someone else's");
        assert!(
            !src.path().join("a.txt").exists(),
            "the moved source still leaves: its content is the copy on Hippius"
        );
        assert_eq!(report.placed, 0);
    }

    #[test]
    fn a_browsed_source_places_the_downloaded_plaintext() {
        let dst = tempfile::tempdir().unwrap();
        let scratch = tempfile::tempdir().unwrap();
        let downloaded = scratch.path().join("plain.tmp");
        std::fs::write(&downloaded, "copy").unwrap();
        let report = place_after_commit(
            None,
            Some(dst.path()),
            &[LocalFile {
                source: None,
                downloaded: Some(downloaded.clone()),
                dest_rel: "In/a.txt".into(),
            }],
            &[],
        );
        assert_eq!(std::fs::read_to_string(dst.path().join("In/a.txt")).unwrap(), "copy");
        assert!(!downloaded.exists());
        assert_eq!(report.placed, 1);
    }

    #[test]
    fn a_browsed_destination_only_removes_the_unchanged_source() {
        let src = tempfile::tempdir().unwrap();
        let stamp = write(src.path(), "F/a.txt", "a");
        write(src.path(), "F/.hidden", "kept");
        let report = place_after_commit(
            Some(src.path()),
            None,
            &[LocalFile {
                source: Some(("F/a.txt".into(), stamp)),
                downloaded: None,
                dest_rel: "a.txt".into(),
            }],
            &["F".into()],
        );
        assert!(!src.path().join("F/a.txt").exists());
        assert!(src.path().join("F/.hidden").exists(), "a folder holding anything else stays");
        assert_eq!(report.removed, 1);
    }

    #[test]
    fn a_plan_path_outside_a_drive_is_refused_and_nothing_on_disk_changes() {
        // Each drive folder sits beside a sentinel the plan aims at.
        let outer = tempfile::tempdir().unwrap();
        let src = outer.path().join("src");
        let dst = outer.path().join("dst");
        std::fs::create_dir_all(&src).unwrap();
        std::fs::create_dir_all(&dst).unwrap();
        let sentinel = outer.path().join("sentinel.txt");
        std::fs::write(&sentinel, "keep").unwrap();
        let sentinel_stamp = FileStamp::of(&sentinel).unwrap();
        let absolute = sentinel.to_string_lossy().into_owned();
        std::fs::create_dir_all(outer.path().join("outside-dir")).unwrap();
        let scratch = tempfile::tempdir().unwrap();

        let in_drive = write(&src, "ok.txt", "ok");
        let mut files = Vec::new();
        // Sources that leave the source folder: never removed.
        for rel in ["../sentinel.txt", absolute.as_str(), "a//../../sentinel.txt", ""] {
            files.push(LocalFile {
                source: Some((rel.to_string(), sentinel_stamp)),
                downloaded: None,
                dest_rel: "landed.txt".into(),
            });
        }
        // Destinations that leave the destination folder: never written.
        let absolute_dest = outer.path().join("abs-planted.txt").to_string_lossy().into_owned();
        for (i, rel) in ["../planted.txt", absolute_dest.as_str(), "x//y.txt", ""].into_iter().enumerate() {
            let downloaded = scratch.path().join(format!("plain-{i}"));
            std::fs::write(&downloaded, "copy").unwrap();
            files.push(LocalFile {
                source: None,
                downloaded: Some(downloaded),
                dest_rel: rel.to_string(),
            });
        }
        // A safe source paired with an unsafe destination is refused whole:
        // the source stays, since its copy was not placed.
        files.push(LocalFile {
            source: Some(("ok.txt".into(), in_drive)),
            downloaded: None,
            dest_rel: "../planted-too.txt".into(),
        });

        let report = place_after_commit(Some(&src), Some(&dst), &files, &["../outside-dir".into(), absolute.clone()]);

        assert_eq!(report.refused, files.len() + 2);
        assert_eq!((report.placed, report.removed), (0, 0));
        assert_eq!(std::fs::read_to_string(&sentinel).unwrap(), "keep");
        assert!(outer.path().join("outside-dir").is_dir(), "a folder outside the drive is never removed");
        assert!(!outer.path().join("planted.txt").exists());
        assert!(!outer.path().join("planted-too.txt").exists());
        assert!(!Path::new(&absolute_dest).exists());
        assert!(src.join("ok.txt").exists());
        assert!(!dst.join("landed.txt").exists());
        assert_eq!(std::fs::read_dir(&dst).unwrap().count(), 0);
    }

    /// A folder inside a drive that is a link to somewhere else: nothing is
    /// written, read or removed through it, on either side of the move.
    #[cfg(unix)]
    #[test]
    fn a_linked_folder_inside_a_drive_is_never_followed() {
        let outer = tempfile::tempdir().unwrap();
        let src = outer.path().join("src");
        let dst = outer.path().join("dst");
        let elsewhere = outer.path().join("elsewhere");
        for dir in [&src, &dst, &elsewhere] {
            std::fs::create_dir_all(dir).unwrap();
        }
        std::os::unix::fs::symlink(&elsewhere, dst.join("Albums")).unwrap();
        std::os::unix::fs::symlink(&elsewhere, src.join("Linked")).unwrap();
        let outside = write(&elsewhere, "a.txt", "outside");
        let in_drive = write(&src, "Trip/b.txt", "b");
        let scratch = tempfile::tempdir().unwrap();
        let downloaded = scratch.path().join("plain");
        std::fs::write(&downloaded, "copy").unwrap();

        let files = [
            // Destination under the linked folder: not placed, source kept.
            LocalFile {
                source: Some(("Trip/b.txt".into(), in_drive)),
                downloaded: None,
                dest_rel: "Albums/Trip/b.txt".into(),
            },
            LocalFile {
                source: None,
                downloaded: Some(downloaded),
                dest_rel: "Albums/c.txt".into(),
            },
            // Source under the linked folder: never removed.
            LocalFile {
                source: Some(("Linked/a.txt".into(), outside)),
                downloaded: None,
                dest_rel: "a.txt".into(),
            },
        ];
        let report = place_after_commit(Some(&src), Some(&dst), &files, &["Linked".into()]);

        assert_eq!(report.refused, 4);
        assert_eq!((report.placed, report.removed), (0, 0));
        assert_eq!(std::fs::read_to_string(elsewhere.join("a.txt")).unwrap(), "outside");
        assert!(!elsewhere.join("Trip").exists());
        assert!(!elsewhere.join("c.txt").exists());
        assert!(src.join("Trip/b.txt").exists());
        assert!(!dst.join("a.txt").exists());
        assert!(join_plan_path(&src, "Linked").is_none());
        assert_eq!(join_plan_path(&src, "Trip/b.txt"), Some(src.join("Trip/b.txt")));
        assert_eq!(
            join_plan_path(&dst, "New/x.txt"),
            Some(dst.join("New/x.txt")),
            "a folder not made yet is fine"
        );
    }

    #[test]
    fn empty_folder_removal_never_leaves_the_root() {
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(root.path().join("a/b")).unwrap();
        remove_empty_dirs(root.path(), root.path());
        assert!(root.path().join("a/b").exists(), "the root itself is never a moved folder");
        remove_empty_dirs(root.path(), &root.path().join("a"));
        assert!(!root.path().join("a").exists());
        assert!(root.path().exists());
    }
}
