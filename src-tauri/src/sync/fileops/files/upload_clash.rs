//! Name clashes when uploading: something picked has the name of an item
//! already where it is going.
//!
//! The app asks before it uploads, as Drive on the web asks before a move:
//! Keep both (the new one takes the first free "name (N)"), Replace (a file
//! over a file of exactly that name) or Skip. [`find_upload_clashes`] tells
//! the UI what to ask about; the upload commands then take one
//! [`ClashChoice`] per picked path and apply it here, so the naming and the
//! replace rules live in one place for every kind of drive.
//!
//! Names are compared as Drive on the web compares them (`nameKey`): Unicode
//! NFC, trimmed, without case. "report.pdf" next to "Report.pdf" is a clash
//! because a Mac or Windows disk keeps one of them, but Replace is offered
//! only over the very same name, so nothing is ever replaced by a name the
//! user did not see.
//!
//! An item with no choice keeps what each upload did before: a file is
//! refused, a folder synced here merges into the one that is there.

use super::move_entries::{ClashChoice, keep_both_name};
use crate::error::{AppError, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use unicode_normalization::UnicodeNormalization;

/// The key two sibling names collide on: NFC, trimmed, without case. The
/// same rule as Drive on the web's `nameKey`.
pub(crate) fn name_key(name: &str) -> String {
    name.trim().nfc().collect::<String>().to_lowercase()
}

/// One item already at the destination.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct Present {
    pub name: String,
    /// A folder, or anything that is not a plain file (a link): never
    /// replaced.
    pub is_folder: bool,
}

/// One picked item whose name is already used at the destination.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct UploadClash {
    /// The picked path, as the UI sent it: the key its answer comes back on.
    pub path: String,
    pub name: String,
    pub is_folder: bool,
    /// The name is taken by a folder.
    pub taken_by_folder: bool,
    /// Replace is on offer: a file over a file of exactly this name.
    pub can_replace: bool,
}

/// The names at a destination, keyed by [`name_key`].
#[derive(Default, Debug)]
pub(crate) struct Taken(HashMap<String, Present>);

impl Taken {
    pub(crate) fn new(present: impl IntoIterator<Item = Present>) -> Self {
        let mut map = HashMap::new();
        for item in present {
            map.entry(name_key(&item.name)).or_insert(item);
        }
        Self(map)
    }

    /// What is there under this name, in any spelling.
    pub(crate) fn get(&self, name: &str) -> Option<&Present> {
        self.0.get(&name_key(name))
    }

    pub(crate) fn has(&self, name: &str) -> bool {
        self.0.contains_key(&name_key(name))
    }

    /// Count a name as used, so the next item of the same upload does not
    /// take it too.
    pub(crate) fn claim(&mut self, name: &str, is_folder: bool) {
        self.0.entry(name_key(name)).or_insert(Present {
            name: name.to_string(),
            is_folder,
        });
    }

    /// The first free Keep both name: "a.txt" becomes "a (1).txt", a folder
    /// "a" becomes "a (1)".
    pub(crate) fn keep_both(&self, name: &str, is_folder: bool) -> Option<String> {
        keep_both_name(name, is_folder, |candidate| self.has(candidate))
    }
}

/// The clash for one picked item, if its name is taken.
pub(crate) fn clash_for(path: &str, name: &str, is_folder: bool, taken: &Taken) -> Option<UploadClash> {
    let present = taken.get(name)?;
    Some(UploadClash {
        path: path.to_string(),
        name: name.to_string(),
        is_folder,
        taken_by_folder: present.is_folder,
        can_replace: !is_folder && !present.is_folder && present.name.nfc().eq(name.nfc()),
    })
}

/// Where an item goes once its choice is applied.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Placement {
    /// Under this name, which is free (or, with no choice, as before).
    As(String),
    /// Over the file of this very name.
    Replace(String),
    /// Not uploaded.
    Skip,
}

/// Apply the user's choice for one item against what is at the destination.
///
/// No clash: its own name, whatever the choice. Replace that does not fit (a
/// folder on either side, or a name that differs in capitals) keeps both
/// instead, as Drive on the web does, so a choice can never delete a folder.
/// `Ask` keeps the item's own name, for the upload's old behaviour.
pub(crate) fn place(name: &str, is_folder: bool, choice: ClashChoice, taken: &Taken) -> Result<Placement> {
    let Some(present) = taken.get(name) else {
        return Ok(Placement::As(name.to_string()));
    };
    let replaceable = !is_folder && !present.is_folder && present.name.nfc().eq(name.nfc());
    match choice {
        ClashChoice::Ask => Ok(Placement::As(name.to_string())),
        ClashChoice::Skip => Ok(Placement::Skip),
        ClashChoice::Replace if replaceable => Ok(Placement::Replace(name.to_string())),
        ClashChoice::Replace | ClashChoice::KeepBoth => taken
            .keep_both(name, is_folder)
            .map(Placement::As)
            .ok_or_else(|| AppError::Validation(format!("Too many items named \"{name}\" are already there."))),
    }
}

/// The answers to the name clash dialog, one per picked path.
pub type ClashChoices = BTreeMap<String, ClashChoice>;

/// The choice the UI sent for one picked path; none means ask.
pub(crate) fn choice_for(choices: Option<&ClashChoices>, path: &str) -> ClashChoice {
    choices.and_then(|c| c.get(path)).copied().unwrap_or_default()
}

/// Whether any choice needs the destination listed first.
pub(crate) fn needs_listing(choices: Option<&ClashChoices>) -> bool {
    choices.is_some_and(|c| c.values().any(|choice| matches!(choice, ClashChoice::KeepBoth | ClashChoice::Replace)))
}

/// The items in a folder on disk, without following links. A folder that is
/// not there (yet) holds nothing.
pub(crate) async fn list_local(dir: &Path) -> Result<Vec<Present>> {
    let mut entries = match tokio::fs::read_dir(dir).await {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(AppError::Io(e)),
    };
    let mut present = Vec::new();
    while let Some(entry) = entries.next_entry().await? {
        let Some(name) = entry.file_name().to_str().map(str::to_string) else {
            continue;
        };
        let is_file = entry.file_type().await.is_ok_and(|t| t.is_file());
        present.push(Present { name, is_folder: !is_file });
    }
    Ok(present)
}

/// The folder a local upload lands in, if it is there yet, checked to be
/// inside the drive. Never creates it: a folder that is not there has no
/// clashes. The same component rules as the upload's own subfolder check.
async fn local_destination(sync_path: &str, subfolder: Option<&str>) -> Result<Option<PathBuf>> {
    use std::path::Component;

    let root = Path::new(sync_path);
    let mut target = root.to_path_buf();
    if let Some(sub) = subfolder {
        for component in Path::new(sub).components() {
            match component {
                Component::Normal(part) => target.push(part),
                Component::CurDir => {}
                _ => return Err(AppError::Validation("Subfolder path contains traversal component".into())),
            }
        }
    }
    if !tokio::fs::try_exists(&target).await.unwrap_or(false) {
        return Ok(None);
    }
    let canonical_root = tokio::fs::canonicalize(root).await?;
    let canonical_target = tokio::fs::canonicalize(&target).await?;
    if !canonical_target.starts_with(&canonical_root) {
        return Err(AppError::Validation("Subfolder escapes sync folder".into()));
    }
    Ok(Some(canonical_target))
}

/// The name an upload gives a picked path: its last part.
pub(crate) fn picked_name(path: &str) -> Option<String> {
    Path::new(path).file_name().and_then(|n| n.to_str()).map(str::to_string)
}

/// The clashes among `paths` at a destination holding `taken`. Two picks of
/// one name are asked about once each; the second is not a clash with the
/// first, the upload's own order settles that.
pub(crate) async fn clashes_against(paths: &[String], taken: &Taken) -> Vec<UploadClash> {
    let mut seen = HashSet::new();
    let mut clashes = Vec::new();
    for path in paths {
        if !seen.insert(path.as_str()) {
            continue;
        }
        let Some(name) = picked_name(path) else { continue };
        let is_folder = tokio::fs::symlink_metadata(path).await.is_ok_and(|m| m.is_dir());
        if let Some(clash) = clash_for(path, &name, is_folder, taken) {
            clashes.push(clash);
        }
    }
    clashes
}

/// Where an upload is going, as the upload commands name it.
#[derive(Deserialize, Debug)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum UploadDestination {
    /// A drive synced here: its folder, and the folder inside it.
    #[serde(rename_all = "camelCase")]
    Local { sync_path: String, subfolder: Option<String> },
    /// A drive this device only browses.
    #[serde(rename_all = "camelCase")]
    Remote {
        label: String,
        parent_path: Option<String>,
        owner_ss58: Option<String>,
        folder_hash: Option<String>,
    },
}

/// The picked items whose name is already used where they are going, so the
/// UI can ask Keep both, Replace or Skip before anything is uploaded.
#[tauri::command]
pub async fn find_upload_clashes(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: String,
    destination: UploadDestination,
    paths: Vec<String>,
) -> Result<Vec<UploadClash>> {
    let account_id = state.require_session_account(&account_id)?;
    if paths.is_empty() {
        return Ok(Vec::new());
    }
    let pool = state.pool()?;
    let taken = match destination {
        UploadDestination::Local { sync_path, subfolder } => {
            let owner = crate::auth::account_key::account_key(&account_id);
            super::resolve::require_registered_sync_path(pool, &owner, &sync_path).await?;
            match local_destination(&sync_path, subfolder.as_deref()).await? {
                Some(dir) => Taken::new(list_local(&dir).await?),
                None => return Ok(Vec::new()),
            }
        }
        UploadDestination::Remote {
            label,
            parent_path,
            owner_ss58,
            folder_hash,
        } => {
            let identity = crate::sync::fileops::remote::upload_target_identity(pool, &account_id, &label, owner_ss58, folder_hash).await?;
            let parent = crate::sync::identity::rooted_path(&label, &parent_path.unwrap_or_default());
            let listing = crate::sync::remote_upload::list_remote_destination(pool, &account_id, &identity, &parent).await?;
            Taken::new(listing.present())
        }
    };
    Ok(clashes_against(&paths, &taken).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn present(name: &str, is_folder: bool) -> Present {
        Present {
            name: name.to_string(),
            is_folder,
        }
    }

    fn taken(items: &[(&str, bool)]) -> Taken {
        Taken::new(items.iter().map(|(n, f)| present(n, *f)))
    }

    #[test]
    fn names_compare_as_drive_on_the_web_compares_them() {
        assert_eq!(name_key("Report.PDF"), name_key("report.pdf"));
        assert_eq!(name_key(" notes.txt "), name_key("notes.txt"));
        // "é" as one code point and as "e" plus an accent are one name.
        assert_eq!(name_key("caf\u{e9}.txt"), name_key("cafe\u{301}.txt"));
        assert_ne!(name_key("a.txt"), name_key("b.txt"));
    }

    #[test]
    fn a_file_over_a_file_of_the_same_name_can_be_replaced() {
        let there = taken(&[("report.pdf", false)]);
        let clash = clash_for("/picked/report.pdf", "report.pdf", false, &there).expect("a clash");
        assert!(clash.can_replace);
        assert!(!clash.taken_by_folder);
        assert_eq!(clash.path, "/picked/report.pdf");
    }

    #[test]
    fn replace_is_never_offered_with_a_folder_on_either_side_or_a_name_in_other_capitals() {
        let there = taken(&[("Photos", true), ("Report.pdf", false), ("notes", false)]);
        let over_folder = clash_for("/p/Photos", "Photos", false, &there).unwrap();
        assert!(over_folder.taken_by_folder && !over_folder.can_replace);
        let a_folder = clash_for("/p/notes", "notes", true, &there).unwrap();
        assert!(!a_folder.can_replace);
        let other_capitals = clash_for("/p/report.pdf", "report.pdf", false, &there).unwrap();
        assert!(!other_capitals.can_replace, "a name the user did not see is never replaced");
    }

    #[test]
    fn a_free_name_is_no_clash() {
        assert!(clash_for("/p/new.txt", "new.txt", false, &taken(&[("old.txt", false)])).is_none());
    }

    #[test]
    fn keep_both_numbers_like_drive_on_the_web() {
        let there = taken(&[("report.pdf", false), ("Report (1).pdf", false), ("Photos", true)]);
        assert_eq!(
            place("report.pdf", false, ClashChoice::KeepBoth, &there).unwrap(),
            Placement::As("report (2).pdf".into()),
            "the counter goes before the extension, past every spelling already used"
        );
        assert_eq!(
            place("Photos", true, ClashChoice::KeepBoth, &there).unwrap(),
            Placement::As("Photos (1)".into()),
            "a folder's counter goes at the end"
        );
    }

    #[test]
    fn replace_that_does_not_fit_keeps_both_instead() {
        let there = taken(&[("Photos", true), ("Report.pdf", false), ("a.txt", false)]);
        assert_eq!(
            place("a.txt", false, ClashChoice::Replace, &there).unwrap(),
            Placement::Replace("a.txt".into())
        );
        assert_eq!(
            place("Photos", false, ClashChoice::Replace, &there).unwrap(),
            Placement::As("Photos (1)".into())
        );
        assert_eq!(
            place("Photos", true, ClashChoice::Replace, &there).unwrap(),
            Placement::As("Photos (1)".into())
        );
        assert_eq!(
            place("report.pdf", false, ClashChoice::Replace, &there).unwrap(),
            Placement::As("report (1).pdf".into())
        );
    }

    #[test]
    fn no_clash_keeps_the_name_whatever_the_choice() {
        let there = taken(&[("other.txt", false)]);
        for choice in [ClashChoice::Ask, ClashChoice::KeepBoth, ClashChoice::Replace, ClashChoice::Skip] {
            assert_eq!(place("a.txt", false, choice, &there).unwrap(), Placement::As("a.txt".into()));
        }
    }

    #[test]
    fn skip_and_ask_on_a_clash() {
        let there = taken(&[("a.txt", false)]);
        assert_eq!(place("a.txt", false, ClashChoice::Skip, &there).unwrap(), Placement::Skip);
        assert_eq!(place("a.txt", false, ClashChoice::Ask, &there).unwrap(), Placement::As("a.txt".into()));
    }

    #[test]
    fn a_claimed_name_is_not_handed_out_twice() {
        let mut there = taken(&[("a.txt", false)]);
        let first = place("a.txt", false, ClashChoice::KeepBoth, &there).unwrap();
        assert_eq!(first, Placement::As("a (1).txt".into()));
        there.claim("a (1).txt", false);
        assert_eq!(
            place("a.txt", false, ClashChoice::KeepBoth, &there).unwrap(),
            Placement::As("a (2).txt".into())
        );
    }

    #[test]
    fn choices_are_read_per_picked_path() {
        let choices: ClashChoices = [("/p/a.txt".to_string(), ClashChoice::Replace)].into();
        assert_eq!(choice_for(Some(&choices), "/p/a.txt"), ClashChoice::Replace);
        assert_eq!(choice_for(Some(&choices), "/p/b.txt"), ClashChoice::Ask);
        assert_eq!(choice_for(None, "/p/a.txt"), ClashChoice::Ask);
        assert!(needs_listing(Some(&choices)));
        let skips: ClashChoices = [("/p/a.txt".to_string(), ClashChoice::Skip)].into();
        assert!(!needs_listing(Some(&skips)));
        assert!(!needs_listing(None));
    }

    #[test]
    fn the_destination_arrives_in_the_shape_the_ui_sends() {
        let local: UploadDestination = serde_json::from_value(serde_json::json!({
            "kind": "local", "syncPath": "/drive", "subfolder": "Docs"
        }))
        .unwrap();
        assert!(matches!(local, UploadDestination::Local { ref sync_path, subfolder: Some(ref s) } if sync_path == "/drive" && s == "Docs"));
        let remote: UploadDestination = serde_json::from_value(serde_json::json!({
            "kind": "remote", "label": "Work", "parentPath": null, "ownerSs58": null, "folderHash": null
        }))
        .unwrap();
        assert!(matches!(remote, UploadDestination::Remote { ref label, .. } if label == "Work"));
    }

    #[tokio::test]
    async fn a_local_folder_lists_files_and_folders_and_clashes_are_found() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("report.pdf"), b"old").unwrap();
        std::fs::create_dir(dir.path().join("Photos")).unwrap();
        let picked = tempfile::tempdir().unwrap();
        let report = picked.path().join("report.pdf");
        let photos = picked.path().join("Photos");
        let fresh = picked.path().join("fresh.txt");
        std::fs::write(&report, b"new").unwrap();
        std::fs::create_dir(&photos).unwrap();
        std::fs::write(&fresh, b"x").unwrap();

        let there = Taken::new(list_local(dir.path()).await.unwrap());
        let paths: Vec<String> = [&report, &photos, &fresh, &report]
            .iter()
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        let clashes = clashes_against(&paths, &there).await;
        assert_eq!(clashes.len(), 2, "the fresh name is free and a repeated pick is asked once: {clashes:?}");
        assert!(clashes[0].can_replace && !clashes[0].is_folder);
        assert!(clashes[1].is_folder && clashes[1].taken_by_folder && !clashes[1].can_replace);
    }

    #[tokio::test]
    async fn a_destination_not_there_yet_has_no_clashes_and_is_not_created() {
        let root = tempfile::tempdir().unwrap();
        let sync_path = root.path().to_string_lossy().into_owned();
        assert!(local_destination(&sync_path, Some("New/Deeper")).await.unwrap().is_none());
        assert!(!root.path().join("New").exists(), "looking must not create the folder");
        assert!(list_local(&root.path().join("missing")).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_destination_outside_the_drive_is_refused() {
        let root = tempfile::tempdir().unwrap();
        let sync_path = root.path().to_string_lossy().into_owned();
        assert!(matches!(local_destination(&sync_path, Some("../x")).await, Err(AppError::Validation(_))));
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(outside.path(), root.path().join("link")).unwrap();
            assert!(matches!(local_destination(&sync_path, Some("link")).await, Err(AppError::Validation(_))));
        }
    }
}
