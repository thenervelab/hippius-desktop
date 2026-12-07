//! Signer + address helpers for blockchain-facing IPCs.
//!
//! As of Step 6 of the local-wallet port these read from the
//! `local_wallets` table (active row) instead of the legacy
//! `AppState.auth` session keypair. The session path is intentionally
//! gone: every on-chain transaction is now signed by the active local
//! wallet's sr25519 keypair, derived on demand from its
//! password-encrypted BIP-39 mnemonic.
//!
//! Read-only callers (querying balance, staking state, etc.) use
//! [`get_substrate_address`] — no password required, since address
//! derivation only needs the row from `local_wallets`.
//!
//! Signing callers use [`get_signer_and_address`] (or the address-less
//! [`get_signer`]) and pass the user's password. Wrong password is
//! surfaced as `NotReady(SigningKeyUnavailable)` so the frontend's
//! existing NotReady-shaped error handling continues to work; the
//! distinct "no local wallet at all" case maps to the same variant so
//! callers can recover the same way (prompt the user to create or
//! unlock a wallet).

use crate::auth::account_key::account_key;
use crate::blockchain::types::TxOutcome;
use crate::error::{AppError, NotReadyKind};
use crate::wallet::{crypto, repo};
use std::future::Future;
use std::time::Duration;
use subxt::blocks::ExtrinsicEvents;
use subxt::config::DefaultExtrinsicParamsBuilder;
use subxt::tx::Payload;
use subxt::{OnlineClient, PolkadotConfig};
use subxt_signer::{bip39::Mnemonic as SubxtMnemonic, sr25519::Keypair};

/// Richer sibling of [`TxOutcome`] that retains the finalized [`ExtrinsicEvents`]
/// on the success path. `TxOutcome` is the FE-facing wire type and discards the
/// events; callers that must read event data from a confirmed extrinsic (the
/// bridge, for `withdrawal_id` / `deposit_id`) match on this instead and then
/// project to `TxOutcome` for the FE. Same four states, same retry-safety
/// meaning as `TxOutcome` (see [`submit_tracked`]); only `Finalized` differs.
///
/// `pub(crate)` and deliberately NOT `Serialize` — it is an internal carrier;
/// the events do not cross the IPC boundary.
pub(crate) enum TrackedSubmission {
    /// Pre-broadcast failure — nothing reached the chain. Safe to retry.
    RejectedAtSubmission { reason: String },
    /// Broadcast / finalization-watch error or timeout — the extrinsic MAY be
    /// in the pool or already on-chain, so it must NOT be auto-retried.
    SubmittedUnconfirmed { tx_hash: String, reason: String },
    /// Finalized and dispatched successfully; carries the block's events.
    Finalized {
        tx_hash: String,
        events: ExtrinsicEvents<PolkadotConfig>,
    },
    /// Finalized but the on-chain dispatch failed (the nonce was consumed). Safe
    /// to retry as a NEW transaction.
    FinalizedFailed { tx_hash: String, reason: String },
}

impl TrackedSubmission {
    /// Project to the FE-facing [`TxOutcome`], dropping the events. Used by
    /// [`sign_submit_track`] and by the bridge for its non-finalized arms.
    pub(crate) fn into_tx_outcome(self) -> TxOutcome {
        match self {
            Self::RejectedAtSubmission { reason } => TxOutcome::RejectedAtSubmission { reason },
            Self::SubmittedUnconfirmed { tx_hash, reason } => TxOutcome::SubmittedUnconfirmed { tx_hash, reason },
            Self::Finalized { tx_hash, .. } => TxOutcome::Finalized { tx_hash },
            Self::FinalizedFailed { tx_hash, reason } => TxOutcome::FinalizedFailed { tx_hash, reason },
        }
    }
}

/// Mortal era of every [`submit_tracked`] extrinsic: bounds how long a signed
/// extrinsic stays valid so it can't be replayed indefinitely — e.g. after the
/// account is reaped and later re-funded, which resets the nonce. 64 blocks is
/// the polkadot-js default: ample for inclusion (sign→submit→include is
/// normally seconds) yet a tight replay bound, and small enough to stay within
/// any reasonable on-chain `BlockHashCount`. Also the upper bound on how long a
/// `SubmittedUnconfirmed` extrinsic can still land, which the bridge deposit's
/// deferred proxy cleanup relies on.
pub(crate) const MORTAL_PERIOD_BLOCKS: u64 = 64;

/// Upper bound on pre-broadcast RPC work (fetching the finalized anchor block
/// and building/signing the extrinsic) for a bounded submission
/// ([`submit_tracked_bounded`]). Capped to the caller's overall timeout.
/// Unbounded submissions ([`submit_tracked`]) apply no timeout at all.
const PRE_BROADCAST_TIMEOUT: Duration = Duration::from_secs(30);

/// Await `fut`, giving up at `deadline` when there is one. `None` means the
/// deadline passed; with no deadline the future always runs to completion.
async fn within<F: Future>(deadline: Option<tokio::time::Instant>, fut: F) -> Option<F::Output> {
    match deadline {
        Some(d) => tokio::time::timeout_at(d, fut).await.ok(),
        None => Some(fut.await),
    }
}

/// `(pre_broadcast_deadline, overall_deadline)` for a submission started at
/// `now`. No `total_timeout` means no deadline in either phase, which is what
/// transfers, staking and withdrawals use: slow finality must surface as the
/// real outcome, not as `SubmittedUnconfirmed`.
fn submit_deadlines(now: tokio::time::Instant, total_timeout: Option<Duration>) -> (Option<tokio::time::Instant>, Option<tokio::time::Instant>) {
    match total_timeout {
        Some(total) => {
            let deadline = now + total;
            (Some((now + PRE_BROADCAST_TIMEOUT).min(deadline)), Some(deadline))
        }
        None => (None, None),
    }
}

/// Fetch the chain's latest finalized block number, bounded by `timeout`.
pub(crate) async fn latest_finalized_block_number(client: &OnlineClient<PolkadotConfig>, timeout: Duration) -> Result<u64, AppError> {
    let block = tokio::time::timeout(timeout, client.blocks().at_latest())
        .await
        .map_err(|_| AppError::Substrate("Timed out fetching latest finalized block".into()))?
        .map_err(|e| AppError::Substrate(format!("Failed to fetch latest finalized block: {e}")))?;
    Ok(u64::from(block.number()))
}

/// Outcome of the post-broadcast phases (`submit_and_watch` → `wait_for_finalized`
/// → `wait_for_success`), parameterized over the event payload so timeout and
/// error classification can be unit-tested without a live node.
#[derive(Debug, PartialEq, Eq)]
enum PostBroadcastOutcome<Ev> {
    Finalized { tx_hash: String, events: Ev },
    FinalizedFailed { tx_hash: String, reason: String },
    SubmittedUnconfirmed { tx_hash: String, reason: String },
}

/// Execute the post-broadcast lifecycle, bounded by `deadline` when there is one.
///
/// Once broadcast starts, the signed bytes may already sit in the node's
/// transaction pool, so **every** timeout or non-`Runtime` error classifies as
/// `SubmittedUnconfirmed` carrying the pre-computed `tx_hash` (never `Err` or
/// retry-safe `RejectedAtSubmission`).
async fn run_post_broadcast<BroadcastFut, WatchFut, EventsFut, Progress, InBlock, Ev, E>(
    tx_hash: String,
    deadline: Option<tokio::time::Instant>,
    broadcast: BroadcastFut,
    wait_finalized: impl FnOnce(Progress) -> WatchFut,
    wait_success: impl FnOnce(InBlock) -> EventsFut,
    classify_finalized_err: impl FnOnce(&E) -> PostFinalization,
) -> PostBroadcastOutcome<Ev>
where
    BroadcastFut: Future<Output = std::result::Result<Progress, E>>,
    WatchFut: Future<Output = std::result::Result<InBlock, E>>,
    EventsFut: Future<Output = std::result::Result<Ev, E>>,
    E: std::fmt::Display,
{
    let progress = match within(deadline, broadcast).await {
        Some(Ok(p)) => p,
        Some(Err(e)) => {
            return PostBroadcastOutcome::SubmittedUnconfirmed {
                tx_hash,
                reason: e.to_string(),
            };
        }
        None => {
            return PostBroadcastOutcome::SubmittedUnconfirmed {
                tx_hash,
                reason: "Timed out broadcasting transaction".into(),
            };
        }
    };

    let in_block = match within(deadline, wait_finalized(progress)).await {
        Some(Ok(b)) => b,
        Some(Err(e)) => {
            return PostBroadcastOutcome::SubmittedUnconfirmed {
                tx_hash,
                reason: e.to_string(),
            };
        }
        None => {
            return PostBroadcastOutcome::SubmittedUnconfirmed {
                tx_hash,
                reason: "Timed out waiting for transaction finalization".into(),
            };
        }
    };

    match within(deadline, wait_success(in_block)).await {
        Some(Ok(events)) => PostBroadcastOutcome::Finalized { tx_hash, events },
        Some(Err(e)) => match classify_finalized_err(&e) {
            PostFinalization::Failed => PostBroadcastOutcome::FinalizedFailed {
                tx_hash,
                reason: e.to_string(),
            },
            PostFinalization::Unconfirmed => PostBroadcastOutcome::SubmittedUnconfirmed {
                tx_hash,
                reason: e.to_string(),
            },
        },
        None => PostBroadcastOutcome::SubmittedUnconfirmed {
            tx_hash,
            reason: "Timed out reading finalized transaction events".into(),
        },
    }
}

/// Outcome of the pre-broadcast phases (anchor fetch + local signing).
#[derive(Debug, PartialEq, Eq)]
enum PreBroadcast<A, S> {
    /// Signed against `anchor`; nothing has left the machine yet.
    Signed { anchor: A, signed: S },
    /// Signing failed or timed out: nothing reached the chain, safe to retry.
    Rejected(String),
}

/// Fetch the era anchor, then sign against it, each bounded by
/// `pre_deadline` when there is one. Nothing here broadcasts, so a signing
/// failure or timeout is a retry-safe `Rejected`; an anchor failure is an
/// `Err` (nothing was even signed). Parameterized so the timeout paths are
/// unit-testable without a node.
async fn run_pre_broadcast<A, AnchorFut, AnchorErr, S, SignFut, SignErr>(
    pre_deadline: Option<tokio::time::Instant>,
    fetch_anchor: AnchorFut,
    sign: impl FnOnce(&A) -> SignFut,
) -> Result<PreBroadcast<A, S>, AppError>
where
    AnchorFut: Future<Output = std::result::Result<A, AnchorErr>>,
    AnchorErr: std::fmt::Display,
    SignFut: Future<Output = std::result::Result<S, SignErr>>,
    SignErr: std::fmt::Display,
{
    let anchor = within(pre_deadline, fetch_anchor)
        .await
        .ok_or_else(|| AppError::Substrate("Timed out fetching anchor block for mortal era".into()))?
        .map_err(|e| AppError::Substrate(format!("Failed to fetch anchor block for mortal era: {e}")))?;
    let signed = match within(pre_deadline, sign(&anchor)).await {
        Some(Ok(s)) => s,
        Some(Err(e)) => return Ok(PreBroadcast::Rejected(e.to_string())),
        None => return Ok(PreBroadcast::Rejected("Timed out signing transaction".into())),
    };
    Ok(PreBroadcast::Signed { anchor, signed })
}

/// A [`TrackedSubmission`] plus the finalized block number its mortal era is
/// anchored to. Once the chain's finalized height passes
/// `anchor_block + MORTAL_PERIOD_BLOCKS` the extrinsic can no longer land.
/// `anchor_block` is `None` only for `RejectedAtSubmission` (nothing was sent).
pub(crate) struct AnchoredSubmission {
    pub submission: TrackedSubmission,
    pub anchor_block: Option<u64>,
}

/// Sign, submit, and track an extrinsic, **retaining the finalized events** on
/// success, bounded by `total_timeout` when there is one.
///
/// The extrinsic is **mortal**: it carries an explicit 64-block era anchored
/// to the latest finalized block. We build params explicitly (never relying on
/// `sign_and_submit_then_watch_default`, which also collapses pre- and
/// post-broadcast errors) so every funds-moving extrinsic has an explicit
/// mortality window and typed 4-state outcome.
///
/// Signing and broadcasting are deliberately SEPARATE awaits (`create_signed`
/// then `submit_and_watch`, not the fused `sign_and_submit_then_watch`), because
/// only the first is provably pre-broadcast. Classification:
/// 1. `create_signed` — metadata/nonce fetch + offline signing; no bytes leave
///    the machine, so an error or timeout here means nothing reached the chain →
///    `RejectedAtSubmission` (safe to retry).
/// 2. `submit_and_watch` — the `author_submitAndWatchExtrinsic` RPC round-trip.
///    Its `Err` or timeout can arrive AFTER the node has the bytes (transport
///    drop or stall mid-RPC with the extrinsic already in the pool), so it is
///    NOT retry-safe → `SubmittedUnconfirmed`.
/// 3. `wait_for_finalized` — an error or timeout here means the extrinsic was
///    accepted but we lost the watch before seeing it land →
///    `SubmittedUnconfirmed` (it MAY be on-chain; the FE must not auto-resubmit).
/// 4. `wait_for_success` — runs only once the extrinsic IS in a finalized
///    block; its errors are classified by [`classify_post_finalization`]: only a
///    decoded on-chain dispatch error proves the call failed (`FinalizedFailed`);
///    anything else (including timeout) leaves a finalized extrinsic whose
///    outcome is unproven → `SubmittedUnconfirmed`.
///
/// The extrinsic hash is captured BEFORE broadcast, so it is available on every
/// `SubmittedUnconfirmed` path for the FE / user to reconcile against the chain.
async fn submit_tracked_core<Call>(
    client: &OnlineClient<PolkadotConfig>,
    tx: &Call,
    signer: &Keypair,
    total_timeout: Option<Duration>,
) -> Result<AnchoredSubmission, AppError>
where
    Call: Payload,
{
    let (pre_deadline, deadline) = submit_deadlines(tokio::time::Instant::now(), total_timeout);
    let tx_client = client.tx();

    // Mortal era (see [`MORTAL_PERIOD_BLOCKS`]). Anchored to the latest FINALIZED
    // block so the checkpoint can't reorg out from under the extrinsic. Build +
    // sign locally: this fetches metadata/nonce but broadcasts nothing, so an
    // error or timeout is provably pre-pool.
    let pre = run_pre_broadcast(pre_deadline, client.blocks().at_latest(), |anchor| {
        let params = DefaultExtrinsicParamsBuilder::<PolkadotConfig>::new()
            .mortal(anchor.header(), MORTAL_PERIOD_BLOCKS)
            .build();
        tx_client.create_signed(tx, signer, params)
    })
    .await?;
    let (anchor, signed) = match pre {
        PreBroadcast::Signed { anchor, signed } => (anchor, signed),
        PreBroadcast::Rejected(reason) => {
            return Ok(AnchoredSubmission {
                submission: TrackedSubmission::RejectedAtSubmission { reason },
                anchor_block: None,
            });
        }
    };
    let anchor_block = Some(u64::from(anchor.number()));

    // Hash of the signed bytes — identical to what the watch handle would
    // report, but available before broadcast so every ambiguous path below
    // can hand it to the FE.
    let tx_hash = format!("{:?}", signed.hash());

    // Broadcast + watch. Any error or timeout once `submit_and_watch` starts
    // may leave the extrinsic in the pool, so it MUST classify as
    // `SubmittedUnconfirmed` rather than `Err` or retry-safe.
    let outcome = run_post_broadcast(
        tx_hash,
        deadline,
        signed.submit_and_watch(),
        |progress| async move { progress.wait_for_finalized().await },
        |in_block| async move { in_block.wait_for_success().await },
        classify_post_finalization,
    )
    .await;

    let submission = match outcome {
        PostBroadcastOutcome::Finalized { tx_hash, events } => TrackedSubmission::Finalized { tx_hash, events },
        PostBroadcastOutcome::FinalizedFailed { tx_hash, reason } => TrackedSubmission::FinalizedFailed { tx_hash, reason },
        PostBroadcastOutcome::SubmittedUnconfirmed { tx_hash, reason } => TrackedSubmission::SubmittedUnconfirmed { tx_hash, reason },
    };
    Ok(AnchoredSubmission { submission, anchor_block })
}

/// Sign, submit, and track an extrinsic with no timeout, **retaining the
/// finalized events** on success. This is the core that [`sign_submit_track`]
/// wraps; the bridge withdrawal calls it directly because it must read
/// `WithdrawalRequestCreated` out of the confirmed block.
///
/// Unbounded on purpose: a transfer or stake on a slowly finalizing chain must
/// report its real outcome, not give up as `SubmittedUnconfirmed`.
pub(crate) async fn submit_tracked<Call>(client: &OnlineClient<PolkadotConfig>, tx: &Call, signer: &Keypair) -> Result<TrackedSubmission, AppError>
where
    Call: Payload,
{
    Ok(submit_tracked_core(client, tx, signer, None).await?.submission)
}

/// [`submit_tracked`] bounded end to end by `total_timeout`, also returning the
/// block its mortal era is anchored to. Only the bridge deposit uses this: it
/// holds the wallet's deposit lock while it waits, and its proxy cleanup must
/// know when an unconfirmed extrinsic can no longer land.
pub(crate) async fn submit_tracked_bounded<Call>(
    client: &OnlineClient<PolkadotConfig>,
    tx: &Call,
    signer: &Keypair,
    total_timeout: Duration,
) -> Result<AnchoredSubmission, AppError>
where
    Call: Payload,
{
    submit_tracked_core(client, tx, signer, Some(total_timeout)).await
}

/// Sign, submit, and track an extrinsic to a precise [`TxOutcome`] for the FE.
///
/// Thin wrapper over [`submit_tracked`] that drops the finalized events — the
/// shape transfers/staking return. The mortal-era + four-state classification
/// (and the rationale) live on `submit_tracked_core`.
pub(crate) async fn sign_submit_track<Call>(client: &OnlineClient<PolkadotConfig>, tx: &Call, signer: &Keypair) -> Result<TxOutcome, AppError>
where
    Call: Payload,
{
    Ok(submit_tracked(client, tx, signer).await?.into_tx_outcome())
}

/// The two post-finalization error classes (the success path carries events and
/// is handled separately). Keeping this distinct from the outcome enums lets the
/// one Runtime-vs-other rule below be shared by both `TxOutcome` and
/// `TrackedSubmission` callers without duplicating it.
enum PostFinalization {
    /// A decoded on-chain dispatch failure (`subxt::Error::Runtime`) — proof the
    /// call took no effect; the nonce was consumed, so a NEW tx is safe.
    Failed,
    /// Anything else (RPC/transport drop, `BlockNotFound`, event/metadata decode
    /// failures — which can even mask a real dispatch failure whose error bytes
    /// failed to decode): the extrinsic IS finalized and MAY have succeeded, so
    /// the outcome is unprovable and must never be auto-retried.
    Unconfirmed,
}

/// Classify a `wait_for_success` error for an already-FINALIZED extrinsic. The
/// wildcard arm is future-proof: `subxt::Error` is `#[non_exhaustive]`, and any
/// variant we don't know about gets the conservative `Unconfirmed`.
fn classify_post_finalization(e: &subxt::Error) -> PostFinalization {
    match e {
        subxt::Error::Runtime(_) => PostFinalization::Failed,
        _ => PostFinalization::Unconfirmed,
    }
}

/// Resolve the current account's owner key, returning the unified
/// `NotReady(SigningKeyUnavailable)` when nobody is logged in. The FE
/// already drops the user into the onboarding flow on that variant, so
/// "no session" and "no active wallet" share a recovery path.
fn require_owner(app_state: &crate::app_state::AppState) -> Result<String, AppError> {
    let account_id = app_state
        .current_account_id()
        .map_err(|_| AppError::NotReady(NotReadyKind::SigningKeyUnavailable))?;
    Ok(account_key(&account_id))
}

/// Read the active local wallet's SS58 address. Used by every
/// blockchain query (`get_account_balance`, `get_staking_info`,
/// `validate_send_balance`, …) so that those queries reflect whichever
/// wallet the user has selected in the active-wallet selector, not the
/// auth session.
///
/// Returns `NotReady(SigningKeyUnavailable)` if no local wallet has
/// been created yet. The FE drops the user into the onboarding flow on
/// that error.
pub(crate) async fn get_substrate_address(app_state: &crate::app_state::AppState) -> Result<String, AppError> {
    let owner = require_owner(app_state)?;
    let pool = app_state.pool()?;
    let active = repo::get_active(pool, &owner).await?;
    match active {
        Some(w) => Ok(w.address),
        None => Err(AppError::NotReady(NotReadyKind::SigningKeyUnavailable)),
    }
}

/// Derive the active local wallet's signing keypair from `password`.
///
/// 1. Look up the active wallet row.
/// 2. Verify the supplied password against the stored hash (Argon2id
///    PHC or the legacy hex-SHA256 — both formats are accepted by
///    `crypto::verify_password`). Bail early on mismatch so the AEAD
///    decrypt isn't attempted with the wrong key.
/// 3. ChaCha20-Poly1305-decrypt the mnemonic. The KDF used depends on
///    the ciphertext version byte: Argon2id for new rows, HKDF for
///    legacy rows. Successful legacy decrypt + verify triggers an
///    in-place upgrade of the row so subsequent signs use the new KDF.
/// 4. Parse the mnemonic and derive an sr25519 keypair via
///    `subxt_signer`.
///
/// Wrong-password and no-wallet cases both map to
/// `NotReady(SigningKeyUnavailable)` for FE error unification.
pub(crate) async fn get_signer_and_address(app_state: &crate::app_state::AppState, password: &str) -> Result<(Keypair, String), AppError> {
    let owner = require_owner(app_state)?;
    let pool = app_state.pool()?;
    let active = repo::get_active(pool, &owner)
        .await?
        .ok_or(AppError::NotReady(NotReadyKind::SigningKeyUnavailable))?;

    // Serialize attempts on this wallet so a concurrent IPC burst can't all
    // clear `check` before any `record_failure` runs and thereby outrun the
    // lockout threshold. Held to fn end — covers check → verify → record.
    // Every on-chain signing IPC funnels through here, so this is the path an
    // attacker would actually script.
    let _attempt_gate = app_state.wallet_rate_limit.attempt_gate(active.id).await;
    // Rate limiter before the verifier — see commands.rs for the
    // reasoning. Lockouts surface as the same generic error variant a
    // wrong password produces, so a script can't distinguish them.
    if app_state.wallet_rate_limit.check(active.id).is_err() {
        return Err(AppError::NotReady(NotReadyKind::SigningKeyUnavailable));
    }
    // Password verifier check next — gives a clean wrong-password
    // error rather than the indistinguishable AEAD-tag-failed message.
    if !crypto::verify_password(&active.password_hash, password, &active.address) {
        app_state.wallet_rate_limit.record_failure(active.id);
        return Err(AppError::NotReady(NotReadyKind::SigningKeyUnavailable));
    }
    app_state.wallet_rate_limit.record_success(active.id);

    let (mnemonic, ciphertext_was_legacy) = crypto::decrypt_mnemonic(&active.encrypted_mnemonic, password, &active.address)?;

    // Transparent migration: if either the ciphertext or the password
    // hash is in the legacy format, re-encrypt + re-hash and persist.
    // We do this on every signing path (Send / Stake / Unstake /
    // Withdraw / Bridge) so a user who already had a wallet under the
    // old KDF doesn't have to do anything to get the upgrade — the
    // first sign they attempt does it. A migration failure must NOT
    // block the sign: we log and move on.
    let needs_migration = ciphertext_was_legacy || crypto::password_hash_is_legacy(&active.password_hash);
    if needs_migration {
        migrate_to_argon2(app_state, &owner, &active, &mnemonic, password).await;
    }

    let parsed = SubxtMnemonic::parse_normalized(mnemonic.as_str())
        .map_err(|e| AppError::Crypto(format!("Active local wallet stored an unparseable mnemonic: {e}")))?;
    let keypair = Keypair::from_phrase(&parsed, None).map_err(|e| AppError::Crypto(format!("Failed to derive sr25519 keypair: {e}")))?;

    Ok((keypair, active.address))
}

/// Convenience wrapper over [`get_signer_and_address`] when the caller
/// only needs the keypair (e.g. `stake_unbond` reads the address from
/// chain state via the bonded account, not the local wallet).
pub(crate) async fn get_signer(app_state: &crate::app_state::AppState, password: &str) -> Result<Keypair, AppError> {
    let (signer, _addr) = get_signer_and_address(app_state, password).await?;
    Ok(signer)
}

/// Re-encrypt + re-hash a legacy wallet row under the new (Argon2id)
/// scheme and persist. Called from the signing-flow migration path —
/// failures are logged and swallowed so the user's signing operation
/// can still complete on the in-memory mnemonic we already decrypted.
async fn migrate_to_argon2(
    app_state: &crate::app_state::AppState,
    owner: &str,
    active: &repo::LocalWallet,
    mnemonic: &zeroize::Zeroizing<String>,
    password: &str,
) {
    let Ok(new_ct) = crypto::encrypt_mnemonic(mnemonic.as_str(), password, &active.address) else {
        tracing::warn!(
            wallet = %active.address,
            "Argon2id re-encrypt failed during signing flow migration"
        );
        return;
    };
    let new_hash = crypto::password_hash(password, &active.address);
    let Ok(pool) = app_state.pool() else {
        return;
    };
    match repo::update_secrets(pool, owner, active.id, &new_ct, &new_hash).await {
        Ok(()) => tracing::info!(
            wallet = %active.address,
            "Migrated wallet secrets to Argon2id during signing flow"
        ),
        Err(e) => tracing::warn!(
            wallet = %active.address,
            error = %e,
            "Failed to persist Argon2id-migrated wallet secrets"
        ),
    }
}

#[cfg(test)]
mod tests {
    /// Static regression guard: `submit_tracked_core` — the core every
    /// signing path (transfers, staking, and the bridge writes) goes through —
    /// MUST build an explicit mortal era via `.mortal(` and never fall back to
    /// the fused `sign_and_submit_then_watch_default` path.
    #[test]
    fn signing_helper_uses_a_mortal_era() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/blockchain/helpers.rs")).expect("read helpers.rs");
        let sig_idx = src.find("async fn submit_tracked_core").expect("submit_tracked_core present");
        let body_start = src[sig_idx..].find('{').expect("fn body opens") + sig_idx;
        let mut depth = 0usize;
        let mut body_end = body_start;
        for (i, ch) in src[body_start..].char_indices() {
            match ch {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        body_end = body_start + i;
                        break;
                    }
                }
                _ => {}
            }
        }
        let body = &src[body_start..=body_end];
        assert!(body.contains(".mortal("), "submit_tracked_core must build an explicit mortal era");
        assert!(
            !body.contains("sign_and_submit_then_watch_default"),
            "submit_tracked_core must not use sign_and_submit_then_watch_default",
        );
    }

    /// Static regression guard: signing and broadcasting MUST be separate
    /// awaits. The fused `sign_and_submit_then_watch` collapses pre-broadcast
    /// `create_signed` errors and post-broadcast `submit_and_watch` errors into
    /// one `Err`, which would force a single classification — classifying a
    /// broadcast-phase transport drop as `RejectedAtSubmission` ("safe to
    /// retry") would allow double-spends because the bytes may already be in
    /// the node's pool.
    #[test]
    fn signing_helper_splits_sign_from_broadcast() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/blockchain/helpers.rs")).expect("read helpers.rs");
        let sig_idx = src.find("async fn submit_tracked_core").expect("submit_tracked_core present");
        let body_start = src[sig_idx..].find('{').expect("fn body opens") + sig_idx;
        let mut depth = 0usize;
        let mut body_end = body_start;
        for (i, ch) in src[body_start..].char_indices() {
            match ch {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        body_end = body_start + i;
                        break;
                    }
                }
                _ => {}
            }
        }
        let body = &src[body_start..=body_end];
        assert!(
            body.contains("create_signed("),
            "must sign via create_signed (pre-broadcast errors → RejectedAtSubmission)"
        );
        assert!(
            body.contains("submit_and_watch()"),
            "must broadcast via submit_and_watch (its errors → SubmittedUnconfirmed)"
        );
        assert!(
            !body.contains("sign_and_submit_then_watch"),
            "must NOT use the fused sign_and_submit_then_watch — it conflates pre- and post-broadcast errors",
        );
        assert!(
            body.contains("classify_post_finalization"),
            "wait_for_success errors must go through classify_post_finalization (only Runtime proves dispatch failure)",
        );
    }

    /// A decoded on-chain dispatch error is the ONLY proof that a finalized
    /// extrinsic's call failed — that and only that classifies as `Failed`
    /// (which both outcome enums surface as the retryable `FinalizedFailed`).
    #[test]
    fn runtime_error_after_finalization_is_failed() {
        let e = subxt::Error::Runtime(subxt::error::DispatchError::Other);
        assert!(
            matches!(super::classify_post_finalization(&e), super::PostFinalization::Failed),
            "Runtime error must classify as Failed",
        );
    }

    /// Transport drops, missing blocks, and decode failures after finalization
    /// do NOT disprove success — they classify as `Unconfirmed` (the no-retry
    /// `SubmittedUnconfirmed` for both outcome enums).
    #[test]
    fn non_runtime_errors_after_finalization_are_unconfirmed() {
        let errors: Vec<subxt::Error> = vec![
            subxt::Error::Other("websocket connection closed".into()),
            subxt::Error::Transaction(subxt::error::TransactionError::BlockNotFound),
            subxt::Error::Io(std::io::Error::other("connection reset")),
        ];
        for e in errors {
            assert!(
                matches!(super::classify_post_finalization(&e), super::PostFinalization::Unconfirmed),
                "{e:?} must classify as Unconfirmed",
            );
        }
    }

    /// `TrackedSubmission::into_tx_outcome` projects each non-success state to the
    /// matching `TxOutcome` variant, preserving tx_hash/reason (the `Finalized`
    /// arm needs real `ExtrinsicEvents` so it is exercised by the testnet smoke
    /// test, not here). Pins that the bridge↔transfers outcome mapping can't drift.
    #[test]
    fn tracked_submission_projects_to_tx_outcome() {
        use super::{TrackedSubmission, TxOutcome};
        assert!(matches!(
            TrackedSubmission::RejectedAtSubmission { reason: "r".into() }.into_tx_outcome(),
            TxOutcome::RejectedAtSubmission { reason } if reason == "r"
        ));
        assert!(matches!(
            TrackedSubmission::SubmittedUnconfirmed { tx_hash: "0x1".into(), reason: "r".into() }.into_tx_outcome(),
            TxOutcome::SubmittedUnconfirmed { tx_hash, reason } if tx_hash == "0x1" && reason == "r"
        ));
        assert!(matches!(
            TrackedSubmission::FinalizedFailed { tx_hash: "0x2".into(), reason: "r".into() }.into_tx_outcome(),
            TxOutcome::FinalizedFailed { tx_hash, reason } if tx_hash == "0x2" && reason == "r"
        ));
    }

    /// A timeout once broadcast starts (during `submit_and_watch`,
    /// `wait_for_finalized`, or `wait_for_success`) MUST classify as
    /// `SubmittedUnconfirmed` carrying the pre-computed `tx_hash`, never as an
    /// error or retry-safe rejection.
    #[tokio::test(start_paused = true)]
    async fn post_broadcast_timeouts_classify_as_submitted_unconfirmed() {
        use super::{PostBroadcastOutcome, PostFinalization, run_post_broadcast};
        use std::time::Duration;

        // 1. Timeout during `submit_and_watch` broadcast
        let deadline = Some(tokio::time::Instant::now() + Duration::from_secs(10));
        let out = run_post_broadcast::<_, _, _, (), (), (), &str>(
            "0xabc".into(),
            deadline,
            std::future::pending(),
            |()| async { Ok(()) },
            |()| async { Ok(()) },
            |_| PostFinalization::Unconfirmed,
        )
        .await;
        assert!(
            matches!(out, PostBroadcastOutcome::SubmittedUnconfirmed { ref tx_hash, ref reason } if tx_hash == "0xabc" && reason.contains("Timed out")),
            "broadcast timeout must be SubmittedUnconfirmed, got {out:?}",
        );

        // 2. Timeout during `wait_for_finalized`
        let deadline = Some(tokio::time::Instant::now() + Duration::from_secs(10));
        let out = run_post_broadcast::<_, _, _, (), (), (), &str>(
            "0xdef".into(),
            deadline,
            async { Ok(()) },
            |()| std::future::pending(),
            |()| async { Ok(()) },
            |_| PostFinalization::Unconfirmed,
        )
        .await;
        assert!(
            matches!(out, PostBroadcastOutcome::SubmittedUnconfirmed { ref tx_hash, ref reason } if tx_hash == "0xdef" && reason.contains("finalization")),
            "finalization watch timeout must be SubmittedUnconfirmed, got {out:?}",
        );

        // 3. Timeout during `wait_for_success`
        let deadline = Some(tokio::time::Instant::now() + Duration::from_secs(10));
        let out = run_post_broadcast::<_, _, _, (), (), (), &str>(
            "0x123".into(),
            deadline,
            async { Ok(()) },
            |()| async { Ok(()) },
            |()| std::future::pending(),
            |_| PostFinalization::Unconfirmed,
        )
        .await;
        assert!(
            matches!(out, PostBroadcastOutcome::SubmittedUnconfirmed { ref tx_hash, ref reason } if tx_hash == "0x123" && reason.contains("events")),
            "event-fetch timeout must be SubmittedUnconfirmed, got {out:?}",
        );
    }

    /// Post-broadcast runtime dispatch failure classifies as `FinalizedFailed`
    /// while a clean completion classifies as `Finalized`.
    #[tokio::test(start_paused = true)]
    async fn post_broadcast_finalized_and_failed_paths() {
        use super::{PostBroadcastOutcome, PostFinalization, run_post_broadcast};
        use std::time::Duration;

        let deadline = Some(tokio::time::Instant::now() + Duration::from_secs(10));
        let ok = run_post_broadcast::<_, _, _, (), (), u32, &str>(
            "0x1".into(),
            deadline,
            async { Ok(()) },
            |()| async { Ok(()) },
            |()| async { Ok(42) },
            |_| PostFinalization::Failed,
        )
        .await;
        assert_eq!(
            ok,
            PostBroadcastOutcome::Finalized {
                tx_hash: "0x1".into(),
                events: 42
            }
        );

        let failed = run_post_broadcast::<_, _, _, (), (), u32, &str>(
            "0x2".into(),
            deadline,
            async { Ok(()) },
            |()| async { Ok(()) },
            |()| async { Err("Proxy::Duplicate") },
            |_| PostFinalization::Failed,
        )
        .await;
        assert_eq!(
            failed,
            PostBroadcastOutcome::FinalizedFailed {
                tx_hash: "0x2".into(),
                reason: "Proxy::Duplicate".into(),
            }
        );
    }

    /// Transfers, staking and withdrawals submit with no timeout: a
    /// finalization that takes far longer than the bridge's bound still
    /// reports `Finalized`, never `SubmittedUnconfirmed`.
    #[tokio::test(start_paused = true)]
    async fn unbounded_submission_waits_out_slow_finality() {
        use super::{PostBroadcastOutcome, PostFinalization, run_post_broadcast, submit_deadlines};
        use std::time::Duration;

        let (pre, overall) = submit_deadlines(tokio::time::Instant::now(), None);
        assert_eq!((pre, overall), (None, None), "the unbounded path has no deadline in any phase");

        let out = run_post_broadcast::<_, _, _, (), (), u32, &str>(
            "0x9".into(),
            overall,
            async { Ok(()) },
            |()| async {
                tokio::time::sleep(Duration::from_mins(30)).await;
                Ok(())
            },
            |()| async { Ok(7) },
            |_| PostFinalization::Unconfirmed,
        )
        .await;
        assert_eq!(
            out,
            PostBroadcastOutcome::Finalized {
                tx_hash: "0x9".into(),
                events: 7
            }
        );
    }

    /// The bounded (bridge) path caps pre-broadcast work at
    /// `PRE_BROADCAST_TIMEOUT`, never past the overall deadline.
    #[test]
    fn bounded_deadlines_cap_pre_broadcast_work() {
        use super::{PRE_BROADCAST_TIMEOUT, submit_deadlines};
        use std::time::Duration;

        let now = tokio::time::Instant::now();
        let (pre, overall) = submit_deadlines(now, Some(Duration::from_mins(2)));
        assert_eq!(pre, Some(now + PRE_BROADCAST_TIMEOUT));
        assert_eq!(overall, Some(now + Duration::from_mins(2)));

        let (pre, overall) = submit_deadlines(now, Some(Duration::from_secs(5)));
        assert_eq!(
            pre,
            Some(now + Duration::from_secs(5)),
            "pre-broadcast never outlives the overall deadline"
        );
        assert_eq!(overall, pre);
    }

    /// Pre-broadcast timeouts: a stalled anchor fetch is an error (nothing
    /// signed), a stalled signing step is a retry-safe rejection, and neither
    /// is ever `SubmittedUnconfirmed`.
    #[tokio::test(start_paused = true)]
    async fn pre_broadcast_timeouts_are_retry_safe() {
        use super::{PreBroadcast, run_pre_broadcast};
        use std::time::Duration;

        let deadline = Some(tokio::time::Instant::now() + Duration::from_secs(30));
        let sign_called = std::sync::atomic::AtomicBool::new(false);
        let err = run_pre_broadcast::<u64, _, &str, (), _, &str>(deadline, std::future::pending(), |_| {
            sign_called.store(true, std::sync::atomic::Ordering::SeqCst);
            async { Ok(()) }
        })
        .await
        .unwrap_err();
        assert!(err.to_string().contains("Timed out fetching anchor"), "{err}");
        assert!(
            !sign_called.load(std::sync::atomic::Ordering::SeqCst),
            "nothing is signed without an anchor"
        );

        let deadline = Some(tokio::time::Instant::now() + Duration::from_secs(30));
        let out = run_pre_broadcast::<u64, _, &str, (), _, &str>(deadline, async { Ok(100) }, |_| std::future::pending())
            .await
            .unwrap();
        assert_eq!(out, PreBroadcast::Rejected("Timed out signing transaction".into()));

        let out = run_pre_broadcast::<u64, _, &str, u8, _, &str>(None, async { Ok(100) }, |a| {
            let a = *a;
            async move { Ok(u8::try_from(a).unwrap()) }
        })
        .await
        .unwrap();
        assert_eq!(out, PreBroadcast::Signed { anchor: 100, signed: 100 });
    }
}
