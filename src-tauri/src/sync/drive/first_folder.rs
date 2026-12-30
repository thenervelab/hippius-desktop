//! The Hippius Drive folder a new account is offered during setup.
//!
//! A drive on the desktop comes from a synced folder, so an account with no
//! drive has nowhere for Upload, the tray or a drop to put a file. Setup
//! proposes `Hippius Drive` in the home folder (`~/Hippius Drive` on macOS
//! and Linux, `C:\Users\<name>\Hippius Drive` on Windows), with Change to
//! pick another place. It is offered only to an account with no drive at
//! all, here or online ([`offer_wanted`]); everyone else sees nothing new.
//!
//! The tour runs before the unlock password, and a drive cannot upload
//! without it, so the answer is only remembered here
//! (`first_folder_pending_v1:<account>`). [`first_folder_create`] makes the
//! folder and adds it as a drive, through the same `add_local_sync_folder`
//! Sync a folder runs, once the password is there; until then it waits and
//! is tried again. "Not now" remembers nothing.
//!
//! The drive is named after its folder, as every synced folder is, so the
//! desktop and drive.hippius.com both call it "Hippius Drive". Captures keep
//! their own drive (`hippius-captures` in Documents): nothing here nests it.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::app_state::AppState;
use crate::error::{AppError, NotReadyKind, Result};

/// The folder's name, and so the drive's.
pub const FOLDER_NAME: &str = "Hippius Drive";

/// How far "Hippius Drive 2", "Hippius Drive 3"... goes looking for a free
/// name before it stops offering one.
const MAX_SUFFIX: u32 = 99;

const PENDING_KEY_PREFIX: &str = "first_folder_pending_v1:";

/// What an operating system leaves in folders on its own. A folder holding
/// only these is as good as empty, and is used as it is.
const OS_LITTER: [&str; 6] = [".DS_Store", ".localized", "desktop.ini", "Thumbs.db", ".directory", "Icon\r"];

/// The folder setup shows: where it is, and how it reads to the user.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirstFolderOffer {
    /// The absolute path, sent back as the choice.
    pub path: String,
    /// `~/Hippius Drive` on macOS and Linux, the whole path on Windows
    /// (where `~` means nothing), or the whole path outside the home folder.
    pub display: String,
    /// The folder's name, which is also what the drive is called.
    pub name: String,
}

/// What a folder already on disk is to setup.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FolderState {
    /// Nothing there: it is made.
    Missing,
    /// A folder with nothing in it (or only [`OS_LITTER`]): used as it is.
    Empty,
    /// A folder with files in it, or a file of that name: never taken over.
    InUse,
}

/// What a folder at `dir` is to setup, from the disk.
#[must_use]
pub fn folder_state(dir: &Path) -> FolderState {
    match std::fs::symlink_metadata(dir) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => FolderState::Missing,
        Ok(meta) if meta.is_dir() => match std::fs::read_dir(dir) {
            Ok(entries) => {
                let used = entries
                    .filter_map(std::result::Result::ok)
                    .any(|e| !OS_LITTER.iter().any(|l| e.file_name() == *l));
                if used { FolderState::InUse } else { FolderState::Empty }
            }
            Err(_) => FolderState::InUse,
        },
        // A file, a link, or a folder that cannot be read: someone else's.
        _ => FolderState::InUse,
    }
}

/// The `n`th name: `Hippius Drive`, then `Hippius Drive 2`, and so on.
#[must_use]
pub fn numbered_name(n: u32) -> String {
    if n <= 1 { FOLDER_NAME.to_string() } else { format!("{FOLDER_NAME} {n}") }
}

/// The folder to propose in `home`: `Hippius Drive` when it is not there or
/// is empty, else the first of `Hippius Drive 2`, `3`... that is. `None`
/// when every one of them is in use.
pub fn proposed_dir(home: &Path, state_of: impl Fn(&Path) -> FolderState) -> Option<PathBuf> {
    (1..=MAX_SUFFIX)
        .map(|n| home.join(numbered_name(n)))
        .find(|dir| state_of(dir) != FolderState::InUse)
}

/// The folder used when the user picks `picked` with Change: the folder
/// itself, or `Hippius Drive` inside it when it is too broad to sync whole
/// (the home folder, a disk's root, Documents, Desktop and the like), the
/// same rule the captures folder follows.
#[must_use]
pub fn folder_for_pick(picked: &Path, home: &Path, documents: &Path) -> PathBuf {
    if crate::capture::setup::too_broad(picked, home, documents) {
        picked.join(FOLDER_NAME)
    } else {
        picked.to_path_buf()
    }
}

/// How `dir` reads to the user: `~/Hippius Drive` inside the home folder on
/// macOS and Linux, the path as it is otherwise and on Windows.
#[must_use]
pub fn display_path(dir: &Path, home: &Path, windows: bool) -> String {
    if !windows && let Ok(rest) = dir.strip_prefix(home) {
        let rest = rest.to_string_lossy();
        return if rest.is_empty() { "~".into() } else { format!("~/{rest}") };
    }
    dir.to_string_lossy().into_owned()
}

/// Whether setup offers the folder: only to an account with no drive synced
/// here and none online. A list of the drives online that could not be read
/// (`None`) offers nothing, so an existing account is never handed a second
/// first drive because the server was slow.
#[must_use]
pub fn offer_wanted(drives_here: usize, drives_online: Option<usize>) -> bool {
    drives_here == 0 && drives_online == Some(0)
}

/// What [`first_folder_create`] came to, for the main window.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FirstFolderResult {
    /// Nothing was waiting (Not now, or already done).
    Nothing,
    /// The drive was added: `label` to open it, `name` to say it.
    Added { label: String, name: String },
    /// The account has no encryption password yet. The folder waits and is
    /// tried again once one is set.
    NeedsPassword,
    /// The plan has no room for the folder. Nothing waits any more.
    StorageFull,
    /// It could not be added now (offline, say). It is tried again later.
    Later,
}

/// The answer kept between the tour and the unlock password.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Pending {
    path: PathBuf,
}

fn pending_key(account_id: &str) -> String {
    format!("{PENDING_KEY_PREFIX}{}", crate::auth::account_key::account_key(account_id))
}

async fn load_pending(pool: &sqlx::SqlitePool, account_id: &str) -> Result<Option<PathBuf>> {
    let raw = crate::utils::preferences::get_user_preference_internal(pool, &pending_key(account_id)).await?;
    Ok(raw.and_then(|v| serde_json::from_str::<Pending>(&v).ok()).map(|p| p.path))
}

async fn save_pending(pool: &sqlx::SqlitePool, account_id: &str, dir: &Path) -> Result<()> {
    let value =
        serde_json::to_string(&Pending { path: dir.to_path_buf() }).map_err(|e| AppError::Other(format!("Could not keep the folder choice: {e}")))?;
    crate::utils::preferences::save_user_preference_internal(pool, &pending_key(account_id), &value).await
}

async fn clear_pending(pool: &sqlx::SqlitePool, account_id: &str) -> Result<()> {
    // An empty value reads as nothing waiting (it does not parse).
    crate::utils::preferences::save_user_preference_internal(pool, &pending_key(account_id), "").await
}

fn home_dir() -> Result<PathBuf> {
    dirs::home_dir().ok_or_else(|| AppError::Other("No home folder to make the Hippius Drive folder in.".into()))
}

fn offer_for(dir: &Path, home: &Path) -> FirstFolderOffer {
    FirstFolderOffer {
        path: dir.to_string_lossy().into_owned(),
        display: display_path(dir, home, cfg!(target_os = "windows")),
        name: dir
            .file_name()
            .map_or_else(|| FOLDER_NAME.to_string(), |n| n.to_string_lossy().into_owned()),
    }
}

/// A folder the user picked, or kept from before, that setup can use:
/// absolute, and not Hippius's own folder.
fn check_choice(dir: &Path, home: &Path) -> Result<()> {
    if !dir.is_absolute() {
        return Err(AppError::Validation("Choose a folder on this computer.".into()));
    }
    let real = crate::capture::setup::resolved(dir);
    if real.starts_with(crate::capture::setup::resolved(&home.join(".hippius"))) {
        return Err(AppError::Validation(
            "That folder is where Hippius keeps its own files. Choose another place.".into(),
        ));
    }
    if std::fs::metadata(dir).is_ok_and(|m| !m.is_dir()) {
        return Err(AppError::Validation("That is a file, not a folder. Choose a folder.".into()));
    }
    Ok(())
}

/// The folder to offer in setup, or `None` when this account has a drive
/// already (here or online), its drives online cannot be listed, or no free
/// name is left.
#[tauri::command]
pub async fn first_folder_offer(state: tauri::State<'_, AppState>) -> Result<Option<FirstFolderOffer>> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    let here = crate::capture::destination::drives_here(pool, &account_id).await?.len();
    if here > 0 {
        return Ok(None);
    }
    let online = match crate::sync::folders::list_remote_folders_internal(pool, &account_id).await {
        Ok(folders) => Some(folders.len()),
        Err(e) => {
            tracing::info!(error = %e, "first folder: drives online not listed, so none offered");
            None
        }
    };
    if !offer_wanted(here, online) {
        return Ok(None);
    }
    let home = home_dir()?;
    Ok(proposed_dir(&home, folder_state).map(|dir| offer_for(&dir, &home)))
}

/// Where the folder goes when the user picks `folder` with Change, checked,
/// so setup shows it (or why not) before it is kept.
#[tauri::command]
pub async fn first_folder_location(folder: String) -> Result<FirstFolderOffer> {
    let home = home_dir()?;
    let documents = dirs::document_dir().unwrap_or_else(|| home.join("Documents"));
    let dir = folder_for_pick(Path::new(&folder), &home, &documents);
    check_choice(&dir, &home)?;
    Ok(offer_for(&dir, &home))
}

/// The user's answer in setup: keep `path` for when the account can sync,
/// or forget any answer (`None`, Not now).
#[tauri::command]
pub async fn first_folder_choose(state: tauri::State<'_, AppState>, path: Option<String>) -> Result<()> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    match path {
        Some(p) => {
            let dir = PathBuf::from(p);
            check_choice(&dir, &home_dir()?)?;
            save_pending(pool, &account_id, &dir).await
        }
        None => clear_pending(pool, &account_id).await,
    }
}

/// Make the folder kept in setup and add it as the account's first drive,
/// when there is one waiting and the account can sync. Called by the main
/// window once it is signed in and past the unlock password, and again
/// after a password is set.
///
/// # Errors
///
/// [`AppError::Validation`] with the sentence to show when the folder cannot
/// be used (it overlaps a drive, it could not be made). Nothing waits after
/// that: the empty Overview offers Sync a folder.
#[tauri::command]
pub async fn first_folder_create(app: tauri::AppHandle) -> Result<FirstFolderResult> {
    let state = app.state::<AppState>();
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    let _one_at_a_time = CREATE_LOCK.lock().await;
    let Some(dir) = load_pending(pool, &account_id).await? else {
        return Ok(FirstFolderResult::Nothing);
    };
    // A drive set up meanwhile (Sync a folder, another device's drive synced
    // here) is the first drive: never a second one on top of it.
    if !crate::capture::destination::drives_here(pool, &account_id).await?.is_empty() {
        clear_pending(pool, &account_id).await?;
        return Ok(FirstFolderResult::Nothing);
    }
    let home = home_dir()?;
    if let Err(e) = check_choice(&dir, &home) {
        clear_pending(pool, &account_id).await?;
        return Err(e);
    }
    // A drive cannot upload without the account's encryption password, and
    // the unlock password step sets it. Until then the choice waits.
    match crate::sync::config::get_hcfs_config_internal(pool, &account_id).await {
        Ok(config) if config.has_password => {}
        Ok(_) => return Ok(FirstFolderResult::NeedsPassword),
        Err(e) => {
            tracing::warn!(error = %e, "first folder: sync settings unreadable, tried again later");
            return Ok(FirstFolderResult::Later);
        }
    }
    if let Err(e) = tokio::fs::create_dir_all(&dir).await {
        tracing::warn!(error = %e, "first folder: could not be made");
        clear_pending(pool, &account_id).await?;
        return Err(AppError::Validation(crate::capture::setup::folder_refused_copy(&dir, &home, e.kind())));
    }
    let name = dir
        .file_name()
        .map_or_else(|| FOLDER_NAME.to_string(), |n| n.to_string_lossy().into_owned());
    let path = dir.to_string_lossy().into_owned();
    match crate::sync::lifecycle::add_local_sync_folder(app.clone(), account_id.clone(), path, name.clone(), None).await {
        Ok(label) => {
            clear_pending(pool, &account_id).await?;
            tracing::info!(label = %label, "first folder added");
            Ok(FirstFolderResult::Added { label, name })
        }
        Err(AppError::NotReady(NotReadyKind::StorageLimitReached | NotReadyKind::InsufficientCredits)) => {
            clear_pending(pool, &account_id).await?;
            Ok(FirstFolderResult::StorageFull)
        }
        Err(e @ AppError::Validation(_)) => {
            clear_pending(pool, &account_id).await?;
            Err(e)
        }
        Err(e) => {
            // The drive's row may be written before its first sync failed;
            // the next try finds it and stops (a drive exists by then).
            tracing::warn!(error = %e, "first folder could not be added yet");
            Ok(FirstFolderResult::Later)
        }
    }
}

/// One create at a time: the main window asks on start and again after the
/// password, and two answers must not make two drives.
static CREATE_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn proposes_hippius_drive_in_the_home_folder() {
        let home = Path::new("/home/alex");
        assert_eq!(proposed_dir(home, |_| FolderState::Missing), Some(home.join("Hippius Drive")));
    }

    #[test]
    fn uses_an_empty_hippius_drive_folder_as_it_is() {
        let home = Path::new("/Users/alex");
        assert_eq!(proposed_dir(home, |_| FolderState::Empty), Some(home.join("Hippius Drive")));
    }

    #[test]
    fn never_takes_over_a_folder_in_use_and_offers_the_next_name() {
        let home = Path::new("/Users/alex");
        let taken = [home.join("Hippius Drive"), home.join("Hippius Drive 2")];
        let state = |d: &Path| {
            if taken.iter().any(|t| t == d) {
                FolderState::InUse
            } else {
                FolderState::Missing
            }
        };
        assert_eq!(proposed_dir(home, state), Some(home.join("Hippius Drive 3")));
    }

    #[test]
    fn offers_nothing_when_every_name_is_in_use() {
        assert_eq!(proposed_dir(Path::new("/Users/alex"), |_| FolderState::InUse), None);
    }

    #[test]
    fn names_count_from_two() {
        assert_eq!(numbered_name(1), "Hippius Drive");
        assert_eq!(numbered_name(2), "Hippius Drive 2");
    }

    #[test]
    fn reads_a_folder_from_the_disk() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let dir = tmp.path().join("Hippius Drive");
        assert_eq!(folder_state(&dir), FolderState::Missing);
        std::fs::create_dir(&dir).expect("mkdir");
        assert_eq!(folder_state(&dir), FolderState::Empty);
        // What Finder and Explorer leave behind does not make it someone's.
        std::fs::write(dir.join(".DS_Store"), b"x").expect("write");
        std::fs::write(dir.join("desktop.ini"), b"x").expect("write");
        assert_eq!(folder_state(&dir), FolderState::Empty);
        std::fs::write(dir.join("taxes.pdf"), b"x").expect("write");
        assert_eq!(folder_state(&dir), FolderState::InUse);
        // A file of that name is never a folder to use.
        let file = tmp.path().join("Hippius Drive 2");
        std::fs::write(&file, b"x").expect("write");
        assert_eq!(folder_state(&file), FolderState::InUse);
    }

    #[test]
    fn a_broad_pick_gets_the_folder_made_inside_it() {
        let home = Path::new("/Users/alex");
        let documents = home.join("Documents");
        assert_eq!(folder_for_pick(home, home, &documents), home.join("Hippius Drive"));
        assert_eq!(folder_for_pick(&documents, home, &documents), documents.join("Hippius Drive"));
        assert_eq!(
            folder_for_pick(&home.join("Desktop"), home, &documents),
            home.join("Desktop").join("Hippius Drive")
        );
        assert_eq!(folder_for_pick(Path::new("/"), home, &documents), Path::new("/").join("Hippius Drive"));
        // Any other folder is used as it is, like Sync a folder.
        let work = home.join("Work");
        assert_eq!(folder_for_pick(&work, home, &documents), work);
    }

    #[test]
    fn says_where_the_folder_is_the_way_each_system_does() {
        let home = Path::new("/Users/alex");
        assert_eq!(display_path(&home.join("Hippius Drive"), home, false), "~/Hippius Drive");
        assert_eq!(
            display_path(Path::new("/Volumes/Disk/Hippius Drive"), home, false),
            "/Volumes/Disk/Hippius Drive"
        );
        // Windows shows the whole path, as Explorer does (built with `join`
        // so the separator is the one this test runs with).
        let whole = home.join("Hippius Drive");
        assert_eq!(display_path(&whole, home, true), whole.to_string_lossy());
    }

    // Existing accounts see nothing new; neither does one whose drives
    // online could not be listed.
    #[test]
    fn offers_the_folder_only_to_an_account_with_no_drive_anywhere() {
        assert!(offer_wanted(0, Some(0)));
        assert!(!offer_wanted(1, Some(0)));
        assert!(!offer_wanted(0, Some(2)));
        assert!(!offer_wanted(0, None));
    }

    #[test]
    fn refuses_hippius_own_folder_and_a_relative_path() {
        let tmp = tempfile::tempdir().expect("tempdir");
        let home = tmp.path();
        assert!(matches!(
            check_choice(&home.join(".hippius").join("x"), home),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(check_choice(Path::new("Hippius Drive"), home), Err(AppError::Validation(_))));
        let file = home.join("notes.txt");
        std::fs::write(&file, b"x").expect("write");
        assert!(matches!(check_choice(&file, home), Err(AppError::Validation(_))));
        assert!(check_choice(&home.join("Hippius Drive"), home).is_ok());
    }

    #[test]
    fn the_result_reads_as_the_main_window_expects() {
        let added = serde_json::to_value(FirstFolderResult::Added {
            label: "Hippius Drive".into(),
            name: "Hippius Drive".into(),
        })
        .unwrap();
        assert_eq!(
            added,
            serde_json::json!({ "kind": "added", "label": "Hippius Drive", "name": "Hippius Drive" })
        );
        assert_eq!(
            serde_json::to_value(FirstFolderResult::NeedsPassword).unwrap(),
            serde_json::json!({ "kind": "needsPassword" })
        );
        let offer = serde_json::to_value(offer_for(Path::new("/Users/alex/Hippius Drive"), Path::new("/Users/alex"))).unwrap();
        assert_eq!(offer["name"], "Hippius Drive");
        assert_eq!(offer["path"], "/Users/alex/Hippius Drive");
    }
}
