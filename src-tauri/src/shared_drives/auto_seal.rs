//! Deliver emailed invitations' keys without an Approve click.
//!
//! An emailed invitation carries no key. The recipient opens it in the
//! console, signs in, and their browser publishes an X25519 public key; the
//! row becomes `awaiting_seal`. Someone who holds the drive key then seals it
//! to that public key, and only then can the recipient join. The server lets
//! only the invited mailbox publish that key (HCFS #480), so sealing it is
//! key delivery to the right person and needs no human in the loop.
//!
//! This task does it while an owner or a Manager has the app signed in:
//!
//! - **Owner or Manager.** It reads this account's OWN drives
//!   (`/list_folders` in its own namespace) and the drives shared with it
//!   (`/v1/drive-memberships`), and keeps the ones the owner-or-Manager rule
//!   ([`commands::manages_drive`]) admits: every own drive, and a member drive
//!   only where this account is a whole-drive Manager. A Manager's seal goes
//!   through the delegated owner path (`?owner=`), which the server opens to
//!   any Manager. A Viewer, an Editor or a folder grant holder never seals.
//! - **Never prompts.** The key comes from the session mnemonic already in
//!   memory. A locked session (no mnemonic loaded) is a quiet pass, never a
//!   dialog; the Approve button stays as the fallback for that case.
//! - **One code path.** Keys are resolved by [`commands::invite_seal_keys`]
//!   and sealed by [`commands::seal_invite_row`], the same two calls the
//!   manual Approve makes, so the folder-key rule (derived key for a folder
//!   invitation, entropy for a whole drive) cannot drift between them.
//! - **One attempt per published key.** `(invite_id, requester_pubkey)` is
//!   remembered once tried; a stale or transient failure forgets it so the
//!   next pass retries, and a key rotation is a new pair.
//! - **Plan gate.** Delivering a key adds a person, so it follows the same
//!   rule as inviting: on an own drive, this account's plan
//!   ([`crate::billing::storage_overview::fetch_can_share_drives`]); on a drive
//!   it manages, the OWNER's plan, which only the server knows, so this
//!   account's plan never holds those back.
//! - **Cheap.** About every 15 s while some drive it manages has an emailed
//!   invitation in flight, every few minutes otherwise, backing off
//!   exponentially on errors. [`nudge_invite_auto_seal`] wakes it early (an
//!   invite was sent, Manage access was opened).
//!
//! - **Publishes the account's invite key.** Once per sign-in and again
//!   after an unlock, while a session mnemonic is in memory
//!   ([`InviteKeyPublishMemo`]), so invitations mailed to this account can be
//!   sealed at mint and it joins with nobody online.
//!
//! Started by the frontend once signed in, and only behind the same feature
//! flags that show the manual Approve (`SHARED_DRIVES_ENABLED`, and
//! `FOLDER_ROLES_ENABLED` for folder invitations). It stops on sign-out
//! (`logout_full`) and ends itself when the session account changes.

use super::commands::{self, ApprovableInvite, DriveInviteInfo, SealKeyPut};
use crate::app_state::AppState;
use crate::error::{AppError, NotReadyKind, Result};
use serde::Serialize;
use std::collections::HashSet;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::Manager;
use tauri::ipc::Channel;
use tracing::{debug, info, warn};

/// The only webview that may start this task and hear its deliveries.
const MAIN_WINDOW_LABEL: &str = "main";

/// Cadence while some drive it owns or manages has an emailed invitation
/// this device could still deliver on its own ([`keeps_cadence_fast`]).
pub const ACTIVE_INTERVAL: Duration = Duration::from_secs(15);
/// Cadence with nothing in flight, or when delivery is not possible now
/// (locked session, plan without sharing, server without the feature).
pub const QUIET_INTERVAL: Duration = Duration::from_mins(3);
/// Ceiling for the error backoff.
pub(crate) const MAX_BACKOFF: Duration = Duration::from_mins(5);
/// How long a plan answer is trusted before it is read again. A nudge
/// always reads it again.
const PLAN_TTL: Duration = Duration::from_mins(10);

/// What one pass found, which decides when the next one runs.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum PassOutcome {
    /// Some drive it owns or manages has an emailed invitation this device
    /// could still deliver on its own ([`keeps_cadence_fast`]): minted here
    /// and not opened yet, or opened and due now.
    Active,
    /// Nothing in flight.
    Quiet,
    /// Delivery is not possible right now and polling cannot change that
    /// quickly: the session is locked, the plan has no sharing, or the
    /// server does not run shared drives.
    Unavailable,
    /// The pass could not read what it needed (offline, server error).
    Failed,
}

/// When the next pass runs. Pure, so the cadence is testable.
///
/// `consecutive_failures` counts [`PassOutcome::Failed`] passes in a row,
/// this one included; it is ignored for every other outcome.
pub(crate) fn next_delay(outcome: PassOutcome, consecutive_failures: u32) -> Duration {
    match outcome {
        PassOutcome::Active => ACTIVE_INTERVAL,
        PassOutcome::Quiet | PassOutcome::Unavailable => QUIET_INTERVAL,
        PassOutcome::Failed => {
            let exp = consecutive_failures.clamp(1, 16);
            ACTIVE_INTERVAL.saturating_mul(1u32 << exp).min(MAX_BACKOFF)
        }
    }
}

/// Whether an invitation row is one this task should seal now.
///
/// Mirrors the console's filter (`valid && awaiting_seal && requester_pubkey`)
/// and keys on `email_status`, never on the key being present: the key stays
/// on the row after sealing, and sealing it again earns a 409. A folder
/// invitation is only delivered when folder collaboration is on, which is
/// also when its manual Approve is shown.
pub(crate) fn auto_sealable(invite: &DriveInviteInfo, folder_invites: bool) -> Option<ApprovableInvite> {
    if !invite.valid || invite.revoked || invite.email_status.as_deref() != Some("awaiting_seal") {
        return None;
    }
    if invite.path_prefix.is_some() && !folder_invites {
        return None;
    }
    let requester_pubkey = invite.requester_pubkey.as_deref().map(str::trim).filter(|k| !k.is_empty())?;
    Some(ApprovableInvite {
        requester_pubkey: requester_pubkey.to_string(),
        path_prefix: invite.path_prefix.clone(),
    })
}

/// Whether one emailed invitation keeps the task on the fast cadence: only
/// one this device could still deliver on its own.
///
/// - `sent`: only when this device minted it (`minted_here`); one sent from
///   the console or another device can only ever wait for Approve once it
///   is opened, so polling fast for it buys nothing.
/// - `awaiting_seal`: only when it is `due` this pass (it passed
///   [`delivery_for`] and was not already tried). A row left for Approve
///   waits on a person, not on this task, and would otherwise hold the
///   15-second cadence across every drive until approved or expired.
///
/// Anything else (sealed, dead, a link) never does. Pure, so the cadence
/// rule is tested apart from the network.
pub(crate) fn keeps_cadence_fast(invite: &DriveInviteInfo, minted_here: bool, due: bool) -> bool {
    if !invite.valid || invite.revoked {
        return false;
    }
    match invite.email_status.as_deref() {
        Some("sent") => minted_here,
        Some("awaiting_seal") => due,
        _ => false,
    }
}

/// What to do with an attempt once its seal came back.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum AttemptVerdict {
    /// Done (sealed, or somebody else sealed it first), or failed in a way a
    /// retry cannot fix: never try this pair again.
    Keep,
    /// Stale (the recipient replaced their key) or transient: try again on
    /// the next pass.
    Forget,
}

/// Decide [`AttemptVerdict`] from a seal's result.
pub(crate) fn attempt_verdict(result: &Result<SealKeyPut>) -> AttemptVerdict {
    let retry = match result {
        // Sealed, or somebody else sealed it first: done. Stale: the
        // recipient replaced their key, so the next pass reads the new one.
        Ok(put) => *put == SealKeyPut::Stale,
        // A key that does not parse, or a row this account cannot seal, will
        // fail the same way every pass; the Approve button still shows the
        // reason. Everything else (network, server, auth) may clear.
        Err(e) => !matches!(e, AppError::Crypto(_) | AppError::Validation(_)),
    };
    if retry { AttemptVerdict::Forget } else { AttemptVerdict::Keep }
}

/// The `(invite_id, requester_pubkey)` pairs already tried.
#[derive(Debug, Default)]
pub(crate) struct AttemptMemory {
    tried: HashSet<(String, String)>,
}

impl AttemptMemory {
    /// Claim a pair. `false` when it was already tried, so it is skipped.
    pub(crate) fn begin(&mut self, invite_id: &str, pubkey: &str) -> bool {
        self.tried.insert((invite_id.to_string(), pubkey.to_string()))
    }

    /// Settle a claimed pair.
    pub(crate) fn settle(&mut self, invite_id: &str, pubkey: &str, verdict: AttemptVerdict) {
        if verdict == AttemptVerdict::Forget {
            self.tried.remove(&(invite_id.to_string(), pubkey.to_string()));
        }
    }

    /// Whether a pair was tried.
    pub(crate) fn contains(&self, invite_id: &str, pubkey: &str) -> bool {
        self.tried.contains(&(invite_id.to_string(), pubkey.to_string()))
    }

    /// Drop pairs no longer waiting, so the set stays bounded. Only called
    /// after a pass that read every drive, so a pair is never forgotten
    /// because its drive's listing failed.
    pub(crate) fn retain_waiting(&mut self, waiting: &HashSet<(String, String)>) {
        self.tried.retain(|pair| waiting.contains(pair));
    }
}

/// Which accounts have put their invite key on the server this sign-in.
///
/// The publish is idempotent on the server, so this only keeps the task from
/// repeating it every pass. A failed publish is never recorded, so the next
/// pass tries again; an unlock forgets the account, so it publishes once
/// more with the master that unlock installed; sign-out clears it all.
/// Keyed on the account alone: a session's account has one master, and the
/// key is derived from it, so there is nothing else a second publish could
/// change.
#[derive(Debug, Default)]
pub(crate) struct InviteKeyPublishMemo {
    published: HashSet<String>,
}

impl InviteKeyPublishMemo {
    /// Whether `account_id` still has to publish.
    pub(crate) fn needs_publish(&self, account_id: &str) -> bool {
        !self.published.contains(account_id)
    }

    /// Record a publish the server accepted.
    pub(crate) fn record(&mut self, account_id: &str) {
        self.published.insert(account_id.to_string());
    }

    /// Publish again for this account on the next pass (after an unlock).
    pub(crate) fn forget(&mut self, account_id: &str) {
        self.published.remove(account_id);
    }

    /// Forget every account (sign-out).
    pub(crate) fn clear(&mut self) {
        self.published.clear();
    }
}

/// The channel message for one delivered key. The recipient's address is
/// already normalized (a placeholder `@hippius.local` address is absent), so
/// the toast says "Someone" instead.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct InviteKeyDelivered {
    pub label: String,
    pub folder_hash: String,
    pub invite_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub recipient_email: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path_prefix: Option<String>,
}

impl InviteKeyDelivered {
    /// The notice for one delivery. The folder is the one the key was sealed
    /// for (`row`, from this device's minted record), never the server's
    /// spelling of it.
    fn for_delivery(drive: &SealTarget, invite: &DriveInviteInfo, row: &ApprovableInvite) -> Self {
        Self {
            label: drive.name.clone(),
            folder_hash: drive.identity.wire_folder_hash.clone(),
            invite_id: invite.invite_id.clone(),
            recipient_email: invite.recipient_email.clone(),
            path_prefix: row.path_prefix.clone(),
        }
    }
}

/// Whether a webview may start the task, and so receive its deliveries.
fn may_receive_deliveries(webview_label: &str) -> bool {
    webview_label == MAIN_WINDOW_LABEL
}

/// The one running task, if any.
struct Running {
    account_id: String,
    folder_invites: bool,
    handle: tokio::task::JoinHandle<()>,
}

/// Lives on [`AppState`]: the running task and its wake-up.
#[derive(Default)]
pub struct AutoSealState {
    running: tokio::sync::Mutex<Option<Running>>,
    nudge: Arc<tokio::sync::Notify>,
    /// Held only for a lookup or an insert, never across an await.
    published: std::sync::Mutex<InviteKeyPublishMemo>,
    /// The device-wide invite-seal lock (K-1): the delivery task and Approve
    /// record a binding and a pin under it, so the two can never bind one
    /// invitation to different requesters
    /// ([`super::invite_trust::record_delivery`]).
    pub(crate) seal_lock: tokio::sync::Mutex<()>,
    /// Where deliveries are reported (F-23): a channel the main window handed
    /// [`start_invite_auto_seal`], not an app event, because an event also
    /// reaches every other webview's untargeted `listen()` and the payload
    /// names the recipient's email address. Kept across [`Self::stop`]: the
    /// stopped task sends nothing, and the next start replaces it.
    notices: std::sync::Mutex<Option<Channel<InviteKeyDelivered>>>,
}

impl AutoSealState {
    /// Stop the task, if one runs. Sign-out calls this.
    pub async fn stop(&self) {
        if let Some(running) = self.running.lock().await.take() {
            running.handle.abort();
            info!("Email invite delivery stopped");
        }
        if let Ok(mut memo) = self.published.lock() {
            memo.clear();
        }
    }

    /// The session was just unlocked: publish this account's invite key on
    /// the next pass, and run that pass now. The unlock is the moment the
    /// key can first be derived for a session that started locked, and an
    /// invitation mailed to this account is only sealed at mint once the
    /// key is on the server.
    pub fn unlocked(&self, account_id: &str) {
        if let Ok(mut memo) = self.published.lock() {
            memo.forget(account_id);
        }
        self.nudge();
    }

    /// Run a pass now instead of at the next tick. A nudge with no task
    /// waiting is kept, so the next wait returns at once.
    pub fn nudge(&self) {
        self.nudge.notify_one();
    }

    /// Report deliveries on `channel` from now on.
    fn set_notices(&self, channel: Channel<InviteKeyDelivered>) {
        if let Ok(mut notices) = self.notices.lock() {
            *notices = Some(channel);
        }
    }

    /// Tell the main window a key was delivered, on its channel alone.
    fn report_delivered(&self, payload: &InviteKeyDelivered) {
        let channel = self.notices.lock().ok().and_then(|notices| notices.clone());
        let Some(channel) = channel else {
            return;
        };
        if let Err(e) = channel.send(payload.clone()) {
            warn!(error = %e, "Could not report a delivered invite key");
        }
    }
}

/// Start delivering emailed invitation keys for the signed-in account.
///
/// Idempotent: a task already running for this account with the same flags
/// is nudged instead of restarted. `folder_invites` is the frontend's
/// `FOLDER_ROLES_ENABLED`; the frontend only calls this at all behind
/// `SHARED_DRIVES_ENABLED`. Deliveries are reported on `on_delivered`, which
/// only the main window may hand over: each one names the recipient.
#[tauri::command]
pub async fn start_invite_auto_seal(
    app: tauri::AppHandle,
    webview: tauri::Webview,
    folder_invites: bool,
    on_delivered: Channel<InviteKeyDelivered>,
) -> Result<()> {
    if !may_receive_deliveries(webview.label()) {
        return Err(AppError::Validation(
            "start_invite_auto_seal can only be used from the main window".into(),
        ));
    }
    let state = app.state::<AppState>();
    let account_id = state.current_account_id()?;
    let auto = &state.invite_auto_seal;
    // A reloaded main window hands a new channel; the old one is dead.
    auto.set_notices(on_delivered);
    let mut running = auto.running.lock().await;
    if let Some(current) = running.as_ref()
        && current.account_id == account_id
        && current.folder_invites == folder_invites
        && !current.handle.is_finished()
    {
        auto.nudge();
        return Ok(());
    }
    if let Some(previous) = running.take() {
        previous.handle.abort();
    }
    let handle = tokio::spawn(run(app.clone(), account_id.clone(), folder_invites, auto.nudge.clone()));
    *running = Some(Running {
        account_id,
        folder_invites,
        handle,
    });
    info!(folder_invites, "Email invite delivery started");
    Ok(())
}

/// Stop delivering. The frontend calls it when its host unmounts; sign-out
/// stops it from Rust as well.
#[tauri::command]
pub async fn stop_invite_auto_seal(app: tauri::AppHandle) -> Result<()> {
    app.state::<AppState>().invite_auto_seal.stop().await;
    Ok(())
}

/// Look again now: an email invitation was just sent, or Manage access was
/// opened. A no-op when nothing runs.
#[tauri::command]
pub fn nudge_invite_auto_seal(app: tauri::AppHandle) {
    app.state::<AppState>().invite_auto_seal.nudge();
}

/// This account's full address and invite-key fingerprint, for Settings.
#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OwnInviteKey {
    pub account: String,
    /// Absent while the session is locked: the key is derived from the
    /// mnemonic, which is not in memory then.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fingerprint: Option<String>,
}

/// The account's own address and the fingerprint of the invite key it
/// publishes (K-1): what an owner or Manager approving an invitation to this
/// account sees, so the two can compare them. Never prompts.
#[tauri::command]
pub async fn own_invite_key_identity(app: tauri::AppHandle) -> Result<OwnInviteKey> {
    let state = app.state::<AppState>();
    let account = state.current_account_id()?;
    let fingerprint = crate::sync::remote::session_mnemonic(&state)
        .ok()
        .and_then(|mnemonic| super::invite_key::account_invite_public_key(&mnemonic).ok())
        .and_then(|public| super::invite_trust::invite_key_fingerprint(&public));
    Ok(OwnInviteKey { account, fingerprint })
}

/// The task body: one pass, then a wait decided by [`next_delay`] that a
/// nudge cuts short. Ends when the session account is no longer the one it
/// started for.
async fn run(app: tauri::AppHandle, account_id: String, folder_invites: bool, nudge: Arc<tokio::sync::Notify>) {
    let mut passes = DeliveryPasses::default();
    loop {
        let state = app.state::<AppState>();
        if !session_is(&state, &account_id) {
            debug!("Email invite delivery ended: the session account changed");
            return;
        }
        let delay = passes.run_once(&state, &account_id, folder_invites).await;
        tokio::select! {
            () = tokio::time::sleep(delay) => {}
            () = nudge.notified() => passes.nudged(),
        }
    }
}

/// What the delivery task carries from one pass to the next: the attempts
/// already made, the plan answer and the failure streak. [`run`] drives it
/// on a timer; it is `pub` so the journey tests
/// (`tests/shared_drive_invite_journey.rs`) run the very same passes one at a
/// time against a mock server.
#[derive(Default)]
pub struct DeliveryPasses {
    memory: AttemptMemory,
    plan: PlanGate,
    failures: u32,
}

impl DeliveryPasses {
    /// Publish this account's invite key if it is due, run one pass, and
    /// answer how long to wait before the next one.
    pub async fn run_once(&mut self, state: &AppState, account_id: &str, folder_invites: bool) -> Duration {
        publish_invite_key(state, account_id).await;
        let outcome = pass(state, account_id, folder_invites, &mut self.memory, &mut self.plan).await;
        self.failures = if outcome == PassOutcome::Failed {
            self.failures.saturating_add(1)
        } else {
            0
        };
        next_delay(outcome, self.failures)
    }

    /// Something changed on purpose (an invite sent, the panel opened, maybe
    /// a plan upgrade): read the plan again on the next pass.
    pub fn nudged(&mut self) {
        self.plan.forget();
    }
}

/// Publish this account's invite public key, so an invitation mailed to it
/// can be sealed at mint time and it can join with nobody online.
///
/// Here because this task already runs exactly while the account is signed
/// in, and ends when the account changes. Once per sign-in
/// ([`InviteKeyPublishMemo`]), and again after an unlock
/// ([`AutoSealState::unlocked`]). A locked session (no mnemonic in memory)
/// or a failed request is a quiet pass, tried again on the next one. Never
/// prompts, and only the public half is sent.
async fn publish_invite_key(state: &AppState, account_id: &str) {
    if !state.invite_auto_seal.published.lock().is_ok_and(|memo| memo.needs_publish(account_id)) {
        return;
    }
    let Ok(mnemonic) = crate::sync::remote::session_mnemonic(state) else {
        return;
    };
    let public = match super::invite_key::account_invite_public_key(&mnemonic) {
        Ok(public) => public,
        Err(e) => {
            warn!(error = %e, "Invite key derivation failed");
            return;
        }
    };
    // Signed for this account (K-1), so a sealing client can check the key
    // is this account's. Unsigned only if signing is impossible; the key is
    // then still deliverable through an explicit "approve anyway".
    let signature = super::invite_trust::sign_own_invite_key(&mnemonic, account_id);
    if signature.is_none() {
        warn!("Invite key could not be signed; publishing it unsigned");
    }
    drop(mnemonic);
    let Ok(ctx) = commands::api_ctx_for(state).await else {
        return;
    };
    match commands::http_put_account_invite_key(&state.api_client, ctx.base_url(), ctx.bearer(), &public, signature).await {
        Ok(()) => {
            if let Ok(mut memo) = state.invite_auto_seal.published.lock() {
                memo.record(account_id);
            }
            info!("Invite key published");
        }
        Err(e) => debug!(error = %e, "Invite key publish failed; retrying next pass"),
    }
}

fn session_is(state: &AppState, account_id: &str) -> bool {
    state.current_account_id().is_ok_and(|current| current == account_id)
}

/// Whether the error says the server does not run the feature or the plan
/// lacks it: nothing a quick retry fixes.
fn is_unavailable(err: &AppError) -> bool {
    matches!(
        err,
        AppError::NotReady(NotReadyKind::SharedDrivesUnavailable | NotReadyKind::SharedDrivesNotEntitled)
    )
}

/// Whether a session key is in memory: this task never asks for one.
fn has_session_key(state: &AppState) -> bool {
    crate::sync::remote::session_mnemonic(state).is_ok()
}

/// Whether this account's plan includes sharing, which gates its OWN drives
/// only. A drive it manages follows its owner's plan.
async fn own_plan_allows(state: &AppState, plan: &mut PlanGate) -> bool {
    if let Some(answer) = plan.fresh(Instant::now()) {
        return answer;
    }
    match crate::billing::storage_overview::fetch_can_share_drives(state).await {
        Ok(answer) => {
            plan.record(answer, Instant::now());
            answer
        }
        Err(_) => false,
    }
}

/// The plan answer, trusted for [`PLAN_TTL`]. Delivering a key adds a
/// person, so it follows the rule inviting follows; a nudge forgets the
/// answer so an upgrade is picked up at once.
#[derive(Debug, Default)]
pub(crate) struct PlanGate {
    answer: Option<(bool, Instant)>,
}

impl PlanGate {
    /// The remembered answer, if it is still fresh at `now`.
    pub(crate) fn fresh(&self, now: Instant) -> Option<bool> {
        self.answer
            .filter(|(_, at)| now.saturating_duration_since(*at) < PLAN_TTL)
            .map(|(answer, _)| answer)
    }

    pub(crate) fn record(&mut self, answer: bool, now: Instant) {
        self.answer = Some((answer, now));
    }

    pub(crate) fn forget(&mut self) {
        self.answer = None;
    }
}

/// What one pass keeps track of across drives.
#[derive(Default)]
struct PassTally {
    active: bool,
    failed: bool,
    unavailable: bool,
    every_drive_read: bool,
    waiting: HashSet<(String, String)>,
}

impl PassTally {
    fn outcome(&self) -> PassOutcome {
        if self.active {
            PassOutcome::Active
        } else if self.failed {
            PassOutcome::Failed
        } else if self.unavailable {
            PassOutcome::Unavailable
        } else {
            PassOutcome::Quiet
        }
    }
}

/// How sealing one drive's due rows ended.
enum DriveSeal {
    /// Every due row was tried (whatever each outcome).
    Done { failed: bool },
    /// The key could not be resolved or the recovery lock was busy; try
    /// again next pass.
    Retry,
    /// The session locked or changed mid-pass: stop the pass.
    Stop,
}

/// A drive this account manages, as the memberships listing names it.
#[derive(Debug, Clone)]
pub(crate) struct MembershipDrive {
    pub owner_ss58: String,
    pub folder_hash: String,
    /// The wire role, read through [`commands::drive_role_from_wire`].
    pub role: String,
    /// The owner's name for the drive, for the delivered toast.
    pub display_label: String,
    /// The local label when this device syncs the drive; key material for a
    /// synced drive is read by it.
    pub local_label: Option<String>,
}

/// One drive a pass reads invites for and may seal on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SealTarget {
    /// The label key material resolves by.
    pub label: String,
    /// The name the delivered toast uses.
    pub name: String,
    pub identity: crate::sync::identity::DriveIdentity,
}

/// Which drives a pass works on, through the one owner-or-Manager rule
/// ([`commands::manages_drive`]).
///
/// Own drives only when this account's plan includes sharing; drives it
/// manages whatever its own plan says (their owner's plan decides, on the
/// server). A membership naming this account as the owner is not a
/// delegated drive and is skipped. Pure, so the gate is tested.
pub(crate) fn seal_targets(
    account_id: &str,
    own: Vec<(String, String)>,
    own_plan_allows: bool,
    memberships: Vec<MembershipDrive>,
) -> Vec<SealTarget> {
    let mut targets = Vec::new();
    if own_plan_allows && commands::manages_drive(false, None) {
        for (label, folder_hash) in own {
            if label.trim().is_empty() || folder_hash.trim().is_empty() {
                continue;
            }
            targets.push(SealTarget {
                name: label.clone(),
                label,
                identity: crate::sync::identity::DriveIdentity {
                    wire_ss58: account_id.to_string(),
                    wire_folder_hash: folder_hash,
                    is_member: false,
                },
            });
        }
    }
    for m in memberships {
        if m.owner_ss58 == account_id || m.owner_ss58.trim().is_empty() || m.folder_hash.trim().is_empty() {
            continue;
        }
        if !commands::manages_drive(true, Some(&m.role)) {
            continue;
        }
        targets.push(SealTarget {
            label: m.local_label.unwrap_or_else(|| m.display_label.clone()),
            name: m.display_label,
            identity: crate::sync::identity::DriveIdentity {
                wire_ss58: m.owner_ss58,
                wire_folder_hash: m.folder_hash,
                is_member: true,
            },
        });
    }
    targets
}

/// Note a listing that could not be read in the tally.
fn note_unread(tally: &mut PassTally, err: &AppError, what: &str) {
    tally.every_drive_read = false;
    if is_unavailable(err) {
        tally.unavailable = true;
    } else {
        debug!(error = %err, "Email invite delivery could not list {what}");
        tally.failed = true;
    }
}

/// The drives this account manages but does not own, from its memberships.
async fn managed_drives(pool: &sqlx::SqlitePool, http: &reqwest::Client, ctx: &commands::ApiCtx, account_id: &str) -> Result<Vec<MembershipDrive>> {
    let listing = commands::http_list_memberships(http, ctx.base_url(), ctx.bearer()).await?;
    let mut drives = Vec::new();
    for m in listing.memberships {
        let role = commands::drive_role_from_wire(&m.role);
        // Only what the rule could admit needs a local lookup.
        if !commands::manages_drive(true, Some(&role)) {
            continue;
        }
        let local = crate::sync::identity::member_row_for_wire_identity(pool, account_id, &m.owner_ss58, &m.folder_hash)
            .await
            .ok()
            .flatten();
        drives.push(MembershipDrive {
            owner_ss58: m.owner_ss58,
            folder_hash: m.folder_hash,
            role,
            display_label: m.display_label,
            local_label: local.map(|row| row.label),
        });
    }
    Ok(drives)
}

/// One pass over the drives this account owns or manages.
async fn pass(state: &AppState, account_id: &str, folder_invites: bool, memory: &mut AttemptMemory, plan: &mut PlanGate) -> PassOutcome {
    if !has_session_key(state) {
        return PassOutcome::Unavailable;
    }
    let Ok(ctx) = commands::api_ctx_for(state).await else {
        return PassOutcome::Unavailable;
    };
    let Ok(pool) = state.pool() else {
        return PassOutcome::Unavailable;
    };
    if ctx.account_id() != account_id {
        return PassOutcome::Unavailable;
    }
    let http = state.api_client.clone();

    let mut tally = PassTally {
        every_drive_read: true,
        ..PassTally::default()
    };

    let own_allowed = own_plan_allows(state, plan).await;
    let own = if own_allowed {
        match commands::http_list_owner_folders(&http, ctx.base_url(), ctx.bearer(), account_id).await {
            Ok(folders) => folders.into_iter().map(|f| (f.label, f.folder_hash)).collect(),
            Err(e) => {
                note_unread(&mut tally, &e, "drives");
                Vec::new()
            }
        }
    } else {
        // Nothing to do on own drives until the plan changes.
        tally.unavailable = true;
        Vec::new()
    };
    let memberships = match managed_drives(pool, &http, &ctx, account_id).await {
        Ok(drives) => drives,
        Err(e) => {
            note_unread(&mut tally, &e, "shared drives");
            Vec::new()
        }
    };

    for target in seal_targets(account_id, own, own_allowed, memberships) {
        let owner = commands::member_owner(&target.identity);
        let mut invites = match commands::http_list_invites(&http, ctx.base_url(), ctx.bearer(), &target.identity.wire_folder_hash, owner).await {
            Ok(invites) => invites,
            Err(e) => {
                note_unread(&mut tally, &e, "invites");
                continue;
            }
        };
        for invite in &mut invites {
            commands::normalize_invite_fields(invite);
        }
        let drive = super::invite_trust::DriveRef::new(&target.identity.wire_ss58, &target.identity.wire_folder_hash);
        let mut due = Vec::new();
        for invite in &invites {
            if invite.valid && !invite.revoked && invite.email_status.as_deref() == Some("sent") {
                tally.active |= keeps_cadence_fast(invite, minted_here(pool, account_id, invite).await, false);
                continue;
            }
            if let Some(row) = auto_sealable(invite, folder_invites) {
                tally.waiting.insert((invite.invite_id.clone(), row.requester_pubkey.clone()));
                if memory.contains(&invite.invite_id, &row.requester_pubkey) {
                    continue;
                }
                if let Some(due_row) = delivery_for(pool, account_id, &drive, invite, row).await {
                    tally.active |= keeps_cadence_fast(invite, true, true);
                    due.push(due_row);
                }
            }
        }
        if due.is_empty() {
            continue;
        }

        match seal_drive(state, &http, &ctx, account_id, &target, due, memory).await {
            DriveSeal::Done { failed } => tally.failed |= failed,
            DriveSeal::Retry => tally.failed = true,
            DriveSeal::Stop => return PassOutcome::Unavailable,
        }
    }

    if tally.every_drive_read {
        memory.retain_waiting(&tally.waiting);
    }
    tally.outcome()
}

/// Whether this device minted `invite` and still holds its record. A store
/// that cannot be read answers no: nothing would be delivered from it.
async fn minted_here(pool: &sqlx::SqlitePool, account_id: &str, invite: &DriveInviteInfo) -> bool {
    use super::invite_trust as trust;
    match trust::minted_invite(pool, account_id, &invite.invite_id, trust::now_ms()).await {
        Ok(minted) => minted.is_some(),
        Err(e) => {
            debug!(invite_id = %invite.invite_id, error = %e, "Could not read the minted invites");
            false
        }
    }
}

/// A row this device delivers on its own, and what the delivery records.
pub(crate) struct DueRow<'a> {
    invite: &'a DriveInviteInfo,
    row: ApprovableInvite,
    bind: super::invite_trust::Binding,
    pin: super::invite_trust::Pin,
}

/// Whether this device seals `invite` with no click (K-1,
/// [`super::invite_trust::auto_seal_verdict`]): a signed key that verifies,
/// on an invitation THIS device minted for this drive and folder, from a
/// requester it may trust and not bound to someone else. The folder sealed
/// for is the local record's, never the server's. Anything else waits for
/// Approve, which shows the requester's address and key fingerprint. A
/// store that cannot be read delivers nothing.
async fn delivery_for<'a>(
    pool: &sqlx::SqlitePool,
    account_id: &str,
    drive: &super::invite_trust::DriveRef,
    invite: &'a DriveInviteInfo,
    mut row: ApprovableInvite,
) -> Option<DueRow<'a>> {
    use super::invite_trust as trust;
    let key_trust = trust::row_trust(invite);
    let minted = match trust::minted_invite(pool, account_id, &invite.invite_id, trust::now_ms()).await {
        Ok(minted) => minted,
        Err(e) => {
            warn!(invite_id = %invite.invite_id, error = %e, "Could not read the minted invites; not delivering");
            return None;
        }
    };
    let pinned = match invite.requester_ss58.as_deref().and_then(trust::account_key) {
        Some(account) => match trust::pinned_signer(pool, account_id, &hex::encode(account)).await {
            Ok(pinned) => pinned,
            Err(e) => {
                warn!(invite_id = %invite.invite_id, error = %e, "Could not read the signer pins; not delivering");
                return None;
            }
        },
        None => None,
    };
    match trust::auto_seal_verdict(
        invite,
        drive,
        key_trust,
        minted.as_ref(),
        pinned.as_deref(),
        trust::UNVERIFIED_SIGNER_POLICY,
    ) {
        trust::AutoSealVerdict::Seal { bind, pin } => {
            row.path_prefix = minted.and_then(|m| m.path_prefix);
            Some(DueRow { invite, row, bind, pin })
        }
        trust::AutoSealVerdict::Refuse(reason) => {
            debug!(invite_id = %invite.invite_id, ?reason, "Emailed invite left for Approve");
            None
        }
    }
}

/// Resolve one drive's keys and seal its due rows, reporting each delivery.
#[allow(clippy::too_many_arguments)] // one drive's worth of context, all borrowed
async fn seal_drive(
    state: &AppState,
    http: &reqwest::Client,
    ctx: &commands::ApiCtx,
    account_id: &str,
    drive: &SealTarget,
    due: Vec<DueRow<'_>>,
    memory: &mut AttemptMemory,
) -> DriveSeal {
    // Never wait behind a recovery or a password rotation; the next pass
    // tries again.
    let Ok(recovery_guard) = state.recovery_lock.try_lock() else {
        return DriveSeal::Retry;
    };
    let Ok(mnemonic) = crate::sync::remote::session_mnemonic(state) else {
        return DriveSeal::Stop;
    };
    let keys = commands::invite_seal_keys(state, account_id, &drive.label, &mnemonic, &drive.identity).await;
    drop(mnemonic);
    drop(recovery_guard);
    let keys = match keys {
        Ok(keys) => keys,
        Err(e) => {
            warn!(label = %drive.label, error = %e, "Email invite delivery could not resolve the drive key");
            return DriveSeal::Retry;
        }
    };

    let mut failed = false;
    for DueRow { invite, row, bind, pin } in due {
        // Signed out or switched mid-pass: post nothing for the old account.
        if !session_is(state, account_id) {
            return DriveSeal::Stop;
        }
        if !memory.begin(&invite.invite_id, &row.requester_pubkey) {
            continue;
        }
        // K-1: bind the invitation and pin the signer BEFORE the key leaves.
        // A lying server could keep the blob and answer an error; its answer
        // never decides what was delivered. Refused (bound to someone else,
        // or another signer pinned since the pass read the store): nothing
        // is sealed, and Approve shows why.
        let Ok(pool) = state.pool() else {
            return DriveSeal::Stop;
        };
        match super::invite_trust::record_delivery(
            pool,
            &state.invite_auto_seal.seal_lock,
            account_id,
            &invite.invite_id,
            Some(&bind),
            // Always the pin the verdict trusted: checked again in the
            // transaction, written only on first sight.
            Some(&pin),
            false,
            // The verdict rested on this device's minted record: if it is
            // gone by now, nothing is sealed.
            true,
            super::invite_trust::now_ms(),
        )
        .await
        {
            Ok(true) => {}
            Ok(false) => {
                debug!(invite_id = %invite.invite_id, "Emailed invite is bound to someone else; left for Approve");
                continue;
            }
            Err(e) => {
                warn!(invite_id = %invite.invite_id, error = %e, "Could not record the delivery; not sealing");
                memory.settle(&invite.invite_id, &row.requester_pubkey, AttemptVerdict::Forget);
                failed = true;
                continue;
            }
        }
        let result = commands::seal_invite_row(http, ctx, &drive.identity, &invite.invite_id, &row, &keys).await;
        let verdict = attempt_verdict(&result);
        memory.settle(&invite.invite_id, &row.requester_pubkey, verdict);
        match result {
            Ok(SealKeyPut::Sealed) => {
                info!(label = %drive.label, invite_id = %invite.invite_id, "Emailed invite key delivered");
                state
                    .invite_auto_seal
                    .report_delivered(&InviteKeyDelivered::for_delivery(drive, invite, &row));
            }
            Ok(SealKeyPut::AlreadySealed) => {
                debug!(invite_id = %invite.invite_id, "Emailed invite was already approved");
            }
            Ok(SealKeyPut::Stale) => {
                debug!(invite_id = %invite.invite_id, "Recipient key changed; retrying next pass");
            }
            Err(e) => {
                warn!(invite_id = %invite.invite_id, error = %e, "Emailed invite key delivery failed");
                failed |= verdict == AttemptVerdict::Forget;
            }
        }
    }
    // `keys` drops here, which zeroizes both keys.
    DriveSeal::Done { failed }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(id: &str, status: Option<&str>, pubkey: Option<&str>) -> DriveInviteInfo {
        serde_json::from_value(serde_json::json!({
            "invite_id": id,
            "role": "reader",
            "expires_at": "",
            "max_uses": 1,
            "use_count": 0,
            "revoked": false,
            "valid": true,
            "created_at": "",
            "email_status": status,
            "requester_pubkey": pubkey,
        }))
        .expect("row")
    }

    #[test]
    fn only_a_valid_row_awaiting_seal_with_a_key_is_sealed() {
        assert_eq!(
            auto_sealable(&row("a", Some("awaiting_seal"), Some(" PUB ")), false),
            Some(ApprovableInvite {
                requester_pubkey: "PUB".into(),
                path_prefix: None
            })
        );
        // Sealed rows keep their key; sealing again would 409.
        assert!(auto_sealable(&row("b", Some("sealed"), Some("PUB")), false).is_none());
        assert!(auto_sealable(&row("c", Some("sent"), None), false).is_none());
        assert!(auto_sealable(&row("d", None, Some("PUB")), false).is_none(), "a link invite");
        assert!(auto_sealable(&row("e", Some("awaiting_seal"), None), false).is_none());
        assert!(auto_sealable(&row("f", Some("awaiting_seal"), Some("   ")), false).is_none());

        let mut dead = row("g", Some("awaiting_seal"), Some("PUB"));
        dead.valid = false;
        assert!(auto_sealable(&dead, false).is_none(), "expired or spent");
        let mut revoked = row("h", Some("awaiting_seal"), Some("PUB"));
        revoked.revoked = true;
        assert!(auto_sealable(&revoked, false).is_none(), "revoked");
    }

    #[test]
    fn a_folder_invite_is_sealed_only_with_folder_collaboration_on() {
        let mut folder = row("f", Some("awaiting_seal"), Some("PUB"));
        folder.path_prefix = Some("Clients/ACME".into());
        assert!(auto_sealable(&folder, false).is_none());
        let due = auto_sealable(&folder, true).expect("due");
        assert_eq!(due.path_prefix.as_deref(), Some("Clients/ACME"), "the folder rule needs the prefix");
    }

    /// Only a row this device could still deliver on its own keeps the
    /// 15-second cadence; one left for Approve waits at the slower one.
    #[test]
    fn only_rows_auto_seal_could_deliver_keep_the_fast_cadence() {
        let sent = row("a", Some("sent"), None);
        assert!(keeps_cadence_fast(&sent, true, false), "minted here, not opened yet");
        assert!(
            !keeps_cadence_fast(&sent, false, false),
            "sent from elsewhere: only Approve can deliver it"
        );

        let opened = row("b", Some("awaiting_seal"), Some("P"));
        assert!(keeps_cadence_fast(&opened, true, true), "due this pass");
        assert!(!keeps_cadence_fast(&opened, true, false), "left for Approve, or already tried");
        assert!(!keeps_cadence_fast(&opened, false, false), "sent from elsewhere and opened");

        assert!(!keeps_cadence_fast(&row("c", Some("sealed"), Some("P")), true, true));
        assert!(!keeps_cadence_fast(&row("d", None, None), true, true));
        let mut dead = row("e", Some("awaiting_seal"), Some("P"));
        dead.valid = false;
        assert!(!keeps_cadence_fast(&dead, true, true));
        let mut revoked = row("f", Some("sent"), None);
        revoked.revoked = true;
        assert!(!keeps_cadence_fast(&revoked, true, false));
    }

    #[test]
    fn a_pair_is_tried_once_and_retried_after_stale_or_transient() {
        let mut memory = AttemptMemory::default();
        assert!(memory.begin("i", "k1"));
        memory.settle("i", "k1", attempt_verdict(&Ok(SealKeyPut::Sealed)));
        assert!(!memory.begin("i", "k1"), "no double seal");

        assert!(memory.begin("j", "k"));
        memory.settle("j", "k", attempt_verdict(&Ok(SealKeyPut::Stale)));
        assert!(memory.begin("j", "k"), "stale is retried");

        assert!(memory.begin("n", "k"));
        memory.settle("n", "k", attempt_verdict(&Err(AppError::Hcfs("offline".into()))));
        assert!(memory.begin("n", "k"), "transient is retried");

        assert!(memory.begin("x", "k"));
        memory.settle("x", "k", attempt_verdict(&Ok(SealKeyPut::AlreadySealed)));
        assert!(!memory.begin("x", "k"), "somebody else sealed it: done");

        assert!(memory.begin("bad", "k"));
        memory.settle("bad", "k", attempt_verdict(&Err(AppError::Crypto("not a key".into()))));
        assert!(!memory.begin("bad", "k"), "a key that does not parse is not hammered");

        // A rotated key is a new delivery.
        assert!(memory.begin("i", "k2"));
    }

    #[test]
    fn the_invite_key_is_published_once_per_account_per_sign_in() {
        let mut memo = InviteKeyPublishMemo::default();
        assert!(memo.needs_publish("5Alice"), "nothing published yet");

        memo.record("5Alice");
        assert!(!memo.needs_publish("5Alice"), "no second PUT every pass");
        assert!(memo.needs_publish("5Bob"), "another account publishes its own");

        // An unlock publishes again, with the master it installed.
        memo.forget("5Alice");
        assert!(memo.needs_publish("5Alice"));

        // Sign-out forgets everything.
        memo.record("5Alice");
        memo.record("5Bob");
        memo.clear();
        assert!(memo.needs_publish("5Alice") && memo.needs_publish("5Bob"));
    }

    #[tokio::test]
    async fn an_unlock_forgets_the_account_and_wakes_the_task() {
        let state = AutoSealState::default();
        state.published.lock().expect("memo").record("5Alice");

        state.unlocked("5Alice");

        assert!(state.published.lock().expect("memo").needs_publish("5Alice"));
        // The nudge is kept for the next wait, so it returns at once.
        tokio::time::timeout(Duration::from_millis(50), state.nudge.notified())
            .await
            .expect("the unlock nudged the task");
    }

    #[tokio::test]
    async fn sign_out_forgets_every_publish() {
        let state = AutoSealState::default();
        state.published.lock().expect("memo").record("5Alice");

        state.stop().await;

        assert!(state.published.lock().expect("memo").needs_publish("5Alice"));
    }

    #[test]
    fn memory_forgets_pairs_that_are_no_longer_waiting() {
        let mut memory = AttemptMemory::default();
        memory.begin("i", "k");
        memory.begin("j", "k");
        let waiting: HashSet<(String, String)> = [("j".to_string(), "k".to_string())].into();
        memory.retain_waiting(&waiting);
        assert!(!memory.contains("i", "k"));
        assert!(memory.contains("j", "k"));
    }

    #[test]
    fn cadence_is_fast_only_while_something_is_in_flight() {
        assert_eq!(next_delay(PassOutcome::Active, 0), ACTIVE_INTERVAL);
        assert_eq!(next_delay(PassOutcome::Quiet, 0), QUIET_INTERVAL);
        assert_eq!(next_delay(PassOutcome::Unavailable, 0), QUIET_INTERVAL);
        assert!(QUIET_INTERVAL >= Duration::from_mins(2) && QUIET_INTERVAL <= MAX_BACKOFF);
    }

    #[test]
    fn errors_back_off_exponentially_to_a_ceiling() {
        let delays: Vec<u64> = (1..=6).map(|n| next_delay(PassOutcome::Failed, n).as_secs()).collect();
        assert_eq!(delays, vec![30, 60, 120, 240, 300, 300]);
        assert_eq!(next_delay(PassOutcome::Failed, u32::MAX), MAX_BACKOFF, "never overflows");
        assert_eq!(next_delay(PassOutcome::Failed, 0).as_secs(), 30);
    }

    #[test]
    fn the_plan_gate_and_a_feature_off_server_are_not_errors() {
        assert!(is_unavailable(&AppError::NotReady(NotReadyKind::SharedDrivesNotEntitled)));
        assert!(is_unavailable(&AppError::NotReady(NotReadyKind::SharedDrivesUnavailable)));
        assert!(!is_unavailable(&AppError::Hcfs("offline".into())));
    }

    /// The plan answer is reused only while fresh, and a nudge (an upgrade,
    /// Manage access opened) reads it again.
    #[test]
    fn the_plan_answer_is_reused_until_stale_or_nudged() {
        let start = Instant::now();
        let mut gate = PlanGate::default();
        assert_eq!(gate.fresh(start), None, "nothing read yet");
        gate.record(false, start);
        assert_eq!(gate.fresh(start + Duration::from_secs(1)), Some(false));
        assert_eq!(gate.fresh(start + PLAN_TTL), None, "stale answers are read again");
        gate.record(true, start);
        gate.forget();
        assert_eq!(gate.fresh(start), None, "a nudge forgets the answer");
    }

    fn membership(owner: &str, hash: &str, role: &str, local: Option<&str>) -> MembershipDrive {
        MembershipDrive {
            owner_ss58: owner.into(),
            folder_hash: hash.into(),
            role: role.into(),
            display_label: format!("{owner}-drive"),
            local_label: local.map(str::to_string),
        }
    }

    /// Own drives and drives this account manages are sealed for; a drive it
    /// only views or edits, or where the role is unknown, never is.
    #[test]
    fn own_and_managed_drives_are_sealed_for_and_nothing_else() {
        let targets = seal_targets(
            "5Me",
            vec![("Team".into(), "fh1".into()), (" ".into(), "fh2".into())],
            true,
            vec![
                membership("5Ann", "fa", "manager", None),
                membership("5Bo", "fb", "writer", None),
                membership("5Cy", "fc", "reader", None),
                membership("5Di", "fd", "admin", None),
                membership("5Me", "fe", "manager", None),
                membership("5Ed", "ff", "manager", Some("synced-here")),
            ],
        );
        let seen: Vec<(&str, &str, bool, &str)> = targets
            .iter()
            .map(|t| {
                (
                    t.identity.wire_ss58.as_str(),
                    t.identity.wire_folder_hash.as_str(),
                    t.identity.is_member,
                    t.label.as_str(),
                )
            })
            .collect();
        assert_eq!(
            seen,
            [
                ("5Me", "fh1", false, "Team"),
                ("5Ann", "fa", true, "5Ann-drive"),
                ("5Ed", "ff", true, "synced-here"),
            ]
        );
        // A managed drive names its owner on the wire.
        assert_eq!(commands::member_owner(&targets[1].identity), Some("5Ann"));
        assert_eq!(commands::member_owner(&targets[0].identity), None);
        assert_eq!(targets[2].name, "5Ed-drive", "the toast uses the owner's name for the drive");
    }

    /// This account's plan gates its own drives only: a drive it manages
    /// follows the owner's plan, which the server enforces.
    #[test]
    fn this_accounts_plan_never_holds_back_a_managed_drive() {
        let targets = seal_targets(
            "5Me",
            vec![("Team".into(), "fh1".into())],
            false,
            vec![membership("5Ann", "fa", "manager", None)],
        );
        assert_eq!(targets.len(), 1);
        assert!(targets[0].identity.is_member);
    }

    /// Automatic delivery seals exactly what Approve and a link would: the
    /// derived file key for a folder invitation, the entropy for a drive.
    #[test]
    fn folder_invites_carry_the_derived_key_like_approve() {
        use crate::sync::remote::DriveKeyMaterial;
        use zeroize::Zeroizing;
        let phrase = Zeroizing::new(
            "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon \
             abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon art"
                .to_string(),
        );
        let keys = commands::InviteSealKeys::from_material(DriveKeyMaterial::Phrase(phrase.clone())).expect("keys");
        let folder = keys.key_for(true).expect("folder");
        let drive = keys.key_for(false).expect("drive");
        assert_eq!(
            *folder,
            crate::sync::remote::encryption_key_from_phrase(&phrase).expect("derived"),
            "a folder invitation gets the derived key"
        );
        assert_eq!(*drive, *super::super::grant::entropy_from_phrase(&phrase).expect("entropy"));
        assert_ne!(*folder, *drive);

        // A folder grant holder has only the derived key.
        let holder = commands::InviteSealKeys::from_material(DriveKeyMaterial::FileKey(folder.clone())).expect("holder");
        assert_eq!(*holder.key_for(true).expect("folder"), *folder);
        assert!(matches!(holder.key_for(false), Err(AppError::Validation(_))));
    }

    #[test]
    fn delivered_event_wire_keys_are_pinned() {
        let payload = InviteKeyDelivered {
            label: "Team".into(),
            folder_hash: "fh".into(),
            invite_id: "i".into(),
            recipient_email: None,
            path_prefix: Some("A".into()),
        };
        let json = serde_json::to_value(&payload).expect("json");
        assert_eq!(
            json,
            serde_json::json!({"label":"Team","folderHash":"fh","inviteId":"i","pathPrefix":"A"})
        );
    }

    /// A delivery names the recipient's email address, so it goes only to
    /// the channel the main window handed over: no app event is emitted that
    /// another webview's untargeted listener could hear, and no other window
    /// may hand a channel over.
    #[test]
    fn deliveries_reach_only_the_main_windows_channel() {
        use std::sync::Mutex;
        use tauri::Listener;

        let app = tauri::test::mock_app();
        let heard_any: Arc<Mutex<u32>> = Arc::default();
        {
            let heard_any = Arc::clone(&heard_any);
            app.listen_any("shared-drive:invite-key-delivered", move |_| {
                *heard_any.lock().expect("heard") += 1;
            });
        }
        let on_channel: Arc<Mutex<Vec<String>>> = Arc::default();
        let channel = {
            let on_channel = Arc::clone(&on_channel);
            Channel::new(move |body| {
                if let tauri::ipc::InvokeResponseBody::Json(json) = body {
                    on_channel.lock().expect("channel").push(json);
                }
                Ok(())
            })
        };

        let auto = AutoSealState::default();
        let payload = InviteKeyDelivered {
            label: "Team".into(),
            folder_hash: "fh".into(),
            invite_id: "i".into(),
            recipient_email: Some("ada@example.com".into()),
            path_prefix: None,
        };
        // Before any start there is nowhere to report, and nothing is broadcast.
        auto.report_delivered(&payload);
        assert!(on_channel.lock().expect("channel").is_empty());

        auto.set_notices(channel);
        auto.report_delivered(&payload);
        let sent = on_channel.lock().expect("channel");
        assert_eq!(sent.len(), 1);
        assert!(sent[0].contains("ada@example.com"));
        assert_eq!(*heard_any.lock().expect("heard"), 0, "nothing went out as an app event");

        assert!(may_receive_deliveries("main"));
        for other in ["tray-panel", "capture", "", "Main"] {
            assert!(!may_receive_deliveries(other), "{other}");
        }
    }

    /// The notice names the folder the key was sealed for (this device's
    /// record), not the server's spelling of it.
    #[test]
    fn a_delivery_notice_names_the_folder_it_was_sealed_for() {
        let drive = SealTarget {
            label: "local".into(),
            name: "Team".into(),
            identity: crate::sync::identity::DriveIdentity {
                wire_ss58: "owner".into(),
                wire_folder_hash: "fh".into(),
                is_member: false,
            },
        };
        let mut invite = row("i", Some("awaiting_seal"), Some("PUB"));
        invite.path_prefix = Some("/Clients/".into());
        invite.recipient_email = Some("ada@example.com".into());
        let sealed = ApprovableInvite {
            requester_pubkey: "PUB".into(),
            path_prefix: Some("Clients".into()),
        };
        let notice = InviteKeyDelivered::for_delivery(&drive, &invite, &sealed);
        assert_eq!(
            notice,
            InviteKeyDelivered {
                label: "Team".into(),
                folder_hash: "fh".into(),
                invite_id: "i".into(),
                recipient_email: Some("ada@example.com".into()),
                path_prefix: Some("Clients".into()),
            }
        );
    }

    // =========================================================================
    // K-1: what this task seals on its own
    // =========================================================================

    /// A vector from the shared known answers (`invite_trust`'s copy).
    fn vector(name: &str) -> serde_json::Value {
        let file: serde_json::Value = serde_json::from_str(include_str!("invite_key_binding_vectors.json")).expect("vectors");
        file["vectors"]
            .as_array()
            .expect("array")
            .iter()
            .find(|v| v["name"] == name)
            .cloned()
            .expect("vector")
    }

    fn claimed(name: &str, signed: bool, path_prefix: Option<&str>) -> DriveInviteInfo {
        let v = vector(name);
        serde_json::from_value(serde_json::json!({
            "invite_id": "inv-1",
            "role": "reader",
            "expires_at": "",
            "max_uses": 1,
            "use_count": 0,
            "revoked": false,
            "valid": true,
            "created_at": "",
            "email_status": "awaiting_seal",
            "requester_ss58": v["account_ss58"],
            "requester_pubkey": v["x25519_b64"],
            "key_signature": if signed { v["signature_b64"].clone() } else { serde_json::Value::Null },
            "key_signer": if signed { v["signer_ss58"].clone() } else { serde_json::Value::Null },
            "path_prefix": path_prefix,
        }))
        .expect("row")
    }

    const OWNER: &str = "5EHgWw2Af1pnoc7f1A8bfmM97W3DAYW8xr82RfhLL9oAabAe";

    async fn store() -> sqlx::SqlitePool {
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("pool");
        sqlx::query(super::super::invite_trust::CREATE_MINTED_TABLE)
            .execute(&pool)
            .await
            .expect("minted");
        sqlx::query(super::super::invite_trust::CREATE_PINS_TABLE)
            .execute(&pool)
            .await
            .expect("pins");
        pool
    }

    fn drive() -> super::super::invite_trust::DriveRef {
        super::super::invite_trust::DriveRef::new(OWNER, "fh")
    }

    async fn due(pool: &sqlx::SqlitePool, invite: &DriveInviteInfo) -> Option<(Option<String>, bool)> {
        let row = auto_sealable(invite, true)?;
        delivery_for(pool, "me", &drive(), invite, row)
            .await
            .map(|d| (d.row.path_prefix, !d.pin.signer.is_empty()))
    }

    #[tokio::test]
    async fn only_a_signed_claim_on_an_invitation_minted_here_is_sealed_on_its_own() {
        let pool = store().await;
        let signed = claimed("self", true, None);
        // Not minted on this device: left for Approve.
        assert_eq!(due(&pool, &signed).await, None);

        super::super::invite_trust::record_minted(&pool, "me", "inv-1", &drive(), None, super::super::invite_trust::now_ms())
            .await
            .expect("record");
        assert_eq!(due(&pool, &signed).await, Some((None, true)), "sealed, and pins the account to itself");
        // The same row unsigned, or with a forged zero signer: never.
        assert_eq!(due(&pool, &claimed("self", false, None)).await, None);
        assert_eq!(due(&pool, &claimed("zero-signer-forgery", true, None)).await, None);
    }

    #[tokio::test]
    async fn the_folder_sealed_for_is_the_local_record_and_never_widened() {
        let pool = store().await;
        super::super::invite_trust::record_minted(&pool, "me", "inv-1", &drive(), Some("Clients"), super::super::invite_trust::now_ms())
            .await
            .expect("record");
        // The server lists the folder invitation as a whole-drive one.
        assert_eq!(due(&pool, &claimed("self", true, None)).await, None);
        // Listed for the folder (spelled with slashes): sealed for the record's.
        assert_eq!(
            due(&pool, &claimed("self", true, Some("/Clients/"))).await,
            Some((Some("Clients".into()), true))
        );
    }

    #[tokio::test]
    async fn an_invitation_minted_for_another_owners_drive_is_not_sealed() {
        let pool = store().await;
        let elsewhere = super::super::invite_trust::DriveRef::new("5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH", "fh");
        super::super::invite_trust::record_minted(&pool, "me", "inv-1", &elsewhere, None, super::super::invite_trust::now_ms())
            .await
            .expect("record");
        assert_eq!(due(&pool, &claimed("self", true, None)).await, None);
    }

    /// The pin the verdict trusted is checked again when the delivery is
    /// recorded: a pin that moved in between (an Approve anyway for another
    /// signer) stops the seal.
    #[tokio::test]
    async fn a_pin_that_moved_after_the_verdict_stops_the_delivery() {
        use super::super::invite_trust as trust;
        let pool = store().await;
        let lock = tokio::sync::Mutex::new(());
        trust::record_minted(&pool, "me", "inv-1", &drive(), None, trust::now_ms())
            .await
            .expect("record");
        let invite = claimed("delegated", true, None);
        // The account is already pinned to this signer (seen before), so
        // the verdict writes no new pin but still expects this one.
        let first = delivery_for(&pool, "me", &drive(), &invite, auto_sealable(&invite, true).expect("sealable"))
            .await
            .expect("due");
        assert!(
            trust::record_delivery(&pool, &lock, "me", "seen", None, Some(&first.pin), false, false, trust::now_ms())
                .await
                .expect("pin")
        );
        let due = delivery_for(&pool, "me", &drive(), &invite, auto_sealable(&invite, true).expect("sealable"))
            .await
            .expect("due");
        // Meanwhile the account is pinned to another signer.
        let moved = trust::Pin {
            account: due.pin.account.clone(),
            signer: "ab".repeat(32),
        };
        assert!(
            trust::record_delivery(&pool, &lock, "me", "other", None, Some(&moved), true, false, trust::now_ms())
                .await
                .expect("move")
        );
        assert!(
            !trust::record_delivery(&pool, &lock, "me", "inv-1", Some(&due.bind), Some(&due.pin), false, true, trust::now_ms())
                .await
                .expect("checked"),
            "the delivery is refused"
        );
        assert!(
            trust::minted_invite(&pool, "me", "inv-1", trust::now_ms())
                .await
                .expect("read")
                .expect("m")
                .bound
                .is_none(),
            "nothing bound"
        );
    }
}
