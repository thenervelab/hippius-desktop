//! Alpha → hAlpha bridge: the 4-step ink! deposit flow on Bittensor.
//!
//! 1. `Proxy.add_proxy(contract, Any)` so the bridge contract can stake for the
//!    caller (idempotent — a Duplicate is fine).
//! 2. Dry-run `deposit(amount, hotkey)` via the `ContractsApi.call` runtime API
//!    to get gas + storage deposit and surface a revert reason before paying.
//! 3. Submit `Contracts.call` with doubled gas + the dry-run storage deposit.
//! 4. `Proxy.remove_proxy(contract, Any)` to revoke the escrow grant.
//!
//! Construction + signing live here so the wallet never blind-signs renderer
//! bytes (audit H-8). Mirrors the proven flow in `app/lib/bridge/service.ts`
//! and `thebrain/contracts/bridge/integration-tests`.
//!
//! ⚠️⚠️ FUNDS-CRITICAL, compile-verified only. The dry-run gas/storage handling
//! and the contract submit MUST be smoke-tested against a funded
//! Bittensor-testnet wallet + live node before release (see DEPOSIT_PORT_NOTES.md).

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
use crate::blockchain::helpers::{TrackedSubmission, get_signer_and_address, submit_tracked};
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

/// Whether a deposit outcome permits immediately revoking the temporary proxy.
///
/// Every resolved state (error before submit, pre-broadcast rejection,
/// finalized failure, or finalized success) is safe to revoke immediately.
/// Only `SubmittedUnconfirmed` leaves the deposit unproven in flight, so we
/// avoid racing a still-pending deposit in the mempool and log a warning.
fn should_revoke_proxy(work_result: &Result<BridgeOutcome>) -> bool {
    !matches!(
        work_result,
        Ok(BridgeOutcome {
            outcome: TxOutcome::SubmittedUnconfirmed { .. },
            ..
        })
    )
}

/// Outcome of the `Proxy.add_proxy` setup step.
#[derive(Debug, PartialEq, Eq)]
enum AddProxyOutcome {
    /// Proxy was finalized on-chain or already existed (`Duplicate`).
    Active,
    /// Proxy definitely did not land on-chain; abort before touching the contract.
    Failed(String),
    /// Submission reached the network but finalization was not observed; the proxy
    /// may have landed on-chain, so abort the deposit and attempt best-effort cleanup.
    Unconfirmed(String),
}

/// Classify a tracked `add_proxy` submission (treating on-chain `Duplicate` as active).
fn classify_add_proxy(submission: &TrackedSubmission) -> AddProxyOutcome {
    match submission {
        TrackedSubmission::Finalized { .. } => AddProxyOutcome::Active,
        TrackedSubmission::FinalizedFailed { reason, .. } if reason.contains("Duplicate") => AddProxyOutcome::Active,
        TrackedSubmission::FinalizedFailed { reason, .. } => AddProxyOutcome::Failed(format!("add_proxy failed on-chain: {reason}")),
        TrackedSubmission::RejectedAtSubmission { reason } => AddProxyOutcome::Failed(format!("add_proxy rejected: {reason}")),
        TrackedSubmission::SubmittedUnconfirmed { tx_hash, reason } => {
            AddProxyOutcome::Unconfirmed(format!("add_proxy unconfirmed ({tx_hash}): {reason}"))
        }
    }
}

/// Execute `work` while holding a temporary proxy grant, ensuring `remove` runs
/// whenever `add` established (or may have established) the proxy and `work`
/// reached any non-ambiguous outcome (dry-run error, dry-run revert, deposit
/// failure, or deposit success).
async fn run_with_proxy_cleanup<AddFn, AddFut, WorkFn, WorkFut, RemoveFn, RemoveFut>(
    add: AddFn,
    work: WorkFn,
    remove: RemoveFn,
) -> Result<BridgeOutcome>
where
    AddFn: FnOnce() -> AddFut,
    AddFut: std::future::Future<Output = Result<AddProxyOutcome>>,
    WorkFn: FnOnce() -> WorkFut,
    WorkFut: std::future::Future<Output = Result<BridgeOutcome>>,
    RemoveFn: FnOnce() -> RemoveFut,
    RemoveFut: std::future::Future<Output = ()>,
{
    match add().await? {
        AddProxyOutcome::Active => {}
        AddProxyOutcome::Failed(msg) => return Err(AppError::Substrate(msg)),
        AddProxyOutcome::Unconfirmed(msg) => {
            tracing::warn!(reason = %msg, "add_proxy outcome unconfirmed; attempting best-effort remove_proxy");
            remove().await;
            return Err(AppError::Substrate(msg));
        }
    }

    let outcome = work().await;
    if should_revoke_proxy(&outcome) {
        remove().await;
    } else {
        tracing::warn!("Bridge deposit is SubmittedUnconfirmed; skipping immediate remove_proxy to avoid racing an in-flight deposit");
    }
    outcome
}

/// Submit an Alpha→hAlpha deposit for `amount` (9-dec rao decimal string),
/// staking to `hotkey` (defaults to the configured validator), signed by the
/// active local wallet.
///
/// # Errors
/// [`AppError::Validation`] for bad input; signing errors via
/// [`get_signer_and_address`]; [`AppError::Substrate`] on dry-run/submit
/// failure (with the decoded contract-revert reason when the dry-run reverts).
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
    let client = client::connect_bittensor().await?;

    // Step 1/4 proxy grant matches the deployed bridge contract ABI (`ProxyType::Any`).
    // Both `add_proxy` and `remove_proxy` are awaited through `submit_tracked` so
    // Step 2 never races an unfinalized grant and Step 4 reliably runs on every
    // error or finalized outcome.
    run_with_proxy_cleanup(
        || async {
            let add = bittensor::tx()
                .proxy()
                .add_proxy(MultiAddress::Id(contract_addr.clone()), ProxyType::Any, 0);
            let sub = submit_tracked(&client, &add, &signer).await?;
            Ok(classify_add_proxy(&sub))
        },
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
        || revoke_proxy_best_effort(&client, &contract_addr, &signer),
    )
    .await
}

/// Revoke the temporary bridge proxy, retrying once on a fresh RPC connection
/// if the existing WebSocket dropped before broadcast.
async fn revoke_proxy_best_effort(client: &OnlineClient<PolkadotConfig>, contract_addr: &AccountId32, signer: &Keypair) {
    let remove = bittensor::tx()
        .proxy()
        .remove_proxy(MultiAddress::Id(contract_addr.clone()), ProxyType::Any, 0);
    let retry_needed = match submit_tracked(client, &remove, signer).await {
        Ok(TrackedSubmission::Finalized { .. }) => false,
        Ok(TrackedSubmission::RejectedAtSubmission { reason }) => {
            tracing::warn!(reason = %reason, "remove_proxy rejected on existing client; retrying on a fresh connection");
            true
        }
        Ok(other) => {
            tracing::warn!(outcome = ?other.into_tx_outcome(), "remove_proxy did not finalize cleanly");
            false
        }
        Err(e) => {
            tracing::warn!(error = %e, "remove_proxy failed on existing client; retrying on a fresh connection");
            true
        }
    };
    if retry_needed {
        match client::connect_bittensor().await {
            Ok(fresh_client) => match submit_tracked(&fresh_client, &remove, signer).await {
                Ok(TrackedSubmission::Finalized { .. }) => {}
                Ok(other) => {
                    tracing::warn!(outcome = ?other.into_tx_outcome(), "remove_proxy retry did not finalize cleanly");
                }
                Err(e) => {
                    tracing::warn!(error = %e, "remove_proxy retry failed after deposit flow");
                }
            },
            Err(e) => {
                tracing::warn!(error = %e, "Failed to reconnect to Bittensor for remove_proxy retry");
            }
        }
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
    use std::sync::atomic::{AtomicBool, Ordering};

    #[tokio::test]
    async fn proxy_is_revoked_when_work_errors_or_fails() {
        // Dry-run error / revert
        let removed = AtomicBool::new(false);
        let err = run_with_proxy_cleanup(
            || async { Ok(AddProxyOutcome::Active) },
            || async { Err(AppError::Substrate("Deposit would revert".into())) },
            || async {
                removed.store(true, Ordering::SeqCst);
            },
        )
        .await
        .unwrap_err();
        assert!(err.to_string().contains("Deposit would revert"));
        assert!(removed.load(Ordering::SeqCst), "remove_proxy must run on work Err");

        // Pre-broadcast rejection
        let removed = AtomicBool::new(false);
        let res = run_with_proxy_cleanup(
            || async { Ok(AddProxyOutcome::Active) },
            || async { Ok(BridgeOutcome::status_only(TxOutcome::RejectedAtSubmission { reason: "bad nonce".into() })) },
            || async {
                removed.store(true, Ordering::SeqCst);
            },
        )
        .await
        .expect("returns status_only outcome");
        assert!(matches!(res.outcome, TxOutcome::RejectedAtSubmission { ref reason } if reason == "bad nonce"));
        assert!(removed.load(Ordering::SeqCst), "remove_proxy must run on RejectedAtSubmission");

        // Finalized dispatch failure
        let removed = AtomicBool::new(false);
        let res = run_with_proxy_cleanup(
            || async { Ok(AddProxyOutcome::Active) },
            || async {
                Ok(BridgeOutcome::status_only(TxOutcome::FinalizedFailed {
                    tx_hash: "0x1".into(),
                    reason: "dispatch error".into(),
                }))
            },
            || async {
                removed.store(true, Ordering::SeqCst);
            },
        )
        .await
        .expect("returns status_only outcome");
        assert!(matches!(res.outcome, TxOutcome::FinalizedFailed { ref tx_hash, .. } if tx_hash == "0x1"));
        assert!(removed.load(Ordering::SeqCst), "remove_proxy must run on FinalizedFailed");

        // Finalized success
        let removed = AtomicBool::new(false);
        let res = run_with_proxy_cleanup(
            || async { Ok(AddProxyOutcome::Active) },
            || async {
                Ok(BridgeOutcome {
                    withdrawal_id: None,
                    deposit_id: Some("0x2".into()),
                    outcome: TxOutcome::Finalized { tx_hash: "0x3".into() },
                })
            },
            || async {
                removed.store(true, Ordering::SeqCst);
            },
        )
        .await
        .expect("returns finalized outcome");
        assert_eq!(res.deposit_id.as_deref(), Some("0x2"));
        assert!(matches!(res.outcome, TxOutcome::Finalized { ref tx_hash } if tx_hash == "0x3"));
        assert!(removed.load(Ordering::SeqCst), "remove_proxy must run on Finalized");
    }

    #[tokio::test]
    async fn proxy_is_not_revoked_when_add_fails_and_work_does_not_run() {
        let work_ran = AtomicBool::new(false);
        let removed = AtomicBool::new(false);
        let err = run_with_proxy_cleanup(
            || async { Ok(AddProxyOutcome::Failed("insufficient balance".into())) },
            || async {
                work_ran.store(true, Ordering::SeqCst);
                Err(AppError::Substrate("unreachable".into()))
            },
            || async {
                removed.store(true, Ordering::SeqCst);
            },
        )
        .await
        .unwrap_err();
        assert!(err.to_string().contains("insufficient balance"));
        assert!(!work_ran.load(Ordering::SeqCst));
        assert!(!removed.load(Ordering::SeqCst));
    }

    #[tokio::test]
    async fn proxy_is_revoked_and_work_skipped_when_add_is_unconfirmed() {
        let work_ran = AtomicBool::new(false);
        let removed = AtomicBool::new(false);
        let err = run_with_proxy_cleanup(
            || async { Ok(AddProxyOutcome::Unconfirmed("add_proxy unconfirmed (0xabc): ws dropped".into())) },
            || async {
                work_ran.store(true, Ordering::SeqCst);
                Err(AppError::Substrate("unreachable".into()))
            },
            || async {
                removed.store(true, Ordering::SeqCst);
            },
        )
        .await
        .unwrap_err();
        assert!(err.to_string().contains("add_proxy unconfirmed"));
        assert!(!work_ran.load(Ordering::SeqCst), "work must not run when add_proxy is unconfirmed");
        assert!(
            removed.load(Ordering::SeqCst),
            "best-effort remove_proxy must run when add_proxy is unconfirmed"
        );
    }

    #[tokio::test]
    async fn proxy_revocation_skips_only_submitted_unconfirmed() {
        let removed = AtomicBool::new(false);
        let outcome = run_with_proxy_cleanup(
            || async { Ok(AddProxyOutcome::Active) },
            || async {
                Ok(BridgeOutcome::status_only(TxOutcome::SubmittedUnconfirmed {
                    tx_hash: "0x4".into(),
                    reason: "ws dropped".into(),
                }))
            },
            || async {
                removed.store(true, Ordering::SeqCst);
            },
        )
        .await
        .expect("returns status_only outcome");
        assert!(matches!(outcome.outcome, TxOutcome::SubmittedUnconfirmed { .. }));
        assert!(!removed.load(Ordering::SeqCst));
    }

    #[test]
    fn classify_add_proxy_handles_all_tracked_outcomes() {
        assert_eq!(
            classify_add_proxy(&TrackedSubmission::FinalizedFailed {
                tx_hash: "0x1".into(),
                reason: "Proxy::Duplicate".into(),
            }),
            AddProxyOutcome::Active
        );
        assert!(matches!(
            classify_add_proxy(&TrackedSubmission::FinalizedFailed {
                tx_hash: "0x2".into(),
                reason: "Proxy::TooMany".into(),
            }),
            AddProxyOutcome::Failed(msg) if msg.contains("TooMany")
        ));
        assert!(matches!(
            classify_add_proxy(&TrackedSubmission::RejectedAtSubmission { reason: "bad fee".into() }),
            AddProxyOutcome::Failed(_)
        ));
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
}
