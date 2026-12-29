//! One sync state for every surface: the tray icon, its tooltip and menu,
//! the popover's line and the folder rows.
//!
//! Each surface used to work out "am I synced?" on its own from the raw
//! progress snapshot, and every one of them read "nothing is moving" as
//! "All synced": a paused folder, an offline computer, an expired sign-in
//! or a full plan all looked healthy. Rust now decides once, from every
//! signal it holds, and the webview only words and draws the answer.
//!
//! ## The rules
//!
//! A folder is, in this order of precedence:
//! 1. **Paused** when its owner paused it (whatever else is true).
//! 2. **Needs sign in** when the app is signed out or the server refused
//!    the session.
//! 3. **Offline** when the network or the server is unreachable.
//! 4. **Failed** (count 0) when the folder could not start syncing.
//! 5. **Storage full** when the plan refused an upload.
//! 6. **Syncing** (with the files still moving) while a cycle has work.
//! 7. **Failed** (with the files that cannot sync) when a cycle left files
//!    behind or the cycle itself failed.
//! 8. **Up to date** otherwise.
//!
//! The overall state says the most urgent thing: needs sign in, no folders,
//! paused (every folder), offline, storage full, syncing (files summed),
//! failed (files summed), paused (some folder), up to date.
//!
//! Self-resolving file failures (the network dropped, the file changed
//! while uploading, it was deleted before it uploaded) never count as
//! "can't sync": the next cycle retries them on its own.
//!
//! ## What is remembered between snapshots
//!
//! The progress snapshot is reset to an empty cycle shortly after a sync
//! finishes, so what a finished cycle left behind is latched per folder at
//! its `SyncCompleted`: the files that failed, whether the plan was full,
//! and the time, which is the folder's "Synced 2 min ago". A full plan stays
//! full until a cycle uploads something without a refusal, because hcfs
//! holds refused files out of the next cycle's plan, and that quiet cycle
//! must not read as "space again". The time is also saved (at most every
//! few minutes per folder), so a restart still says when it last synced.
//!
//! ## Wiring
//!
//! [`SyncStateTracker`] lives on `AppState`. The bridge and the drive status
//! helpers feed it (`observe_snapshot`, `finish_cycle`, `fail_cycle`,
//! `stop_folder`, `set_folder`, `remove_folder`, `set_connection`, `reset`)
//! and then call [`publish`], which emits [`SYNC_STATE_CHANGED`] only when
//! the report changed. The webview bootstraps with [`get_sync_state`].
//! None of this reads a lock hcfs may hold while it calls the bridge: the
//! connection is cached from `HealthChanged` and sign-in is the page's own
//! report (`AppState.tray_signed_in`). Pinned by the unit tests below and
//! `tests/sync_state_wiring.rs`.

use std::collections::{BTreeMap, HashMap};
use std::sync::atomic::Ordering;
use std::sync::{Mutex, MutexGuard, PoisonError};

use hcfs_client::engine::progress::state::FileProgressStatus;
use hcfs_client::engine::types::ConnectivityStatus;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime};

use crate::error::AppError;
use crate::sync::drive_status::DriveStatus;
use crate::sync::progress::SyncSnapshot;

/// Emitted with a [`SyncStateReport`] whenever the report changes.
pub const SYNC_STATE_CHANGED: &str = "sync_state_changed";

/// How often, at most, one folder's last-synced time is written to disk.
/// In memory it moves with every cycle; on disk it only has to survive a
/// restart, and a busy folder finishes a cycle every few seconds.
const PERSIST_EVERY_MS: i64 = 5 * 60 * 1000;

/// The one sync state. Wire format: `{"kind":"upToDate"}`,
/// `{"kind":"syncing","files":12}`, `{"kind":"failed","files":3}`, ...
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SyncState {
    /// Nothing is waiting and nothing is wrong.
    UpToDate,
    /// A cycle has work; `files` still to finish (0 while it is still
    /// working out what to do).
    Syncing { files: u32 },
    /// Paused by the user (overall: every folder, or some folder while the
    /// rest are up to date).
    Paused,
    /// The network or the server cannot be reached.
    Offline,
    /// Signed out, or the server no longer accepts the session.
    NeedsSignIn,
    /// The plan refused an upload: no room left.
    StorageFull,
    /// `files` cannot sync; 0 when the folder or its cycle failed as a whole.
    Failed { files: u32 },
    /// Signed in, but no folder syncs on this computer.
    NoFolders,
}

/// One synced folder's state.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSyncState {
    pub label: String,
    pub folder_name: String,
    pub state: SyncState,
    /// Epoch ms of the last cycle that finished, `None` before the first.
    pub last_synced_at: Option<i64>,
}

/// What [`get_sync_state`] returns and [`SYNC_STATE_CHANGED`] carries.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStateReport {
    pub state: SyncState,
    /// The newest of the folders' `last_synced_at`.
    pub last_synced_at: Option<i64>,
    /// Every folder synced on this computer, by label.
    pub folders: Vec<FolderSyncState>,
}

/// The connection as the rules need it, from hcfs's health status.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub enum Connection {
    #[default]
    Online,
    Offline,
    SignInExpired,
}

impl Connection {
    pub fn from_health(status: &ConnectivityStatus) -> Self {
        match status {
            ConnectivityStatus::Connected | ConnectivityStatus::Degraded => Self::Online,
            ConnectivityStatus::NetworkOffline | ConnectivityStatus::ServerUnreachable => Self::Offline,
            ConnectivityStatus::AuthExpired => Self::SignInExpired,
        }
    }
}

/// Everything the rules know about one folder. Pure input to
/// [`folder_state`] and [`derive_report`].
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct FolderFacts {
    pub label: String,
    pub folder_name: String,
    pub paused: bool,
    /// The folder could not start syncing (`DriveStatus::Error`).
    pub init_failed: bool,
    /// Its last cycle ended in an error rather than completing.
    pub cycle_failed: bool,
    /// Files of the current cycle not finished yet.
    pub syncing_files: u32,
    /// The cycle is still working out what to do.
    pub preparing: bool,
    /// Files that cannot sync (self-resolving failures left out).
    pub failed_files: u32,
    pub storage_full: bool,
    pub last_synced_at: Option<i64>,
}

/// One folder's state, by the precedence in the module docs.
pub fn folder_state(facts: &FolderFacts, signed_in: bool, connection: Connection) -> SyncState {
    if facts.paused {
        return SyncState::Paused;
    }
    if !signed_in || connection == Connection::SignInExpired {
        return SyncState::NeedsSignIn;
    }
    if connection == Connection::Offline {
        return SyncState::Offline;
    }
    if facts.init_failed {
        return SyncState::Failed { files: 0 };
    }
    if facts.storage_full {
        return SyncState::StorageFull;
    }
    if facts.syncing_files > 0 || facts.preparing {
        return SyncState::Syncing {
            files: facts.syncing_files,
        };
    }
    if facts.failed_files > 0 || facts.cycle_failed {
        return SyncState::Failed {
            files: facts.failed_files,
        };
    }
    SyncState::UpToDate
}

/// The overall state from the folders' own, by the precedence in the
/// module docs.
fn overall_state(signed_in: bool, connection: Connection, folders: &[FolderSyncState]) -> SyncState {
    if !signed_in || connection == Connection::SignInExpired {
        return SyncState::NeedsSignIn;
    }
    if folders.is_empty() {
        return SyncState::NoFolders;
    }
    let is = |wanted: fn(&SyncState) -> bool| folders.iter().any(|f| wanted(&f.state));
    if folders.iter().all(|f| f.state == SyncState::Paused) {
        return SyncState::Paused;
    }
    if connection == Connection::Offline {
        return SyncState::Offline;
    }
    if is(|s| *s == SyncState::StorageFull) {
        return SyncState::StorageFull;
    }
    if is(|s| matches!(s, SyncState::Syncing { .. })) {
        let files = folders
            .iter()
            .map(|f| match f.state {
                SyncState::Syncing { files } => files,
                _ => 0,
            })
            .fold(0u32, u32::saturating_add);
        return SyncState::Syncing { files };
    }
    if is(|s| matches!(s, SyncState::Failed { .. })) {
        let files = folders
            .iter()
            .map(|f| match f.state {
                SyncState::Failed { files } => files,
                _ => 0,
            })
            .fold(0u32, u32::saturating_add);
        return SyncState::Failed { files };
    }
    if is(|s| *s == SyncState::Paused) {
        return SyncState::Paused;
    }
    SyncState::UpToDate
}

/// The whole report from the folders' facts. Pure.
pub fn derive_report(signed_in: bool, connection: Connection, folders: &[FolderFacts]) -> SyncStateReport {
    let folders: Vec<FolderSyncState> = folders
        .iter()
        .map(|facts| FolderSyncState {
            label: facts.label.clone(),
            folder_name: facts.folder_name.clone(),
            state: folder_state(facts, signed_in, connection),
            last_synced_at: facts.last_synced_at,
        })
        .collect();
    SyncStateReport {
        state: overall_state(signed_in, connection, &folders),
        last_synced_at: folders.iter().filter_map(|f| f.last_synced_at).max(),
        folders,
    }
}

/// One folder's counts in the newest progress snapshot.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LiveCounts {
    pub syncing: u32,
    pub failed: u32,
    pub storage_full: bool,
}

/// Count each folder's files in a snapshot. Reads every file, before the
/// emit path caps the list, so "Syncing 5,000 files" is not the cap.
fn count_snapshot(snapshot: &SyncSnapshot) -> HashMap<String, LiveCounts> {
    let mut counts: HashMap<String, LiveCounts> = HashMap::new();
    for file in &snapshot.files {
        let entry = counts.entry(file.label.to_string()).or_default();
        match file.status {
            FileProgressStatus::Pending
            | FileProgressStatus::InProgress
            | FileProgressStatus::Encrypting
            | FileProgressStatus::Decrypting => entry.syncing = entry.syncing.saturating_add(1),
            FileProgressStatus::Error => {
                let reason = file.error.as_deref().unwrap_or("");
                if crate::sync::events::is_storage_full_reason(reason) {
                    entry.storage_full = true;
                }
                if !crate::sync::events::is_transient_reason(reason) {
                    entry.failed = entry.failed.saturating_add(1);
                }
            }
            FileProgressStatus::Completed => {}
        }
    }
    counts
}

/// What the tracker keeps per folder between snapshots.
#[derive(Debug, Default)]
struct FolderEntry {
    /// Named by a drive status (or the bootstrap): only these are reported.
    /// A cycle can finish for a label before its status arrives.
    configured: bool,
    folder_name: String,
    path: String,
    paused: bool,
    init_failed: bool,
    cycle_failed: bool,
    latched_failed: u32,
    storage_full: bool,
    last_synced_at: Option<i64>,
    /// When `last_synced_at` was last written to disk.
    persisted_at: Option<i64>,
}

#[derive(Debug, Default)]
struct Inner {
    folders: BTreeMap<String, FolderEntry>,
    live: HashMap<String, LiveCounts>,
    connection: Connection,
    /// hcfs asked for a new sign-in (`AuthRequired`); ended by a finished
    /// cycle or a reset.
    auth_required: bool,
    last_sent: Option<SyncStateReport>,
}

/// A folder's last-synced time to write to disk, from [`SyncStateTracker::finish_cycle`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PersistLastSynced {
    pub label: String,
    pub path: String,
    pub at: i64,
}

/// The facts the rules read, kept between events. See the module docs.
#[derive(Debug, Default)]
pub struct SyncStateTracker {
    inner: Mutex<Inner>,
}

impl SyncStateTracker {
    pub fn new() -> Self {
        Self::default()
    }

    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.inner.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A drive status arrived for `label` (`emit_drive_status`).
    pub fn set_folder(&self, label: &str, folder_name: &str, path: &str, status: &DriveStatus) {
        let mut inner = self.lock();
        let entry = inner.folders.entry(label.to_string()).or_default();
        entry.configured = true;
        folder_name.clone_into(&mut entry.folder_name);
        path.clone_into(&mut entry.path);
        entry.paused = *status == DriveStatus::Paused;
        entry.init_failed = matches!(status, DriveStatus::Error { .. });
    }

    /// Make the configured folders exactly `folders` (the bootstrap reads
    /// them from the database): a folder not listed is dropped, a listed
    /// one keeps what the tracker already knew about its cycles.
    pub fn sync_folders(&self, folders: &[(String, String, String, DriveStatus)]) {
        let mut inner = self.lock();
        inner
            .folders
            .retain(|label, entry| !entry.configured || folders.iter().any(|(l, ..)| l == label));
        for (label, folder_name, path, status) in folders {
            let entry = inner.folders.entry(label.clone()).or_default();
            entry.configured = true;
            folder_name.clone_into(&mut entry.folder_name);
            path.clone_into(&mut entry.path);
            entry.paused = *status == DriveStatus::Paused;
            entry.init_failed = matches!(status, DriveStatus::Error { .. });
        }
    }

    /// `label`'s drive was removed.
    pub fn remove_folder(&self, label: &str) {
        let mut inner = self.lock();
        inner.folders.remove(label);
        inner.live.remove(label);
    }

    /// A progress snapshot arrived: replace every folder's live counts.
    pub fn observe_snapshot(&self, snapshot: &SyncSnapshot) {
        let counts = count_snapshot(snapshot);
        self.lock().live = counts;
    }

    /// `label`'s cycle finished at `now_ms` having uploaded `files_uploaded`
    /// files. Latches what it left behind (call after the completion's own
    /// snapshot was observed). Returns the time to write to disk, if due.
    pub fn finish_cycle(&self, label: &str, now_ms: i64, files_uploaded: usize) -> Option<PersistLastSynced> {
        let mut inner = self.lock();
        inner.auth_required = false;
        let live = inner.live.get(label).copied().unwrap_or_default();
        let entry = inner.folders.entry(label.to_string()).or_default();
        entry.cycle_failed = false;
        entry.latched_failed = live.failed;
        // hcfs holds refused files out of the next plan, so a cycle that
        // uploaded nothing says nothing about space; only an upload does.
        entry.storage_full = live.storage_full || (entry.storage_full && files_uploaded == 0);
        entry.last_synced_at = Some(now_ms);
        let due = entry.persisted_at.is_none_or(|at| now_ms - at >= PERSIST_EVERY_MS);
        if !due || entry.path.is_empty() {
            return None;
        }
        entry.persisted_at = Some(now_ms);
        Some(PersistLastSynced {
            label: label.to_string(),
            path: entry.path.clone(),
            at: now_ms,
        })
    }

    /// `label`'s cycle ended in an error instead of completing.
    pub fn fail_cycle(&self, label: &str) {
        self.lock().folders.entry(label.to_string()).or_default().cycle_failed = true;
    }

    /// `label`'s cycle stopped (paused, removed, signed out): what its
    /// cycles left behind no longer applies. Its last-synced time stays.
    pub fn stop_folder(&self, label: &str) {
        let mut inner = self.lock();
        inner.live.remove(label);
        if let Some(entry) = inner.folders.get_mut(label) {
            entry.cycle_failed = false;
            entry.latched_failed = 0;
            entry.storage_full = false;
        }
    }

    /// hcfs's connection health changed.
    pub fn set_connection(&self, connection: Connection) {
        self.lock().connection = connection;
    }

    /// hcfs asked for a new sign-in.
    pub fn note_auth_required(&self) {
        self.lock().auth_required = true;
    }

    /// Signed out or switched account: forget every folder.
    pub fn reset(&self) {
        let mut inner = self.lock();
        let last_sent = inner.last_sent.take();
        *inner = Inner {
            last_sent,
            ..Inner::default()
        };
    }

    /// A last-synced time read back from disk, for a folder that has not
    /// finished a cycle since launch.
    pub fn seed_last_synced(&self, label: &str, at: i64) {
        let mut inner = self.lock();
        if let Some(entry) = inner.folders.get_mut(label)
            && entry.last_synced_at.is_none()
        {
            entry.last_synced_at = Some(at);
            entry.persisted_at = Some(at);
        }
    }

    /// Configured folders still without a last-synced time: `(label, path)`.
    pub fn folders_without_last_synced(&self) -> Vec<(String, String)> {
        self.lock()
            .folders
            .iter()
            .filter(|(_, e)| e.configured && e.last_synced_at.is_none() && !e.path.is_empty())
            .map(|(label, e)| (label.clone(), e.path.clone()))
            .collect()
    }

    /// The report now. `preparing` is the labels whose cycle is still
    /// working out what to do (`PreparingState`).
    pub fn report(&self, signed_in: bool, preparing: &[String]) -> SyncStateReport {
        let inner = self.lock();
        let connection = if inner.auth_required {
            Connection::SignInExpired
        } else {
            inner.connection
        };
        let facts: Vec<FolderFacts> = inner
            .folders
            .iter()
            .filter(|(_, entry)| entry.configured)
            .map(|(label, entry)| {
                let live = inner.live.get(label).copied().unwrap_or_default();
                FolderFacts {
                    label: label.clone(),
                    folder_name: entry.folder_name.clone(),
                    paused: entry.paused,
                    init_failed: entry.init_failed,
                    cycle_failed: entry.cycle_failed,
                    syncing_files: live.syncing,
                    preparing: preparing.iter().any(|p| p == label),
                    failed_files: live.failed.max(entry.latched_failed),
                    storage_full: entry.storage_full || live.storage_full,
                    last_synced_at: entry.last_synced_at,
                }
            })
            .collect();
        drop(inner);
        derive_report(signed_in, connection, &facts)
    }

    /// Keep `report` as the last one sent; false when it is the same.
    fn remember(&self, report: &SyncStateReport) -> bool {
        let mut inner = self.lock();
        if inner.last_sent.as_ref() == Some(report) {
            return false;
        }
        inner.last_sent = Some(report.clone());
        true
    }
}

/// The report from the app's state now.
fn report_for(state: &crate::app_state::AppState) -> SyncStateReport {
    let signed_in = state.tray_signed_in.load(Ordering::Relaxed);
    let preparing = state.preparing.snapshot_labels();
    state.sync_state.report(signed_in, &preparing)
}

/// Work the report out again and emit [`SYNC_STATE_CHANGED`] if it changed.
/// Call after feeding the tracker.
pub fn publish<R: Runtime>(app: &AppHandle<R>) {
    publish_report(app);
}

fn publish_report<R: Runtime>(app: &AppHandle<R>) -> SyncStateReport {
    let state = app.state::<crate::app_state::AppState>();
    let report = report_for(&state);
    if state.sync_state.remember(&report) {
        let _ = app.emit(SYNC_STATE_CHANGED, &report);
    }
    report
}

/// The `user_preferences` key a folder's last-synced time is saved under.
/// The account goes in hashed (`account_key`), the path so that a folder
/// added again elsewhere under the same label starts fresh.
fn last_synced_key(account_id: &str, label: &str, path: &str) -> String {
    format!("sync_last_synced_at:{}:{label}:{path}", crate::auth::account_key::account_key(account_id))
}

/// Save a finished cycle's time, off the bridge's thread. Signed out or no
/// database: nothing to save it for.
pub fn spawn_persist_last_synced(state: &crate::app_state::AppState, persist: PersistLastSynced) {
    let (Ok(account_id), Ok(pool)) = (state.current_account_id(), state.pool()) else {
        return;
    };
    let pool = pool.clone();
    let key = last_synced_key(&account_id, &persist.label, &persist.path);
    tauri::async_runtime::spawn(async move {
        if let Err(e) = crate::utils::preferences::save_user_preference_internal(&pool, &key, &persist.at.to_string()).await {
            tracing::warn!(label = %persist.label, "could not save the folder's last sync time: {e}");
        }
    });
}

/// The sync state now, for a webview that has just loaded. Reads the
/// folders and their saved last-synced times from the database first, so
/// the answer is right before any event has arrived.
#[tauri::command]
pub async fn get_sync_state(app: AppHandle, state: tauri::State<'_, crate::app_state::AppState>) -> Result<SyncStateReport, AppError> {
    let entries = crate::sync::status::get_all_drive_statuses_inner(&state).await?;
    let folders: Vec<(String, String, String, DriveStatus)> = entries.into_iter().map(|e| (e.label, e.folder_name, e.path, e.status)).collect();
    state.sync_state.sync_folders(&folders);
    // Off hcfs's thread, so its health lock is safe to take here.
    state.sync_state.set_connection(Connection::from_health(&state.sync.get_health().status));

    if let (Ok(account_id), Ok(pool)) = (state.current_account_id(), state.pool()) {
        for (label, path) in state.sync_state.folders_without_last_synced() {
            let key = last_synced_key(&account_id, &label, &path);
            if let Ok(Some(saved)) = crate::utils::preferences::get_user_preference_internal(pool, &key).await
                && let Ok(at) = saved.parse::<i64>()
            {
                state.sync_state.seed_last_synced(&label, at);
            }
        }
    }
    Ok(publish_report(&app))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(label: &str) -> FolderFacts {
        FolderFacts {
            label: label.to_string(),
            folder_name: label.to_string(),
            ..FolderFacts::default()
        }
    }

    fn state_of(f: &FolderFacts) -> SyncState {
        folder_state(f, true, Connection::Online)
    }

    #[test]
    fn a_quiet_folder_is_up_to_date() {
        assert_eq!(state_of(&folder("a")), SyncState::UpToDate);
    }

    #[test]
    fn paused_wins_over_everything() {
        let f = FolderFacts {
            paused: true,
            syncing_files: 3,
            failed_files: 2,
            storage_full: true,
            ..folder("a")
        };
        assert_eq!(state_of(&f), SyncState::Paused);
        assert_eq!(folder_state(&f, false, Connection::Offline), SyncState::Paused);
    }

    #[test]
    fn signed_out_or_expired_needs_sign_in() {
        let f = FolderFacts {
            syncing_files: 3,
            ..folder("a")
        };
        assert_eq!(folder_state(&f, false, Connection::Online), SyncState::NeedsSignIn);
        assert_eq!(folder_state(&f, true, Connection::SignInExpired), SyncState::NeedsSignIn);
    }

    #[test]
    fn offline_is_never_up_to_date() {
        assert_eq!(folder_state(&folder("a"), true, Connection::Offline), SyncState::Offline);
    }

    #[test]
    fn a_folder_that_could_not_start_has_failed() {
        let f = FolderFacts {
            init_failed: true,
            ..folder("a")
        };
        assert_eq!(state_of(&f), SyncState::Failed { files: 0 });
    }

    #[test]
    fn storage_full_outranks_syncing() {
        let f = FolderFacts {
            storage_full: true,
            syncing_files: 4,
            ..folder("a")
        };
        assert_eq!(state_of(&f), SyncState::StorageFull);
    }

    #[test]
    fn syncing_counts_files_and_outranks_old_failures() {
        let f = FolderFacts {
            syncing_files: 12,
            failed_files: 3,
            ..folder("a")
        };
        assert_eq!(state_of(&f), SyncState::Syncing { files: 12 });
        let preparing = FolderFacts {
            preparing: true,
            ..folder("a")
        };
        assert_eq!(state_of(&preparing), SyncState::Syncing { files: 0 });
    }

    #[test]
    fn failures_are_counted_and_a_failed_cycle_fails_the_folder() {
        let f = FolderFacts {
            failed_files: 3,
            ..folder("a")
        };
        assert_eq!(state_of(&f), SyncState::Failed { files: 3 });
        let cycle = FolderFacts {
            cycle_failed: true,
            ..folder("a")
        };
        assert_eq!(state_of(&cycle), SyncState::Failed { files: 0 });
    }

    #[test]
    fn overall_with_no_folders_or_signed_out() {
        assert_eq!(derive_report(true, Connection::Online, &[]).state, SyncState::NoFolders);
        assert_eq!(derive_report(false, Connection::Online, &[]).state, SyncState::NeedsSignIn);
    }

    #[test]
    fn overall_paused_only_when_nothing_more_urgent() {
        let paused = FolderFacts {
            paused: true,
            ..folder("a")
        };
        assert_eq!(derive_report(true, Connection::Online, &[paused.clone()]).state, SyncState::Paused);
        // Every folder paused: offline does not matter, nothing would sync.
        assert_eq!(derive_report(true, Connection::Offline, &[paused.clone()]).state, SyncState::Paused);
        // One paused, one quiet: the pause is still worth saying.
        assert_eq!(derive_report(true, Connection::Online, &[paused.clone(), folder("b")]).state, SyncState::Paused);
        // One paused, one syncing: the work comes first.
        let syncing = FolderFacts {
            syncing_files: 2,
            ..folder("b")
        };
        assert_eq!(
            derive_report(true, Connection::Online, &[paused, syncing]).state,
            SyncState::Syncing { files: 2 }
        );
    }

    #[test]
    fn overall_sums_syncing_and_failed_files() {
        let a = FolderFacts {
            syncing_files: 2,
            ..folder("a")
        };
        let b = FolderFacts {
            syncing_files: 5,
            ..folder("b")
        };
        assert_eq!(derive_report(true, Connection::Online, &[a, b]).state, SyncState::Syncing { files: 7 });
        let c = FolderFacts {
            failed_files: 1,
            ..folder("c")
        };
        let d = FolderFacts {
            failed_files: 2,
            ..folder("d")
        };
        assert_eq!(derive_report(true, Connection::Online, &[c, d, folder("e")]).state, SyncState::Failed { files: 3 });
    }

    #[test]
    fn overall_precedence_offline_then_storage_full() {
        let full = FolderFacts {
            storage_full: true,
            ..folder("a")
        };
        let syncing = FolderFacts {
            syncing_files: 9,
            ..folder("b")
        };
        assert_eq!(
            derive_report(true, Connection::Online, &[full.clone(), syncing.clone()]).state,
            SyncState::StorageFull
        );
        assert_eq!(derive_report(true, Connection::Offline, &[full, syncing]).state, SyncState::Offline);
    }

    #[test]
    fn overall_last_synced_is_the_newest_folder() {
        let a = FolderFacts {
            last_synced_at: Some(10),
            ..folder("a")
        };
        let b = FolderFacts {
            last_synced_at: Some(30),
            ..folder("b")
        };
        let report = derive_report(true, Connection::Online, &[a, b, folder("c")]);
        assert_eq!(report.last_synced_at, Some(30));
        assert_eq!(report.folders[2].last_synced_at, None);
    }

    #[test]
    fn connection_follows_hcfs_health() {
        assert_eq!(Connection::from_health(&ConnectivityStatus::Connected), Connection::Online);
        assert_eq!(Connection::from_health(&ConnectivityStatus::Degraded), Connection::Online);
        assert_eq!(Connection::from_health(&ConnectivityStatus::NetworkOffline), Connection::Offline);
        assert_eq!(Connection::from_health(&ConnectivityStatus::ServerUnreachable), Connection::Offline);
        assert_eq!(Connection::from_health(&ConnectivityStatus::AuthExpired), Connection::SignInExpired);
    }

    /// The webview matches these strings; a rename here must be a rename there.
    #[test]
    fn wire_shape_is_pinned() {
        let report = SyncStateReport {
            state: SyncState::Syncing { files: 12 },
            last_synced_at: Some(5),
            folders: vec![FolderSyncState {
                label: "default".to_string(),
                folder_name: "Hippius".to_string(),
                state: SyncState::Failed { files: 3 },
                last_synced_at: None,
            }],
        };
        assert_eq!(
            serde_json::to_string(&report).unwrap(),
            r#"{"state":{"kind":"syncing","files":12},"lastSyncedAt":5,"folders":[{"label":"default","folderName":"Hippius","state":{"kind":"failed","files":3},"lastSyncedAt":null}]}"#
        );
        let kinds = [
            (SyncState::UpToDate, "upToDate"),
            (SyncState::Paused, "paused"),
            (SyncState::Offline, "offline"),
            (SyncState::NeedsSignIn, "needsSignIn"),
            (SyncState::StorageFull, "storageFull"),
            (SyncState::NoFolders, "noFolders"),
        ];
        for (state, kind) in kinds {
            assert_eq!(serde_json::to_string(&state).unwrap(), format!(r#"{{"kind":"{kind}"}}"#));
        }
    }

    // ── The tracker ─────────────────────────────────────────────────────

    fn tracker_with(labels: &[&str]) -> SyncStateTracker {
        let tracker = SyncStateTracker::new();
        for label in labels {
            tracker.set_folder(label, label, &format!("/Users/me/{label}"), &DriveStatus::Active);
        }
        tracker
    }

    fn live(tracker: &SyncStateTracker, label: &str, counts: LiveCounts) {
        tracker.lock().live.insert(label.to_string(), counts);
    }

    fn folder_report(tracker: &SyncStateTracker, label: &str) -> SyncState {
        tracker
            .report(true, &[])
            .folders
            .into_iter()
            .find(|f| f.label == label)
            .map(|f| f.state)
            .expect("folder reported")
    }

    #[test]
    fn a_status_names_the_folder_and_pauses_it() {
        let tracker = tracker_with(&["a"]);
        assert_eq!(folder_report(&tracker, "a"), SyncState::UpToDate);
        tracker.set_folder("a", "a", "/Users/me/a", &DriveStatus::Paused);
        assert_eq!(folder_report(&tracker, "a"), SyncState::Paused);
        tracker.set_folder(
            "a",
            "a",
            "/Users/me/a",
            &DriveStatus::Error {
                message: "x".to_string(),
            },
        );
        assert_eq!(folder_report(&tracker, "a"), SyncState::Failed { files: 0 });
    }

    #[test]
    fn a_label_without_a_status_is_not_reported() {
        let tracker = SyncStateTracker::new();
        tracker.finish_cycle("ghost", 1, 0);
        assert!(tracker.report(true, &[]).folders.is_empty());
        assert_eq!(tracker.report(true, &[]).state, SyncState::NoFolders);
    }

    #[test]
    fn failures_left_by_a_cycle_outlive_the_snapshot_reset() {
        let tracker = tracker_with(&["a"]);
        live(
            &tracker,
            "a",
            LiveCounts {
                failed: 3,
                ..LiveCounts::default()
            },
        );
        tracker.finish_cycle("a", 1_000, 0);
        // The engine resets the snapshot to an empty cycle afterwards.
        tracker.lock().live.clear();
        assert_eq!(folder_report(&tracker, "a"), SyncState::Failed { files: 3 });
        // The next cycle that finishes clean clears them.
        tracker.finish_cycle("a", 2_000, 1);
        assert_eq!(folder_report(&tracker, "a"), SyncState::UpToDate);
    }

    #[test]
    fn storage_full_stays_until_something_uploads() {
        let tracker = tracker_with(&["a"]);
        live(
            &tracker,
            "a",
            LiveCounts {
                failed: 1,
                storage_full: true,
                ..LiveCounts::default()
            },
        );
        tracker.finish_cycle("a", 1_000, 0);
        tracker.lock().live.clear();
        // hcfs holds the refused files out of the next plan: a quiet cycle
        // is not "space again".
        tracker.finish_cycle("a", 2_000, 0);
        assert_eq!(folder_report(&tracker, "a"), SyncState::StorageFull);
        tracker.finish_cycle("a", 3_000, 2);
        assert_eq!(folder_report(&tracker, "a"), SyncState::UpToDate);
    }

    #[test]
    fn a_failed_cycle_fails_until_one_completes_or_stops() {
        let tracker = tracker_with(&["a"]);
        tracker.fail_cycle("a");
        assert_eq!(folder_report(&tracker, "a"), SyncState::Failed { files: 0 });
        tracker.finish_cycle("a", 1, 0);
        assert_eq!(folder_report(&tracker, "a"), SyncState::UpToDate);
        tracker.fail_cycle("a");
        tracker.stop_folder("a");
        assert_eq!(folder_report(&tracker, "a"), SyncState::UpToDate);
    }

    #[test]
    fn finishing_a_cycle_dates_the_folder_and_persists_at_most_every_few_minutes() {
        let tracker = tracker_with(&["a"]);
        let first = tracker.finish_cycle("a", 1_000, 0).expect("the first time is saved");
        assert_eq!(first.path, "/Users/me/a");
        assert_eq!(first.at, 1_000);
        assert!(tracker.finish_cycle("a", 2_000, 0).is_none());
        assert!(tracker.finish_cycle("a", 1_000 + PERSIST_EVERY_MS, 0).is_some());
        let report = tracker.report(true, &[]);
        assert_eq!(report.folders[0].last_synced_at, Some(1_000 + PERSIST_EVERY_MS));
        assert_eq!(report.last_synced_at, Some(1_000 + PERSIST_EVERY_MS));
    }

    #[test]
    fn a_saved_time_seeds_only_a_folder_without_one() {
        let tracker = tracker_with(&["a", "b"]);
        tracker.finish_cycle("a", 5_000, 0);
        assert_eq!(tracker.folders_without_last_synced(), vec![("b".to_string(), "/Users/me/b".to_string())]);
        tracker.seed_last_synced("a", 1);
        tracker.seed_last_synced("b", 2);
        let report = tracker.report(true, &[]);
        assert_eq!(report.folders[0].last_synced_at, Some(5_000));
        assert_eq!(report.folders[1].last_synced_at, Some(2));
    }

    #[test]
    fn auth_required_needs_sign_in_until_a_cycle_finishes() {
        let tracker = tracker_with(&["a"]);
        tracker.note_auth_required();
        assert_eq!(tracker.report(true, &[]).state, SyncState::NeedsSignIn);
        tracker.finish_cycle("a", 1, 0);
        assert_eq!(tracker.report(true, &[]).state, SyncState::UpToDate);
    }

    #[test]
    fn preparing_labels_read_as_syncing() {
        let tracker = tracker_with(&["a"]);
        assert_eq!(tracker.report(true, &["a".to_string()]).state, SyncState::Syncing { files: 0 });
    }

    #[test]
    fn the_bootstrap_list_replaces_the_configured_folders() {
        let tracker = tracker_with(&["a", "b"]);
        tracker.fail_cycle("a");
        tracker.sync_folders(&[("a".to_string(), "A".to_string(), "/Users/me/a".to_string(), DriveStatus::Active)]);
        let report = tracker.report(true, &[]);
        assert_eq!(report.folders.len(), 1);
        assert_eq!(report.folders[0].folder_name, "A");
        // What the tracker knew about its cycles survives the bootstrap.
        assert_eq!(report.folders[0].state, SyncState::Failed { files: 0 });
    }

    #[test]
    fn removing_and_resetting_forget_folders() {
        let tracker = tracker_with(&["a", "b"]);
        tracker.remove_folder("a");
        assert_eq!(tracker.report(true, &[]).folders.len(), 1);
        tracker.set_connection(Connection::Offline);
        tracker.reset();
        assert_eq!(tracker.report(true, &[]).state, SyncState::NoFolders);
        assert_eq!(tracker.lock().connection, Connection::Online);
    }

    #[test]
    fn remember_reports_only_changes() {
        let tracker = tracker_with(&["a"]);
        let report = tracker.report(true, &[]);
        assert!(tracker.remember(&report));
        assert!(!tracker.remember(&report));
        tracker.fail_cycle("a");
        assert!(tracker.remember(&tracker.report(true, &[])));
    }

    #[test]
    fn snapshot_counts_per_folder_and_skips_self_resolving_failures() {
        use hcfs_client::engine::progress::state::{FileAction, FileProgress};
        use std::sync::Arc;

        let file = |label: &str, status: FileProgressStatus, error: Option<&str>| FileProgress {
            path: Arc::from("x"),
            file_name: Arc::from("x"),
            label: Arc::from(label),
            action: FileAction::Upload,
            status,
            progress_percent: 0,
            bytes_encrypted: 0,
            bytes_transferred: 0,
            total_bytes: 0,
            resumed_from_bytes: None,
            error: error.map(Arc::from),
            completed_at: None,
        };
        let full = crate::sync::events::FileFailureKindPayload::ServerError { status: 402 }.display_reason();
        let network = crate::sync::events::FileFailureKindPayload::Network.display_reason();
        let mut snapshot = crate::sync::progress::build_snapshot(&hcfs_client::engine::progress::state::SyncProgressState::default());
        snapshot.files = vec![
            file("a", FileProgressStatus::Pending, None),
            file("a", FileProgressStatus::InProgress, None),
            file("a", FileProgressStatus::Encrypting, None),
            file("a", FileProgressStatus::Completed, None),
            file("a", FileProgressStatus::Error, Some("Sync failed.")),
            file("a", FileProgressStatus::Error, Some(network.as_str())),
            file("b", FileProgressStatus::Error, Some(full.as_str())),
        ];
        let counts = count_snapshot(&snapshot);
        assert_eq!(
            counts["a"],
            LiveCounts {
                syncing: 3,
                failed: 1,
                storage_full: false
            }
        );
        assert_eq!(
            counts["b"],
            LiveCounts {
                syncing: 0,
                failed: 1,
                storage_full: true
            }
        );
    }
}
