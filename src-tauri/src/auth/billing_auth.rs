//! Billing authentication via Ethereum challenge-response signing.
//!
//! Replaces the frontend's JavaScript-based billing auth flow so the BIP-39
//! mnemonic never needs to be stored in plaintext in the browser DB. The
//! mnemonic is retrieved from the encrypted HCFS Drive on disk, used
//! transiently to derive signing keys, then zeroized.
//!
//! Unlike [`super::auth`] which persists a full session, this module returns
//! only a short-lived token for billing API calls. It also retries up to
//! [`MAX_ATTEMPTS`] times to handle transient network failures.

use zeroize::Zeroize;

use crate::auth::evm_signer::EvmSigner;
use crate::auth::service::{ChallengeExchangeError, ChallengeRefusal, base_url, execute_challenge_response};
use crate::auth::tokens::{get_api_token, save_api_token};
use crate::sync::mnemonic::get_mnemonic_for_account;
use tracing::{info, warn};

const MAX_ATTEMPTS: u32 = 3;

/// Short-lived billing auth result containing only the token and user info.
///
/// Unlike [`super::auth::LoginResult`], this omits addresses and session
/// metadata since billing auth is a one-shot operation.
#[derive(serde::Serialize, Clone)]
pub struct BillingAuthResult {
    pub token: String,
    pub user_id: serde_json::Value,
    pub username: String,
}

/// Typed outcome of a single billing-auth [`attempt`], keeping the no-retry
/// decision in [`authenticate_with_retries`] type-safe instead of matching an
/// `AppError` variant by convention.
enum AttemptError {
    /// Server-issued challenge failed validation: never retry (the server
    /// would hand back the same shape).
    Refused(ChallengeRefusal),
    /// Transient transport, HTTP status, parse, or signing failure: safe to
    /// retry up to [`MAX_ATTEMPTS`].
    Retryable(crate::error::AppError),
}

/// Perform Ethereum + Substrate challenge-response auth against the billing API
/// via the shared [`execute_challenge_response`] helper.
async fn attempt(
    client: &reqwest::Client,
    base: &str,
    sr25519_pair: &subxt_signer::sr25519::Keypair,
    eth_signer: &EvmSigner,
    eth_address: &str,
    substrate_address: &str,
) -> Result<BillingAuthResult, AttemptError> {
    let exchange = execute_challenge_response(client, base, sr25519_pair, eth_signer, eth_address, substrate_address, None)
        .await
        .map_err(|err| match err {
            ChallengeExchangeError::ChallengeRefused(reason) => AttemptError::Refused(reason),
            ChallengeExchangeError::ChallengeTransport(e)
            | ChallengeExchangeError::ChallengeParse(e)
            | ChallengeExchangeError::VerifyTransport(e)
            | ChallengeExchangeError::VerifyParse(e) => AttemptError::Retryable(e.into()),
            ChallengeExchangeError::ChallengeStatus { status, body } | ChallengeExchangeError::VerifyStatus { status, body } => {
                AttemptError::Retryable(crate::error::AppError::Api {
                    status: status.as_u16(),
                    body,
                })
            }
            ChallengeExchangeError::SigningFailed(e) => AttemptError::Retryable(crate::auth::service::signing_failed_error(&e)),
        })?;

    Ok(BillingAuthResult {
        token: exchange.token,
        user_id: exchange.user_id,
        username: exchange.username,
    })
}

/// Run [`attempt`] up to [`MAX_ATTEMPTS`] times against `base`.
///
/// [`AttemptError::Refused`] is returned immediately as
/// `AppError::ChallengeRefused`; only
/// [`AttemptError::Retryable`] failures are retried.
async fn authenticate_with_retries(
    client: &reqwest::Client,
    base: &str,
    sr25519_pair: &subxt_signer::sr25519::Keypair,
    eth_signer: &EvmSigner,
    eth_address: &str,
    substrate_address: &str,
) -> Result<BillingAuthResult, crate::error::AppError> {
    let mut last_err = crate::error::AppError::Auth("Billing auth failed".into());
    for _ in 0..MAX_ATTEMPTS {
        match attempt(client, base, sr25519_pair, eth_signer, eth_address, substrate_address).await {
            Ok(r) => return Ok(r),
            Err(AttemptError::Refused(reason)) => return Err(reason.into()),
            Err(AttemptError::Retryable(e)) => last_err = e,
        }
    }
    Err(last_err)
}

/// Ensure a billing auth token exists for this account.
///
/// If a valid token already exists in the DB, returns immediately. Otherwise
/// performs the full challenge-response auth and persists the new token.
/// This replaces the frontend `ensureBillingAuth()` orchestration that was
/// chaining `get_auth_token` → `billing_auth` → `save_auth_session`.
#[tauri::command]
pub async fn ensure_billing_auth(state: tauri::State<'_, crate::app_state::AppState>, account_id: String) -> Result<(), crate::error::AppError> {
    // Mints + persists an auth-session token for `account_id` from its on-disk
    // mnemonic; authorize against the session so a renderer can't forge a
    // session/token for another locally-provisioned account. (The FE invokes
    // this with the just-logged-in address, so the session is already set.)
    let account_id = state.require_session_account(&account_id)?;
    let pool = state.pool()?;

    // A genuine DB failure here must NOT be silently treated as "no password
    // configured": the old catch-all `_ => Ok(())` skipped billing auth on a
    // pool/lock/schema error without telling the caller, and every later API
    // call then 401'd with no breadcrumb. Propagate Db errors; a missing or
    // unconfigured row (any other Err, or Ok without a password) stays the
    // legitimate non-fatal skip.
    match crate::sync::config::get_hcfs_config_internal(pool, &account_id).await {
        Ok(c) if c.has_password => {}
        // A real DB failure must surface (see above).
        Err(e @ crate::error::AppError::Db(_)) => return Err(e),
        // Configured-without-password OR a missing/unconfigured row: non-fatal skip.
        Ok(_) | Err(_) => return Ok(()),
    }

    if let Some(token) = get_api_token(pool, &account_id).await?
        && !token.is_empty()
    {
        return Ok(());
    }

    // No token — perform billing auth and persist. Unwrap the Zeroizing
    // wrapper into a plain `mut String` so we can call `.zeroize()` after
    // key derivation; the original `Zeroizing` wrapper is dropped here,
    // wiping the intermediate copy.
    info!("No existing billing auth token, performing challenge-response");
    let mnemonic_z = get_mnemonic_for_account(&state, &account_id).await?;
    let mut mnemonic = (*mnemonic_z).clone();
    drop(mnemonic_z);
    // VERIFIED derive: the sync mnemonic must derive exactly `account_id`.
    // For OAuth accounts it derives a DIFFERENT identity (the login SS58 is
    // server-custodied), and the old unverified path minted a token AS that
    // identity but persisted it UNDER the OAuth account — silently swapping
    // the account's credentials to a different server identity (audit H-4).
    // A mismatch is a non-fatal skip, mirroring the "unconfigured" skips
    // above: OAuth accounts already receive their API token at login, so
    // reaching this point just means that token is gone and only a fresh
    // sign-in can replace it (the boot-time expiry check bounces to the
    // login screen; mid-session the engine's AUTH_RELOGIN_REQUIRED is
    // surfaced as a session-expired toast — see service.rs).
    let derive_result = crate::auth::service::derive_verified_keys(&mnemonic, &account_id);
    mnemonic.zeroize();
    let (sr25519_pair, substrate_address, eth_signer, eth_address) = match derive_result {
        Ok(keys) => keys,
        Err(crate::auth::service::IdentityError::Mismatch { derived }) => {
            warn!(
                account_id = %account_id,
                derived = %derived,
                "Skipping billing auth: sync mnemonic derives a different identity (OAuth account) — a fresh sign-in is the only way to mint this account's token"
            );
            return Ok(());
        }
        Err(e @ crate::auth::service::IdentityError::DeriveFailed(_)) => {
            return Err(crate::error::AppError::Crypto(e.to_string()));
        }
    };

    let result = authenticate_with_retries(
        &state.api_client,
        &base_url(),
        &sr25519_pair,
        &eth_signer,
        &eth_address,
        &substrate_address,
    )
    .await?;

    save_api_token(pool, &account_id, &result.token).await?;

    // Token expiry: 30 days from now. The server doesn't include expiry in
    // the response, so we assume 30 days to match the auth service's default.
    // If the server changes its token lifetime, this should be updated.
    let token_expiry = chrono::Utc::now().timestamp_millis() + 30_i64 * 24 * 60 * 60 * 1000;
    crate::auth::auth_session_repo::upsert(
        pool,
        crate::auth::auth_session_repo::UpsertSession {
            substrate_address: &account_id,
            token: &result.token,
            token_expiry_ms: token_expiry,
            user_id: result.user_id.as_i64(),
            username: &result.username,
            provider: "mnemonic",
            // A mnemonic login has no sign-in email of its own; `None`
            // leaves any stored one untouched rather than blanking it.
            email: None,
            logout_time_minutes: None, // billing auth refresh — don't touch the user's preference
        },
    )
    .await?;

    info!("Billing auth token persisted for {account_id}");
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{MAX_ATTEMPTS, authenticate_with_retries};
    use crate::auth::service::derive_keys;
    use crate::error::AppError;
    use axum::{Json, Router, http::StatusCode, response::IntoResponse, routing::post};
    use serde_json::{Value, json};
    use std::sync::Arc;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const TEST_MNEMONIC: &str = "test test test test test test test test test test test junk";

    /// The 64-hex `challenge` the mocks issue unless a test passes its own.
    const CHALLENGE: &str = "fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c";

    /// Mock challenge/verify API that serves `challenge` and `message`
    /// (optionally returning HTTP 500 on the first `fail_first_challenges`
    /// hits), cryptographically verifies both `signature` (EIP-191) and
    /// `substrate_signature` (sr25519) on `/api/auth/verify/`, and counts hits
    /// on each route.
    async fn mock_api_with_failures(
        challenge: &'static str,
        message: &'static str,
        fail_first_challenges: usize,
    ) -> (String, Arc<AtomicUsize>, Arc<AtomicUsize>) {
        let (_, _, eth_signer, expected_eth) = derive_keys(TEST_MNEMONIC).expect("valid mnemonic derives");
        let expected_evm_sig = eth_signer.sign_message(message.as_bytes()).expect("sign");

        let challenges = Arc::new(AtomicUsize::new(0));
        let verifies = Arc::new(AtomicUsize::new(0));
        let (c, v) = (challenges.clone(), verifies.clone());
        let router = Router::new()
            .route(
                "/api/auth/mnemonic/",
                post(move || {
                    let c = c.clone();
                    async move {
                        let hit = c.fetch_add(1, Ordering::SeqCst);
                        if hit < fail_first_challenges {
                            return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({ "error": "transient failure" }))).into_response();
                        }
                        (
                            StatusCode::OK,
                            Json(json!({ "challenge": challenge, "message": message, "expires_in": 300 })),
                        )
                            .into_response()
                    }
                }),
            )
            .route(
                "/api/auth/verify/",
                post(move |Json(body): Json<Value>| {
                    let v = v.clone();
                    let expected_evm_sig = expected_evm_sig.clone();
                    let expected_eth = expected_eth.clone();
                    async move {
                        v.fetch_add(1, Ordering::SeqCst);

                        let evm_ok =
                            body["address"].as_str() == Some(expected_eth.as_str()) && body["signature"].as_str() == Some(expected_evm_sig.as_str());

                        let public_key = body["substrate_address"]
                            .as_str()
                            .and_then(|a| a.parse::<subxt::utils::AccountId32>().ok())
                            .map(|account| subxt_signer::sr25519::PublicKey(account.0));
                        let sr_sig = body["substrate_signature"]
                            .as_str()
                            .and_then(|s| s.strip_prefix("0x"))
                            .and_then(|s| hex::decode(s).ok())
                            .and_then(|bytes| <[u8; 64]>::try_from(bytes).ok())
                            .map(subxt_signer::sr25519::Signature);
                        let sr_ok = matches!(
                            (sr_sig, public_key),
                            (Some(sig), Some(key)) if subxt_signer::sr25519::verify(&sig, message.as_bytes(), &key)
                        );

                        if !evm_ok || !sr_ok {
                            return (
                                StatusCode::UNAUTHORIZED,
                                Json(json!({ "error": "Invalid signature", "evm_ok": evm_ok, "sr_ok": sr_ok })),
                            )
                                .into_response();
                        }

                        (
                            StatusCode::OK,
                            Json(json!({ "token": "billing-token", "user_id": 7, "username": "tester" })),
                        )
                            .into_response()
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            axum::serve(listener, router).await.expect("mock api");
        });
        (format!("http://{addr}"), challenges, verifies)
    }

    async fn mock_api(message: &'static str) -> (String, Arc<AtomicUsize>, Arc<AtomicUsize>) {
        mock_api_with_failures(CHALLENGE, message, 0).await
    }

    async fn run(base: &str) -> Result<super::BillingAuthResult, AppError> {
        let (pair, ss58, eth_signer, eth) = derive_keys(TEST_MNEMONIC).expect("valid mnemonic derives");
        authenticate_with_retries(&reqwest::Client::new(), base, &pair, &eth_signer, &eth, &ss58).await
    }

    #[tokio::test]
    async fn a_refused_billing_challenge_sends_no_verify_and_is_not_retried() {
        // NUL bytes, as a raw Substrate payload would carry. The message ends with
        // the issued challenge, so only the character check can refuse it.
        let (base, challenges, verifies) =
            mock_api("Please sign this message\0\0\0\0 to verify your ownership: fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c")
                .await;

        let Err(err) = run(&base).await else {
            panic!("a refused challenge must fail billing auth");
        };

        assert!(matches!(err, AppError::ChallengeRefused), "got {err:?}");
        assert_eq!(
            verifies.load(Ordering::SeqCst),
            0,
            "nothing may be signed and sent for a refused challenge"
        );
        assert_eq!(challenges.load(Ordering::SeqCst), 1, "a refused challenge must not be retried");
    }

    #[tokio::test]
    async fn a_short_billing_challenge_is_refused_the_same_way() {
        let (base, challenges, verifies) = mock_api("0123456789abcdef0123456789abcdef").await;

        let Err(err) = run(&base).await else {
            panic!("a 32-byte challenge must fail billing auth");
        };

        assert!(matches!(err, AppError::ChallengeRefused), "got {err:?}");
        assert_eq!((challenges.load(Ordering::SeqCst), verifies.load(Ordering::SeqCst)), (1, 0));
    }

    /// A message ending with a 64-hex value other than the issued `challenge`
    /// is refused like any other malformed challenge: nothing is signed or
    /// sent, and billing auth does not ask for another challenge.
    #[tokio::test]
    async fn a_billing_challenge_not_ending_with_the_issued_challenge_is_refused_without_retry() {
        let (base, challenges, verifies) = mock_api_with_failures(
            CHALLENGE,
            "Please sign this message to verify your ownership: 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            0,
        )
        .await;

        let Err(err) = run(&base).await else {
            panic!("a message not ending with the issued challenge must fail billing auth");
        };

        assert!(matches!(err, AppError::ChallengeRefused), "got {err:?}");
        assert_eq!((challenges.load(Ordering::SeqCst), verifies.load(Ordering::SeqCst)), (1, 0));
    }

    /// Control for the tests above: the same mock serving the live message
    /// shape signs, verifies both signatures once, and yields the token, so
    /// their zero verify count is the refusal and not a broken mock.
    #[tokio::test]
    async fn a_well_formed_billing_challenge_verifies_once() {
        let (base, challenges, verifies) =
            mock_api("Please sign this message to verify your ownership: fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c").await;

        let result = run(&base).await.unwrap_or_else(|e| panic!("billing auth should succeed: {e:?}"));

        assert_eq!(result.token, "billing-token");
        assert_eq!((challenges.load(Ordering::SeqCst), verifies.load(Ordering::SeqCst)), (1, 1));
        // The no-retry assertions above are only meaningful with retries enabled.
        const { assert!(MAX_ATTEMPTS > 1) };
    }

    /// Proves the retry loop genuinely retries transient server errors
    /// (`AttemptError::Retryable`) and succeeds on attempt 2, contrasting with
    /// `AttemptError::Refused` which aborts on attempt 1.
    #[tokio::test]
    async fn a_transient_500_is_retried_and_succeeds_on_attempt_two() {
        let (base, challenges, verifies) = mock_api_with_failures(
            CHALLENGE,
            "Please sign this message to verify your ownership: fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c",
            1,
        )
        .await;

        let result = run(&base)
            .await
            .unwrap_or_else(|e| panic!("billing auth should recover on attempt 2: {e:?}"));

        assert_eq!(result.token, "billing-token");
        assert_eq!(
            (challenges.load(Ordering::SeqCst), verifies.load(Ordering::SeqCst)),
            (2, 1),
            "transient 500 must retry challenge once and verify once on success"
        );
    }
}
