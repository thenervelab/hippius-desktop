//! Alpha → hAlpha bridge: the 4-step ink! deposit flow on Bittensor.
//!
//! 1. `Proxy.add_proxy(contract, Any)` so the bridge contract can stake for the
//!    caller (skipped when the grant already exists).
//! 2. Dry-run `deposit(amount, hotkey)` via the `ContractsApi.call` runtime API
//!    to get gas + storage deposit and surface a revert reason before paying.
//! 3. Submit `Contracts.call` with doubled gas + the dry-run storage deposit.
//! 4. `Proxy.remove_proxy(contract, Any)` to revoke the escrow grant — in the
//!    background, or deferred while a deposit may still be pending (see the
//!    proxy grant lifecycle notes below).
//!
//! Construction + signing live here so the wallet never blind-signs renderer
//! bytes (audit H-8). Mirrors the proven flow in `app/lib/bridge/service.ts`
//! and `thebrain/contracts/bridge/integration-tests`.
//!
//! ⚠️⚠️ FUNDS-CRITICAL, compile-verified only. The dry-run gas/storage handling
//! and the contract submit MUST be smoke-tested against a funded
//! Bittensor-testnet wallet + live node before release (see DEPOSIT_PORT_NOTES.md).

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, LazyLock};
use std::time::Duration;

use subxt::blocks::ExtrinsicEvents;
use subxt::ext::codec::{Decode, Encode};
use subxt::utils::{AccountId32, MultiAddress};
use subxt::{OnlineClient, PolkadotConfig};
use subxt_signer::sr25519::Keypair;

use super::runtime::bittensor;
use super::runtime::bittensor::runtime_types::{
    pallet_contracts::primitives::StorageDeposit, sp_weights::weight_v2::Weight, subtensor_runtime_common::ProxyType,
};
use super::{client, config, contract, convert, types::BridgeOutcome};
use tokio::sync::OwnedMutexGuard;
use tokio::time::Instant;

use crate::blockchain::helpers::{MORTAL_PERIOD_BLOCKS, TrackedSubmission, get_signer_and_address, submit_tracked};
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
// * Deposits are serialised per signer ([`DepositRegistry`]), so one deposit
//   can never remove a grant another deposit of the same wallet is using.
// * A deposit revokes only a grant it created itself (the grant was absent
//   before its `add_proxy`). A grant that already existed belongs to an earlier
//   deposit whose extrinsic may still land, so it is left in place and handed
//   to the deferred cleanup below.
// * Revocation runs in the background after the deposit outcome is returned,
//   bounded by [`REVOKE_TIMEOUT`] and holding the signer's deposit lock, so a
//   stalled connection can't keep the UI waiting on a deposit that is done.
// * When a grant must stay for now (the deposit is `SubmittedUnconfirmed`, or
//   the grant pre-existed), a deferred cleanup runs once every extrinsic that
//   could still use it has expired ([`PENDING_SETTLE_WINDOW`]): it re-checks
//   `Proxy.Proxies` and removes the grant if it is still there. Deferred state
//   lives in memory only; if the app quits first, the next deposit finds the
//   grant pre-existing and schedules the cleanup again.
// ---------------------------------------------------------------------------

/// Bittensor's target block time.
const BITTENSOR_BLOCK_SECS: u64 = 12;

/// How long after "now" an extrinsic signed up to now can still be included:
/// the mortal era of [`submit_tracked`] in blocks, plus two minutes of margin
/// for slow blocks. After this, an unconfirmed deposit has either landed or
/// can never land, so the grant it relied on is safe to remove.
const PENDING_SETTLE_WINDOW: Duration = Duration::from_secs(MORTAL_PERIOD_BLOCKS * BITTENSOR_BLOCK_SECS + 120);

/// Upper bound on a background revocation (up to two `remove_proxy`
/// finalizations plus a reconnect). The signer's deposit lock is held for at
/// most this long after a deposit returns.
const REVOKE_TIMEOUT: Duration = Duration::from_mins(3);

/// How long a new deposit waits for an earlier one from the same wallet (or
/// its background cleanup) before giving up with a "try again" error.
const DEPOSIT_LOCK_WAIT: Duration = Duration::from_mins(1);

/// Per-signer deposit lock plus the deadline of the latest deferred cleanup.
#[derive(Default)]
struct SignerSlot {
    lock: Arc<tokio::sync::Mutex<()>>,
    /// The deferred cleanup may run only at or after this instant. Extended
    /// (never shortened) each time a deposit leaves a grant in place.
    cleanup_not_before: Option<Instant>,
}

/// Process-wide registry of bridge-deposit state, keyed by signer SS58.
#[derive(Default)]
struct DepositRegistry {
    slots: std::sync::Mutex<HashMap<String, SignerSlot>>,
}

static DEPOSITS: LazyLock<DepositRegistry> = LazyLock::new(DepositRegistry::default);

impl DepositRegistry {
    fn slots(&self) -> std::sync::MutexGuard<'_, HashMap<String, SignerSlot>> {
        // A poisoned map only means a panic elsewhere mid-update; the data is
        // a lock handle and a deadline, both still meaningful.
        self.slots.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    fn lock_for(&self, signer: &str) -> Arc<tokio::sync::Mutex<()>> {
        Arc::clone(&self.slots().entry(signer.to_owned()).or_default().lock)
    }

    /// Wait up to `wait` for exclusive use of `signer`'s proxy grant.
    async fn acquire(&self, signer: &str, wait: Duration) -> Result<OwnedMutexGuard<()>> {
        tokio::time::timeout(wait, self.lock_for(signer).lock_owned())
            .await
            .map_err(|_| AppError::Validation("Another bridge transfer from this wallet is still finishing. Try again in a minute.".into()))
    }

    /// Record that `signer`'s grant must not be removed before `not_before`.
    fn defer_cleanup(&self, signer: &str, not_before: Instant) {
        let mut slots = self.slots();
        let slot = slots.entry(signer.to_owned()).or_default();
        slot.cleanup_not_before = Some(slot.cleanup_not_before.map_or(not_before, |d| d.max(not_before)));
    }

    /// Whether the deferred cleanup is due at `now`; clears the deadline when
    /// it is. `false` means a later deferral superseded this one (its own task
    /// will run the cleanup) or another task already ran it.
    fn take_due_cleanup(&self, signer: &str, now: Instant) -> bool {
        let mut slots = self.slots();
        let Some(slot) = slots.get_mut(signer) else { return false };
        match slot.cleanup_not_before {
            Some(deadline) if deadline <= now => {
                slot.cleanup_not_before = None;
                true
            }
            _ => false,
        }
    }
}

/// Who put the active proxy grant in place.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
enum ProxyGrant {
    /// This deposit's `add_proxy` created it; this deposit revokes it.
    Created,
    /// It existed before this deposit (an earlier deposit may still rely on
    /// it); left in place for the deferred cleanup.
    PreExisting,
}

/// Outcome of the `Proxy.add_proxy` setup step.
#[derive(Debug, PartialEq, Eq)]
enum AddProxyOutcome {
    /// A grant is in place; carries who created it.
    Active(ProxyGrant),
    /// Proxy definitely did not land on-chain; abort before touching the contract.
    Failed(String),
    /// Submission reached the network but finalization was not observed; the
    /// proxy may have landed, so abort the deposit and revoke it.
    Unconfirmed(String),
}

/// Classify a tracked `add_proxy` submission. A `Duplicate` means another
/// grant already exists (it raced the pre-check, or the pre-check failed), so
/// it is not this call's to revoke.
fn classify_add_proxy(submission: &TrackedSubmission) -> AddProxyOutcome {
    match submission {
        TrackedSubmission::Finalized { .. } => AddProxyOutcome::Active(ProxyGrant::Created),
        TrackedSubmission::FinalizedFailed { reason, .. } if reason.contains("Duplicate") => AddProxyOutcome::Active(ProxyGrant::PreExisting),
        TrackedSubmission::FinalizedFailed { reason, .. } => AddProxyOutcome::Failed(format!("add_proxy failed on-chain: {reason}")),
        TrackedSubmission::RejectedAtSubmission { reason } => AddProxyOutcome::Failed(format!("add_proxy rejected: {reason}")),
        TrackedSubmission::SubmittedUnconfirmed { tx_hash, reason } => {
            AddProxyOutcome::Unconfirmed(format!("add_proxy unconfirmed ({tx_hash}): {reason}"))
        }
    }
}

/// What to do with the grant once the deposit has an outcome.
#[derive(Debug, PartialEq, Eq)]
enum GrantCleanup {
    /// No grant was added by this call; nothing to do.
    Nothing,
    /// Remove it now (in the background).
    RevokeNow,
    /// Leave it until [`PENDING_SETTLE_WINDOW`] has passed, then remove it if
    /// still present.
    Defer,
}

/// Decide the grant's fate from the deposit outcome.
///
/// A `SubmittedUnconfirmed` deposit may still execute and needs the grant, so
/// removal is deferred. A pre-existing grant is deferred too, because the
/// deposit that created it may still be pending. Every other outcome on a
/// grant this call created is final, so it is revoked straight away.
fn plan_cleanup(grant: ProxyGrant, outcome: &Result<BridgeOutcome>) -> GrantCleanup {
    let unconfirmed = matches!(
        outcome,
        Ok(BridgeOutcome {
            outcome: TxOutcome::SubmittedUnconfirmed { .. },
            ..
        })
    );
    match grant {
        ProxyGrant::Created if !unconfirmed => GrantCleanup::RevokeNow,
        _ => GrantCleanup::Defer,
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
        // Our add_proxy was submitted while no grant existed (or the pre-check
        // failed), so whatever is there now is ours. A later remove_proxy is
        // ordered after it by nonce, so it can't be overtaken by a late add.
        Ok(AddProxyOutcome::Unconfirmed(msg)) => {
            tracing::warn!(reason = %msg, "add_proxy outcome unconfirmed; revoking the grant in the background");
            return (Err(AppError::Substrate(msg)), GrantCleanup::RevokeNow);
        }
        Err(e) => return (Err(e), GrantCleanup::Nothing),
    };
    let outcome = work().await;
    let cleanup = plan_cleanup(grant, &outcome);
    if cleanup == GrantCleanup::Defer {
        tracing::info!(?grant, "Leaving the bridge proxy in place until pending deposits have settled");
    }
    (outcome, cleanup)
}

/// Carry out `cleanup` without delaying the deposit outcome, then return it.
///
/// `guard` is the signer's deposit lock. For `RevokeNow` it moves into the
/// background revocation so no new deposit from this wallet starts until the
/// grant is gone (or [`REVOKE_TIMEOUT`] elapses); otherwise it is released
/// here. `deferred` runs after `settle` under the same lock (see
/// [`deferred_cleanup`]).
fn finish_deposit<RevokeFn, RevokeFut, DeferFn, DeferFut>(
    registry: &'static DepositRegistry,
    signer: String,
    guard: OwnedMutexGuard<()>,
    cleanup: GrantCleanup,
    settle: Duration,
    revoke: RevokeFn,
    deferred: DeferFn,
) where
    RevokeFn: FnOnce() -> RevokeFut + Send + 'static,
    RevokeFut: Future<Output = ()> + Send + 'static,
    DeferFn: FnOnce() -> DeferFut + Send + 'static,
    DeferFut: Future<Output = ()> + Send + 'static,
{
    match cleanup {
        GrantCleanup::Nothing => drop(guard),
        GrantCleanup::RevokeNow => {
            tokio::spawn(async move {
                let _guard = guard;
                if tokio::time::timeout(REVOKE_TIMEOUT, revoke()).await.is_err() {
                    // The next deposit finds the grant pre-existing and
                    // schedules a deferred cleanup for it.
                    tracing::warn!(%signer, "Bridge proxy revocation timed out");
                }
            });
        }
        GrantCleanup::Defer => {
            registry.defer_cleanup(&signer, Instant::now() + settle);
            drop(guard);
            tokio::spawn(deferred_cleanup(registry, signer, settle, deferred));
        }
    }
}

/// After `settle`, take the signer's deposit lock and, unless a later deposit
/// pushed the deadline further out, run `cleanup` (bounded by [`REVOKE_TIMEOUT`]).
async fn deferred_cleanup<F, Fut>(registry: &'static DepositRegistry, signer: String, settle: Duration, cleanup: F)
where
    F: FnOnce() -> Fut,
    Fut: Future<Output = ()>,
{
    tokio::time::sleep(settle).await;
    let _guard = registry.lock_for(&signer).lock_owned().await;
    if !registry.take_due_cleanup(&signer, Instant::now()) {
        return;
    }
    if tokio::time::timeout(REVOKE_TIMEOUT, cleanup()).await.is_err() {
        tracing::warn!("Deferred bridge proxy cleanup timed out; the next deposit will schedule it again");
    }
}

/// Whether `signer` currently grants `contract` an `Any` proxy.
async fn proxy_grant_exists(client: &OnlineClient<PolkadotConfig>, signer: &AccountId32, contract: &AccountId32) -> Result<bool> {
    let (proxies, _deposit) = client
        .storage()
        .at_latest()
        .await
        .map_err(|e| AppError::Substrate(format!("bittensor storage: {e}")))?
        .fetch_or_default(&bittensor::storage().proxy().proxies(signer))
        .await
        .map_err(|e| AppError::Substrate(format!("Proxy.Proxies lookup failed: {e}")))?;
    Ok(proxies
        .0
        .iter()
        .any(|p| p.delegate == *contract && matches!(p.proxy_type, ProxyType::Any) && p.delay == 0))
}

/// Submit `Proxy.add_proxy(contract, Any, 0)` unless the grant already exists.
async fn ensure_proxy_grant(
    client: &OnlineClient<PolkadotConfig>,
    origin: &AccountId32,
    contract: &AccountId32,
    signer: &Keypair,
) -> Result<AddProxyOutcome> {
    match proxy_grant_exists(client, origin, contract).await {
        Ok(true) => return Ok(AddProxyOutcome::Active(ProxyGrant::PreExisting)),
        Ok(false) => {}
        // Fall through: a `Duplicate` from add_proxy still marks it pre-existing.
        Err(e) => tracing::warn!(error = %e, "Could not check for an existing bridge proxy; submitting add_proxy"),
    }
    let add = bittensor::tx().proxy().add_proxy(MultiAddress::Id(contract.clone()), ProxyType::Any, 0);
    let sub = submit_tracked(client, &add, signer).await?;
    Ok(classify_add_proxy(&sub))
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

    let (signer, origin_ss58) = get_signer_and_address(&state, &password).await?;
    let origin: AccountId32 = origin_ss58
        .parse()
        .map_err(|e| AppError::Validation(format!("Invalid signer address: {e:?}")))?;

    // One deposit per wallet at a time: the proxy grant is shared on-chain
    // state, so overlapping deposits would revoke it under each other.
    let guard = DEPOSITS.acquire(&origin_ss58, DEPOSIT_LOCK_WAIT).await?;
    let client = client::connect_bittensor().await?;

    // Step 1/4 proxy grant matches the deployed bridge contract ABI
    // (`ProxyType::Any`). `add_proxy` is awaited to finalization so Step 2
    // never races an unfinalized grant. Step 4 removal: a grant this call
    // created is revoked in the background once the deposit is final (failed,
    // reverted or succeeded) or when add_proxy itself is unconfirmed. It is
    // deferred by `PENDING_SETTLE_WINDOW` when the deposit is
    // `SubmittedUnconfirmed` or the grant pre-existed, and skipped when
    // add_proxy definitely failed. See the lifecycle notes above.
    let (outcome, cleanup) = run_with_proxy_grant(
        || ensure_proxy_grant(&client, &origin, &contract_addr, &signer),
        || async {
            let input = deposit_input(amount, &hotkey);

            // Step 2: dry-run via the ContractsApi runtime API.
            let dry = bittensor::apis()
                .contracts_api()
                .call(origin.clone(), contract_addr.clone(), 0, None, None, input.clone());
            let result = client
                .runtime_api()
                .at_latest()
                .await
                .map_err(|e| AppError::Substrate(format!("runtime api: {e}")))?
                .call(dry)
                .await
                .map_err(|e| AppError::Substrate(format!("deposit dry-run failed: {e}")))?;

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

            // Step 3: submit the real contract call via `submit_tracked` so an
            // ambiguous post-broadcast result surfaces as `SubmittedUnconfirmed`
            // (FE suppresses "Try Again") instead of risking a double deposit.
            let call = bittensor::tx()
                .contracts()
                .call(MultiAddress::Id(contract_addr.clone()), 0, gas_limit, storage_deposit_limit, input);
            let outcome = match submit_tracked(&client, &call, &signer).await? {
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

    let revoke = {
        let (client, origin, contract, signer) = (client.clone(), origin.clone(), contract_addr.clone(), signer.clone());
        move || async move { revoke_proxy_best_effort(&client, &origin, &contract, &signer).await }
    };
    let deferred = {
        let (contract, signer) = (contract_addr, signer);
        move || async move { remove_grant_if_present(&origin, &contract, &signer).await }
    };
    finish_deposit(&DEPOSITS, origin_ss58, guard, cleanup, PENDING_SETTLE_WINDOW, revoke, deferred);
    outcome
}

/// Deferred cleanup body: on a fresh connection (the deposit's may be long
/// gone), remove the grant if it is still there. A failed lookup still
/// attempts the removal; at worst that costs a `NotFound` fee.
async fn remove_grant_if_present(origin: &AccountId32, contract: &AccountId32, signer: &Keypair) {
    let client = match client::connect_bittensor().await {
        Ok(c) => c,
        Err(e) => {
            tracing::warn!(error = %e, "Deferred bridge proxy cleanup could not connect");
            return;
        }
    };
    match proxy_grant_exists(&client, origin, contract).await {
        Ok(false) => tracing::debug!("Deferred bridge proxy cleanup: grant already gone"),
        Ok(true) => revoke_proxy_best_effort(&client, origin, contract, signer).await,
        Err(e) => {
            tracing::warn!(error = %e, "Deferred bridge proxy cleanup could not check the grant; removing it anyway");
            revoke_proxy_best_effort(&client, origin, contract, signer).await;
        }
    }
}

/// What to do after the first `remove_proxy` attempt.
#[derive(Debug, PartialEq, Eq)]
enum RevokeFollowUp {
    /// Removed, or finalized with a dispatch error (e.g. the grant was already gone).
    Done,
    /// Nothing reached the chain; retry on a fresh connection.
    Retry,
    /// The removal may or may not have landed; re-check `Proxy.Proxies` on a
    /// fresh connection and retry only if the grant is still there.
    RetryIfStillGranted,
}

fn revoke_follow_up(first: &Result<TrackedSubmission>) -> RevokeFollowUp {
    match first {
        Ok(TrackedSubmission::Finalized { .. } | TrackedSubmission::FinalizedFailed { .. }) => RevokeFollowUp::Done,
        Ok(TrackedSubmission::RejectedAtSubmission { .. }) | Err(_) => RevokeFollowUp::Retry,
        Ok(TrackedSubmission::SubmittedUnconfirmed { .. }) => RevokeFollowUp::RetryIfStillGranted,
    }
}

/// Revoke the temporary bridge proxy, retrying once on a fresh RPC connection
/// when the first attempt did not reach the chain or its result is unknown
/// while the grant is still present.
///
/// The re-check after an unconfirmed removal can still see the grant while
/// that removal sits in the pool; the retry then finalizes as `NotFound`,
/// which costs a fee but is otherwise harmless.
async fn revoke_proxy_best_effort(client: &OnlineClient<PolkadotConfig>, origin: &AccountId32, contract_addr: &AccountId32, signer: &Keypair) {
    let remove = bittensor::tx()
        .proxy()
        .remove_proxy(MultiAddress::Id(contract_addr.clone()), ProxyType::Any, 0);
    let first = submit_tracked(client, &remove, signer).await;
    let follow_up = revoke_follow_up(&first);
    match first {
        Ok(TrackedSubmission::Finalized { .. }) => {}
        Ok(other) => tracing::warn!(outcome = ?other.into_tx_outcome(), ?follow_up, "remove_proxy did not finalize cleanly"),
        Err(e) => tracing::warn!(error = %e, ?follow_up, "remove_proxy failed on existing client"),
    }
    if follow_up == RevokeFollowUp::Done {
        return;
    }

    let fresh = match client::connect_bittensor().await {
        Ok(c) => c,
        Err(e) => {
            tracing::warn!(error = %e, "Failed to reconnect to Bittensor for remove_proxy retry");
            return;
        }
    };
    if follow_up == RevokeFollowUp::RetryIfStillGranted {
        match proxy_grant_exists(&fresh, origin, contract_addr).await {
            Ok(false) => return,
            Ok(true) => {}
            Err(e) => tracing::warn!(error = %e, "Could not re-check the bridge proxy; retrying remove_proxy"),
        }
    }
    match submit_tracked(&fresh, &remove, signer).await {
        Ok(TrackedSubmission::Finalized { .. }) => {}
        Ok(other) => tracing::warn!(outcome = ?other.into_tx_outcome(), "remove_proxy retry did not finalize cleanly"),
        Err(e) => tracing::warn!(error = %e, "remove_proxy retry failed"),
    }
}

/// Recover the deposit_request_id for the just-submitted deposit.
///
/// The `deposit_request_id` is an `#[ink(topic)]` on `DepositRequestCreated`
/// (hashed into the event topics, not the data), so it can't be read straight
/// out of the event. Instead we decode the event's first non-topic field —
/// `deposit_nonce` — and ask the contract to map it back via the
/// `get_deposit_request_id_by_nonce` read. Returns `None` on any failure (the
/// id is a tracking handle; its absence never affects the successful deposit).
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
    let id: Option<[u8; 32]> = contract::query_contract(client, contract, origin, config::GET_DEPOSIT_REQUEST_ID_BY_NONCE_SELECTOR, nonce.encode())
        .await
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

    fn leaked_registry() -> &'static DepositRegistry {
        Box::leak(Box::new(DepositRegistry::default()))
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
    async fn created_grant_is_deferred_while_the_deposit_is_unconfirmed() {
        let (out, cleanup) = run_with_proxy_grant(
            || async { Ok(AddProxyOutcome::Active(ProxyGrant::Created)) },
            || async { Ok(unconfirmed()) },
        )
        .await;
        assert!(matches!(out.unwrap().outcome, TxOutcome::SubmittedUnconfirmed { .. }));
        assert_eq!(cleanup, GrantCleanup::Defer);
    }

    #[tokio::test]
    async fn pre_existing_grant_is_never_revoked_immediately() {
        // A grant this call did not create may be the one an earlier, still
        // settling deposit relies on: neither a failed nor a successful deposit
        // may remove it on the spot.
        for case in [
            Err(AppError::Substrate("Deposit would revert".into())),
            Ok(finalized("0x3")),
            Ok(unconfirmed()),
        ] {
            let (_, cleanup) = run_with_proxy_grant(|| async { Ok(AddProxyOutcome::Active(ProxyGrant::PreExisting)) }, || async { case }).await;
            assert_eq!(cleanup, GrantCleanup::Defer);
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
    async fn unconfirmed_add_skips_the_deposit_and_revokes() {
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
        assert_eq!(cleanup, GrantCleanup::RevokeNow);
    }

    #[test]
    fn duplicate_add_proxy_is_classified_as_pre_existing() {
        assert_eq!(
            classify_add_proxy(&TrackedSubmission::FinalizedFailed {
                tx_hash: "0x1".into(),
                reason: "Proxy::Duplicate".into(),
            }),
            AddProxyOutcome::Active(ProxyGrant::PreExisting)
        );
        assert!(matches!(
            classify_add_proxy(&TrackedSubmission::FinalizedFailed {
                tx_hash: "0x2".into(),
                reason: "Proxy::TooMany".into(),
            }),
            AddProxyOutcome::Failed(msg) if msg.contains("TooMany")
        ));
        // A pre-broadcast "Duplicate nonce" is not an on-chain Duplicate grant.
        assert!(matches!(
            classify_add_proxy(&TrackedSubmission::RejectedAtSubmission {
                reason: "Duplicate nonce".into(),
            }),
            AddProxyOutcome::Failed(_)
        ));
        assert!(matches!(
            classify_add_proxy(&TrackedSubmission::SubmittedUnconfirmed {
                tx_hash: "0x3".into(),
                reason: "ws dropped".into(),
            }),
            AddProxyOutcome::Unconfirmed(msg) if msg.contains("0x3")
        ));
    }

    #[tokio::test(start_paused = true)]
    async fn deposit_returns_while_revocation_hangs_and_the_lock_frees_after_the_timeout() {
        let registry = leaked_registry();
        let guard = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        let revoke_started = Arc::new(AtomicBool::new(false));
        let started = Arc::clone(&revoke_started);

        // `finish_deposit` is synchronous: the caller gets its outcome back
        // without awaiting the revocation, however long that takes.
        finish_deposit(
            registry,
            "alice".into(),
            guard,
            GrantCleanup::RevokeNow,
            PENDING_SETTLE_WINDOW,
            move || async move {
                started.store(true, Ordering::SeqCst);
                std::future::pending::<()>().await;
            },
            || async {},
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
    }

    #[tokio::test(start_paused = true)]
    async fn deposits_from_one_wallet_are_serialised_but_other_wallets_are_not() {
        let registry = leaked_registry();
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
    async fn deferred_cleanup_runs_once_after_the_latest_settle_window() {
        let registry = leaked_registry();
        let settle = Duration::from_secs(100);
        let runs = Arc::new(AtomicUsize::new(0));
        let defer = |runs: &Arc<AtomicUsize>| {
            let runs = Arc::clone(runs);
            move || async move {
                runs.fetch_add(1, Ordering::SeqCst);
            }
        };

        // Deposit 1 leaves the grant (unconfirmed); deposit 2 does too, 50s later.
        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(registry, "alice".into(), g, GrantCleanup::Defer, settle, || async {}, defer(&runs));
        tokio::time::sleep(Duration::from_secs(50)).await;
        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(registry, "alice".into(), g, GrantCleanup::Defer, settle, || async {}, defer(&runs));

        // Deposit 1's window has passed, but deposit 2 may still land: no cleanup yet.
        tokio::time::sleep(Duration::from_mins(1)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 0, "a later deferral postpones the cleanup");

        tokio::time::sleep(Duration::from_mins(1)).await;
        assert_eq!(runs.load(Ordering::SeqCst), 1, "cleanup runs once, after the last window");
    }

    #[tokio::test(start_paused = true)]
    async fn deferred_cleanup_waits_for_an_in_flight_deposit() {
        let registry = leaked_registry();
        let settle = Duration::from_secs(10);
        let ran = Arc::new(AtomicBool::new(false));
        let flag = Arc::clone(&ran);

        let g = registry.acquire("alice", DEPOSIT_LOCK_WAIT).await.unwrap();
        finish_deposit(
            registry,
            "alice".into(),
            g,
            GrantCleanup::Defer,
            settle,
            || async {},
            move || async move {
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
            RevokeFollowUp::Done
        );
    }
}
