//! Alpha → hAlpha bridge: the 4-step ink! deposit flow on Bittensor.
//!
//! 1. `Proxy.add_proxy(contract, Any)` so the bridge contract can stake for the
//!    caller (skipped when the grant already exists; fails fast if the storage
//!    pre-check cannot complete).
//! 2. Dry-run `deposit(amount, hotkey)` via the `ContractsApi.call` runtime API
//!    to get gas + storage deposit and surface a revert reason before paying.
//! 3. Submit `Contracts.call` with doubled gas + the dry-run storage deposit.
//! 4. `Proxy.remove_proxy(contract, Any)` to revoke the escrow grant — in the
//!    background when this call created it and the deposit is final, or
//!    deferred while an unconfirmed extrinsic may still be pending (see the
//!    proxy grant lifecycle notes below).
//!
//! Construction + signing live here so the wallet never blind-signs renderer
//! bytes. Mirrors the flow of the bridge contract's integration tests.

use std::collections::HashMap;
use std::future::Future;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use subxt::blocks::ExtrinsicEvents;
use subxt::ext::codec::{Decode, Encode};
use subxt::utils::{AccountId32, MultiAddress};
use subxt::{OnlineClient, PolkadotConfig};
use subxt_signer::sr25519::Keypair;
use tokio::sync::OwnedMutexGuard;
use tokio::task::AbortHandle;
use tokio::time::Instant;

use super::runtime::bittensor;
use super::runtime::bittensor::runtime_types::{
    pallet_contracts::primitives::StorageDeposit, sp_weights::weight_v2::Weight, subtensor_runtime_common::ProxyType,
};
use super::{client, config, contract, convert, types::BridgeOutcome};
use crate::blockchain::helpers::{
    AnchoredSubmission, MORTAL_PERIOD_BLOCKS, TrackedSubmission, get_signer_and_address, latest_finalized_block_number, submit_tracked_bounded,
};
use crate::blockchain::types::TxOutcome;
use crate::error::{AppError, Result};

/// Double a dry-run gas estimate (TS `doubleGas`) for headroom.
fn double_weight(w: &Weight) -> Weight {
    Weight {
        ref_time: w.ref_time.saturating_mul(2),
        proof_size: w.proof_size.saturating_mul(2),
    }
}

/// The storage-deposit limit to pass to the real call: the dry-run's charge (a
/// `Refund` means no charge → no limit needed). Mirrors TS `clampStorageDeposit`.
/// The chain's balance type is `u64`.
fn storage_limit(sd: &StorageDeposit<u64>) -> Option<u64> {
    match sd {
        StorageDeposit::Charge(c) => Some(*c),
        StorageDeposit::Refund(_) => None,
    }
}

/// ink! `deposit` call data: selector ++ SCALE(amount, hotkey).
fn deposit_input(amount: u128, hotkey: &AccountId32) -> Vec<u8> {
    let mut data = config::DEPOSIT_SELECTOR.to_vec();
    amount.encode_to(&mut data);
    hotkey.encode_to(&mut data);
    data
}

// ---------------------------------------------------------------------------
// Temporary proxy grant lifecycle
//
// The deposit needs the bridge contract to hold an `Any` proxy over the
// signer while `Contracts.call` executes. The rules:
//
// * Deposits are serialised per signer ([`DepositRegistry`], owned by
//   `AppState`), so one deposit can never remove a grant another deposit of
//   the same wallet is using.
// * Step 1 fails fast if the finalized `Proxy.Proxies` pre-check errors, so a
//   degraded RPC can never cause an unconfirmed `add_proxy` to be mistaken for
//   a grant this call owns.
// * A deposit revokes immediately (`RevokeNow`) only a grant it created itself
//   when the deposit reached a final outcome. If immediate revocation fails or
//   times out (leaving either the grant active or a `remove_proxy` in flight),
//   it falls back to deferred cleanup so the `ProxyType::Any` grant is never
//   silently left behind.
// * A grant this flow creates is also recorded in SQLite
//   ([`super::pending_cleanup`]) before `add_proxy` is signed, and the record
//   is deleted only once the grant is confirmed gone. Sign-in replays the
//   records of the account whose key it loads
//   ([`replay_pending_cleanups_on_sign_in`]), so sign-out or quit during the
//   settle window cannot strand a grant.
// * When `add_proxy` itself is `Unconfirmed`, or the deposit is
//   `SubmittedUnconfirmed`, cleanup is deferred (`extend_deadline: true`) until
//   both [`PENDING_SETTLE_WINDOW`] and `anchor + MORTAL_PERIOD_BLOCKS` have
//   passed, aborting any superseded deferred task so sleeping tasks and cloned
//   `Keypair`s never pile up.
// * The app removes only grants it created. A grant counts as app-created if,
//   and only if, a `bridge_proxy_cleanups` record exists for that wallet.
//   When the grant already existed (`PreExisting`) and has a record (a
//   leftover from an earlier deposit), deferred cleanup is ensured
//   (`extend_deadline: false` unless this deposit left an unconfirmed
//   extrinsic) without pushing out an already-pending deadline. When it has no
//   record (the user made it, e.g. in the web console), it is left in place.
// * A deferred cleanup that cannot read `Proxy.Proxies` removes the grant
//   only when a record for that wallet exists; with none it does nothing.
// * On logout (`logout_full`), [`DepositRegistry::cancel_all`] aborts every
//   pending or in-flight cleanup task and advances the registry's sign-out
//   epoch. A deposit captures the epoch when it starts; once it has moved, the
//   deposit signs nothing more and spawns no cleanup, and no background task
//   signs either. The persisted record keeps the grant's removal for the next
//   sign-in.
// ---------------------------------------------------------------------------

/// Bittensor's target block time.
const BITTENSOR_BLOCK_SECS: u64 = 12;

/// How long after "now" an extrinsic signed up to now can still be included:
/// the mortal era of [`submit_tracked`] in blocks, plus two minutes of margin
/// for slow blocks. After this (and once finalized height reaches
/// `anchor + MORTAL_PERIOD_BLOCKS`), an unconfirmed extrinsic has either landed
/// or can never land, so the grant it relied on is safe to remove.
const PENDING_SETTLE_WINDOW: Duration = Duration::from_secs(MORTAL_PERIOD_BLOCKS * BITTENSOR_BLOCK_SECS + 120);

/// End-to-end bound on each extrinsic this deposit signs (`add_proxy`,
/// `Contracts.call`, `remove_proxy`), since the deposit holds the wallet's
/// lock while it waits. Bridge-only: other signing paths are unbounded.
const DEPOSIT_SUBMIT_TIMEOUT: Duration = Duration::from_mins(2);

/// Upper bound on a background revocation: two [`REVOKE_ATTEMPT_TIMEOUT`]
/// attempts plus one reconnect and one storage check, each bounded by
/// [`RPC_READ_TIMEOUT`] (asserted below). The signer's deposit lock is held
/// for at most this long after a deposit returns.
const REVOKE_TIMEOUT: Duration = Duration::from_mins(3);

/// Per-attempt timeout inside [`revoke_proxy_best_effort`] so a stalled
/// WebSocket on Attempt 1 never starves the fresh-connection Attempt 2 inside
/// [`REVOKE_TIMEOUT`].
const REVOKE_ATTEMPT_TIMEOUT: Duration = Duration::from_secs(65);

/// Timeout for single read-only RPC calls and connects (`Proxy.Proxies`,
/// finalized block header, contract nonce query, a fresh WebSocket) so a
/// stalled connection never holds the per-signer deposit lock indefinitely.
const RPC_READ_TIMEOUT: Duration = Duration::from_secs(20);

// The whole revocation (attempt, reconnect, re-check, attempt) fits its budget.
const _: () = assert!(REVOKE_ATTEMPT_TIMEOUT.as_secs() * 2 + RPC_READ_TIMEOUT.as_secs() * 2 < REVOKE_TIMEOUT.as_secs());

/// Timeout for the Step 2 `ContractsApi.call` dry-run RPC.
const DRY_RUN_TIMEOUT: Duration = Duration::from_secs(30);

/// How long a new deposit waits for an earlier one from the same wallet (or
/// its background cleanup) before giving up with a "try again" error. Kept
/// short so the UI stays responsive.
const DEPOSIT_LOCK_WAIT: Duration = Duration::from_secs(15);

/// Bounded reconnect attempts in [`remove_grant_if_present`] when a deferred
/// cleanup wakes up.
const DEFERRED_CONNECT_ATTEMPTS: usize = 3;

/// Delay between reconnect retries in [`remove_grant_if_present`].
const DEFERRED_CONNECT_BACKOFF: Duration = Duration::from_secs(5);

/// Maximum extra re-sleep polls in [`remove_grant_if_present`] when the chain's
/// finalized block height has not yet passed the recorded mortal-era expiry.
const MAX_BLOCK_SETTLE_POLLS: usize = 4;

/// Sleep duration between finalized block height polls during a chain stall.
const BLOCK_SETTLE_POLL_INTERVAL: Duration = Duration::from_secs(15);

/// Upper bound on one deferred cleanup run: bounded connect retries, the
/// block-height polls, the grant check, and a full revocation (asserted below).
/// A run that hits it keeps its persisted record for a later retry.
const DEFERRED_CLEANUP_TIMEOUT: Duration = Duration::from_mins(8);

const _: () = {
    let rpc = RPC_READ_TIMEOUT.as_secs();
    let connects = DEFERRED_CONNECT_ATTEMPTS as u64 * rpc + (DEFERRED_CONNECT_ATTEMPTS as u64 - 1) * DEFERRED_CONNECT_BACKOFF.as_secs();
    let polls = (MAX_BLOCK_SETTLE_POLLS as u64 + 1) * rpc + MAX_BLOCK_SETTLE_POLLS as u64 * BLOCK_SETTLE_POLL_INTERVAL.as_secs();
    assert!(connects + polls + rpc + REVOKE_TIMEOUT.as_secs() < DEFERRED_CLEANUP_TIMEOUT.as_secs());
};

/// Ticket returned by [`DepositRegistry::take_due_cleanup`] when a deferred
/// cleanup task is ready to execute.
struct DueCleanup {
    not_before_block: Option<u64>,
}

/// Per-signer deposit lock, deferred cleanup deadline/block height, and abort
/// handles for active background cleanup tasks.
#[derive(Default)]
struct SignerSlot {
    lock: Arc<tokio::sync::Mutex<()>>,
    /// The deferred cleanup may run only at or after this instant. Extended
    /// (never shortened) whenever a new unconfirmed extrinsic may still rely
    /// on the grant; cleared when immediate revocation confirms removal, when
    /// deferred cleanup finishes, or on logout.
    cleanup_not_before: Option<Instant>,
    /// Finalized block number at or after which every unconfirmed extrinsic
    /// covered by this deferred cleanup has expired (`anchor + MORTAL_PERIOD_BLOCKS`).
    cleanup_not_before_block: Option<u64>,
    /// Monotonic per-signer task id used to ignore stale task teardowns.
    next_task_id: u64,
    /// Id of the active or sleeping deferred cleanup task, if any.
    deferred_task_id: Option<u64>,
    /// Abort handle of the active or sleeping deferred cleanup task.
    deferred_task: Option<AbortHandle>,
    /// Id of the active immediate `RevokeNow` task, if any.
    revoke_task_id: Option<u64>,
    /// Abort handle of the active immediate `RevokeNow` task.
    revoke_task: Option<AbortHandle>,
}

/// Process-scoped registry of bridge-deposit state, keyed by signer SS58.
/// Owned by [`crate::app_state::AppState`].
#[derive(Default)]
pub struct DepositRegistry {
    slots: std::sync::Mutex<HashMap<String, SignerSlot>>,
    /// Sign-out epoch, advanced by [`Self::cancel_all`] while the `slots`
    /// lock is held. A deposit or task holding an older epoch must not sign,
    /// broadcast, or spawn anything.
    epoch: AtomicU64,
}

impl DepositRegistry {
    /// Create an empty registry.
    pub fn new() -> Self {
        Self::default()
    }

    /// The current sign-out epoch. A deposit captures it before it signs
    /// anything and passes it to everything that may sign later.
    pub fn epoch(&self) -> u64 {
        self.epoch.load(Ordering::SeqCst)
    }

    /// Whether no sign-out has happened since `epoch` was captured.
    fn is_current(&self, epoch: u64) -> bool {
        self.epoch() == epoch
    }

    /// `Err` once the user has signed out since `epoch` was captured.
    fn ensure_current(&self, epoch: u64) -> Result<()> {
        if self.is_current(epoch) {
            Ok(())
        } else {
            Err(AppError::Auth("You signed out while this bridge transfer was in progress.".into()))
        }
    }

    fn slots(&self) -> std::sync::MutexGuard<'_, HashMap<String, SignerSlot>> {
        // A poisoned map only means a panic elsewhere mid-update; the data is
        // a lock handle, deadlines, and abort handles, all still meaningful.
        self.slots.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn lock_for(&self, signer: &str) -> Arc<tokio::sync::Mutex<()>> {
        Arc::clone(&self.slots().entry(signer.to_owned()).or_default().lock)
    }

    /// Wait up to `wait` for exclusive use of `signer`'s proxy grant.
    async fn acquire(&self, signer: &str, wait: Duration) -> Result<OwnedMutexGuard<()>> {
        tokio::time::timeout(wait, self.lock_for(signer).lock_owned())
            .await
            .map_err(|_| AppError::Validation("Another bridge transfer from this wallet is still finishing. Please try again in a moment.".into()))
    }

    /// Reserve the immediate `RevokeNow` task slot for `signer`, or `None`
    /// when a sign-out has happened since `epoch`.
    fn prepare_revoke(&self, signer: &str, epoch: u64) -> Option<u64> {
        let mut slots = self.slots();
        if !self.is_current(epoch) {
            return None;
        }
        let slot = slots.entry(signer.to_owned()).or_default();
        if let Some(prev) = slot.revoke_task.take() {
            prev.abort();
        }
        slot.next_task_id = slot.next_task_id.wrapping_add(1).max(1);
        let id = slot.next_task_id;
        slot.revoke_task_id = Some(id);
        Some(id)
    }

    /// Attach the spawned `RevokeNow` task's abort handle, immediately aborting
    /// it if `cancel_all` or a newer task already superseded `id`.
    fn attach_revoke_handle(&self, signer: &str, id: u64, handle: AbortHandle) {
        let mut slots = self.slots();
        if let Some(slot) = slots.get_mut(signer)
            && slot.revoke_task_id == Some(id)
        {
            slot.revoke_task = Some(handle);
            return;
        }
        handle.abort();
    }

    /// Clear the immediate `RevokeNow` task slot when `id` finishes.
    fn finish_revoke_task(&self, signer: &str, id: u64) {
        let mut slots = self.slots();
        if let Some(slot) = slots.get_mut(signer)
            && slot.revoke_task_id == Some(id)
        {
            slot.revoke_task_id = None;
            slot.revoke_task = None;
        }
    }

    /// Reserve a deferred cleanup slot for `signer`.
    ///
    /// - When `extend_deadline` is `false` and a deferred cleanup task is
    ///   already active/pending, returns `None` without extending the deadline
    ///   or disturbing the existing task.
    /// - Otherwise, extends `cleanup_not_before` (never shortens it) and
    ///   `cleanup_not_before_block`, aborts any superseded deferred task so
    ///   sleeping tasks and cloned `Keypair`s never pile up, assigns a fresh
    ///   task id, and returns `Some((task_id, effective_deadline))`.
    /// - Returns `None` when a sign-out has happened since `epoch`.
    fn prepare_deferred(
        &self,
        signer: &str,
        not_before: Instant,
        not_before_block: Option<u64>,
        extend_deadline: bool,
        epoch: u64,
    ) -> Option<(u64, Instant)> {
        let mut slots = self.slots();
        if !self.is_current(epoch) {
            return None;
        }
        let slot = slots.entry(signer.to_owned()).or_default();
        if !extend_deadline && slot.deferred_task_id.is_some() {
            return None;
        }
        if let Some(prev) = slot.deferred_task.take() {
            prev.abort();
        }
        let effective = slot.cleanup_not_before.map_or(not_before, |d| d.max(not_before));
        slot.cleanup_not_before = Some(effective);
        if let Some(block) = not_before_block {
            slot.cleanup_not_before_block = Some(slot.cleanup_not_before_block.map_or(block, |b| b.max(block)));
        }
        slot.next_task_id = slot.next_task_id.wrapping_add(1).max(1);
        let id = slot.next_task_id;
        slot.deferred_task_id = Some(id);
        Some((id, effective))
    }

    /// Attach the spawned deferred cleanup task's abort handle, immediately
    /// aborting it if `cancel_all`, `clear_deferred`, or a newer deferral
    /// already superseded `id`.
    fn attach_deferred_handle(&self, signer: &str, id: u64, handle: AbortHandle) {
        let mut slots = self.slots();
        if let Some(slot) = slots.get_mut(signer)
            && slot.deferred_task_id == Some(id)
        {
            slot.deferred_task = Some(handle);
            return;
        }
        handle.abort();
    }

    /// Whether deferred cleanup task `id` is due at `now`. When due, clears the
    /// deadline and returns `Some(DueCleanup)` while keeping the task's abort
    /// handle registered until the task finishes (so `cancel_all` can still
    /// abort an executing cleanup on logout).
    fn take_due_cleanup(&self, signer: &str, now: Instant, id: u64, epoch: u64) -> Option<DueCleanup> {
        let mut slots = self.slots();
        if !self.is_current(epoch) {
            return None;
        }
        let slot = slots.get_mut(signer)?;
        if slot.deferred_task_id != Some(id) {
            return None;
        }
        match slot.cleanup_not_before {
            Some(deadline) if deadline <= now => {
                slot.cleanup_not_before = None;
                Some(DueCleanup {
                    not_before_block: slot.cleanup_not_before_block.take(),
                })
            }
            _ => None,
        }
    }

    /// Clear the deferred task slot when task `id` exits (normally or via
    /// abort), provided no newer task has replaced it.
    fn finish_deferred_task(&self, signer: &str, id: u64) {
        let mut slots = self.slots();
        if let Some(slot) = slots.get_mut(signer)
            && slot.deferred_task_id == Some(id)
        {
            slot.deferred_task_id = None;
            slot.deferred_task = None;
            slot.cleanup_not_before = None;
            slot.cleanup_not_before_block = None;
        }
    }

    /// Abort any pending deferred cleanup and clear stale deadlines for
    /// `signer` once immediate revocation proves the grant is gone on-chain.
    fn clear_deferred(&self, signer: &str) {
        let mut slots = self.slots();
        if let Some(slot) = slots.get_mut(signer) {
            if let Some(handle) = slot.deferred_task.take() {
                handle.abort();
            }
            slot.deferred_task_id = None;
            slot.cleanup_not_before = None;
            slot.cleanup_not_before_block = None;
        }
    }

    /// Abort every pending or in-flight background bridge proxy cleanup task
    /// (both immediate revocations and deferred cleanups), clear their
    /// deadlines, and advance the sign-out epoch.
    ///
    /// Invoked from [`crate::auth::logout::logout_full`] so raw `Keypair`s
    /// cloned into sleeping or retrying tasks are immediately dropped, and a
    /// deposit still in flight signs nothing more and spawns no new task.
    pub fn cancel_all(&self) {
        let mut slots = self.slots();
        // Advanced under the `slots` lock, so no `prepare_*` can slip a task
        // in between the epoch check and this abort sweep.
        self.epoch.fetch_add(1, Ordering::SeqCst);
        for slot in slots.values_mut() {
            if let Some(handle) = slot.deferred_task.take() {
                handle.abort();
            }
            if let Some(handle) = slot.revoke_task.take() {
                handle.abort();
            }
            slot.deferred_task_id = None;
            slot.revoke_task_id = None;
            slot.cleanup_not_before = None;
            slot.cleanup_not_before_block = None;
        }
    }
}

/// Drop guard that clears a background task's slot when the task completes,
/// panics, or is aborted, ensuring stale handles never linger.
struct TaskSlotGuard {
    registry: Arc<DepositRegistry>,
    signer: String,
    id: u64,
    is_deferred: bool,
}

impl TaskSlotGuard {
    fn revoke(registry: Arc<DepositRegistry>, signer: String, id: u64) -> Self {
        Self {
            registry,
            signer,
            id,
            is_deferred: false,
        }
    }

    fn deferred(registry: Arc<DepositRegistry>, signer: String, id: u64) -> Self {
        Self {
            registry,
            signer,
            id,
            is_deferred: true,
        }
    }
}

impl Drop for TaskSlotGuard {
    fn drop(&mut self) {
        if self.is_deferred {
            self.registry.finish_deferred_task(&self.signer, self.id);
        } else {
            self.registry.finish_revoke_task(&self.signer, self.id);
        }
    }
}

/// Who put the active proxy grant in place.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum ProxyGrant {
    /// This deposit's `add_proxy` created it; this deposit revokes it.
    Created,
    /// It existed before this deposit. `recorded` says whether a
    /// `bridge_proxy_cleanups` record exists for the wallet: only then did
    /// this app create it (an earlier deposit whose removal did not finish),
    /// and only then is it removed, by the deferred cleanup. Without a record
    /// it is the user's own and is never touched; grants older than the table
    /// have no record either and are deliberately left alone.
    PreExisting { recorded: bool },
}

/// Outcome of the `Proxy.add_proxy` setup step.
#[derive(Debug, PartialEq, Eq)]
enum AddProxyOutcome {
    /// A grant is in place; carries who created it.
    Active(ProxyGrant),
    /// Proxy definitely did not land on-chain; abort before touching the contract.
    Failed(String),
    /// Submission reached the network but finalization was not observed; the
    /// proxy may still be in the mempool/unfinalized, so abort the deposit and
    /// defer cleanup until its mortal era has expired.
    Unconfirmed(String),
}

/// Whether a decoded `subxt` module dispatch error string is `Proxy::Duplicate`.
fn is_proxy_duplicate(reason: &str) -> bool {
    reason.contains("Proxy::Duplicate")
}

/// Whether a decoded `subxt` module dispatch error string is `Proxy::NotFound`.
fn is_proxy_not_found(reason: &str) -> bool {
    reason.contains("Proxy::NotFound")
}

/// Classify a tracked `add_proxy` submission. A `Proxy::Duplicate` means
/// another grant already exists (it raced the pre-check), so it is not this
/// call's to revoke immediately; `recorded` is whether a record for the
/// wallet existed before this deposit wrote its own.
fn classify_add_proxy(submission: &TrackedSubmission, recorded: bool) -> AddProxyOutcome {
    match submission {
        TrackedSubmission::Finalized { .. } => AddProxyOutcome::Active(ProxyGrant::Created),
        TrackedSubmission::FinalizedFailed { reason, .. } if is_proxy_duplicate(reason) => {
            AddProxyOutcome::Active(ProxyGrant::PreExisting { recorded })
        }
        TrackedSubmission::FinalizedFailed { reason, .. } => AddProxyOutcome::Failed(format!("add_proxy failed on-chain: {reason}")),
        TrackedSubmission::RejectedAtSubmission { reason } => AddProxyOutcome::Failed(format!("add_proxy rejected: {reason}")),
        TrackedSubmission::SubmittedUnconfirmed { tx_hash, reason } => {
            AddProxyOutcome::Unconfirmed(format!("add_proxy unconfirmed ({tx_hash}): {reason}"))
        }
    }
}

/// What to do with the grant once the deposit has an outcome.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum GrantCleanup {
    /// No grant was added by this call; nothing to do.
    Nothing,
    /// Remove the grant we created now (in the background), falling back to
    /// deferred cleanup if immediate revocation fails or times out.
    RevokeNow,
    /// Leave the grant in place until [`PENDING_SETTLE_WINDOW`] and
    /// `anchor + MORTAL_PERIOD_BLOCKS` have passed, then remove it if still
    /// present.
    ///
    /// - `extend_deadline: true` when this call signed an extrinsic whose
    ///   outcome is unconfirmed (`add_proxy` or `Contracts.call`) — pushes the
    ///   deadline out and aborts any superseded deferred task.
    /// - `extend_deadline: false` when the grant pre-existed with a record and
    ///   this deposit did not leave a new unconfirmed extrinsic — ensures a deferred cleanup
    ///   is scheduled if none is active, without extending an existing deadline.
    Defer { extend_deadline: bool },
}

/// Result of a best-effort `Proxy.remove_proxy` revocation attempt.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RevokeOutcome {
    /// Proven absent on-chain: `remove_proxy` finalized, finalized with
    /// `Proxy::NotFound`, or a post-attempt finalized storage check returned
    /// `Ok(false)`.
    ConfirmedRemoved,
    /// Revocation failed, timed out, or could not be confirmed finalized; the
    /// grant may still be active (or a `remove_proxy` may still be in flight in
    /// the mempool), so a deferred cleanup must verify and remove it later.
    UnconfirmedOrFailed,
}

/// Decide the grant's fate from the deposit outcome.
///
/// A `SubmittedUnconfirmed` deposit may still execute and needs the grant, so
/// removal is deferred with `extend_deadline: true`. A recorded pre-existing
/// grant with a final/reverted deposit is deferred with `extend_deadline:
/// false` (so we schedule cleanup if none is pending, without pushing out an
/// existing deadline indefinitely). A pre-existing grant with no record is not
/// the app's, so it is never removed. Every other outcome on a grant this call
/// created is final, so it is revoked straight away.
fn plan_cleanup(grant: ProxyGrant, outcome: &Result<BridgeOutcome>) -> GrantCleanup {
    let unconfirmed = matches!(
        outcome,
        Ok(BridgeOutcome {
            outcome: TxOutcome::SubmittedUnconfirmed { .. },
            ..
        })
    );
    match (grant, unconfirmed) {
        (ProxyGrant::PreExisting { recorded: false }, _) => GrantCleanup::Nothing,
        (ProxyGrant::Created, false) => GrantCleanup::RevokeNow,
        (_, true) => GrantCleanup::Defer { extend_deadline: true },
        (ProxyGrant::PreExisting { recorded: true }, false) => GrantCleanup::Defer { extend_deadline: false },
    }
}

/// Ensure the grant (`add`), run the deposit (`work`), and decide the grant's
/// cleanup. Pure orchestration so every branch is unit-testable.
async fn run_with_proxy_grant<AddFn, AddFut, WorkFn, WorkFut>(add: AddFn, work: WorkFn) -> (Result<BridgeOutcome>, GrantCleanup)
where
    AddFn: FnOnce() -> AddFut,
    AddFut: Future<Output = Result<AddProxyOutcome>>,
    WorkFn: FnOnce() -> WorkFut,
    WorkFut: Future<Output = Result<BridgeOutcome>>,
{
    let grant = match add().await {
        Ok(AddProxyOutcome::Active(grant)) => grant,
        Ok(AddProxyOutcome::Failed(msg)) => return (Err(AppError::Substrate(msg)), GrantCleanup::Nothing),
        // `add_proxy` may still be in the mempool/unfinalized: finalized
        // storage can still read `false` and a fresh RPC node may reuse the
        // same nonce. Defer cleanup until `add_proxy`'s mortal era has expired
        // on-chain, then check finalized storage and remove it if it landed.
        Ok(AddProxyOutcome::Unconfirmed(msg)) => {
            tracing::warn!(reason = %msg, "add_proxy outcome unconfirmed; deferring proxy cleanup until mortal era settles");
            return (Err(AppError::Substrate(msg)), GrantCleanup::Defer { extend_deadline: true });
        }
        Err(e) => return (Err(e), GrantCleanup::Nothing),
    };
    let outcome = work().await;
    let cleanup = plan_cleanup(grant, &outcome);
    if grant == (ProxyGrant::PreExisting { recorded: false }) {
        tracing::info!("Found an existing bridge proxy that this app did not set up; leaving it in place");
    } else if matches!(cleanup, GrantCleanup::Defer { .. }) {
        tracing::info!(?grant, ?cleanup, "Leaving the bridge proxy in place until pending deposits have settled");
    }
    (outcome, cleanup)
}

/// Schedule a deferred cleanup task for `signer` if required by
/// `extend_deadline`, aborting any superseded task. Spawns nothing once a
/// sign-out has happened since `epoch`; returns whether a task was spawned.
fn schedule_deferred_cleanup<DeferFn, DeferFut>(
    registry: Arc<DepositRegistry>,
    epoch: u64,
    signer: String,
    settle: Duration,
    not_before_block: Option<u64>,
    extend_deadline: bool,
    deferred: DeferFn,
) -> bool
where
    DeferFn: FnOnce(Option<u64>) -> DeferFut + Send + 'static,
    DeferFut: Future<Output = ()> + Send + 'static,
{
    let requested_deadline = Instant::now() + settle;
    let Some((task_id, effective_deadline)) = registry.prepare_deferred(&signer, requested_deadline, not_before_block, extend_deadline, epoch) else {
        return false;
    };
    let reg_for_task = Arc::clone(&registry);
    let signer_for_task = signer.clone();
    let handle = tokio::spawn(deferred_cleanup(
        reg_for_task,
        epoch,
        signer_for_task,
        task_id,
        effective_deadline,
        deferred,
    ));
    registry.attach_deferred_handle(&signer, task_id, handle.abort_handle());
    true
}

/// Carry out `cleanup` without delaying the deposit outcome.
///
/// `guard` is the signer's deposit lock. For `RevokeNow` it moves into the
/// background revocation so no new deposit from this wallet starts until the
/// grant is gone (or [`REVOKE_TIMEOUT`] elapses); if immediate revocation
/// fails or times out, it automatically falls back to scheduling a deferred
/// cleanup (extending the deadline) before releasing the lock. On confirmed
/// removal, any stale deferred cleanup for `signer` is aborted and cleared.
///
/// `epoch` is the sign-out epoch the deposit captured when it started. If the
/// user has signed out since, nothing is spawned and nothing is signed: the
/// persisted record keeps the removal for the next sign-in.
#[allow(clippy::too_many_arguments)]
fn finish_deposit<RevokeFn, RevokeFut, DeferFn, DeferFut>(
    registry: Arc<DepositRegistry>,
    epoch: u64,
    signer: String,
    guard: OwnedMutexGuard<()>,
    cleanup: GrantCleanup,
    settle: Duration,
    not_before_block: Option<u64>,
    revoke: RevokeFn,
    deferred: DeferFn,
) where
    RevokeFn: FnOnce() -> RevokeFut + Send + 'static,
    RevokeFut: Future<Output = RevokeOutcome> + Send + 'static,
    DeferFn: FnOnce(Option<u64>) -> DeferFut + Send + 'static,
    DeferFut: Future<Output = ()> + Send + 'static,
{
    if cleanup != GrantCleanup::Nothing && !registry.is_current(epoch) {
        tracing::info!(%signer, "Signed out during a bridge transfer; its proxy removal waits for the next sign-in");
        drop(guard);
        return;
    }
    match cleanup {
        GrantCleanup::Nothing => drop(guard),
        GrantCleanup::RevokeNow => {
            let Some(revoke_id) = registry.prepare_revoke(&signer, epoch) else {
                drop(guard);
                return;
            };
            let reg_for_task = Arc::clone(&registry);
            let signer_for_task = signer.clone();
            let handle = tokio::spawn(async move {
                let _guard = guard;
                let _slot_guard = TaskSlotGuard::revoke(Arc::clone(&reg_for_task), signer_for_task.clone(), revoke_id);
                // The task may start after a sign-out that raced its spawn.
                if !reg_for_task.is_current(epoch) {
                    return;
                }
                let started = Instant::now();
                let outcome = if let Ok(outcome) = tokio::time::timeout(REVOKE_TIMEOUT, revoke()).await {
                    outcome
                } else {
                    tracing::warn!(signer = %signer_for_task, "Bridge proxy revocation timed out; falling back to deferred cleanup");
                    RevokeOutcome::UnconfirmedOrFailed
                };
                match outcome {
                    RevokeOutcome::ConfirmedRemoved => {
                        reg_for_task.clear_deferred(&signer_for_task);
                    }
                    RevokeOutcome::UnconfirmedOrFailed => {
                        tracing::warn!(
                            signer = %signer_for_task,
                            "Immediate bridge proxy revocation did not confirm removal; scheduling deferred cleanup"
                        );
                        // Account for blocks that may have elapsed while
                        // `remove_proxy` ran so the deferred block-height wait
                        // covers any in-flight `remove_proxy` mortal era too.
                        let extra_blocks = (started.elapsed().as_secs() / BITTENSOR_BLOCK_SECS).saturating_add(1);
                        let fallback_block = not_before_block.map(|b| b.saturating_add(extra_blocks));
                        schedule_deferred_cleanup(Arc::clone(&reg_for_task), epoch, signer_for_task, settle, fallback_block, true, deferred);
                    }
                }
            });
            registry.attach_revoke_handle(&signer, revoke_id, handle.abort_handle());
        }
        GrantCleanup::Defer { extend_deadline } => {
            schedule_deferred_cleanup(registry, epoch, signer, settle, not_before_block, extend_deadline, deferred);
            drop(guard);
        }
    }
}

/// Sleep until `effective_deadline`, take the signer's deposit lock, verify
/// this task is still due and no sign-out has happened since `epoch`, and run
/// `cleanup(not_before_block)` (bounded by [`DEFERRED_CLEANUP_TIMEOUT`]).
async fn deferred_cleanup<F, Fut>(registry: Arc<DepositRegistry>, epoch: u64, signer: String, task_id: u64, effective_deadline: Instant, cleanup: F)
where
    F: FnOnce(Option<u64>) -> Fut,
    Fut: Future<Output = ()>,
{
    let _slot_guard = TaskSlotGuard::deferred(Arc::clone(&registry), signer.clone(), task_id);
    tokio::time::sleep_until(effective_deadline).await;
    let _guard = registry.lock_for(&signer).lock_owned().await;
    let Some(due) = registry.take_due_cleanup(&signer, Instant::now(), task_id, epoch) else {
        return;
    };
    if tokio::time::timeout(DEFERRED_CLEANUP_TIMEOUT, cleanup(due.not_before_block))
        .await
        .is_err()
    {
        tracing::warn!(%signer, "Deferred bridge proxy cleanup timed out; it stays recorded for a later retry");
    }
}

/// Whether `signer` currently grants `contract` an `Any` proxy in finalized
/// storage, bounded by [`RPC_READ_TIMEOUT`].
async fn proxy_grant_exists(client: &OnlineClient<PolkadotConfig>, signer: &AccountId32, contract: &AccountId32) -> Result<bool> {
    let (proxies, _deposit) = tokio::time::timeout(RPC_READ_TIMEOUT, async {
        client
            .storage()
            .at_latest()
            .await
            .map_err(|e| AppError::Substrate(format!("bittensor storage: {e}")))?
            .fetch_or_default(&bittensor::storage().proxy().proxies(signer))
            .await
            .map_err(|e| AppError::Substrate(format!("Proxy.Proxies lookup failed: {e}")))
    })
    .await
    .map_err(|_| AppError::Substrate("Timed out checking existing bridge proxy grant".into()))??;
    Ok(proxies
        .0
        .iter()
        .any(|p| p.delegate == *contract && matches!(p.proxy_type, ProxyType::Any) && p.delay == 0))
}

/// Core pre-check + `add_proxy` orchestration, parameterized for unit testing.
///
/// Fails fast when `exists` returns `Err` instead of submitting `add_proxy`
/// blind on a degraded RPC, guaranteeing we never mistake an unknown pre-check
/// plus an unconfirmed `add_proxy` for a grant we own.
///
/// `has_record` is asked before `submit_add` writes this deposit's own record,
/// so a grant found in place is the app's only if an earlier deposit recorded it.
async fn ensure_proxy_grant_with<RecordFn, RecordFut, ExistsFn, ExistsFut, SubmitFn, SubmitFut>(
    has_record: RecordFn,
    exists: ExistsFn,
    submit_add: SubmitFn,
) -> Result<AddProxyOutcome>
where
    RecordFn: FnOnce() -> RecordFut,
    RecordFut: Future<Output = bool>,
    ExistsFn: FnOnce() -> ExistsFut,
    ExistsFut: Future<Output = Result<bool>>,
    SubmitFn: FnOnce() -> SubmitFut,
    SubmitFut: Future<Output = Result<TrackedSubmission>>,
{
    let recorded = has_record().await;
    if exists().await? {
        return Ok(AddProxyOutcome::Active(ProxyGrant::PreExisting { recorded }));
    }
    let sub = submit_add().await?;
    Ok(classify_add_proxy(&sub, recorded))
}

/// Wall-clock milliseconds since the Unix epoch.
fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
}

/// The persisted pending-removal record for one signer's grant to one
/// contract (see [`super::pending_cleanup`]). Every write is best-effort: a
/// failed write loses only the retry, never the deposit.
#[derive(Clone)]
struct GrantRecord {
    /// The DB and the signed-in account the record belongs to; `None`
    /// disables persistence (no DB yet).
    db: Option<(sqlx::SqlitePool, String)>,
    signer: String,
    contract: String,
    /// Whether the record is this deposit's to extend: it wrote it (it may
    /// have created the grant), or found an earlier deposit's record for the
    /// grant already in place. Only then does it extend the record to its own
    /// later extrinsics.
    written: Arc<std::sync::atomic::AtomicBool>,
}

impl GrantRecord {
    fn new(db: Option<(sqlx::SqlitePool, String)>, signer: String, contract: String) -> Self {
        Self {
            db,
            signer,
            contract,
            written: Arc::default(),
        }
    }

    /// Extend the record to `not_before_block` if it is this deposit's; a
    /// grant the app did not create gets no record.
    async fn extend_if_written(&self, not_before_block: Option<u64>) {
        if self.written.load(Ordering::SeqCst) {
            self.write(not_before_block).await;
        }
    }

    /// Record (or extend) the pending removal.
    async fn write(&self, not_before_block: Option<u64>) {
        self.written.store(true, Ordering::SeqCst);
        let Some((pool, account_id)) = &self.db else { return };
        let entry = super::pending_cleanup::PendingCleanup {
            signer: self.signer.clone(),
            contract: self.contract.clone(),
            not_before_block,
            recorded_at_ms: now_ms(),
        };
        if let Err(e) = super::pending_cleanup::record(pool, account_id, &entry).await {
            tracing::warn!(error = %e, "Could not record the pending bridge proxy removal");
        }
    }

    /// Whether a record exists for this wallet's grant, i.e. whether this app
    /// created the grant. A failed lookup counts as no record, so a grant is
    /// never removed on a guess.
    async fn is_recorded(&self) -> bool {
        let Some((pool, account_id)) = &self.db else { return false };
        match super::pending_cleanup::exists(pool, account_id, &self.signer, &self.contract).await {
            Ok(found) => found,
            Err(e) => {
                tracing::warn!(error = %e, "Could not look up the pending bridge proxy removal");
                false
            }
        }
    }

    /// Settle the record once the grant's owner is known: a recorded grant
    /// becomes this deposit's to extend, and the record this deposit wrote for
    /// an `add_proxy` that found someone else's grant (`Proxy::Duplicate`) is
    /// dropped, since no grant of the app's exists.
    async fn resolve(&self, grant: ProxyGrant) {
        match grant {
            ProxyGrant::PreExisting { recorded: true } => self.written.store(true, Ordering::SeqCst),
            ProxyGrant::PreExisting { recorded: false } => {
                if self.written.swap(false, Ordering::SeqCst) {
                    self.clear().await;
                }
            }
            ProxyGrant::Created => {}
        }
    }

    /// Delete the record: the grant is confirmed gone.
    async fn clear(&self) {
        let Some((pool, account_id)) = &self.db else { return };
        if let Err(e) = super::pending_cleanup::clear(pool, account_id, &self.signer, &self.contract).await {
            tracing::warn!(error = %e, "Could not clear the pending bridge proxy removal");
        }
    }

    /// Clear the record on a confirmed removal and keep it otherwise, passing
    /// the outcome through.
    async fn settle(&self, outcome: RevokeOutcome) -> RevokeOutcome {
        match outcome {
            RevokeOutcome::ConfirmedRemoved => self.clear().await,
            RevokeOutcome::UnconfirmedOrFailed => {
                tracing::warn!(signer = %self.signer, "Bridge proxy removal not confirmed; it stays recorded for a later retry");
            }
        }
        outcome
    }
}

/// Highest mortal-era anchor among the extrinsics this deposit signed.
#[derive(Default)]
struct AnchorTracker(std::sync::Mutex<Option<u64>>);

impl AnchorTracker {
    fn note(&self, anchor: Option<u64>) {
        let Some(anchor) = anchor else { return };
        let mut slot = self.0.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        *slot = Some(slot.map_or(anchor, |prev| prev.max(anchor)));
    }

    /// The finalized height after which none of those extrinsics can land.
    fn not_before_block(&self) -> Option<u64> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .map(|b| b.saturating_add(MORTAL_PERIOD_BLOCKS))
    }
}

/// Submit `add_proxy` with its record kept in step: written before anything
/// is signed (so a quit mid-submission still leaves it), then extended to the
/// extrinsic's real era once known. A record whose `add_proxy` never landed is
/// cleared by the next replay, which finds no grant and signs nothing.
async fn submit_add_proxy_recorded<SubmitFut>(record: &GrantRecord, anchors: &AnchorTracker, submit: SubmitFut) -> Result<TrackedSubmission>
where
    SubmitFut: Future<Output = Result<AnchoredSubmission>>,
{
    record.write(None).await;
    let sent = submit.await?;
    anchors.note(sent.anchor_block);
    if let Some(anchor) = sent.anchor_block {
        record.write(Some(anchor.saturating_add(MORTAL_PERIOD_BLOCKS))).await;
    }
    Ok(sent.submission)
}

/// Submit `Proxy.add_proxy(contract, Any, 0)` unless the grant already exists.
async fn ensure_proxy_grant(
    client: &OnlineClient<PolkadotConfig>,
    origin: &AccountId32,
    contract: &AccountId32,
    signer: &Keypair,
    record: &GrantRecord,
    anchors: &AnchorTracker,
    signed_in: impl FnOnce() -> Result<()>,
) -> Result<AddProxyOutcome> {
    let outcome = ensure_proxy_grant_with(
        || record.is_recorded(),
        || proxy_grant_exists(client, origin, contract),
        move || async move {
            signed_in()?;
            let add = bittensor::tx().proxy().add_proxy(MultiAddress::Id(contract.clone()), ProxyType::Any, 0);
            submit_add_proxy_recorded(record, anchors, submit_tracked_bounded(client, &add, signer, DEPOSIT_SUBMIT_TIMEOUT)).await
        },
    )
    .await?;
    if let AddProxyOutcome::Active(grant) = &outcome {
        record.resolve(*grant).await;
    }
    Ok(outcome)
}

/// Step 2 dry-run via the `ContractsApi.call` runtime API (bounded by
/// [`DRY_RUN_TIMEOUT`]), returning the doubled gas limit and optional compact
/// storage-deposit limit, or a decoded revert error.
async fn dry_run_deposit(
    client: &OnlineClient<PolkadotConfig>,
    origin: &AccountId32,
    contract_addr: &AccountId32,
    input: Vec<u8>,
) -> Result<(Weight, Option<subxt::ext::codec::Compact<u64>>)> {
    let dry = bittensor::apis()
        .contracts_api()
        .call(origin.clone(), contract_addr.clone(), 0, None, None, input);
    let result = tokio::time::timeout(DRY_RUN_TIMEOUT, async {
        client
            .runtime_api()
            .at_latest()
            .await
            .map_err(|e| AppError::Substrate(format!("runtime api: {e}")))?
            .call(dry)
            .await
            .map_err(|e| AppError::Substrate(format!("deposit dry-run failed: {e}")))
    })
    .await
    .map_err(|_| AppError::Substrate("Deposit dry-run timed out".into()))??;

    // A revert is `Ok(ExecReturnValue { flags has REVERT bit, data })`; a
    // module-level failure is `Err(_)`. Only decode the contract error on revert
    // (a success payload is Ok(Ok(id)) and must NOT be run through the error
    // decoder). REVERT is bit 0 of the ReturnFlags bitset.
    match &result.result {
        Ok(exec) => {
            if exec.flags.bits & 0x0000_0001 != 0 {
                let reason = contract::describe_contract_error(&exec.data).unwrap_or_else(|| "deposit reverted".into());
                return Err(AppError::Substrate(format!("Deposit would revert: {reason}")));
            }
        }
        Err(dispatch_error) => {
            return Err(AppError::Substrate(format!("Deposit dry-run failed: {dispatch_error:?}")));
        }
    }

    let gas_limit = double_weight(&result.gas_required);
    // `Contracts.call` takes the storage-deposit limit as a Compact-encoded balance.
    let storage_deposit_limit = storage_limit(&result.storage_deposit).map(subxt::ext::codec::Compact);
    Ok((gas_limit, storage_deposit_limit))
}

/// Submit an Alpha→hAlpha deposit for `amount` (9-dec rao decimal string),
/// staking to `hotkey` (defaults to the configured validator), signed by the
/// active local wallet.
///
/// # Errors
/// [`AppError::Validation`] for bad input or when another deposit from the same
/// wallet is still finishing; signing errors via [`get_signer_and_address`];
/// [`AppError::Substrate`] on dry-run/submit failure (with the decoded
/// contract-revert reason when the dry-run reverts).
#[tauri::command]
pub async fn bridge_alpha_to_halpha(
    state: tauri::State<'_, crate::app_state::AppState>,
    amount: String,
    hotkey: Option<String>,
    password: String,
) -> Result<BridgeOutcome> {
    let amount: u128 = amount.trim().parse().map_err(|e| AppError::Validation(format!("Invalid amount: {e}")))?;
    if amount < convert::MIN_TRANSFER_ALPHA_RAO {
        return Err(AppError::Validation("Amount is below the minimum bridge transfer".into()));
    }

    let hotkey: AccountId32 = hotkey
        .as_deref()
        .unwrap_or(config::DEFAULT_VALIDATOR_HOTKEY)
        .parse()
        .map_err(|e| AppError::Validation(format!("Invalid hotkey address: {e:?}")))?;
    let contract_addr: AccountId32 = config::BRIDGE_CONTRACT_ADDRESS
        .parse()
        .map_err(|e| AppError::Validation(format!("Invalid bridge contract address: {e:?}")))?;

    // Captured before anything is signed: a sign-out from here on stops the
    // deposit from signing anything else or spawning any cleanup.
    let epoch = state.bridge_deposits.epoch();
    let registry = Arc::clone(&state.bridge_deposits);
    let signed_in = || registry.ensure_current(epoch);

    let (signer, origin_ss58) = get_signer_and_address(&state, &password).await?;
    let origin: AccountId32 = origin_ss58
        .parse()
        .map_err(|e| AppError::Validation(format!("Invalid signer address: {e:?}")))?;
    let record = GrantRecord::new(
        state.pool().ok().cloned().zip(state.current_account_id().ok()),
        origin_ss58.clone(),
        config::BRIDGE_CONTRACT_ADDRESS.to_owned(),
    );

    // One deposit per wallet at a time: the proxy grant is shared on-chain
    // state, so overlapping deposits would revoke it under each other.
    let guard = state.bridge_deposits.acquire(&origin_ss58, DEPOSIT_LOCK_WAIT).await?;
    let client = client::connect_bittensor().await?;

    // The era anchors of the extrinsics this deposit signs: deferred cleanup
    // waits until the finalized height has passed the last one's mortal era,
    // so an unconfirmed extrinsic can no longer land when the grant goes.
    let anchors = AnchorTracker::default();

    // Step 1/4 proxy grant matches the deployed bridge contract ABI
    // (`ProxyType::Any`). `add_proxy` is awaited to finalization so Step 2
    // never races an unfinalized grant. Step 4 removal: a grant this call
    // created is revoked in the background once the deposit is final (falling
    // back to deferred cleanup on failure/timeout). It is deferred by
    // `PENDING_SETTLE_WINDOW` + `MORTAL_PERIOD_BLOCKS` when `add_proxy` or the
    // deposit is `SubmittedUnconfirmed`, or when the grant pre-existed with a
    // record, and skipped when `add_proxy` definitely failed, the pre-check
    // errored, or the grant pre-existed with no record (it is the user's own).
    let (outcome, cleanup) = run_with_proxy_grant(
        || ensure_proxy_grant(&client, &origin, &contract_addr, &signer, &record, &anchors, signed_in),
        || async {
            let input = deposit_input(amount, &hotkey);
            let (gas_limit, storage_deposit_limit) = dry_run_deposit(&client, &origin, &contract_addr, input.clone()).await?;

            // Step 3: submit the real contract call via `submit_tracked_bounded`
            // so an ambiguous post-broadcast result (or timeout) surfaces as
            // `SubmittedUnconfirmed` (FE suppresses "Try Again") instead of
            // risking a double deposit.
            signed_in()?;
            let call = bittensor::tx()
                .contracts()
                .call(MultiAddress::Id(contract_addr.clone()), 0, gas_limit, storage_deposit_limit, input);
            let sent = submit_tracked_bounded(&client, &call, &signer, DEPOSIT_SUBMIT_TIMEOUT).await?;
            // The era actually signed, so `not_before_block` comes from the
            // same anchor as the extrinsic's mortality.
            anchors.note(sent.anchor_block);
            let outcome = match sent.submission {
                TrackedSubmission::Finalized { tx_hash, events } => {
                    // Recover the Bittensor-side deposit_request_id for tracking (best-effort).
                    let deposit_id = extract_deposit_id(&client, &contract_addr, origin.clone(), &events).await;

                    // Record locally for the history view (best-effort) — only a
                    // confirmed (finalized) deposit is recorded.
                    super::history::record_submitted(
                        &state,
                        "alpha-to-halpha",
                        amount,
                        &origin_ss58,
                        Some(&origin_ss58),
                        &tx_hash,
                        deposit_id.as_deref(),
                    )
                    .await;
                    BridgeOutcome {
                        withdrawal_id: None,
                        deposit_id,
                        outcome: TxOutcome::Finalized { tx_hash },
                    }
                }
                other => BridgeOutcome::status_only(other.into_tx_outcome()),
            };

            Ok(outcome)
        },
    )
    .await;

    let not_before_block = anchors.not_before_block();
    // A deferred removal must also outwait the deposit's own extrinsic.
    if matches!(cleanup, GrantCleanup::Defer { .. }) {
        record.extend_if_written(not_before_block).await;
    }

    let revoke = {
        let (client, origin, contract, signer, record) = (client.clone(), origin.clone(), contract_addr.clone(), signer.clone(), record.clone());
        move || async move { record.settle(revoke_proxy_best_effort(&client, &origin, &contract, &signer).await).await }
    };
    let deferred = {
        let (contract, signer, record) = (contract_addr, signer, record);
        move |target_block| async move {
            record
                .settle(remove_grant_if_present(&origin, &contract, &signer, &record, target_block).await)
                .await;
        }
    };
    finish_deposit(
        registry,
        epoch,
        origin_ss58,
        guard,
        cleanup,
        PENDING_SETTLE_WINDOW,
        not_before_block,
        revoke,
        deferred,
    );
    outcome
}

/// Core deferred cleanup body, parameterized for unit testing.
///
/// Retries connection up to `connect_attempts` times with `connect_backoff`.
/// When `not_before_block` is recorded, verifies that Bittensor's finalized
/// block height has reached it (re-sleeping up to `max_block_polls` times if
/// the chain stalled), skipping removal if blocks still have not advanced so an
/// unexpired mortal extrinsic is never broken.
///
/// When the grant check itself fails, the grant is removed only if
/// `has_record` confirms the app created it; otherwise nothing is signed.
#[allow(clippy::too_many_arguments)]
async fn remove_grant_if_present_with<ConnectFn, ConnectFut, BlockFn, BlockFut, ExistsFn, ExistsFut, RecordFn, RecordFut, RevokeFn, RevokeFut, C>(
    not_before_block: Option<u64>,
    connect_attempts: usize,
    connect_backoff: Duration,
    max_block_polls: usize,
    block_poll_interval: Duration,
    mut connect: ConnectFn,
    mut latest_block: BlockFn,
    grant_exists: ExistsFn,
    has_record: RecordFn,
    revoke: RevokeFn,
) -> RevokeOutcome
where
    C: Clone,
    ConnectFn: FnMut() -> ConnectFut,
    ConnectFut: Future<Output = Result<C>>,
    BlockFn: FnMut(C) -> BlockFut,
    BlockFut: Future<Output = Result<u64>>,
    ExistsFn: FnOnce(C) -> ExistsFut,
    ExistsFut: Future<Output = Result<bool>>,
    RecordFn: FnOnce() -> RecordFut,
    RecordFut: Future<Output = bool>,
    RevokeFn: FnOnce(C) -> RevokeFut,
    RevokeFut: Future<Output = RevokeOutcome>,
{
    let mut client_opt = None;
    let attempts = connect_attempts.max(1);
    for attempt in 1..=attempts {
        match connect().await {
            Ok(c) => {
                client_opt = Some(c);
                break;
            }
            Err(e) => {
                tracing::warn!(attempt, attempts, error = %e, "Deferred bridge proxy cleanup could not connect");
                if attempt < attempts {
                    tokio::time::sleep(connect_backoff).await;
                }
            }
        }
    }
    let Some(client) = client_opt else {
        return RevokeOutcome::UnconfirmedOrFailed;
    };

    if let Some(target_block) = not_before_block {
        let mut settled = false;
        for poll in 0..=max_block_polls {
            match latest_block(client.clone()).await {
                Ok(current) if current >= target_block => {
                    settled = true;
                    break;
                }
                Ok(current) => {
                    tracing::info!(
                        current,
                        target_block,
                        poll,
                        "Bittensor finalized block has not yet reached mortal-era expiry; waiting before removing proxy"
                    );
                    if poll < max_block_polls {
                        tokio::time::sleep(block_poll_interval).await;
                    }
                }
                Err(e) => {
                    tracing::warn!(error = %e, target_block, "Could not read finalized block during deferred cleanup");
                    if poll < max_block_polls {
                        tokio::time::sleep(block_poll_interval).await;
                    }
                }
            }
        }
        if !settled {
            tracing::warn!(
                target_block,
                "Bittensor finalized block did not reach mortal-era expiry within bounded wait; skipping deferred proxy removal"
            );
            return RevokeOutcome::UnconfirmedOrFailed;
        }
    }

    match grant_exists(client.clone()).await {
        Ok(false) => {
            tracing::debug!("Deferred bridge proxy cleanup: grant already gone");
            RevokeOutcome::ConfirmedRemoved
        }
        Ok(true) => revoke(client).await,
        Err(e) if has_record().await => {
            tracing::warn!(error = %e, "Deferred bridge proxy cleanup could not check the grant; removing the one this app recorded");
            revoke(client).await
        }
        Err(e) => {
            tracing::info!(error = %e, "Deferred bridge proxy cleanup could not check the grant and has no record of creating it; leaving it");
            RevokeOutcome::UnconfirmedOrFailed
        }
    }
}

/// Open a fresh Bittensor connection, bounded by [`RPC_READ_TIMEOUT`] so the
/// revocation and deferred-cleanup budgets hold.
async fn connect_bounded() -> Result<OnlineClient<PolkadotConfig>> {
    tokio::time::timeout(RPC_READ_TIMEOUT, client::connect_bittensor())
        .await
        .map_err(|_| AppError::Substrate("Timed out connecting to Bittensor".into()))?
}

/// Deferred cleanup body: on a fresh connection (the deposit's may be long
/// gone), wait for the recorded block height if needed, then remove the grant
/// if it is still there (or, when that check fails, only if `record` exists).
async fn remove_grant_if_present(
    origin: &AccountId32,
    contract: &AccountId32,
    signer: &Keypair,
    record: &GrantRecord,
    not_before_block: Option<u64>,
) -> RevokeOutcome {
    remove_grant_if_present_with(
        not_before_block,
        DEFERRED_CONNECT_ATTEMPTS,
        DEFERRED_CONNECT_BACKOFF,
        MAX_BLOCK_SETTLE_POLLS,
        BLOCK_SETTLE_POLL_INTERVAL,
        connect_bounded,
        |c| async move { latest_finalized_block_number(&c, RPC_READ_TIMEOUT).await },
        |c| async move { proxy_grant_exists(&c, origin, contract).await },
        || record.is_recorded(),
        |c| async move { revoke_proxy_best_effort(&c, origin, contract, signer).await },
    )
    .await
}

/// What is left, at `now_ms`, of the settle window of a record written at
/// `recorded_at_ms` (zero once it has passed).
fn remaining_settle(recorded_at_ms: i64, now_ms: i64) -> Duration {
    let window_ms = i64::try_from(PENDING_SETTLE_WINDOW.as_millis()).unwrap_or(i64::MAX);
    let remaining_ms = recorded_at_ms.saturating_add(window_ms).saturating_sub(now_ms).max(0);
    Duration::from_millis(u64::try_from(remaining_ms).unwrap_or(0))
}

/// Schedule a deferred cleanup for every persisted record whose signer is
/// `loaded` (the only key available to sign), honouring what is left of its
/// settle window and its recorded block height. Records for any other wallet
/// are left for a sign-in or deposit that has that wallet's key. Returns how
/// many cleanups were scheduled.
fn schedule_replays<MakeFn, DeferFn, DeferFut>(
    registry: &Arc<DepositRegistry>,
    epoch: u64,
    records: Vec<super::pending_cleanup::PendingCleanup>,
    loaded: &AccountId32,
    now_ms: i64,
    mut make: MakeFn,
) -> usize
where
    MakeFn: FnMut(&super::pending_cleanup::PendingCleanup, AccountId32, AccountId32) -> DeferFn,
    DeferFn: FnOnce(Option<u64>) -> DeferFut + Send + 'static,
    DeferFut: Future<Output = ()> + Send + 'static,
{
    let mut scheduled = 0;
    for rec in records {
        let (Ok(origin), Ok(contract)) = (rec.signer.parse::<AccountId32>(), rec.contract.parse::<AccountId32>()) else {
            tracing::warn!("Skipping a pending bridge proxy removal with an unreadable address");
            continue;
        };
        if origin != *loaded {
            tracing::debug!("Pending bridge proxy removal belongs to another wallet; leaving it for that wallet");
            continue;
        }
        let settle = remaining_settle(rec.recorded_at_ms, now_ms);
        let deferred = make(&rec, origin, contract);
        if schedule_deferred_cleanup(Arc::clone(registry), epoch, rec.signer, settle, rec.not_before_block, false, deferred) {
            scheduled += 1;
        }
    }
    scheduled
}

/// At sign-in, retry the proxy removals an earlier session left unfinished
/// (sign-out, quit, or a removal that could not be confirmed), for the
/// records of `account_id` that `keypair` can sign. Runs in the background;
/// each removal first checks the grant still exists, so a stale record is
/// cleared without signing anything.
pub(crate) fn replay_pending_cleanups_on_sign_in(state: &crate::app_state::AppState, account_id: &str, keypair: &Keypair) {
    let Ok(pool) = state.pool() else { return };
    let pool = pool.clone();
    let registry = Arc::clone(&state.bridge_deposits);
    let epoch = registry.epoch();
    let account_id = account_id.to_owned();
    let keypair = keypair.clone();
    tauri::async_runtime::spawn(async move {
        let records = match super::pending_cleanup::list(&pool, &account_id).await {
            Ok(records) => records,
            Err(e) => {
                tracing::warn!(error = %e, "Could not read pending bridge proxy removals");
                return;
            }
        };
        let loaded = AccountId32(keypair.public_key().0);
        let scheduled = schedule_replays(&registry, epoch, records, &loaded, now_ms(), |rec, origin, contract| {
            let record = GrantRecord::new(Some((pool.clone(), account_id.clone())), rec.signer.clone(), rec.contract.clone());
            let signer = keypair.clone();
            move |target_block| async move {
                record
                    .settle(remove_grant_if_present(&origin, &contract, &signer, &record, target_block).await)
                    .await;
            }
        });
        if scheduled > 0 {
            tracing::info!(scheduled, "Retrying bridge proxy removals left by an earlier session");
        }
    });
}

/// What to do after the first `remove_proxy` attempt.
#[derive(Debug, PartialEq, Eq)]
enum RevokeFollowUp {
    /// Proven removed (`Finalized`, or `FinalizedFailed` with `Proxy::NotFound`).
    ConfirmedRemoved,
    /// Finalized with an unexpected dispatch error; don't hammer the chain
    /// immediately — let the caller fall back to deferred cleanup.
    Failed,
    /// Nothing reached the chain; retry on a fresh connection.
    Retry,
    /// The removal may or may not have landed; re-check finalized
    /// `Proxy.Proxies` on a fresh connection and retry only if the grant is
    /// still there.
    RetryIfStillGranted,
}

fn revoke_follow_up(first: &Result<TrackedSubmission>) -> RevokeFollowUp {
    match first {
        Ok(TrackedSubmission::Finalized { .. }) => RevokeFollowUp::ConfirmedRemoved,
        Ok(TrackedSubmission::FinalizedFailed { reason, .. }) if is_proxy_not_found(reason) => RevokeFollowUp::ConfirmedRemoved,
        Ok(TrackedSubmission::FinalizedFailed { .. }) => RevokeFollowUp::Failed,
        Ok(TrackedSubmission::RejectedAtSubmission { .. }) | Err(_) => RevokeFollowUp::Retry,
        Ok(TrackedSubmission::SubmittedUnconfirmed { .. }) => RevokeFollowUp::RetryIfStillGranted,
    }
}

fn classify_second_revoke(second: &Result<TrackedSubmission>) -> RevokeOutcome {
    match second {
        Ok(TrackedSubmission::Finalized { .. }) => RevokeOutcome::ConfirmedRemoved,
        Ok(TrackedSubmission::FinalizedFailed { reason, .. }) if is_proxy_not_found(reason) => RevokeOutcome::ConfirmedRemoved,
        _ => RevokeOutcome::UnconfirmedOrFailed,
    }
}

/// Core 2-attempt revocation state machine, parameterized for unit testing.
///
/// Each attempt is individually bounded by `attempt_timeout` so a stalled
/// WebSocket on Attempt 1 never starves the fresh-connection Attempt 2 inside
/// [`REVOKE_TIMEOUT`].
async fn revoke_proxy_best_effort_with<Attempt1Fn, Attempt1Fut, ReconnectFn, ReconnectFut, ExistsFn, ExistsFut, Attempt2Fn, Attempt2Fut, C>(
    attempt_timeout: Duration,
    attempt1: Attempt1Fn,
    reconnect: ReconnectFn,
    grant_exists: ExistsFn,
    attempt2: Attempt2Fn,
) -> RevokeOutcome
where
    C: Clone,
    Attempt1Fn: FnOnce() -> Attempt1Fut,
    Attempt1Fut: Future<Output = Result<TrackedSubmission>>,
    ReconnectFn: FnOnce() -> ReconnectFut,
    ReconnectFut: Future<Output = Result<C>>,
    ExistsFn: FnOnce(C) -> ExistsFut,
    ExistsFut: Future<Output = Result<bool>>,
    Attempt2Fn: FnOnce(C) -> Attempt2Fut,
    Attempt2Fut: Future<Output = Result<TrackedSubmission>>,
{
    let first = match tokio::time::timeout(attempt_timeout, attempt1()).await {
        Ok(res) => res,
        Err(_) => Ok(TrackedSubmission::SubmittedUnconfirmed {
            tx_hash: "unknown".into(),
            reason: format!("remove_proxy attempt 1 timed out after {}s", attempt_timeout.as_secs()),
        }),
    };
    let follow_up = revoke_follow_up(&first);
    match first {
        Ok(TrackedSubmission::Finalized { .. }) => return RevokeOutcome::ConfirmedRemoved,
        Ok(TrackedSubmission::FinalizedFailed { reason, .. }) if is_proxy_not_found(&reason) => {
            tracing::debug!(%reason, "remove_proxy finalized with Proxy::NotFound; grant already gone");
            return RevokeOutcome::ConfirmedRemoved;
        }
        Ok(other) => tracing::warn!(outcome = ?other.into_tx_outcome(), ?follow_up, "remove_proxy attempt 1 did not finalize cleanly"),
        Err(e) => tracing::warn!(error = %e, ?follow_up, "remove_proxy attempt 1 failed on existing client"),
    }
    if follow_up == RevokeFollowUp::Failed {
        return RevokeOutcome::UnconfirmedOrFailed;
    }

    let fresh = match reconnect().await {
        Ok(c) => c,
        Err(e) => {
            tracing::warn!(error = %e, "Failed to reconnect to Bittensor for remove_proxy retry");
            return RevokeOutcome::UnconfirmedOrFailed;
        }
    };
    if follow_up == RevokeFollowUp::RetryIfStillGranted {
        match grant_exists(fresh.clone()).await {
            // `RevokeNow` only runs after `ProxyGrant::Created` was already
            // finalized on-chain, so `Ok(false)` in finalized storage proves
            // the grant is gone.
            Ok(false) => return RevokeOutcome::ConfirmedRemoved,
            Ok(true) => {}
            Err(e) => tracing::warn!(error = %e, "Could not re-check the bridge proxy; retrying remove_proxy"),
        }
    }

    let second = match tokio::time::timeout(attempt_timeout, attempt2(fresh)).await {
        Ok(res) => res,
        Err(_) => Ok(TrackedSubmission::SubmittedUnconfirmed {
            tx_hash: "unknown".into(),
            reason: format!("remove_proxy attempt 2 timed out after {}s", attempt_timeout.as_secs()),
        }),
    };
    let outcome = classify_second_revoke(&second);
    if outcome != RevokeOutcome::ConfirmedRemoved {
        match second {
            Ok(other) => tracing::warn!(outcome = ?other.into_tx_outcome(), "remove_proxy retry did not finalize cleanly"),
            Err(e) => tracing::warn!(error = %e, "remove_proxy retry failed"),
        }
    }
    outcome
}

/// Revoke the temporary bridge proxy, retrying once on a fresh RPC connection
/// when the first attempt did not reach the chain or its result is unknown
/// while the grant is still present.
///
/// Each attempt is bounded by [`REVOKE_ATTEMPT_TIMEOUT`] (with the inner
/// `submit_tracked_bounded` given a slightly tighter deadline so post-
/// broadcast timeouts preserve the real `tx_hash`); the reconnect and the
/// re-check are each bounded by [`RPC_READ_TIMEOUT`], so the whole run fits
/// inside [`REVOKE_TIMEOUT`].
///
/// The re-check after an unconfirmed removal can still see the grant while
/// that removal sits in the pool; the retry then finalizes as `Proxy::NotFound`,
/// which costs a fee but confirms removal. If Attempt 2 also fails or times
/// out, [`RevokeOutcome::UnconfirmedOrFailed`] tells [`finish_deposit`] to
/// schedule deferred cleanup instead of silently assuming a clean state.
async fn revoke_proxy_best_effort(
    client: &OnlineClient<PolkadotConfig>,
    origin: &AccountId32,
    contract_addr: &AccountId32,
    signer: &Keypair,
) -> RevokeOutcome {
    let remove = bittensor::tx()
        .proxy()
        .remove_proxy(MultiAddress::Id(contract_addr.clone()), ProxyType::Any, 0);
    let remove_ref = &remove;
    // Keep the inner tracked-submission timeout 2s below the outer guard so
    // `submit_tracked_bounded` fires first and preserves `tx_hash`.
    let inner_timeout = REVOKE_ATTEMPT_TIMEOUT.saturating_sub(Duration::from_secs(2));
    revoke_proxy_best_effort_with(
        REVOKE_ATTEMPT_TIMEOUT,
        || async move { Ok(submit_tracked_bounded(client, remove_ref, signer, inner_timeout).await?.submission) },
        connect_bounded,
        |fresh| async move { proxy_grant_exists(&fresh, origin, contract_addr).await },
        |fresh| async move { Ok(submit_tracked_bounded(&fresh, remove_ref, signer, inner_timeout).await?.submission) },
    )
    .await
}

/// Recover the deposit_request_id for the just-submitted deposit.
///
/// The `deposit_request_id` is an `#[ink(topic)]` on `DepositRequestCreated`
/// (hashed into the event topics, not the data), so it can't be read straight
/// out of the event. Instead we decode the event's first non-topic field —
/// `deposit_nonce` — and ask the contract to map it back via the
/// `get_deposit_request_id_by_nonce` read. Returns `None` on any failure or
/// timeout (the id is a tracking handle; its absence never affects the
/// successful deposit).
///
/// ⚠️ The event-data decode assumes ink! v5 lays the non-topic fields
/// (`deposit_nonce`, `amount`) into `data` with no leading discriminant — verify
/// against a live deposit on testnet.
async fn extract_deposit_id(
    client: &OnlineClient<PolkadotConfig>,
    contract: &AccountId32,
    origin: AccountId32,
    events: &ExtrinsicEvents<PolkadotConfig>,
) -> Option<String> {
    let emitted = events
        .find::<bittensor::contracts::events::ContractEmitted>()
        .filter_map(std::result::Result::ok)
        .find(|e| e.contract == *contract)?;
    let mut data = emitted.data.as_slice();
    let nonce = u64::decode(&mut data).ok()?;
    let id: Option<[u8; 32]> = tokio::time::timeout(
        RPC_READ_TIMEOUT,
        contract::query_contract(client, contract, origin, config::GET_DEPOSIT_REQUEST_ID_BY_NONCE_SELECTOR, nonce.encode()),
    )
    .await
    .ok()?
    .ok()?;
    id.map(|h| format!("0x{}", hex::encode(h)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

    fn finalized(tx_hash: &str) -> BridgeOutcome {
        BridgeOutcome {
            withdrawal_id: None,
            deposit_id: Some("0x2".into()),
            outcome: TxOutcome::Finalized { tx_hash: tx_hash.into() },
        }
    }

    fn unconfirmed() -> BridgeOutcome {
        BridgeOutcome::status_only(TxOutcome::SubmittedUnconfirmed {
            tx_hash: "0x4".into(),
            reason: "ws dropped".into(),
        })
    }

    fn test_registry() -> Arc<DepositRegistry> {
        Arc::new(DepositRegistry::new())
    }

    #[tokio::test]
    async fn ensure_proxy_grant_fails_fast_when_precheck_errors() {
        let submit_called = AtomicBool::new(false);
        let res = ensure_proxy_grant_with(
            || async { false },
            || async { Err(AppError::Substrate("storage RPC unavailable".into())) },
            || async {
                submit_called.store(true, Ordering::SeqCst);
                Ok(TrackedSubmission::SubmittedUnconfirmed {
                    tx_hash: "0xdead".into(),
                    reason: "ws dropped".into(),
                })
            },
        )
        .await;
        assert!(res.is_err(), "pre-check error must fail fast");
        assert!(
            !submit_called.load(Ordering::SeqCst),
            "must never submit add_proxy blind when proxy_grant_exists errors"
        );
    }

    #[tokio::test]
    async fn ensure_proxy_grant_skips_submit_when_grant_exists() {
        for recorded in [false, true] {
            let submit_called = AtomicBool::new(false);
            let res = ensure_proxy_grant_with(
                || async move { recorded },
                || async { Ok(true) },
                || async {
                    submit_called.store(true, Ordering::SeqCst);
                    Ok(TrackedSubmission::RejectedAtSubmission { reason: "unused".into() })
                },
            )
            .await
            .unwrap();
            assert_eq!(
                res,
                AddProxyOutcome::Active(ProxyGrant::PreExisting { recorded }),
                "ownership comes from the record"
            );
            assert!(!submit_called.load(Ordering::SeqCst));
        }
    }

    /// Runs a deposit that finds the grant already in place, with or without
    /// a record for the wallet, through to `finish_deposit`, and reports
    /// whether any removal ran and whether a cleanup task was left registered.
    async fn deposit_over_existing_grant(recorded: bool) -> (GrantCleanup, bool, bool) {
        let registry = test_registry();
        let settle = Duration::from_secs(50);
        let removed = Arc::new(AtomicBool::new(false));
        let (_, cleanup) = run_with_proxy_grant(
            || {
                ensure_proxy_grant_with(
                    || async move { recorded },
                    || async { Ok(true) },
                    || async { panic!("add_proxy must not be signed over an existing grant") },
                )
            },
            || async { Ok(finalized("0x3")) },
        )
        .await;
        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        let (r1, r2) = (Arc::clone(&removed), Arc::clone(&removed));
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g,
            cleanup,
            settle,
            Some(100),
            move || async move {
                r1.store(true, Ordering::SeqCst);
                RevokeOutcome::ConfirmedRemoved
            },
            move |_| async move {
                r2.store(true, Ordering::SeqCst);
            },
        );
        let task_registered = registry
            .slots()
            .get("alice")
            .is_some_and(|s| s.deferred_task_id.is_some() || s.revoke_task_id.is_some());
        tokio::time::sleep(settle + Duration::from_secs(1)).await;
        (cleanup, removed.load(Ordering::SeqCst), task_registered)
    }

    #[tokio::test(start_paused = true)]
    async fn unrecorded_pre_existing_grant_is_never_removed() {
        let (cleanup, removed, task_registered) = deposit_over_existing_grant(false).await;
        assert_eq!(cleanup, GrantCleanup::Nothing, "a grant the app has no record of is the user's");
        assert!(!task_registered, "no cleanup task is spawned");
        assert!(!removed, "no removal is signed");
    }

    #[tokio::test(start_paused = true)]
    async fn recorded_pre_existing_grant_is_scheduled_for_removal() {
        let (cleanup, removed, task_registered) = deposit_over_existing_grant(true).await;
        assert_eq!(cleanup, GrantCleanup::Defer { extend_deadline: false });
        assert!(task_registered, "a deferred cleanup is scheduled");
        assert!(removed, "the leftover grant is removed once the settle window passes");
    }

    #[tokio::test]
    async fn created_grant_is_revoked_on_every_final_deposit_outcome() {
        let cases: Vec<Result<BridgeOutcome>> = vec![
            Err(AppError::Substrate("Deposit would revert".into())),
            Ok(BridgeOutcome::status_only(TxOutcome::RejectedAtSubmission { reason: "bad nonce".into() })),
            Ok(BridgeOutcome::status_only(TxOutcome::FinalizedFailed {
                tx_hash: "0x1".into(),
                reason: "dispatch error".into(),
            })),
            Ok(finalized("0x3")),
        ];
        for case in cases {
            let expected = format!("{case:?}");
            let (out, cleanup) = run_with_proxy_grant(|| async { Ok(AddProxyOutcome::Active(ProxyGrant::Created)) }, || async { case }).await;
            assert_eq!(format!("{out:?}"), expected, "the deposit outcome is passed through unchanged");
            assert_eq!(cleanup, GrantCleanup::RevokeNow, "{expected}");
        }
    }

    #[tokio::test]
    async fn created_grant_is_deferred_with_extend_while_deposit_is_unconfirmed() {
        let (out, cleanup) = run_with_proxy_grant(
            || async { Ok(AddProxyOutcome::Active(ProxyGrant::Created)) },
            || async { Ok(unconfirmed()) },
        )
        .await;
        assert!(matches!(out.unwrap().outcome, TxOutcome::SubmittedUnconfirmed { .. }));
        assert_eq!(cleanup, GrantCleanup::Defer { extend_deadline: true });
    }

    #[tokio::test]
    async fn pre_existing_grant_is_never_revoked_immediately() {
        const RECORDED: ProxyGrant = ProxyGrant::PreExisting { recorded: true };
        const UNRECORDED: ProxyGrant = ProxyGrant::PreExisting { recorded: false };
        // A recorded grant: final/failed deposits ensure deferred cleanup
        // without extending an existing deadline; an unconfirmed deposit
        // extends it. An unrecorded grant is left alone whatever happens.
        for case in [Err(AppError::Substrate("Deposit would revert".into())), Ok(finalized("0x3"))] {
            let (_, cleanup) = run_with_proxy_grant(|| async { Ok(AddProxyOutcome::Active(RECORDED)) }, || async { case }).await;
            assert_eq!(cleanup, GrantCleanup::Defer { extend_deadline: false });
        }
        let (_, cleanup) = run_with_proxy_grant(|| async { Ok(AddProxyOutcome::Active(RECORDED)) }, || async { Ok(unconfirmed()) }).await;
        assert_eq!(cleanup, GrantCleanup::Defer { extend_deadline: true });

        for case in [
            Err(AppError::Substrate("Deposit would revert".into())),
            Ok(finalized("0x3")),
            Ok(unconfirmed()),
        ] {
            let (_, cleanup) = run_with_proxy_grant(|| async { Ok(AddProxyOutcome::Active(UNRECORDED)) }, || async { case }).await;
            assert_eq!(cleanup, GrantCleanup::Nothing);
        }
    }

    #[tokio::test]
    async fn failed_add_skips_the_deposit_and_the_cleanup() {
        let work_ran = AtomicBool::new(false);
        let (out, cleanup) = run_with_proxy_grant(
            || async { Ok(AddProxyOutcome::Failed("insufficient balance".into())) },
            || async {
                work_ran.store(true, Ordering::SeqCst);
                Ok(finalized("0x3"))
            },
        )
        .await;
        assert!(out.unwrap_err().to_string().contains("insufficient balance"));
        assert!(!work_ran.load(Ordering::SeqCst));
        assert_eq!(cleanup, GrantCleanup::Nothing);
    }

    #[tokio::test]
    async fn unconfirmed_add_skips_the_deposit_and_defers_cleanup() {
        let work_ran = AtomicBool::new(false);
        let (out, cleanup) = run_with_proxy_grant(
            || async { Ok(AddProxyOutcome::Unconfirmed("add_proxy unconfirmed (0xabc): ws dropped".into())) },
            || async {
                work_ran.store(true, Ordering::SeqCst);
                Ok(finalized("0x3"))
            },
        )
        .await;
        assert!(out.unwrap_err().to_string().contains("add_proxy unconfirmed"));
        assert!(!work_ran.load(Ordering::SeqCst), "work must not run when add_proxy is unconfirmed");
        assert_eq!(
            cleanup,
            GrantCleanup::Defer { extend_deadline: true },
            "unconfirmed add_proxy must defer cleanup until its mortal era settles"
        );
    }

    #[test]
    fn duplicate_add_proxy_requires_proxy_pallet_error() {
        for recorded in [false, true] {
            assert_eq!(
                classify_add_proxy(
                    &TrackedSubmission::FinalizedFailed {
                        tx_hash: "0x1".into(),
                        reason: "Runtime error: A module error occurred: Proxy::Duplicate".into(),
                    },
                    recorded
                ),
                AddProxyOutcome::Active(ProxyGrant::PreExisting { recorded })
            );
        }
        // Unrelated pallet or bare "Duplicate" must NOT be mistaken for Proxy::Duplicate.
        assert!(matches!(
            classify_add_proxy(&TrackedSubmission::FinalizedFailed {
                tx_hash: "0x1b".into(),
                reason: "OtherPallet::Duplicate".into(),
            }, true),
            AddProxyOutcome::Failed(msg) if msg.contains("OtherPallet::Duplicate")
        ));
        assert!(matches!(
            classify_add_proxy(&TrackedSubmission::FinalizedFailed {
                tx_hash: "0x2".into(),
                reason: "Proxy::TooMany".into(),
            }, true),
            AddProxyOutcome::Failed(msg) if msg.contains("TooMany")
        ));
        // A pre-broadcast "Duplicate nonce" is not an on-chain Proxy::Duplicate grant.
        assert!(matches!(
            classify_add_proxy(
                &TrackedSubmission::RejectedAtSubmission {
                    reason: "Duplicate nonce".into(),
                },
                true
            ),
            AddProxyOutcome::Failed(_)
        ));
        assert!(matches!(
            classify_add_proxy(&TrackedSubmission::SubmittedUnconfirmed {
                tx_hash: "0x3".into(),
                reason: "ws dropped".into(),
            }, true),
            AddProxyOutcome::Unconfirmed(msg) if msg.contains("0x3")
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn deposit_returns_while_revocation_hangs_frees_lock_and_falls_back_to_defer() {
        let registry = test_registry();
        let guard = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        let revoke_started = Arc::new(AtomicBool::new(false));
        let started = Arc::clone(&revoke_started);
        let deferred_runs = Arc::new(AtomicUsize::new(0));
        let runs = Arc::clone(&deferred_runs);
        let settle = Duration::from_mins(1);

        // `finish_deposit` is synchronous: the caller gets its outcome back
        // without awaiting the revocation, however long that takes.
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            guard,
            GrantCleanup::RevokeNow,
            settle,
            Some(1000),
            move || async move {
                started.store(true, Ordering::SeqCst);
                std::future::pending::<RevokeOutcome>().await
            },
            move |target_block| async move {
                assert!(target_block.unwrap() > 1000, "fallback bumps block target past revoke duration");
                runs.fetch_add(1, Ordering::SeqCst);
            },
        );

        tokio::task::yield_now().await;
        assert!(revoke_started.load(Ordering::SeqCst), "revocation runs in the background");
        // While it runs, a second deposit from the same wallet waits.
        assert!(registry.lock_for("alice").try_lock().is_err());

        tokio::time::sleep(REVOKE_TIMEOUT + Duration::from_secs(1)).await;
        assert!(
            registry.lock_for("alice").try_lock().is_ok(),
            "a hung revocation releases the wallet after REVOKE_TIMEOUT"
        );
        assert_eq!(deferred_runs.load(Ordering::SeqCst), 0, "fallback deferred cleanup waits for settle");

        tokio::time::sleep(settle + Duration::from_secs(1)).await;
        assert_eq!(
            deferred_runs.load(Ordering::SeqCst),
            1,
            "timed-out RevokeNow must automatically fall back to deferred cleanup"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn failed_revoke_now_automatically_falls_back_to_deferred_cleanup() {
        let registry = test_registry();
        let guard = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        let deferred_runs = Arc::new(AtomicUsize::new(0));
        let runs = Arc::clone(&deferred_runs);
        let settle = Duration::from_secs(30);

        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            guard,
            GrantCleanup::RevokeNow,
            settle,
            Some(500),
            || async { RevokeOutcome::UnconfirmedOrFailed },
            move |_| async move {
                runs.fetch_add(1, Ordering::SeqCst);
            },
        );

        tokio::time::sleep(Duration::from_secs(1)).await;
        assert_eq!(deferred_runs.load(Ordering::SeqCst), 0);

        tokio::time::sleep(settle + Duration::from_secs(1)).await;
        assert_eq!(
            deferred_runs.load(Ordering::SeqCst),
            1,
            "UnconfirmedOrFailed RevokeNow must schedule deferred cleanup"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn confirmed_revoke_now_clears_stale_deadline_and_aborts_pending_deferred_task() {
        let registry = test_registry();
        let settle = Duration::from_secs(100);
        let deferred_runs = Arc::new(AtomicUsize::new(0));
        let runs = Arc::clone(&deferred_runs);

        // First deposit schedules a deferred cleanup.
        let g1 = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g1,
            GrantCleanup::Defer { extend_deadline: true },
            settle,
            Some(200),
            || async { RevokeOutcome::ConfirmedRemoved },
            move |_| async move {
                runs.fetch_add(1, Ordering::SeqCst);
            },
        );
        tokio::task::yield_now().await;

        // Later deposit runs RevokeNow and confirms removal on-chain.
        let g2 = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g2,
            GrantCleanup::RevokeNow,
            settle,
            None,
            || async { RevokeOutcome::ConfirmedRemoved },
            |_| async {},
        );

        // Advance well past the original settle window.
        tokio::time::sleep(settle + Duration::from_secs(10)).await;
        assert_eq!(
            deferred_runs.load(Ordering::SeqCst),
            0,
            "confirmed RevokeNow must abort the superseded deferred cleanup task"
        );
        let slots = registry.slots();
        let slot = slots.get("alice").unwrap();
        assert!(slot.cleanup_not_before.is_none(), "stale cleanup_not_before must be cleared");
        assert!(slot.cleanup_not_before_block.is_none());
        assert!(slot.deferred_task_id.is_none());
    }

    #[tokio::test(start_paused = true)]
    async fn deposits_from_one_wallet_are_serialised_but_other_wallets_are_not() {
        let registry = test_registry();
        let first = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();

        let err = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap_err();
        assert!(matches!(err, AppError::Validation(ref m) if m.contains("still finishing")));
        let _bob = registry.acquire("bob", DEPOSIT_LOCK_WAIT).await.expect("another wallet is independent");

        drop(first);
        registry
            .acquire("alice", DEPOSIT_LOCK_WAIT)
            .await
            .expect("free once the first deposit finishes");
    }

    #[tokio::test(start_paused = true)]
    async fn deferred_cleanup_runs_once_after_the_latest_extending_settle_window() {
        let registry = test_registry();
        let settle = Duration::from_secs(100);
        let runs = Arc::new(AtomicUsize::new(0));
        let dropped_tasks = Arc::new(AtomicUsize::new(0));

        struct DropCounter(Arc<AtomicUsize>);
        impl Drop for DropCounter {
            fn drop(&mut self) {
                self.0.fetch_add(1, Ordering::SeqCst);
            }
        }

        let make_defer = |runs: &Arc<AtomicUsize>, dropped: &Arc<AtomicUsize>| {
            let runs = Arc::clone(runs);
            let token = DropCounter(Arc::clone(dropped));
            move |_| async move {
                let _keep = token;
                runs.fetch_add(1, Ordering::SeqCst);
            }
        };

        // Deposit 1 leaves the grant (unconfirmed); deposit 2 does too, 50s later.
        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g,
            GrantCleanup::Defer { extend_deadline: true },
            settle,
            Some(100),
            || async { RevokeOutcome::ConfirmedRemoved },
            make_defer(&runs, &dropped_tasks),
        );
        tokio::time::sleep(Duration::from_secs(50)).await;
        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g,
            GrantCleanup::Defer { extend_deadline: true },
            settle,
            Some(105),
            || async { RevokeOutcome::ConfirmedRemoved },
            make_defer(&runs, &dropped_tasks),
        );
        // Yield so the aborted task 1 drops its captured resources immediately.
        tokio::task::yield_now().await;
        assert_eq!(
            dropped_tasks.load(Ordering::SeqCst),
            1,
            "superseded deferred task must be aborted immediately so cloned keypairs do not pile up"
        );

        // Deposit 1's window has passed, but deposit 2 may still land: no cleanup yet.
        tokio::time::sleep(Duration::from_mins(1)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 0, "a later extending deferral postpones the cleanup");

        tokio::time::sleep(Duration::from_mins(1)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 1, "cleanup runs once, after the last window");
    }

    #[tokio::test(start_paused = true)]
    async fn pre_existing_dry_run_failure_does_not_extend_existing_deferred_deadline() {
        let registry = test_registry();
        let settle = Duration::from_secs(100);
        let runs = Arc::new(AtomicUsize::new(0));

        // Deposit 1 (unconfirmed) schedules deferred cleanup at t = 100s.
        let g1 = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        let r1 = Arc::clone(&runs);
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g1,
            GrantCleanup::Defer { extend_deadline: true },
            settle,
            Some(100),
            || async { RevokeOutcome::ConfirmedRemoved },
            move |_| async move {
                r1.fetch_add(1, Ordering::SeqCst);
            },
        );

        // At t = 60s, Deposit 2 finds Deposit 1's recorded grant in place and
        // fails dry-run (`extend_deadline: false`). It must NOT push the
        // deadline to t = 160s.
        tokio::time::sleep(Duration::from_mins(1)).await;
        let g2 = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        let r2 = Arc::clone(&runs);
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g2,
            GrantCleanup::Defer { extend_deadline: false },
            settle,
            Some(105),
            || async { RevokeOutcome::ConfirmedRemoved },
            move |_| async move {
                r2.fetch_add(1, Ordering::SeqCst);
            },
        );

        // At t = 101s (41s later), the original deadline fires on time!
        tokio::time::sleep(Duration::from_secs(41)).await;
        assert_eq!(
            runs.load(Ordering::SeqCst),
            1,
            "PreExisting dry-run failure must not extend an already-pending deferred deadline"
        );
    }

    #[tokio::test(start_paused = true)]
    async fn recorded_pre_existing_dry_run_failure_schedules_cleanup_when_none_is_pending() {
        let registry = test_registry();
        let settle = Duration::from_secs(50);
        let runs = Arc::new(AtomicUsize::new(0));
        let r = Arc::clone(&runs);

        // A grant an earlier session of this app created and recorded, whose
        // removal never finished: no task is pending yet, so the deposit that
        // finds it MUST schedule one.
        let cleanup = plan_cleanup(
            ProxyGrant::PreExisting { recorded: true },
            &Err(AppError::Substrate("Deposit would revert".into())),
        );
        assert_eq!(cleanup, GrantCleanup::Defer { extend_deadline: false });
        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g,
            cleanup,
            settle,
            Some(100),
            || async { RevokeOutcome::ConfirmedRemoved },
            move |_| async move {
                r.fetch_add(1, Ordering::SeqCst);
            },
        );

        tokio::time::sleep(settle + Duration::from_secs(1)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 1);
    }

    #[tokio::test(start_paused = true)]
    async fn cancel_all_aborts_pending_deferred_and_revoke_tasks_on_logout() {
        let registry = test_registry();
        let settle = Duration::from_secs(100);
        let deferred_ran = Arc::new(AtomicBool::new(false));
        let keypair_dropped = Arc::new(AtomicBool::new(false));

        struct FakeKeypairDrop(Arc<AtomicBool>);
        impl Drop for FakeKeypairDrop {
            fn drop(&mut self) {
                self.0.store(true, Ordering::SeqCst);
            }
        }

        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        let ran = Arc::clone(&deferred_ran);
        let dropped = FakeKeypairDrop(Arc::clone(&keypair_dropped));
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g,
            GrantCleanup::Defer { extend_deadline: true },
            settle,
            Some(100),
            || async { RevokeOutcome::ConfirmedRemoved },
            move |_| async move {
                let _k = dropped;
                ran.store(true, Ordering::SeqCst);
            },
        );

        // Also spin up an active RevokeNow task for another signer.
        let bob_dropped = Arc::new(AtomicBool::new(false));
        let bob_drop_guard = FakeKeypairDrop(Arc::clone(&bob_dropped));
        let g_bob = registry.acquire("bob", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "bob".into(),
            g_bob,
            GrantCleanup::RevokeNow,
            settle,
            None,
            move || async move {
                let _k = bob_drop_guard;
                std::future::pending::<RevokeOutcome>().await
            },
            |_| async {},
        );
        tokio::task::yield_now().await;

        // Logout cancels every background bridge task immediately.
        registry.cancel_all();
        tokio::task::yield_now().await;

        assert!(keypair_dropped.load(Ordering::SeqCst), "deferred task keypair must be dropped on logout");
        assert!(
            bob_dropped.load(Ordering::SeqCst),
            "in-flight revoke task keypair must be dropped on logout"
        );
        assert!(registry.lock_for("bob").try_lock().is_ok(), "aborted revoke releases signer lock");

        tokio::time::sleep(settle + Duration::from_secs(10)).await;
        assert!(!deferred_ran.load(Ordering::SeqCst), "cancelled deferred task must never run");
    }

    #[tokio::test(start_paused = true)]
    async fn deferred_cleanup_waits_for_an_in_flight_deposit() {
        let registry = test_registry();
        let settle = Duration::from_secs(10);
        let ran = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&ran);

        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(
            Arc::clone(&registry),
            registry.epoch(),
            "alice".into(),
            g,
            GrantCleanup::Defer { extend_deadline: true },
            settle,
            None,
            || async { RevokeOutcome::ConfirmedRemoved },
            move |_| async move {
                flag.store(true, Ordering::SeqCst);
            },
        );
        // A new deposit is mid-flight when the window ends.
        let in_flight = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        tokio::time::sleep(settle + Duration::from_secs(1)).await;
        assert!(!ran.load(Ordering::SeqCst), "cleanup must not remove a grant a deposit is using");

        drop(in_flight);
        tokio::time::sleep(Duration::from_secs(1)).await;
        assert!(ran.load(Ordering::SeqCst));
    }

    #[tokio::test(start_paused = true)]
    async fn revoke_proxy_attempt1_timeout_still_runs_attempt2() {
        let attempt2_ran = Arc::new(AtomicBool::new(false));
        let a2 = Arc::clone(&attempt2_ran);
        let recheck_ran = Arc::new(AtomicBool::new(false));
        let rc = Arc::clone(&recheck_ran);

        let outcome = revoke_proxy_best_effort_with(
            Duration::from_secs(75),
            std::future::pending::<Result<TrackedSubmission>>,
            || async { Ok(()) },
            move |()| {
                let rc = Arc::clone(&rc);
                async move {
                    rc.store(true, Ordering::SeqCst);
                    Ok(true)
                }
            },
            move |()| {
                let a2 = Arc::clone(&a2);
                async move {
                    a2.store(true, Ordering::SeqCst);
                    Ok(TrackedSubmission::FinalizedFailed {
                        tx_hash: "0x7".into(),
                        reason: "Proxy::NotFound".into(),
                    })
                }
            },
        )
        .await;

        assert!(recheck_ran.load(Ordering::SeqCst), "timed-out attempt 1 re-checks finalized grant");
        assert!(attempt2_ran.load(Ordering::SeqCst), "attempt 2 must still run after attempt 1 times out");
        assert_eq!(outcome, RevokeOutcome::ConfirmedRemoved);
    }

    #[tokio::test(start_paused = true)]
    async fn deferred_cleanup_retries_connect_and_waits_for_block_height() {
        let connect_calls = Arc::new(AtomicUsize::new(0));
        let cc = Arc::clone(&connect_calls);
        let block_calls = Arc::new(AtomicUsize::new(0));
        let bc = Arc::clone(&block_calls);
        let revoke_called = Arc::new(AtomicBool::new(false));
        let rv = Arc::clone(&revoke_called);

        let outcome = remove_grant_if_present_with(
            Some(164),
            3,
            Duration::from_secs(5),
            4,
            Duration::from_secs(15),
            move || {
                let cc = Arc::clone(&cc);
                async move {
                    let n = cc.fetch_add(1, Ordering::SeqCst);
                    if n == 0 {
                        Err(AppError::Substrate("transient connect error".into()))
                    } else {
                        Ok(())
                    }
                }
            },
            move |()| {
                let bc = Arc::clone(&bc);
                async move {
                    let n = bc.fetch_add(1, Ordering::SeqCst);
                    if n == 0 { Ok(160) } else { Ok(165) }
                }
            },
            |()| async { Ok(true) },
            || async { true },
            move |()| {
                let rv = Arc::clone(&rv);
                async move {
                    rv.store(true, Ordering::SeqCst);
                    RevokeOutcome::ConfirmedRemoved
                }
            },
        )
        .await;

        assert_eq!(connect_calls.load(Ordering::SeqCst), 2, "retried connect once after failure");
        assert_eq!(block_calls.load(Ordering::SeqCst), 2, "re-polled block height after stall");
        assert!(revoke_called.load(Ordering::SeqCst));
        assert_eq!(outcome, RevokeOutcome::ConfirmedRemoved);
    }

    #[tokio::test(start_paused = true)]
    async fn deferred_cleanup_skips_removal_if_chain_remains_stalled_below_target_block() {
        let revoke_called = Arc::new(AtomicBool::new(false));
        let rv = Arc::clone(&revoke_called);

        let outcome = remove_grant_if_present_with(
            Some(200),
            2,
            Duration::from_secs(5),
            2,
            Duration::from_secs(10),
            || async { Ok(()) },
            |()| async { Ok(150) },
            |()| async { Ok(true) },
            || async { true },
            move |()| {
                let rv = Arc::clone(&rv);
                async move {
                    rv.store(true, Ordering::SeqCst);
                    RevokeOutcome::ConfirmedRemoved
                }
            },
        )
        .await;

        assert!(
            !revoke_called.load(Ordering::SeqCst),
            "must not remove proxy while chain finalized block is still below mortal-era expiry"
        );
        assert_eq!(outcome, RevokeOutcome::UnconfirmedOrFailed);
    }

    /// When the grant check fails, the grant is removed only if a record
    /// shows the app created it; with no record nothing is signed.
    #[tokio::test(start_paused = true)]
    async fn failed_grant_check_removes_only_a_recorded_grant() {
        for recorded in [false, true] {
            let revoke_called = Arc::new(AtomicBool::new(false));
            let rv = Arc::clone(&revoke_called);
            let outcome = remove_grant_if_present_with(
                None,
                1,
                Duration::from_secs(5),
                0,
                Duration::from_secs(10),
                || async { Ok(()) },
                |()| async { Ok(0) },
                |()| async { Err(AppError::Substrate("Proxy.Proxies lookup failed".into())) },
                || async move { recorded },
                move |()| {
                    let rv = Arc::clone(&rv);
                    async move {
                        rv.store(true, Ordering::SeqCst);
                        RevokeOutcome::ConfirmedRemoved
                    }
                },
            )
            .await;
            assert_eq!(revoke_called.load(Ordering::SeqCst), recorded, "recorded = {recorded}");
            let expected = if recorded {
                RevokeOutcome::ConfirmedRemoved
            } else {
                RevokeOutcome::UnconfirmedOrFailed
            };
            assert_eq!(outcome, expected);
        }
    }

    #[test]
    fn unconfirmed_remove_proxy_is_rechecked_before_retrying() {
        assert_eq!(
            revoke_follow_up(&Ok(TrackedSubmission::SubmittedUnconfirmed {
                tx_hash: "0x5".into(),
                reason: "ws dropped".into(),
            })),
            RevokeFollowUp::RetryIfStillGranted
        );
        assert_eq!(
            revoke_follow_up(&Ok(TrackedSubmission::RejectedAtSubmission { reason: "bad fee".into() })),
            RevokeFollowUp::Retry
        );
        assert_eq!(revoke_follow_up(&Err(AppError::Substrate("ws closed".into()))), RevokeFollowUp::Retry);
        assert_eq!(
            revoke_follow_up(&Ok(TrackedSubmission::FinalizedFailed {
                tx_hash: "0x6".into(),
                reason: "Proxy::NotFound".into(),
            })),
            RevokeFollowUp::ConfirmedRemoved
        );
        assert_eq!(
            revoke_follow_up(&Ok(TrackedSubmission::FinalizedFailed {
                tx_hash: "0x7".into(),
                reason: "System::BadOrigin".into(),
            })),
            RevokeFollowUp::Failed
        );
    }

    /// Wiring pin: `logout_full` must cancel all background bridge deposit
    /// cleanup tasks (`logout_full` needs a live `AppHandle`, so this stays a
    /// source pin; the cancellation itself is tested behaviourally above).
    #[test]
    fn logout_cancels_bridge_deposits() {
        let logout_src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/auth/logout.rs")).expect("read logout.rs");
        let start = logout_src.find("pub async fn logout_full").expect("logout_full present");
        let logout_body = &logout_src[start..];
        assert!(
            logout_body.contains("state.bridge_deposits.cancel_all()"),
            "logout_full must cancel background bridge proxy cleanup tasks"
        );
    }

    /// Two registries share nothing: deposit state lives in each `AppState`,
    /// not in process-wide statics.
    #[tokio::test(start_paused = true)]
    async fn registries_are_independent() {
        let a = test_registry();
        let b = test_registry();
        let _held = a.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        assert!(b.lock_for("alice").try_lock().is_ok(), "another registry's lock is independent");
        let before = b.epoch();
        a.cancel_all();
        assert_eq!(b.epoch(), before, "a sign-out on one registry does not touch another");
        assert_ne!(a.epoch(), before);
    }

    /// A deposit captures the epoch; the user signs out while it is in flight;
    /// when the deposit then finishes, nothing is spawned and no signing
    /// closure ever runs, for every kind of cleanup.
    #[tokio::test(start_paused = true)]
    async fn sign_out_during_a_deposit_stops_every_later_signature() {
        for cleanup in [
            GrantCleanup::RevokeNow,
            GrantCleanup::Defer { extend_deadline: true },
            GrantCleanup::Defer { extend_deadline: false },
        ] {
            let registry = test_registry();
            let epoch = registry.epoch();
            let guard = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
            let signed = Arc::new(AtomicUsize::new(0));

            registry.cancel_all();
            assert!(
                registry.ensure_current(epoch).is_err(),
                "the deposit sees the sign-out before its next signature"
            );

            let (s1, s2) = (Arc::clone(&signed), Arc::clone(&signed));
            finish_deposit(
                Arc::clone(&registry),
                epoch,
                "alice".into(),
                guard,
                cleanup,
                Duration::from_secs(10),
                Some(100),
                move || async move {
                    s1.fetch_add(1, Ordering::SeqCst);
                    RevokeOutcome::UnconfirmedOrFailed
                },
                move |_| async move {
                    s2.fetch_add(1, Ordering::SeqCst);
                },
            );

            {
                let slots = registry.slots();
                let slot = slots.get("alice").unwrap();
                assert!(slot.revoke_task.is_none() && slot.revoke_task_id.is_none(), "{cleanup:?}: no revoke task");
                assert!(
                    slot.deferred_task.is_none() && slot.deferred_task_id.is_none(),
                    "{cleanup:?}: no deferred task"
                );
            }
            assert!(registry.lock_for("alice").try_lock().is_ok(), "{cleanup:?}: the wallet is released");
            tokio::time::sleep(REVOKE_TIMEOUT + Duration::from_mins(30)).await;
            assert_eq!(signed.load(Ordering::SeqCst), 0, "{cleanup:?}: nothing signs after sign-out");
        }
    }

    /// A sign-out after a revoke task was spawned but before it ran stops it
    /// too, and a fallback deferral from it is refused.
    #[tokio::test(start_paused = true)]
    async fn sign_out_before_a_spawned_revoke_runs_stops_it() {
        let registry = test_registry();
        let epoch = registry.epoch();
        let guard = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        let signed = Arc::new(AtomicUsize::new(0));
        let s1 = Arc::clone(&signed);
        finish_deposit(
            Arc::clone(&registry),
            epoch,
            "alice".into(),
            guard,
            GrantCleanup::RevokeNow,
            Duration::from_secs(10),
            None,
            move || async move {
                s1.fetch_add(1, Ordering::SeqCst);
                RevokeOutcome::ConfirmedRemoved
            },
            |_| async {},
        );
        // No yield yet: the task exists but has not been polled.
        registry.cancel_all();
        tokio::time::sleep(Duration::from_mins(5)).await;
        assert_eq!(signed.load(Ordering::SeqCst), 0);
        assert!(!schedule_deferred_cleanup(
            Arc::clone(&registry),
            epoch,
            "alice".into(),
            Duration::ZERO,
            None,
            true,
            |_| async {}
        ));
    }

    fn record_for(pool: &sqlx::SqlitePool, account: &str, signer: &str) -> GrantRecord {
        GrantRecord::new(Some((pool.clone(), account.into())), signer.into(), "5Contract".into())
    }

    /// The record is written before `add_proxy` is signed, extended to the
    /// signed era, kept while removal is unconfirmed, and cleared once the
    /// removal is confirmed.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn grant_record_lifecycle() {
        use super::super::pending_cleanup::list;
        let pool = super::super::pending_cleanup::tests::pool().await;
        let record = record_for(&pool, "5Account", "5Signer");
        let anchors = AnchorTracker::default();

        let seen_before_signing = Arc::new(AtomicUsize::new(0));
        let seen = Arc::clone(&seen_before_signing);
        let pool_in_submit = pool.clone();
        let sub = submit_add_proxy_recorded(&record, &anchors, async move {
            seen.store(list(&pool_in_submit, "5Account").await.unwrap().len(), Ordering::SeqCst);
            Ok(AnchoredSubmission {
                submission: TrackedSubmission::SubmittedUnconfirmed {
                    tx_hash: "0x1".into(),
                    reason: "ws dropped".into(),
                },
                anchor_block: Some(1_000),
            })
        })
        .await
        .unwrap();
        assert!(matches!(sub, TrackedSubmission::SubmittedUnconfirmed { .. }));
        assert_eq!(seen_before_signing.load(Ordering::SeqCst), 1, "written before anything is signed");
        let rows = list(&pool, "5Account").await.unwrap();
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].not_before_block, Some(1_000 + MORTAL_PERIOD_BLOCKS), "extended to the signed era");
        assert_eq!(anchors.not_before_block(), Some(1_000 + MORTAL_PERIOD_BLOCKS));

        assert_eq!(
            record.settle(RevokeOutcome::UnconfirmedOrFailed).await,
            RevokeOutcome::UnconfirmedOrFailed
        );
        assert_eq!(list(&pool, "5Account").await.unwrap().len(), 1, "kept until removal is confirmed");

        assert_eq!(record.settle(RevokeOutcome::ConfirmedRemoved).await, RevokeOutcome::ConfirmedRemoved);
        assert!(list(&pool, "5Account").await.unwrap().is_empty(), "cleared on a confirmed removal");
    }

    /// A deposit that found the grant already in place records nothing; one
    /// that wrote the record extends it to its own deposit extrinsic.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn only_a_deposit_that_wrote_the_record_extends_it() {
        use super::super::pending_cleanup::list;
        let pool = super::super::pending_cleanup::tests::pool().await;

        let pre_existing = record_for(&pool, "5Account", "5Signer");
        pre_existing.extend_if_written(Some(900)).await;
        assert!(list(&pool, "5Account").await.unwrap().is_empty());

        let created = record_for(&pool, "5Account", "5Signer");
        created.write(Some(100)).await;
        created.extend_if_written(Some(900)).await;
        assert_eq!(list(&pool, "5Account").await.unwrap()[0].not_before_block, Some(900));
    }

    /// A grant counts as the app's only when a record exists for the wallet.
    /// A later deposit that finds a recorded grant adopts and extends the
    /// record; one whose `add_proxy` met someone else's grant drops the record
    /// it wrote, so the deferred cleanup never treats that grant as the app's.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn ownership_follows_the_record() {
        use super::super::pending_cleanup::list;
        let pool = super::super::pending_cleanup::tests::pool().await;

        let fresh = record_for(&pool, "5Account", "5Signer");
        assert!(!fresh.is_recorded().await, "no record: the grant is the user's");
        fresh.resolve(ProxyGrant::PreExisting { recorded: false }).await;
        fresh.extend_if_written(Some(900)).await;
        assert!(
            list(&pool, "5Account").await.unwrap().is_empty(),
            "an unrecorded grant never gains a record"
        );

        // Duplicate race: this deposit wrote a record, then found the grant
        // was already someone else's.
        let raced = record_for(&pool, "5Account", "5Signer");
        raced.write(None).await;
        raced.resolve(ProxyGrant::PreExisting { recorded: false }).await;
        assert!(list(&pool, "5Account").await.unwrap().is_empty(), "the record it wrote is dropped");
        assert!(!raced.is_recorded().await);

        // A leftover from an earlier deposit is adopted and extended.
        record_for(&pool, "5Account", "5Signer").write(Some(100)).await;
        let later = record_for(&pool, "5Account", "5Signer");
        assert!(later.is_recorded().await);
        later.resolve(ProxyGrant::PreExisting { recorded: true }).await;
        later.extend_if_written(Some(900)).await;
        assert_eq!(list(&pool, "5Account").await.unwrap()[0].not_before_block, Some(900));

        // No database: nothing counts as recorded.
        let no_db = GrantRecord::new(None, "5Signer".into(), "5Contract".into());
        assert!(!no_db.is_recorded().await);
    }

    /// The deposit's `not_before_block` comes from the anchors actually signed
    /// (the latest one), not from a separate block read.
    #[test]
    fn not_before_block_uses_the_latest_signed_anchor() {
        let anchors = AnchorTracker::default();
        assert_eq!(anchors.not_before_block(), None);
        anchors.note(Some(500));
        anchors.note(None);
        anchors.note(Some(480));
        assert_eq!(anchors.not_before_block(), Some(500 + MORTAL_PERIOD_BLOCKS));
    }

    #[test]
    fn replay_waits_out_only_what_is_left_of_the_settle_window() {
        let now = 10_000_000_000;
        assert_eq!(remaining_settle(now, now), PENDING_SETTLE_WINDOW);
        assert_eq!(
            remaining_settle(now - 300_000, now),
            PENDING_SETTLE_WINDOW.checked_sub(Duration::from_mins(5)).unwrap()
        );
        assert_eq!(remaining_settle(now - 10_000_000, now), Duration::ZERO);
    }

    /// Sign-in replays only the records the loaded key can sign, with their
    /// recorded block height, and a confirmed removal clears them.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn sign_in_replays_records_for_the_loaded_key_only() {
        use super::super::pending_cleanup::{PendingCleanup, list, record};
        let pool = super::super::pending_cleanup::tests::pool().await;
        let alice = subxt_signer::sr25519::dev::alice();
        let bob = subxt_signer::sr25519::dev::bob();
        let alice_id = AccountId32(alice.public_key().0);
        let bob_id = AccountId32(bob.public_key().0);
        let contract = AccountId32([7u8; 32]).to_string();
        let now = now_ms();
        // Alice's settle window has already passed; Bob's has just started.
        let window_ms = i64::try_from(PENDING_SETTLE_WINDOW.as_millis()).unwrap();
        for (who, at) in [(&alice_id, now - window_ms - 1_000), (&bob_id, now)] {
            let entry = PendingCleanup {
                signer: who.to_string(),
                contract: contract.clone(),
                not_before_block: Some(42),
                recorded_at_ms: at,
            };
            record(&pool, "5Account", &entry).await.unwrap();
        }

        let registry = test_registry();
        let ran = Arc::new(std::sync::Mutex::new(Vec::new()));
        let records = list(&pool, "5Account").await.unwrap();
        let scheduled = schedule_replays(&registry, registry.epoch(), records, &alice_id, now, |rec, origin, _contract| {
            let ran = Arc::clone(&ran);
            let grant = GrantRecord::new(Some((pool.clone(), "5Account".into())), rec.signer.clone(), rec.contract.clone());
            move |block| async move {
                ran.lock().unwrap().push((origin, block));
                grant.settle(RevokeOutcome::ConfirmedRemoved).await;
            }
        });
        assert_eq!(scheduled, 1, "only the loaded key's record is replayed");

        let mut rows = list(&pool, "5Account").await.unwrap();
        for _ in 0..200 {
            if rows.len() == 1 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(10)).await;
            rows = list(&pool, "5Account").await.unwrap();
        }
        assert_eq!(*ran.lock().unwrap(), vec![(alice_id, Some(42))], "runs with the recorded block height");
        assert_eq!(rows.len(), 1, "alice's record is cleared, bob's waits for bob's key");
        assert_eq!(rows[0].signer, bob_id.to_string());

        // After a sign-out, a replay with the stale epoch schedules nothing.
        let stale = registry.epoch();
        registry.cancel_all();
        let records = list(&pool, "5Account").await.unwrap();
        assert_eq!(schedule_replays(&registry, stale, records, &bob_id, now, |_, _, _| |_| async {}), 0);
    }
}
