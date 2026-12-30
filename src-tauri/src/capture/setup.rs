//! Captures get a drive of their own.
//!
//! The first screenshot or recording asks where it goes: `hippius-captures`
//! in Documents unless the user picks another place. A folder they pick is
//! used as it is ([`folder_for_choice`]), except one too broad to upload
//! whole (the home folder, a disk's root, Documents, Desktop and the like),
//! which gets `hippius-captures` made inside it. The dialog shows the folder
//! that will be used before the user confirms.
//!
//! A free folder becomes a new drive, always labelled `Hippius Captures`
//! (`naming::CAPTURES_DIR_NAME`) whatever the folder is called, since the
//! web console and the browser extension find the captures drive by that
//! label. A folder inside one of the user's own drives (their main drive,
//! say) is used where it is: captures are filed in that drive, in that
//! folder ([`Place::InDrive`]), and no new drive is made. Picking the root of
//! an own drive that is not a captures drive files them in a
//! `hippius-captures` folder of it, never loose at its root.
//!
//! While nobody has answered, the capture waits in Hippius's own folder
//! (`~/.hippius/capture-waiting/<account>`) and the main window shows the
//! question ([`ask_for_location`]). Once the drive exists, the capture on the
//! card is sent the way Retry sends it (link and all) and every other one
//! waiting is moved into the drive, which uploads it.
//!
//! When the drive cannot be added (the plan has no room, the encryption
//! password was never chosen, the server cannot be reached) the chosen
//! folder is remembered (`capture_drive_pending_v1`), captures are kept in it
//! on this computer, and every later capture or Retry tries again. Nothing is
//! ever lost or thrown away on the way.
//!
//! The drive is added through `add_local_sync_folder`, the same path the
//! Drive page's Sync a Folder button runs.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{Emitter, Manager};
use tokio::sync::Mutex;

use super::destination::{self, CaptureDestination, DriveHere};
use super::naming::{CAPTURES_DIR_NAME, CAPTURES_FOLDER_NAME};
use super::preview::FailureReason;
use crate::app_state::AppState;
use crate::error::{AppError, NotReadyKind, Result};

/// Sent to the main window when a capture is waiting for the user to say
/// where captures go. The main window shows the question.
pub const SETUP_NEEDED_EVENT: &str = "capture_drive_setup_needed";

/// Sent when the captures drive was set up, moved, or its folder chosen:
/// the Captures page and Settings read the status again.
pub const DRIVE_CHANGED_EVENT: &str = "capture_drive_changed";

const PENDING_KEY_PREFIX: &str = "capture_drive_pending_v1:";

/// Why the captures drive could not be added yet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SetupBlocked {
    /// The plan has no room for a new drive's uploads.
    StorageFull,
    /// The account never chose its encryption password, which every drive
    /// needs before it can upload.
    NeedsEncryptionPassword,
    /// The server could not be reached.
    Offline,
    /// Anything else; Rust's log has the detail.
    Other,
}

impl SetupBlocked {
    /// The card's reason, which decides its buttons (Upgrade for a full plan).
    #[must_use]
    pub fn failure_reason(self) -> FailureReason {
        match self {
            Self::StorageFull => FailureReason::StorageFull,
            Self::Offline => FailureReason::Offline,
            Self::NeedsEncryptionPassword | Self::Other => FailureReason::Other,
        }
    }
}

/// A capture that cannot go to a drive yet, and where it is kept meanwhile.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Kept {
    /// The folder the capture is moved into.
    pub dir: PathBuf,
    /// What the card calls where the capture is.
    pub place: String,
    /// The card's sentence: where the capture is and what gets it uploaded.
    pub message: String,
    pub reason: FailureReason,
    /// Nobody has said where captures go: ask (the main window's dialog).
    pub ask: bool,
}

/// Where a capture goes.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Ensured {
    /// The captures drive is there: deliver as usual.
    Ready(CaptureDestination),
    /// Not yet: keep it on this computer as [`Kept`] says.
    Kept(Kept),
}

/// What [`ensure`] does, from what is stored for the account.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Step {
    /// The captures drive is set up.
    Deliver(CaptureDestination),
    /// A folder was chosen but its drive could not be added: try again.
    RetryAt(PathBuf),
    /// Nothing chosen yet: keep the capture waiting and ask.
    Ask,
}

/// The decision [`ensure`] acts on. A choice of the captures drive wins over
/// a pending folder (the pending row is cleared when the drive is made, but a
/// stale one must never send captures anywhere else).
#[must_use]
pub fn next_step(stored: Option<CaptureDestination>, pending: Option<PathBuf>) -> Step {
    match (stored, pending) {
        (Some(d), _) => Step::Deliver(d),
        (None, Some(dir)) => Step::RetryAt(dir),
        (None, None) => Step::Ask,
    }
}

/// One setup at a time: a capture landing, a Retry, and the user's answer
/// in the dialog all come here, and two of them must not make two drives.
static ENSURE_LOCK: Mutex<()> = Mutex::const_new(());

/// Where this capture goes, setting the drive up when a folder was chosen
/// before and could not be used then.
///
/// # Errors
///
/// A failure to read what is stored, or a chosen folder that cannot be used
/// any more (say it is now inside another drive). Every failure to ADD the
/// drive is an [`Ensured::Kept`], never an error.
pub async fn ensure(app: &tauri::AppHandle, account_id: &str) -> Result<Ensured> {
    let state = app.state::<AppState>();
    let pool = state.pool()?;
    let home = home_dir()?;
    let _one_at_a_time = ENSURE_LOCK.lock().await;
    let stored = destination::load(pool, account_id).await?;
    let pending = load_pending(pool, account_id).await?.map(|p| p.path);
    match next_step(stored, pending) {
        Step::Deliver(d) => Ok(Ensured::Ready(d)),
        Step::RetryAt(dir) => Ok(match add_drive(app, &state, account_id, &dir).await? {
            Added::Ready(d) => Ensured::Ready(d),
            Added::Blocked(why) => {
                save_pending(pool, account_id, &dir, why).await?;
                Ensured::Kept(kept_in_chosen(&dir, &home, why))
            }
        }),
        Step::Ask => Ok(Ensured::Kept(kept_waiting(waiting_dir(&home, account_id)))),
    }
}

/// What adding the drive came to.
enum Added {
    Ready(CaptureDestination),
    Blocked(SetupBlocked),
}

/// Make `dir` where this account's captures go: inside an own drive (its
/// root included, a drive whose first setup was cut short) captures are
/// filed in that drive at that folder, else the folder is made and added
/// like Sync a Folder adds one.
async fn add_drive(app: &tauri::AppHandle, state: &AppState, account_id: &str, dir: &Path) -> Result<Added> {
    let pool = state.pool()?;
    let home = home_dir()?;
    let drives = destination::drives_here(pool, account_id).await?;
    // Captures were kept only in a folder whose drive could not be added
    // before: on a first choice there is nothing kept to declare or count,
    // and the app's recordings already in that folder (an old captures
    // folder, copies from another drive) are not this setup's to count.
    let was_pending = load_pending(pool, account_id).await?.is_some_and(|p| p.path == dir);
    if let Place::InDrive { label, folder } = check_location(dir, &home, &drives)? {
        let root = drives
            .iter()
            .find(|d| d.label == label)
            .map_or_else(|| dir.to_path_buf(), |d| d.path.clone());
        let chosen = CaptureDestination {
            folder: folder.clone(),
            ..CaptureDestination::own(&label, &drive_name(&root, &label))
        };
        destination::save(pool, account_id, &chosen).await?;
        // The drive exists and may have synced them already; a declaration
        // still marks their later uploads. Measured from the drive's own
        // root, not `dir`, which may reach it through a symlink and would
        // then not strip against it (`deliver::declare_placed`).
        let kept = if was_pending {
            measure_kept(&root.join(&folder)).await
        } else {
            Vec::new()
        };
        let names: Vec<String> = kept.iter().filter_map(|(file, _)| file_name_of(file)).collect();
        declare_kept(account_id, &root, &label, kept).await;
        note_kept(state, account_id, &chosen, &names).await;
        clear_pending(pool, account_id).await?;
        // Made now, so the folder is there to open before the first capture
        // lands in it. Delivery makes it too, so a failure here costs nothing.
        if !folder.is_empty()
            && let Err(e) = tokio::fs::create_dir_all(dir).await
        {
            tracing::warn!(error = %e, "captures folder inside a drive not made yet; delivery makes it");
        }
        tracing::info!(label = %label, in_folder = !folder.is_empty(), "captures go to an existing drive");
        return Ok(Added::Ready(chosen));
    }
    if let Err(e) = tokio::fs::create_dir_all(dir).await {
        tracing::warn!(error = %e, "captures drive: its folder could not be made");
        return Err(AppError::Validation(folder_refused_copy(dir, &home, e.kind())));
    }
    // A drive cannot upload without the account's encryption password, and
    // only the user can choose that. Their captures wait in the folder.
    match crate::sync::config::get_hcfs_config_internal(pool, account_id).await {
        Ok(config) if config.has_password => {}
        Ok(_) => return Ok(Added::Blocked(SetupBlocked::NeedsEncryptionPassword)),
        Err(e) => {
            tracing::warn!(error = %e, "captures drive: sync settings unreadable");
            return Ok(Added::Blocked(SetupBlocked::Other));
        }
    }
    let path = dir.to_string_lossy().into_owned();
    // The label is the captures drive's whatever the folder is called: the
    // web console and the extension find the captures drive by it.
    let base = CAPTURES_DIR_NAME.to_string();
    // The recordings kept in a pending folder are declared inside the add,
    // before the new drive is registered and can sync
    // ([`declare_kept_in_starting_drive`], while the pending row still
    // names this folder).
    match crate::sync::lifecycle::add_local_sync_folder(app.clone(), account_id.to_string(), path, base, None).await {
        Ok(label) => {
            let chosen = CaptureDestination::own(&label, &drive_name(dir, &label));
            destination::save(pool, account_id, &chosen).await?;
            if was_pending {
                let names = kept_names(dir).await;
                note_kept(state, account_id, &chosen, &names).await;
            }
            clear_pending(pool, account_id).await?;
            tracing::info!(label = %label, "captures drive added");
            Ok(Added::Ready(chosen))
        }
        // The folder itself cannot be a drive (it overlaps one, say): the
        // user is told and chooses again.
        Err(e @ AppError::Validation(_)) => Err(e),
        Err(e) => {
            // The drive's row may be written before its first sync failed;
            // the next try finds it at this folder and takes it.
            tracing::warn!(error = %e, "captures drive could not be added yet");
            Ok(Added::Blocked(blocked_by(&e)))
        }
    }
}

/// The recordings this app kept in `dir` while its drive could not be added
/// (`kept_in_chosen`, and the waiting captures `capture_drive_create` moved
/// in), with what each declares. Known by the name the app gave them
/// (`naming::is_app_recording_name`), so a video of the user's own in the
/// folder is never declared: it would count against the plan's recordings
/// and the server would then refuse it. A recording the user renamed is
/// missed, and uploads uncounted. One whose keep was still moving it in
/// when this ran is declared by that keep ([`declare_kept_since_added`]).
async fn measure_kept(dir: &Path) -> Vec<(PathBuf, hcfs_shared::network::Capture)> {
    let dir = dir.to_path_buf();
    tokio::task::spawn_blocking(move || app_recordings_in(&dir)).await.unwrap_or_else(|e| {
        tracing::warn!(error = %e, "captures kept in the chosen folder not measured: task failed");
        Vec::new()
    })
}

/// [`measure_kept`]'s walk: the files directly in `dir` named like the
/// app's recordings. Blocking.
fn app_recordings_in(dir: &Path) -> Vec<(PathBuf, hcfs_shared::network::Capture)> {
    app_recording_files_in(dir)
        .into_iter()
        .filter_map(|path| super::recording_length::capture_for(&path).map(|capture| (path, capture)))
        .collect()
}

/// The files directly in `dir` named like the app's recordings, unread.
/// Blocking.
fn app_recording_files_in(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| entry.file_name().to_str().is_some_and(super::naming::is_app_recording_name))
        .map(|entry| entry.path())
        .filter(|path| path.is_file())
        .collect()
}

/// The names of the recordings kept in `dir` ([`app_recording_files_in`]).
async fn kept_names(dir: &Path) -> Vec<String> {
    let dir = dir.to_path_buf();
    tokio::task::spawn_blocking(move || app_recording_files_in(&dir).iter().filter_map(|f| file_name_of(f)).collect())
        .await
        .unwrap_or_default()
}

fn file_name_of(file: &Path) -> Option<String> {
    file.file_name().and_then(|n| n.to_str()).map(str::to_string)
}

/// The kept recordings `names`, now in the captures drive `destination`,
/// count toward a free plan's recordings from now on, before the server
/// lists them, as the waiting ones `capture_drive_create` moves in do. The
/// gate counted them while their folder was pending
/// (`recording_allowance::waiting_here`); without this they would count for
/// nothing until their upload is listed, and the waiting recordings moved
/// in right after would be given their room.
async fn note_kept(state: &AppState, account_id: &str, destination: &CaptureDestination, names: &[String]) {
    for name in names {
        super::recording_allowance::note_delivered(state, account_id, destination, name).await;
    }
}

/// Declare `kept` (from [`measure_kept`]) on the drive `label` rooted at
/// `root`, a drive that already existed when the pending folder was found
/// inside it, so the server counts them (thenervelab/hcfs#1133). That drive
/// may have synced them already; a declaration still marks their later
/// uploads. A failure is logged.
///
/// Every kept recording is declared, past the plan's room too: the server
/// then refuses the ones over its limit, and their sync rows say why and
/// offer Upgrade, where before they uploaded uncounted.
async fn declare_kept(account_id: &str, root: &Path, label: &str, kept: Vec<(PathBuf, hcfs_shared::network::Capture)>) {
    if kept.is_empty() {
        return;
    }
    let config_dir = match crate::sync::mnemonic::config_dir_for_folder(account_id, label) {
        Ok(dir) => dir,
        Err(e) => {
            tracing::warn!(error = %e, "captures kept in the chosen folder not declared: config folder unread");
            return;
        }
    };
    let root = root.to_path_buf();
    let count = kept.len();
    let declared = tokio::task::spawn_blocking(move || {
        for (file, capture) in kept {
            super::deliver::declare_placed(&root, &config_dir, &file, capture);
        }
    })
    .await;
    match declared {
        // `declare_placed` logs each write that failed.
        Ok(()) => tracing::info!(recordings = count, "captures kept in the chosen folder declared"),
        Err(e) => tracing::warn!(error = %e, "captures kept in the chosen folder not declared: task failed"),
    }
}

/// A drive of this account is starting, at `root` with its config folder
/// `config_dir`, before it is registered and can sync
/// (`sync::drive::lifecycle::initialize_sync_inner`): when the chosen
/// captures folder whose drive could not be added is in it, the recordings
/// kept there are declared now, before the drive's first cycle can upload
/// them (thenervelab/hcfs#1133).
///
/// Every way such a drive starts comes through here: the captures drive
/// [`add_drive`] makes of the folder, a drive the user adds over it later
/// with Sync a Folder (the captures setup only runs again at the next
/// capture or Retry, after that drive's first cycle), and a drive whose
/// first start failed after its row was written, which the next launch
/// starts again. A declaration is kept for its file whether or not the start
/// then succeeds, and declaring a path again replaces it, so a later start
/// only repeats the writes. Only while the folder is pending: once the
/// captures drive is set up, delivery declares each capture as it lands.
/// A failure is logged; the drive still starts.
pub async fn declare_kept_in_starting_drive(pool: &sqlx::SqlitePool, account_id: &str, root: &Path, config_dir: &Path) {
    let pending = match load_pending(pool, account_id).await {
        Ok(Some(pending)) => pending,
        Ok(None) => return,
        Err(e) => {
            tracing::warn!(error = %e, "captures folder pending unread; recordings kept there not declared");
            return;
        }
    };
    let (root, config_dir) = (root.to_path_buf(), config_dir.to_path_buf());
    let declared = tokio::task::spawn_blocking(move || {
        let Some(dir) = folder_in_drive(&root, &pending.path) else {
            return 0;
        };
        let kept = app_recordings_in(&dir);
        let count = kept.len();
        for (file, capture) in kept {
            super::deliver::declare_placed(&root, &config_dir, &file, capture);
        }
        count
    })
    .await;
    match declared {
        Ok(0) => {}
        // `declare_placed` logs each write that failed.
        Ok(count) => tracing::info!(recordings = count, "captures kept in the chosen folder declared as its drive starts"),
        Err(e) => tracing::warn!(error = %e, "captures kept in the chosen folder not declared: task failed"),
    }
}

/// `dir` as a path under the drive root `root`, when it is in that drive
/// (its root included): as it is when it is spelt under `root`, else
/// rebuilt under `root` when either reaches the other through a symlink, so
/// its files strip against `root` (`deliver::declare_placed`). `None`
/// outside the drive, or when either cannot be resolved. Blocking.
fn folder_in_drive(root: &Path, dir: &Path) -> Option<PathBuf> {
    if dir.starts_with(root) {
        return Some(dir.to_path_buf());
    }
    let (real_root, real_dir) = (std::fs::canonicalize(root).ok()?, std::fs::canonicalize(dir).ok()?);
    real_dir.strip_prefix(&real_root).ok().map(|rest| root.join(rest))
}

/// A capture `commands::keep_here` just kept at `kept`, in the chosen folder
/// `ensure` said to keep it in. When that folder's drive was added while the
/// keep was moving it (another capture or the user's answer took
/// [`ENSURE_LOCK`] after `ensure` let it go), the add measured the folder
/// without it, and it is now in a drive that uploads it: declared here,
/// under the lock, so it waits for that add to finish. Still pending, it is
/// left for the add to find.
pub async fn declare_kept_since_added(app: &tauri::AppHandle, account_id: &str, kept: &Path) {
    if !kept
        .file_name()
        .and_then(|n| n.to_str())
        .is_some_and(super::naming::is_app_recording_name)
    {
        return;
    }
    let state = app.state::<AppState>();
    let Ok(pool) = state.pool() else { return };
    let _one_at_a_time = ENSURE_LOCK.lock().await;
    let Ok(Some(destination)) = destination::load(pool, account_id).await else {
        return;
    };
    if destination.owner_ss58.is_some() {
        return;
    }
    let Ok(Some(root)) = destination::own_local_path(pool, account_id, &destination.label).await else {
        return;
    };
    let Ok(config_dir) = crate::sync::mnemonic::config_dir_for_folder(account_id, &destination.label) else {
        return;
    };
    let Some(name) = file_name_of(kept) else { return };
    let file = kept.to_path_buf();
    let declared = tokio::task::spawn_blocking(move || {
        let Some(dir) = file.parent().and_then(|dir| folder_in_drive(&root, dir)) else {
            return false;
        };
        let file = dir.join(file.file_name().unwrap_or_default());
        let Some(capture) = super::recording_length::capture_for(&file) else {
            return false;
        };
        super::deliver::declare_placed(&root, &config_dir, &file, capture);
        true
    })
    .await
    .unwrap_or(false);
    if declared {
        tracing::info!("a capture kept while its drive was added is declared");
        super::recording_allowance::note_delivered(&state, account_id, &destination, &name).await;
    }
}

/// What stopped a drive being added, for the card's next step.
#[must_use]
pub fn blocked_by(e: &AppError) -> SetupBlocked {
    match e {
        AppError::NotReady(NotReadyKind::StorageLimitReached | NotReadyKind::InsufficientCredits) => SetupBlocked::StorageFull,
        other => match super::deliver::failure_reason(other) {
            FailureReason::Offline => SetupBlocked::Offline,
            _ => SetupBlocked::Other,
        },
    }
}

fn home_dir() -> Result<PathBuf> {
    dirs::home_dir().ok_or_else(|| AppError::Other("No home folder to keep captures in.".into()))
}

/// The system's Documents folder, `~/Documents` when it names none.
fn documents_dir(home: &Path) -> PathBuf {
    dirs::document_dir().unwrap_or_else(|| home.join("Documents"))
}

/// The drive's name as Drive lists it (its folder's name).
fn drive_name(dir: &Path, label: &str) -> String {
    crate::sync::drive_status::derive_folder_name(&dir.to_string_lossy(), label)
}

/// Hippius's own folder for captures nobody has placed yet, per account so a
/// second account on this computer never uploads the first one's.
#[must_use]
pub fn waiting_dir(home: &Path, account_id: &str) -> PathBuf {
    home.join(".hippius")
        .join("capture-waiting")
        .join(crate::auth::account_key::account_key(account_id))
}

/// Where the captures drive goes unless the user picks another place:
/// `hippius-captures` in `documents` (the system's Documents folder, wherever
/// it really is, e.g. moved by Windows), or in the home folder when
/// Documents is itself inside one of their drives (the suggestion is always
/// a drive of its own).
#[must_use]
pub fn suggested_dir(home: &Path, documents: &Path, drives: &[DriveHere]) -> PathBuf {
    let own_drive = |dir: &Path| match check_location(dir, home, drives) {
        Ok(Place::NewDrive) => true,
        // An own drive already synced exactly there (a setup cut short).
        Ok(Place::InDrive { folder, .. }) => folder.is_empty(),
        Err(_) => false,
    };
    let documents = documents.join(CAPTURES_FOLDER_NAME);
    if own_drive(&documents) {
        return documents;
    }
    let in_home = home.join(CAPTURES_FOLDER_NAME);
    if own_drive(&in_home) {
        return in_home;
    }
    documents
}

/// The home folder's own folders, each too broad to upload whole as the
/// captures folder (macOS, Windows and Linux names).
const STANDARD_FOLDERS: [&str; 9] = [
    "Documents",
    "Desktop",
    "Downloads",
    "Pictures",
    "Movies",
    "Music",
    "Videos",
    "Public",
    "Library",
];

/// Whether `dir` is a folder that must never become the captures folder (or
/// setup's Hippius Drive folder, `sync::first_folder`) whole: the home
/// folder, a disk's root, the system's Documents folder or one of the home
/// folder's standard folders.
pub(crate) fn too_broad(dir: &Path, home: &Path, documents: &Path) -> bool {
    dir == home
        || dir == documents
        || dir.parent().is_none()
        || (dir.parent() == Some(home)
            && dir
                .file_name()
                .is_some_and(|n| STANDARD_FOLDERS.iter().any(|s| n.to_string_lossy().eq_ignore_ascii_case(s))))
}

/// Whether the own drive `d` is a captures drive: labelled like one, kept
/// captures before (`known`), or a folder named like one.
fn is_captures_drive(d: &DriveHere, known: &[String]) -> bool {
    super::recording_allowance::is_default_captures_label(&d.label)
        || known.iter().any(|k| k == &d.label)
        || d.path.file_name().is_some_and(|n| n == CAPTURES_DIR_NAME || n == CAPTURES_FOLDER_NAME)
}

/// The folder captures go to when the user picks `picked`: the folder
/// itself, or `hippius-captures` inside it when it is too broad to upload
/// whole ([`too_broad`]) or is the root of one of their own drives that is
/// not a captures drive (captures are filed in a folder of it, never loose
/// at its root). `known` are the labels this account kept captures in
/// (`destination::own_capture_labels`). Applying it to its own answer gives
/// the same folder, which is what lets the dialog send back the path it
/// showed.
///
/// # Errors
///
/// [`AppError::Validation`] for a path that is not absolute.
pub fn folder_for_choice(picked: &Path, home: &Path, documents: &Path, drives: &[DriveHere], known: &[String]) -> Result<PathBuf> {
    if !picked.is_absolute() {
        return Err(AppError::Validation("Choose a folder on this computer.".into()));
    }
    let own_drive_root = drives.iter().find(|d| !d.member && d.path == picked);
    let inside = match own_drive_root {
        Some(d) => !is_captures_drive(d, known),
        None => too_broad(picked, home, documents),
    };
    Ok(if inside {
        picked.join(CAPTURES_FOLDER_NAME)
    } else {
        picked.to_path_buf()
    })
}

/// Where captures go for a folder ([`check_location`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Place {
    /// A folder outside every drive: a new captures drive is made of it.
    NewDrive,
    /// A folder in one of the account's own drives: captures are filed in
    /// that drive at `folder` (a path from its root; empty for the root
    /// itself, a drive already synced exactly there).
    InDrive { label: String, folder: String },
}

/// Where captures go if they are kept in `dir`.
///
/// # Errors
///
/// [`AppError::Validation`], with the sentence the dialog shows, for a
/// folder in a drive shared with this account, a folder holding a drive (two
/// drives never share files), Hippius's own folder, or a folder inside a
/// drive whose name the drive cannot hold.
pub fn check_location(dir: &Path, home: &Path, drives: &[DriveHere]) -> Result<Place> {
    // Compared where they really are: `a/../.hippius` or a link into a
    // shared drive must not pass as somewhere else.
    let dir = &resolved(dir);
    let home = &resolved(home);
    let drives: Vec<DriveHere> = drives
        .iter()
        .map(|d| DriveHere {
            path: if d.path.as_os_str().is_empty() {
                d.path.clone()
            } else {
                resolved(&d.path)
            },
            ..d.clone()
        })
        .collect();
    let drives = drives.as_slice();
    if dir.starts_with(home.join(".hippius")) {
        return Err(AppError::Validation(
            "That folder is where Hippius keeps its own files. Choose another place.".into(),
        ));
    }
    // The drive `dir` is in (drives never nest, so there is at most one).
    let drives = drives.iter().filter(|d| !d.path.as_os_str().is_empty());
    if let Some(d) = drives.clone().find(|d| dir.starts_with(&d.path)) {
        if d.member {
            return Err(AppError::Validation(format!(
                "That folder is in a drive shared with you, “{}”. Choose another place.",
                drive_name(&d.path, &d.label)
            )));
        }
        let rel = dir
            .strip_prefix(&d.path)
            .map(|rest| {
                rest.components()
                    .map(|c| c.as_os_str().to_string_lossy().into_owned())
                    .collect::<Vec<_>>()
                    .join("/")
            })
            .unwrap_or_default();
        return Ok(Place::InDrive {
            label: d.label.clone(),
            folder: destination::normalize_folder(&rel)?,
        });
    }
    if let Some(d) = drives.clone().find(|d| d.path.starts_with(dir)) {
        return Err(AppError::Validation(format!(
            "That folder holds your drive “{}”. Choose another place.",
            drive_name(&d.path, &d.label)
        )));
    }
    Ok(Place::NewDrive)
}

/// Where `path` really is: `.` and `..` taken out, and the deepest part of
/// it that exists resolved through any links (the rest, a folder not made
/// yet, is kept as written). A relative path is returned as it is.
pub fn resolved(path: &Path) -> PathBuf {
    use std::path::Component;
    let mut lexical = PathBuf::new();
    for c in path.components() {
        match c {
            Component::CurDir => {}
            Component::ParentDir => {
                lexical.pop();
            }
            other => lexical.push(other.as_os_str()),
        }
    }
    if !lexical.is_absolute() {
        return lexical;
    }
    let mut existing = lexical.as_path();
    let mut rest = Vec::new();
    loop {
        if let Ok(real) = std::fs::canonicalize(existing) {
            let mut out = real;
            out.extend(rest.iter().rev());
            return out;
        }
        match (existing.parent(), existing.file_name()) {
            (Some(parent), Some(name)) => {
                rest.push(name.to_os_string());
                existing = parent;
            }
            _ => return lexical,
        }
    }
}

/// macOS asks before an app may use Documents, Desktop or Downloads. The
/// dialog says so first, so the system's question is expected.
#[must_use]
pub fn permission_note(dir: &Path, home: &Path, macos: bool) -> Option<String> {
    if !macos {
        return None;
    }
    let name = protected_folder(dir, home)?;
    Some(format!(
        "macOS will ask to let Hippius use your {name} folder. Choose Allow so your captures can be saved there."
    ))
}

/// The macOS-protected folder in the home folder that `dir` is inside.
fn protected_folder(dir: &Path, home: &Path) -> Option<&'static str> {
    ["Documents", "Desktop", "Downloads"]
        .into_iter()
        .find(|name| dir.starts_with(home.join(name)))
}

/// What the dialog says when the folder could not be made.
#[must_use]
pub fn folder_refused_copy(dir: &Path, home: &Path, kind: std::io::ErrorKind) -> String {
    match (kind, protected_folder(dir, home)) {
        (std::io::ErrorKind::PermissionDenied, Some(name)) if cfg!(target_os = "macos") => format!(
            "Hippius isn't allowed to use your {name} folder. Allow it in System Settings › Privacy & Security › Files and Folders, or choose another place."
        ),
        (std::io::ErrorKind::PermissionDenied, _) => "Hippius Drive isn't allowed to make a folder there. Choose another place.".into(),
        _ => "Hippius Drive couldn't make a folder there. Choose another place.".into(),
    }
}

/// How a folder is named to the user: its path from the home folder, as
/// `Documents › Hippius Captures`, or the whole path outside it.
#[must_use]
pub fn place_name(dir: &Path, home: &Path) -> String {
    match dir.strip_prefix(home) {
        Ok(rest) if rest.components().next().is_some() => rest
            .components()
            .map(|c| c.as_os_str().to_string_lossy().into_owned())
            .collect::<Vec<_>>()
            .join(" › "),
        _ => dir.to_string_lossy().into_owned(),
    }
}

/// A capture waiting for the user to say where captures go.
#[must_use]
pub fn kept_waiting(dir: PathBuf) -> Kept {
    Kept {
        dir,
        place: String::new(),
        message: WAITING_COPY.into(),
        reason: FailureReason::NeedsFolder,
        ask: true,
    }
}

/// The card's sentence while nobody has said where captures go.
pub const WAITING_COPY: &str = "Kept on this computer. It uploads once you choose a folder.";

/// A capture kept in the chosen folder while its drive cannot be added.
#[must_use]
pub fn kept_in_chosen(dir: &Path, home: &Path, why: SetupBlocked) -> Kept {
    let place = place_name(dir, home);
    Kept {
        dir: dir.to_path_buf(),
        message: local_only_copy(&place, why),
        place,
        reason: why.failure_reason(),
        ask: false,
    }
}

/// The card's sentence for a capture kept in the chosen folder, saying where
/// it is and what gets it uploaded.
#[must_use]
pub fn local_only_copy(place: &str, why: SetupBlocked) -> String {
    format!("Saved on this computer in {place}. {}", next_step_copy(why))
}

fn next_step_copy(why: SetupBlocked) -> &'static str {
    match why {
        SetupBlocked::StorageFull => "Upgrade your plan to upload it and get a link.",
        SetupBlocked::NeedsEncryptionPassword => "Open Drive in Hippius to set your encryption password, then Retry.",
        SetupBlocked::Offline => "Retry when you're back online to upload it.",
        SetupBlocked::Other => "Retry in a moment to upload it.",
    }
}

/// Show the main window on the question of where captures go.
pub fn ask_for_location(app: &tauri::AppHandle) {
    if let Some(main) = app.get_webview_window(super::commands::MAIN_WINDOW_LABEL) {
        let _ = main.unminimize();
        let _ = main.show();
        let _ = main.set_focus();
    }
    let _ = app.emit(SETUP_NEEDED_EVENT, ());
}

// ── The chosen folder whose drive is not there yet ──────────────────────────

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct Pending {
    path: PathBuf,
    why: SetupBlocked,
}

fn pending_key(account_id: &str) -> String {
    format!("{PENDING_KEY_PREFIX}{}", crate::auth::account_key::account_key(account_id))
}

async fn load_pending(pool: &sqlx::SqlitePool, account_id: &str) -> Result<Option<Pending>> {
    let raw = crate::utils::preferences::get_user_preference_internal(pool, &pending_key(account_id)).await?;
    Ok(raw.and_then(|v| serde_json::from_str::<Pending>(&v).ok()))
}

async fn save_pending(pool: &sqlx::SqlitePool, account_id: &str, dir: &Path, why: SetupBlocked) -> Result<()> {
    let value = serde_json::to_string(&Pending {
        path: dir.to_path_buf(),
        why,
    })
    .map_err(|e| AppError::Other(format!("Could not store the captures folder: {e}")))?;
    crate::utils::preferences::save_user_preference_internal(pool, &pending_key(account_id), &value).await
}

async fn clear_pending(pool: &sqlx::SqlitePool, account_id: &str) -> Result<()> {
    // An empty value reads as no pending folder (it does not parse).
    crate::utils::preferences::save_user_preference_internal(pool, &pending_key(account_id), "").await
}

// ── Moving waiting captures in ──────────────────────────────────────────────

/// Move every capture waiting in `from` into `to` (never over a file of the
/// same name), except `except`: the card's capture, which its own delivery
/// moves. Hidden files stay. Returns how many moved.
pub fn move_waiting(from: &Path, to: &Path, except: Option<&Path>) -> usize {
    move_waiting_within(from, to, except, None, None).moved.len()
}

/// What [`move_waiting_within`] did.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Moved {
    /// Where each capture that moved is now.
    pub moved: Vec<PathBuf>,
    /// Recordings the plan had no room for, left where they were.
    pub held: Vec<PathBuf>,
}

/// The synced drive a move lands in, for declaring its recordings: the
/// drive's root and its config directory (`deliver::declare_placed`).
#[derive(Debug, Clone, Copy)]
pub struct DeclareIn<'a> {
    pub root: &'a Path,
    pub config_dir: &'a Path,
}

/// [`move_waiting`], oldest first, moving at most `recordings` videos when
/// it is `Some`: a recording moved into a synced drive uploads, so on a
/// limited plan only as many go as it has room for, and the rest come back
/// in [`Moved::held`]. Screenshots always move.
///
/// With `declare`, each recording is declared right after its own move, its
/// length read before it, as `deliver::place` does: declaring the batch
/// after moving it all would leave each file in the drive, undeclared, for
/// the time the rest take to move and measure.
pub fn move_waiting_within(from: &Path, to: &Path, except: Option<&Path>, recordings: Option<usize>, declare: Option<DeclareIn<'_>>) -> Moved {
    let Ok(entries) = std::fs::read_dir(from) else {
        return Moved::default();
    };
    let mut waiting: Vec<(Option<std::time::SystemTime>, PathBuf)> = entries
        .flatten()
        .filter(|entry| !entry.file_name().to_string_lossy().starts_with('.'))
        .map(|entry| (entry.metadata().and_then(|m| m.modified()).ok(), entry.path()))
        .filter(|(_, path)| path.is_file() && except != Some(path.as_path()))
        .collect();
    waiting.sort();
    let mut room = recordings;
    let mut out = Moved::default();
    for (_, path) in waiting {
        let video = path
            .file_name()
            .is_some_and(|n| super::recording_allowance::is_video_name(&n.to_string_lossy()));
        if video && let Some(left) = room.as_mut() {
            if *left == 0 {
                out.held.push(path);
                continue;
            }
            *left -= 1;
        }
        let capture = declare.and_then(|_| super::recording_length::capture_for(&path));
        match super::deliver::keep_in_folder(to, &path) {
            Ok(now) => {
                if let (Some(into), Some(capture)) = (declare, capture) {
                    super::deliver::declare_placed(into.root, into.config_dir, &now, capture);
                }
                out.moved.push(now);
            }
            Err(e) => tracing::warn!(error = %e, "a waiting capture could not be moved into the captures drive; left where it was"),
        }
    }
    out
}

/// Where the captures drive `label` is on this computer and its config
/// directory, for declaring the recordings moved into it. `None`, logged,
/// when either cannot be found.
async fn declare_target(pool: &sqlx::SqlitePool, account_id: &str, label: &str) -> Option<(PathBuf, PathBuf)> {
    let root = super::destination::own_local_path(pool, account_id, label)
        .await
        .inspect_err(|e| tracing::warn!(error = %e, "captures drive folder unread; waiting recordings not declared"))
        .ok()
        .flatten();
    let config_dir = crate::sync::mnemonic::config_dir_for_folder(account_id, label)
        .inspect_err(|e| tracing::warn!(error = %e, "captures drive config folder unread; waiting recordings not declared"))
        .ok();
    root.zip(config_dir)
}

/// Waiting recordings the free plan has no room for: each goes into a
/// capture temp folder of its own with a failed marker, so it comes back as
/// its card, with Upgrade and Retry (whose delivery checks the limit again),
/// and is never lost nor uploaded past the limit. Returns how many.
fn hold_over_limit(held: &[PathBuf], account_id: &str, destination: &CaptureDestination) -> usize {
    use super::kept_failed::KeptFailed;
    let Ok(root) = super::screenshot::capture_tmp_root() else {
        return 0;
    };
    let account = crate::auth::account_key::account_key(account_id);
    let mut kept = 0;
    for file in held {
        let Some(name) = file.file_name() else { continue };
        let Ok(dir) = super::screenshot::fresh_capture_dir(&root) else {
            continue;
        };
        let to = dir.join(name);
        if let Err(e) = std::fs::rename(file, &to) {
            // Still in the waiting folder, where it is still counted.
            tracing::warn!(error = %e, "a recording over the free limit stays in the waiting folder");
            let _ = std::fs::remove_dir(&dir);
            continue;
        }
        let marker = KeptFailed::in_flight(&account, super::session::CaptureKind::Recording, destination.clone(), false, None).failed(
            Some(destination.clone()),
            super::recording_allowance::LIMIT_KEPT.into(),
            FailureReason::StorageFull,
        );
        super::kept_failed::write(&root, &to, &marker);
        kept += 1;
    }
    kept
}

/// How many recordings are waiting in `dir`: the videos directly in it.
#[must_use]
pub fn waiting_recordings_in(dir: &Path) -> usize {
    std::fs::read_dir(dir).map_or(0, |entries| {
        entries
            .flatten()
            .filter(|e| {
                let name = e.file_name().to_string_lossy().into_owned();
                !name.starts_with('.') && super::recording_allowance::is_video_name(&name) && e.path().is_file()
            })
            .count()
    })
}

/// The folders where this account's captures wait on this computer before
/// any drive takes them: Hippius's own waiting folder (no captures folder
/// chosen yet) and the chosen folder whose drive could not be added yet.
pub async fn waiting_dirs(pool: &sqlx::SqlitePool, account_id: &str) -> Result<Vec<PathBuf>> {
    let mut dirs = vec![waiting_dir(&home_dir()?, account_id)];
    if let Some(pending) = load_pending(pool, account_id).await? {
        dirs.push(pending.path);
    }
    Ok(dirs)
}

/// How many captures are waiting in `dir`.
#[must_use]
pub fn waiting_count(dir: &Path) -> usize {
    std::fs::read_dir(dir).map_or(0, |entries| {
        entries
            .flatten()
            .filter(|e| !e.file_name().to_string_lossy().starts_with('.') && e.path().is_file())
            .count()
    })
}

// ── What the Captures page, Settings and the dialog read ────────────────────

/// A folder the captures drive is, or would be, made of.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    pub path: String,
    /// `Documents › Hippius Captures`, or the whole path outside the home folder.
    pub place: String,
    /// What macOS will ask first, when it will.
    pub permission_note: Option<String>,
}

fn location(dir: &Path, home: &Path) -> Location {
    Location {
        path: dir.to_string_lossy().into_owned(),
        place: place_name(dir, home),
        permission_note: permission_note(dir, home, cfg!(target_os = "macos")),
    }
}

/// Where the account's captures drive stands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum CaptureDriveStatus {
    /// Captures go to this drive.
    #[serde(rename_all = "camelCase")]
    Ready {
        label: String,
        name: String,
        /// The folder in the drive captures go to, as a path from its root;
        /// empty for the root (a captures drive of its own).
        folder: String,
        /// Captures for it are uploaded to the server rather than synced from
        /// a folder here (not synced here, or paused): browsed from the server.
        remote: bool,
        /// Their folder here, when the drive is synced here.
        location: Option<Location>,
    },
    /// No folder chosen yet: the Captures page and Settings offer to set it
    /// up, and the first capture asks.
    #[serde(rename_all = "camelCase")]
    NeedsSetup {
        suggested: Location,
        /// Captures kept in Hippius's own folder until then.
        waiting: usize,
    },
    /// A folder was chosen but its drive could not be added yet.
    #[serde(rename_all = "camelCase")]
    Pending { location: Location, message: String },
}

pub(crate) async fn status_for(pool: &sqlx::SqlitePool, account_id: &str) -> Result<CaptureDriveStatus> {
    let home = home_dir()?;
    let drives = destination::drives_here(pool, account_id).await?;
    if let Some(d) = destination::load(pool, account_id).await? {
        let here = drives.iter().find(|h| h.label == d.label && !h.member);
        // Browsed where captures land: a drive whose sync runs here gets them
        // in its folder here; any other (paused, or not synced here) gets
        // them uploaded straight to the server (`deliver::place`), so its
        // folder here never has them and only the server's listing does.
        let remote = !destination::is_local(pool, account_id, &d.label).await;
        return Ok(CaptureDriveStatus::Ready {
            remote,
            location: here.map(|h| location(&destination::local_dir(&h.path, &d.folder), &home)),
            label: d.label,
            name: d.display_name,
            folder: d.folder,
        });
    }
    if let Some(p) = load_pending(pool, account_id).await? {
        let place = place_name(&p.path, &home);
        return Ok(CaptureDriveStatus::Pending {
            message: pending_copy(&place, p.why),
            location: location(&p.path, &home),
        });
    }
    let waiting = {
        let dir = waiting_dir(&home, account_id);
        tokio::task::spawn_blocking(move || waiting_count(&dir)).await.unwrap_or(0)
    };
    Ok(CaptureDriveStatus::NeedsSetup {
        suggested: location(&suggested_dir(&home, &documents_dir(&home), &drives), &home),
        waiting,
    })
}

/// What the Captures page says while the chosen folder has no drive yet.
#[must_use]
pub fn pending_copy(place: &str, why: SetupBlocked) -> String {
    format!(
        "Your captures are kept on this computer in {place} until Hippius can upload them. {}",
        next_step_copy(why)
    )
}

#[tauri::command]
pub async fn capture_drive_status(state: tauri::State<'_, AppState>) -> Result<CaptureDriveStatus> {
    let account_id = state.current_account_id()?;
    status_for(state.pool()?, &account_id).await
}

/// Where the captures drive goes if the user picks `folder` in the system's
/// folder picker, checked, so the dialog shows it (or why not) before Create.
#[tauri::command]
pub async fn capture_drive_location(state: tauri::State<'_, AppState>, folder: String) -> Result<Location> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    let home = home_dir()?;
    let drives = destination::drives_here(pool, &account_id).await?;
    let known = destination::own_capture_labels(pool, &account_id).await?;
    let dir = folder_for_choice(Path::new(&folder), &home, &documents_dir(&home), &drives, &known)?;
    check_location(&dir, &home, &drives)?;
    Ok(location(&dir, &home))
}

/// The user's answer: make the captures drive at `folder` (picked in the
/// system's picker; `None` = the suggested place), then send what was
/// waiting for it. Also how Settings moves it: the new folder becomes the
/// captures drive and the old one stays a drive with its captures in it.
///
/// # Errors
///
/// [`AppError::Validation`] with the dialog's sentence when the folder cannot
/// be used. A drive that cannot be added YET is not an error: the folder is
/// kept and the status says what is in the way.
#[tauri::command]
pub async fn capture_drive_create(state: tauri::State<'_, AppState>, app: tauri::AppHandle, folder: Option<String>) -> Result<CaptureDriveStatus> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    let home = home_dir()?;
    {
        let _one_at_a_time = ENSURE_LOCK.lock().await;
        let drives = destination::drives_here(pool, &account_id).await?;
        let dir = match folder {
            Some(f) => {
                let known = destination::own_capture_labels(pool, &account_id).await?;
                folder_for_choice(Path::new(&f), &home, &documents_dir(&home), &drives, &known)?
            }
            None => suggested_dir(&home, &documents_dir(&home), &drives),
        };
        let already = match destination::load(pool, &account_id).await? {
            Some(current) => drives
                .iter()
                .any(|d| d.label == current.label && !d.member && destination::local_dir(&d.path, &current.folder) == dir),
            None => false,
        };
        if !already {
            let ready = match add_drive(&app, &state, &account_id, &dir).await? {
                Added::Ready(d) => Some(d),
                Added::Blocked(why) => {
                    save_pending(pool, &account_id, &dir, why).await?;
                    None
                }
            };
            // The card's capture first, sent as Retry sends it (it waits for
            // this lock, so it sees the drive), then everything else waiting.
            let on_card = super::commands::redeliver_kept_card(&app);
            // Into a drive that uploads them, a free plan's waiting
            // recordings go only as far as its limit; the card's own takes
            // one place first.
            let mut room = match &ready {
                Some(_) => super::recording_allowance::room_for_waiting(&state, &account_id).await,
                None => None,
            };
            let card_is_recording = on_card
                .as_deref()
                .and_then(Path::file_name)
                .is_some_and(|n| super::recording_allowance::is_video_name(&n.to_string_lossy()));
            if card_is_recording && let Some(left) = room.as_mut() {
                *left = left.saturating_sub(1);
            }
            let waiting = waiting_dir(&home, &account_id);
            let target = dir.clone();
            // Into a drive that uploads them, each recording is declared as
            // it lands (the server counts only declared recordings). The
            // drive is already added, so a failure to find where it is must
            // not stop the move: the captures still go in, undeclared.
            let declare = match &ready {
                Some(d) => declare_target(pool, &account_id, &d.label).await,
                None => None,
            };
            let moved = tokio::task::spawn_blocking(move || {
                let into = declare.as_ref().map(|(root, config_dir)| DeclareIn { root, config_dir });
                move_waiting_within(&waiting, &target, on_card.as_deref(), room, into)
            })
            .await
            .unwrap_or_default();
            if !moved.moved.is_empty() {
                tracing::info!(moved = moved.moved.len(), "waiting captures moved into the captures drive");
            }
            if let Some(destination) = &ready {
                // They count from now on, before the server lists them.
                for file in &moved.moved {
                    if let Some(name) = file.file_name() {
                        super::recording_allowance::note_delivered(&state, &account_id, destination, &name.to_string_lossy()).await;
                    }
                }
                let held = moved.held.len();
                if held > 0 {
                    let kept = hold_over_limit(&moved.held, &account_id, destination);
                    tracing::info!(held, kept, "waiting recordings over the free limit kept on this computer");
                    super::commands::notify(
                        &app,
                        if held == 1 {
                            "A recording stays on this computer".into()
                        } else {
                            format!("{held} recordings stay on this computer")
                        },
                        super::recording_allowance::LIMIT_KEPT_NOTICE.into(),
                    );
                }
            }
        }
    }
    let _ = app.emit(DRIVE_CHANGED_EVENT, ());
    status_for(pool, &account_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn drive(label: &str, path: &str, member: bool) -> DriveHere {
        DriveHere {
            label: label.into(),
            path: PathBuf::from(path),
            member,
        }
    }

    const HOME: &str = "/Users/a";

    fn home() -> PathBuf {
        PathBuf::from(HOME)
    }

    /// The first capture asks; a chosen folder whose drive failed is tried
    /// again; once the drive exists captures go straight to it.
    #[test]
    fn a_capture_asks_only_while_nothing_was_chosen() {
        assert_eq!(next_step(None, None), Step::Ask);
        let dir = PathBuf::from("/Users/a/Documents/Hippius Captures");
        assert_eq!(next_step(None, Some(dir.clone())), Step::RetryAt(dir.clone()));
        let made = CaptureDestination::own("Hippius Captures", "Hippius Captures");
        assert_eq!(next_step(Some(made.clone()), Some(dir)), Step::Deliver(made.clone()));
        assert_eq!(next_step(Some(made.clone()), None), Step::Deliver(made));
    }

    #[test]
    fn the_suggested_place_is_hippius_captures_in_documents() {
        let docs = home().join("Documents");
        assert_eq!(suggested_dir(&home(), &docs, &[]), home().join("Documents/hippius-captures"));
        // Another drive elsewhere changes nothing.
        let work = [drive("Work", "/Users/a/Work", false)];
        assert_eq!(suggested_dir(&home(), &docs, &work), home().join("Documents/hippius-captures"));
        // Documents moved elsewhere by the system: there.
        let moved = PathBuf::from("/Users/a/OneDrive/Documents");
        assert_eq!(suggested_dir(&home(), &moved, &[]), moved.join("hippius-captures"));
    }

    /// Documents synced as a drive of its own: the suggestion is always a
    /// drive of its own, so it goes in the home folder.
    #[test]
    fn documents_inside_a_drive_moves_the_suggestion_to_the_home_folder() {
        let docs = [drive("Docs", "/Users/a/Documents", false)];
        assert_eq!(suggested_dir(&home(), &home().join("Documents"), &docs), home().join("hippius-captures"));
    }

    /// An absolute path on every platform (from a drive letter on Windows),
    /// since a picked folder must be absolute.
    fn abs(p: &str) -> PathBuf {
        PathBuf::from(if cfg!(windows) { format!("C:{p}") } else { p.to_string() })
    }

    fn abs_drive(label: &str, path: &str, member: bool) -> DriveHere {
        DriveHere {
            path: abs(path),
            ..drive(label, path, member)
        }
    }

    fn choice(picked: &str, drives: &[DriveHere], known: &[String]) -> PathBuf {
        folder_for_choice(&abs(picked), &abs(HOME), &abs("/Users/a/Documents"), drives, known).unwrap()
    }

    /// The folder the user picks is the one used, whatever it is called.
    #[test]
    fn a_picked_folder_is_used_as_it_is() {
        assert_eq!(choice("/Users/a/hipp.captures", &[], &[]), abs("/Users/a/hipp.captures"));
        assert_eq!(choice("/Users/a/Pictures/Screens", &[], &[]), abs("/Users/a/Pictures/Screens"));
        assert_eq!(choice("/Volumes/Ext/Shots", &[], &[]), abs("/Volumes/Ext/Shots"));
        // A captures folder from before, picked to go back to it.
        assert_eq!(
            choice("/Users/a/Documents/Hippius Captures", &[], &[]),
            abs("/Users/a/Documents/Hippius Captures")
        );
        assert!(matches!(
            folder_for_choice(Path::new("Pictures"), &abs(HOME), &abs("/Users/a/Documents"), &[], &[]),
            Err(AppError::Validation(_))
        ));
    }

    /// The home folder, a disk's root and the home folder's own folders are
    /// never uploaded whole: captures go in a folder made inside them.
    #[test]
    fn a_folder_too_broad_to_upload_gets_hippius_captures_inside_it() {
        for picked in [
            "/Users/a",
            "/Users/a/Documents",
            "/Users/a/Desktop",
            "/Users/a/Downloads",
            "/Users/a/Pictures",
            "/Users/a/Movies",
            "/Users/a/Music",
            "/Users/a/Videos",
            "/Users/a/Public",
            "/Users/a/Library",
            "/Users/a/documents",
            "/",
        ] {
            assert_eq!(choice(picked, &[], &[]), abs(picked).join("hippius-captures"), "{picked}");
        }
        // The system's Documents, wherever it really is.
        let moved = abs("/Users/a/OneDrive/Documents");
        assert_eq!(
            folder_for_choice(&moved, &abs(HOME), &moved, &[], &[]).unwrap(),
            moved.join("hippius-captures")
        );
    }

    /// The root of an own drive that is not a captures drive files captures
    /// in a folder of it, never loose at its root; a captures drive's root
    /// is used as it is.
    #[test]
    fn a_drive_root_gets_a_captures_folder_unless_it_is_a_captures_drive() {
        let drives = [
            abs_drive("Main", "/Users/a/Hippius", false),
            abs_drive("Hippius Captures", "/Users/a/Documents/Shots", false),
            abs_drive("Old", "/Users/a/Old", false),
            abs_drive("Team", "/Users/a/Team", true),
        ];
        assert_eq!(choice("/Users/a/Hippius", &drives, &[]), abs("/Users/a/Hippius/hippius-captures"));
        assert_eq!(choice("/Users/a/Documents/Shots", &drives, &[]), abs("/Users/a/Documents/Shots"));
        // A drive this account kept captures in before.
        assert_eq!(choice("/Users/a/Old", &drives, &["Old".into()]), abs("/Users/a/Old"));
        // A folder inside a drive is used as it is.
        assert_eq!(choice("/Users/a/Hippius/Screens", &drives, &[]), abs("/Users/a/Hippius/Screens"));
        // A drive shared with the account is left for the check to refuse.
        assert_eq!(choice("/Users/a/Team", &drives, &[]), abs("/Users/a/Team"));
    }

    /// The dialog sends back the folder it showed: resolving it again gives
    /// the same folder, never a folder inside it.
    #[test]
    fn resolving_a_resolved_folder_changes_nothing() {
        let drives = [abs_drive("Main", "/Users/a/Hippius", false)];
        for picked in [
            "/Users/a",
            "/Users/a/Documents",
            "/Users/a/Hippius",
            "/Users/a/Shots",
            "/Users/a/Hippius/x",
        ] {
            let once = choice(picked, &drives, &[]);
            let again = folder_for_choice(&once, &abs(HOME), &abs("/Users/a/Documents"), &drives, &[]).unwrap();
            assert_eq!(once, again, "{picked}");
        }
    }

    #[test]
    fn where_captures_go_for_each_kind_of_folder() {
        let drives = [
            drive("Main", "/Users/a/Hippius", false),
            drive("Team", "/Users/a/Team", true),
            drive("Hippius Captures", "/Users/a/Documents/Hippius Captures", false),
        ];
        let place = |dir: &str| check_location(Path::new(dir), &home(), &drives);
        // Free: a new drive.
        assert_eq!(place("/Users/a/Pictures/hippius-captures").unwrap(), Place::NewDrive);
        // An own drive already there: taken as it is.
        assert_eq!(
            place("/Users/a/Documents/Hippius Captures").unwrap(),
            Place::InDrive {
                label: "Hippius Captures".into(),
                folder: String::new()
            }
        );
        // Inside an own drive (the main drive, say): filed there.
        assert_eq!(
            place("/Users/a/Hippius/hippius-captures").unwrap(),
            Place::InDrive {
                label: "Main".into(),
                folder: "hippius-captures".into()
            }
        );
        assert_eq!(
            place("/Users/a/Hippius/Work/Screens").unwrap(),
            Place::InDrive {
                label: "Main".into(),
                folder: "Work/Screens".into()
            }
        );
        let refused = |dir: &str| match place(dir) {
            Err(AppError::Validation(m)) => m,
            other => panic!("{dir}: {other:?}"),
        };
        assert!(refused("/Users/a").contains("holds your drive"));
        assert!(refused("/Users/a/Team").contains("shared with you"));
        assert!(refused("/Users/a/Team/Shots").contains("shared with you"));
        assert!(refused("/Users/a/.hippius/hippius-captures").contains("its own files"));
        // A hidden folder in a drive would never sync.
        assert!(refused("/Users/a/Hippius/.private").contains("dot"));
    }

    /// The check compares where folders really are: `..` cannot walk back
    /// into Hippius's own folder, and a link cannot hide a shared drive.
    #[test]
    fn the_folder_check_sees_through_dots_and_links() {
        let tmp = tempfile::tempdir().unwrap();
        let home = tmp.path().join("home");
        let team = home.join("Team");
        std::fs::create_dir_all(home.join(".hippius")).unwrap();
        std::fs::create_dir_all(home.join("Pictures")).unwrap();
        std::fs::create_dir_all(&team).unwrap();
        let drives = [DriveHere {
            label: "Team".into(),
            path: team.clone(),
            member: true,
        }];
        let refused = |dir: PathBuf| match check_location(&dir, &home, &drives) {
            Err(AppError::Validation(m)) => m,
            other => panic!("{}: {other:?}", dir.display()),
        };
        assert!(refused(home.join("Pictures/../.hippius/captures")).contains("its own files"));
        assert!(refused(home.join("Pictures/./../Team/Shots")).contains("shared with you"));
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(&team, home.join("Pictures/Shortcut")).unwrap();
            assert!(refused(home.join("Pictures/Shortcut/Shots")).contains("shared with you"));
        }
        assert_eq!(
            check_location(&home.join("Pictures/hippius-captures"), &home, &drives).unwrap(),
            Place::NewDrive
        );
    }

    #[test]
    fn a_path_is_resolved_as_far_as_it_exists() {
        let tmp = tempfile::tempdir().unwrap();
        let real = std::fs::canonicalize(tmp.path()).unwrap();
        assert_eq!(resolved(&tmp.path().join("a/../b/new")), real.join("b/new"));
        assert_eq!(resolved(Path::new("relative/../x")), PathBuf::from("x"));
    }

    #[test]
    fn macos_asks_first_only_for_its_protected_folders() {
        let docs = home().join("Documents/Hippius Captures");
        let note = permission_note(&docs, &home(), true).expect("Documents is protected");
        assert!(note.contains("Documents folder") && note.contains("Allow"), "{note}");
        assert!(permission_note(&home().join("Desktop/Hippius Captures"), &home(), true).is_some());
        assert_eq!(permission_note(&docs, &home(), false), None, "only macOS asks");
        assert_eq!(permission_note(&home().join("Hippius Captures"), &home(), true), None);
        assert_eq!(permission_note(Path::new("/Volumes/Ext/Hippius Captures"), &home(), true), None);
    }

    #[test]
    fn a_refused_folder_says_what_to_do() {
        let docs = home().join("Documents/Hippius Captures");
        let refused = folder_refused_copy(&docs, &home(), std::io::ErrorKind::PermissionDenied);
        if cfg!(target_os = "macos") {
            assert!(refused.contains("Files and Folders") && refused.contains("Documents"), "{refused}");
        }
        // macOS words it "..., or choose another place."; elsewhere it is a
        // sentence of its own, "Choose another place."
        assert!(refused.to_lowercase().contains("choose another place"), "{refused}");
        let other = folder_refused_copy(&docs, &home(), std::io::ErrorKind::Other);
        assert_eq!(other, "Hippius Drive couldn't make a folder there. Choose another place.");
    }

    #[test]
    fn a_folder_is_named_from_the_home_folder() {
        assert_eq!(
            place_name(&home().join("Documents/Hippius Captures"), &home()),
            "Documents › Hippius Captures"
        );
        assert_eq!(
            place_name(Path::new("/Volumes/Ext/Hippius Captures"), &home()),
            "/Volumes/Ext/Hippius Captures"
        );
    }

    /// Cancel, or a capture before anyone answered: kept in Hippius's own
    /// folder for this account, and the main window asks.
    #[test]
    fn a_capture_nobody_placed_waits_in_hippiuss_folder_and_asks() {
        let dir = waiting_dir(&home(), "5Alice");
        assert!(dir.starts_with(home().join(".hippius/capture-waiting")));
        assert_ne!(dir, waiting_dir(&home(), "5Bob"), "per account");
        let kept = kept_waiting(dir.clone());
        assert!(kept.ask);
        assert_eq!(kept.dir, dir);
        assert_eq!(kept.message, WAITING_COPY);
        assert_eq!(kept.reason, FailureReason::NeedsFolder, "waiting, not failed");
    }

    #[test]
    fn a_capture_kept_in_the_chosen_folder_says_where_and_what_to_do() {
        let dir = home().join("Documents/Hippius Captures");
        let full = kept_in_chosen(&dir, &home(), SetupBlocked::StorageFull);
        assert!(!full.ask, "the folder was chosen: nothing to ask");
        assert_eq!(full.reason, FailureReason::StorageFull);
        assert_eq!(
            full.message,
            "Saved on this computer in Documents › Hippius Captures. Upgrade your plan to upload it and get a link."
        );
        let offline = kept_in_chosen(&dir, &home(), SetupBlocked::Offline);
        assert_eq!(offline.reason, FailureReason::Offline);
        assert!(offline.message.contains("back online"));
        let password = kept_in_chosen(&dir, &home(), SetupBlocked::NeedsEncryptionPassword);
        assert!(password.message.contains("encryption password"));
        assert!(pending_copy("Documents › Hippius Captures", SetupBlocked::StorageFull).contains("Upgrade your plan"));
    }

    #[test]
    fn a_full_plan_and_no_network_are_told_apart() {
        assert_eq!(
            blocked_by(&AppError::NotReady(NotReadyKind::StorageLimitReached)),
            SetupBlocked::StorageFull
        );
        assert_eq!(
            blocked_by(&AppError::Other("error sending request for url (https://x)".into())),
            SetupBlocked::Offline
        );
        assert_eq!(blocked_by(&AppError::Validation("nope".into())), SetupBlocked::Other);
    }

    /// Once the drive exists every waiting capture moves in, never over a
    /// file of the same name; the card's own capture is left for its
    /// delivery, and hidden files stay.
    #[test]
    fn waiting_captures_move_into_the_new_drive() {
        let tmp = tempfile::tempdir().unwrap();
        let waiting = tmp.path().join("waiting");
        let drive = tmp.path().join("Hippius Captures");
        std::fs::create_dir_all(&waiting).unwrap();
        std::fs::create_dir_all(&drive).unwrap();
        for name in ["a.png", "b.mp4", "card.png", ".DS_Store"] {
            std::fs::write(waiting.join(name), name).unwrap();
        }
        std::fs::write(drive.join("a.png"), "already here").unwrap();
        assert_eq!(waiting_count(&waiting), 3);
        let card = waiting.join("card.png");
        assert_eq!(move_waiting(&waiting, &drive, Some(&card)), 2);
        assert!(card.exists(), "the card's capture is its delivery's to move");
        assert!(waiting.join(".DS_Store").exists());
        assert_eq!(std::fs::read_to_string(drive.join("a.png")).unwrap(), "already here");
        assert_eq!(std::fs::read_to_string(drive.join("a (2).png")).unwrap(), "a.png");
        assert!(drive.join("b.mp4").exists());
        assert_eq!(waiting_count(&waiting), 1);
        assert_eq!(move_waiting(&tmp.path().join("missing"), &drive, None), 0);
    }

    /// Into a drive that uploads them, a free plan's waiting recordings go
    /// only as far as its room, oldest first; screenshots always go, and the
    /// recordings left over stay where they were for the caller to keep.
    #[test]
    fn waiting_recordings_move_only_as_far_as_the_plans_room() {
        let tmp = tempfile::tempdir().unwrap();
        let waiting = tmp.path().join("waiting");
        let drive = tmp.path().join("Hippius Captures");
        std::fs::create_dir_all(&waiting).unwrap();
        let start = std::time::SystemTime::now() - std::time::Duration::from_mins(10);
        for (i, name) in ["old.mp4", "shot.png", "middle.mov", "new.mp4"].iter().enumerate() {
            let file = waiting.join(name);
            std::fs::write(&file, name).unwrap();
            let at = start + std::time::Duration::from_mins(i as u64);
            std::fs::File::options().write(true).open(&file).unwrap().set_modified(at).unwrap();
        }
        assert_eq!(waiting_recordings_in(&waiting), 3);
        let moved = move_waiting_within(&waiting, &drive, None, Some(1), None);
        assert_eq!(moved.moved, vec![drive.join("old.mp4"), drive.join("shot.png")]);
        assert_eq!(moved.held, vec![waiting.join("middle.mov"), waiting.join("new.mp4")]);
        assert!(waiting.join("middle.mov").exists() && waiting.join("new.mp4").exists());
        assert_eq!(waiting_recordings_in(&waiting), 2);
        // No limit: everything goes.
        let rest = move_waiting_within(&waiting, &drive, None, None, None);
        assert_eq!(rest.moved.len(), 2);
        assert!(rest.held.is_empty());
    }

    /// Moved into a drive that uploads them, waiting recordings are declared
    /// under the names they landed with; screenshots are not.
    #[test]
    fn waiting_recordings_moved_into_a_drive_are_declared() {
        let tmp = tempfile::tempdir().unwrap();
        let waiting = tmp.path().join("waiting");
        let root = tmp.path().join("drive");
        let config_dir = tmp.path().join("config");
        std::fs::create_dir_all(&waiting).unwrap();
        std::fs::create_dir_all(root.join("Captures")).unwrap();
        std::fs::write(root.join("Captures").join("rec.mp4"), b"an earlier file").unwrap();
        std::fs::write(waiting.join("rec.mp4"), b"recorded").unwrap();
        std::fs::write(waiting.join("shot.png"), b"png").unwrap();

        let into = DeclareIn {
            root: &root,
            config_dir: &config_dir,
        };
        let moved = move_waiting_within(&waiting, &root.join("Captures"), None, None, Some(into));
        assert_eq!(moved.moved.len(), 2);

        // hcfs-client's declaration files; see the pin note on
        // `deliver::tests::a_placed_recording_is_declared_under_the_name_it_landed_with`.
        let declarations: Vec<String> = std::fs::read_dir(config_dir.join("captures"))
            .unwrap()
            .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
            .collect();
        assert_eq!(declarations.len(), 1, "the recording only: {declarations:?}");
        assert!(declarations[0].contains("Captures/rec (2).mp4"), "{}", declarations[0]);
    }

    async fn pool() -> sqlx::SqlitePool {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        crate::utils::schema::ensure_table_schema(&pool).await.unwrap();
        pool
    }

    /// The recordings the app named in the chosen folder are measured; a
    /// screenshot, any other video (renamed or the user's own) and anything
    /// in a subfolder are not.
    #[test]
    fn only_the_app_s_recordings_in_the_chosen_folder_are_kept() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().join("Hippius Captures");
        std::fs::create_dir_all(dir.join("Old")).unwrap();
        let kept = ["Recording 2026-09-22 at 09.00.05.mp4", "Recording 2026-09-22 at 09.00.05 (2).mp4"];
        let others = [
            "Screenshot 2026-09-22 at 09.00.05.png",
            "Holiday.mp4",
            "Old/Recording 2026-09-20 at 10.00.00.mp4",
        ];
        for name in kept.iter().chain(&others) {
            std::fs::write(dir.join(name), b"recorded").unwrap();
        }

        let mut found: Vec<PathBuf> = app_recordings_in(&dir).into_iter().map(|(path, _)| path).collect();
        found.sort();
        let mut expected: Vec<PathBuf> = kept.iter().map(|name| dir.join(name)).collect();
        expected.sort();
        assert_eq!(found, expected);
        assert!(app_recordings_in(&tmp.path().join("missing")).is_empty());
    }

    /// The declarations hcfs holds for a drive's config folder, by path.
    fn declared_paths(config_dir: &Path) -> Vec<String> {
        let Ok(entries) = std::fs::read_dir(config_dir.join("captures")) else {
            return Vec::new();
        };
        let mut paths: Vec<String> = entries
            .flatten()
            .filter(|e| e.path().extension().is_some_and(|x| x == "json"))
            .map(|e| {
                let json: serde_json::Value = serde_json::from_slice(&std::fs::read(e.path()).unwrap()).unwrap();
                json["relative_path"].as_str().unwrap().to_string()
            })
            .collect();
        paths.sort();
        paths
    }

    /// A drive starting over the pending captures folder (the captures
    /// drive made of it, or one added over it later) declares the app's
    /// recordings kept there, at their path in that drive, before it syncs;
    /// nothing else in the folder, and nothing when no folder is pending or
    /// the pending one is elsewhere.
    #[tokio::test]
    async fn a_drive_starting_over_the_pending_folder_declares_what_was_kept_there() {
        let pool = pool().await;
        let tmp = tempfile::tempdir().unwrap();
        let drive = tmp.path().join("Work");
        let dir = drive.join("Clips");
        std::fs::create_dir_all(&dir).unwrap();
        for name in [
            "Recording 2026-09-22 at 09.00.05.mp4",
            "Screenshot 2026-09-22 at 09.00.06.png",
            "Holiday.mp4",
        ] {
            std::fs::write(dir.join(name), b"recorded").unwrap();
        }
        let config_dir = tmp.path().join("config");

        declare_kept_in_starting_drive(&pool, "5Alice", &drive, &config_dir).await;
        assert!(declared_paths(&config_dir).is_empty(), "no folder pending: nothing was kept");

        save_pending(&pool, "5Alice", &tmp.path().join("Elsewhere"), SetupBlocked::Offline)
            .await
            .unwrap();
        declare_kept_in_starting_drive(&pool, "5Alice", &drive, &config_dir).await;
        assert!(declared_paths(&config_dir).is_empty(), "the pending folder is not in this drive");

        save_pending(&pool, "5Alice", &dir, SetupBlocked::Offline).await.unwrap();
        declare_kept_in_starting_drive(&pool, "5Bob", &drive, &config_dir).await;
        assert!(declared_paths(&config_dir).is_empty(), "another account's pending folder");
        declare_kept_in_starting_drive(&pool, "5Alice", &drive, &config_dir).await;
        assert_eq!(declared_paths(&config_dir), ["Clips/Recording 2026-09-22 at 09.00.05.mp4"]);

        // The captures drive made of the folder itself.
        let own_config = tmp.path().join("own-config");
        declare_kept_in_starting_drive(&pool, "5Alice", &dir, &own_config).await;
        assert_eq!(declared_paths(&own_config), ["Recording 2026-09-22 at 09.00.05.mp4"]);

        // Started again (the next launch): the same one declaration.
        declare_kept_in_starting_drive(&pool, "5Alice", &dir, &own_config).await;
        assert_eq!(declared_paths(&own_config), ["Recording 2026-09-22 at 09.00.05.mp4"]);
    }

    /// The pending folder is found in a drive whether it is spelt under the
    /// drive's root or reaches it through a symlink, and the path returned
    /// is always under the root as the drive spells it.
    #[test]
    fn the_pending_folder_is_found_in_its_drive() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path().join("Drive");
        std::fs::create_dir_all(root.join("Clips")).unwrap();
        std::fs::create_dir_all(tmp.path().join("Other")).unwrap();
        assert_eq!(folder_in_drive(&root, &root.join("Clips")), Some(root.join("Clips")));
        assert_eq!(folder_in_drive(&root, &root), Some(root.clone()), "the drive's root itself");
        assert_eq!(folder_in_drive(&root, &tmp.path().join("Other")), None);
        assert_eq!(folder_in_drive(&root, &tmp.path().join("Missing")), None);
        #[cfg(unix)]
        {
            let link = tmp.path().join("Link");
            std::os::unix::fs::symlink(&root, &link).unwrap();
            assert_eq!(folder_in_drive(&root, &link.join("Clips")), Some(root.join("Clips")), "through a symlink");
        }
    }

    /// The chosen folder is remembered per account until its drive exists.
    #[tokio::test]
    async fn a_chosen_folder_is_remembered_until_its_drive_exists() {
        let pool = pool().await;
        let dir = home().join("Documents/Hippius Captures");
        assert_eq!(load_pending(&pool, "5Alice").await.unwrap(), None);
        save_pending(&pool, "5Alice", &dir, SetupBlocked::Offline).await.unwrap();
        assert_eq!(
            load_pending(&pool, "5Alice").await.unwrap(),
            Some(Pending {
                path: dir.clone(),
                why: SetupBlocked::Offline
            })
        );
        assert_eq!(load_pending(&pool, "5Bob").await.unwrap(), None, "per account");
        clear_pending(&pool, "5Alice").await.unwrap();
        assert_eq!(load_pending(&pool, "5Alice").await.unwrap(), None);
    }

    /// What the Captures page and Settings read, in each state.
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK is held across awaits so no other test changes $HOME mid-test; #[tokio::test] is current-thread, see test_helpers.rs"
    )]
    #[tokio::test]
    async fn the_status_follows_the_setup() {
        let _home = crate::test_helpers::HOME_LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let pool = pool().await;
        let home = dirs::home_dir().unwrap();
        let CaptureDriveStatus::NeedsSetup { suggested, .. } = status_for(&pool, "5Status").await.unwrap() else {
            panic!("nothing chosen yet");
        };
        let documents = documents_dir(&home);
        assert_eq!(suggested.path, documents.join("hippius-captures").to_string_lossy());
        assert_eq!(suggested.place, place_name(&documents.join("hippius-captures"), &home));

        let dir = home.join("Elsewhere/Hippius Captures");
        save_pending(&pool, "5Status", &dir, SetupBlocked::StorageFull).await.unwrap();
        let CaptureDriveStatus::Pending { location, message } = status_for(&pool, "5Status").await.unwrap() else {
            panic!("chosen, not added");
        };
        assert_eq!(location.place, "Elsewhere › Hippius Captures");
        assert!(message.contains("Upgrade your plan"), "{message}");

        let owner = crate::auth::account_key::account_key("5Status");
        sqlx::query("INSERT INTO sync_paths (owner, path, type, label, is_paused, timestamp) VALUES (?, ?, 'private', 'Hippius Captures', 1, 0)")
            .bind(&owner)
            .bind(dir.to_string_lossy().as_ref())
            .execute(&pool)
            .await
            .unwrap();
        destination::save(&pool, "5Status", &CaptureDestination::own("Hippius Captures", "Hippius Captures"))
            .await
            .unwrap();
        let CaptureDriveStatus::Ready { label, remote, location, .. } = status_for(&pool, "5Status").await.unwrap() else {
            panic!("the drive exists");
        };
        assert_eq!(label, "Hippius Captures");
        // Captures for a paused drive are uploaded straight to the server
        // (`deliver::place`), so the page lists the server's copy.
        assert!(remote, "a paused drive's captures are on the server, not in its folder here");
        assert_eq!(location.unwrap().place, "Elsewhere › Hippius Captures");

        // Moved into a folder of that drive: the folder is what is shown.
        let inside = CaptureDestination {
            folder: "Shots/hippius-captures".into(),
            ..CaptureDestination::own("Hippius Captures", "Hippius Captures")
        };
        destination::save(&pool, "5Status", &inside).await.unwrap();
        let CaptureDriveStatus::Ready { folder, location, .. } = status_for(&pool, "5Status").await.unwrap() else {
            panic!("the drive exists");
        };
        assert_eq!(folder, "Shots/hippius-captures");
        assert_eq!(location.unwrap().place, "Elsewhere › Hippius Captures › Shots › hippius-captures");

        // Its sync running again, captures are moved into its folder here, so
        // that folder is what is listed, the folder inside it included.
        sqlx::query("UPDATE sync_paths SET is_paused = 0 WHERE owner = ? AND label = 'Hippius Captures'")
            .bind(&owner)
            .execute(&pool)
            .await
            .unwrap();
        let CaptureDriveStatus::Ready { folder, remote, .. } = status_for(&pool, "5Status").await.unwrap() else {
            panic!("the drive exists");
        };
        assert_eq!(folder, "Shots/hippius-captures");
        assert!(!remote, "a drive synced here is listed from its folder here");
    }
}
