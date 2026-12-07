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
use crate::auth::service::{CHALLENGE_PATH, VERIFY_PATH, base_url, sign_challenge_sr25519, validate_challenge_message};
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

#[derive(serde::Deserialize)]
struct ChallengeResponse {
    challenge: String,
    message: String,
}

#[derive(serde::Deserialize)]
struct VerifyResponse {
    token: String,
    user_id: serde_json::Value,
    username: String,
}

/// Perform Ethereum challenge-response auth against the billing API.
///
/// 1. Retrieves the mnemonic from the encrypted Drive (or uses the one provided)
/// 2. Derives sr25519 (Substrate) and secp256k1 (Ethereum) keypairs
/// 3. Zeroizes the mnemonic
/// 4. Requests a challenge, signs it with the Ethereum and the sr25519 key
/// 5. Verifies the signature and returns the auth token
///
/// `mnemonic` — optional plaintext mnemonic for use during initial login
/// before the HCFS Drive is set up. If omitted, the mnemonic is read from
/// the encrypted Drive on disk.
/// Execute a single challenge-response attempt against the billing API.
async fn attempt(
    client: &reqwest::Client,
    challenge_url: &str,
    verify_url: &str,
    sr25519_pair: &subxt_signer::sr25519::Keypair,
    eth_signer: &EvmSigner,
    eth_address: &str,
    substrate_address: &str,
) -> Result<BillingAuthResult, crate::error::AppError> {
    let challenge_res = client
        .post(challenge_url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("X-Requested-With", "XMLHttpRequest")
        .json(&serde_json::json!({
            "address": eth_address,
            "substrate_address": substrate_address,
        }))
        .send()
        .await?;

    if !challenge_res.status().is_success() {
        let status = challenge_res.status();
        let body = challenge_res.text().await.unwrap_or_default();
        warn!(status = %status, "Challenge request failed: {body}");
        return Err(crate::error::AppError::Api {
            status: status.as_u16(),
            body,
        });
    }

    let cr: ChallengeResponse = challenge_res.json().await?;

    if let Err(e) = validate_challenge_message(&cr.message) {
        warn!(len = cr.message.len(), reason = %e, "Refusing to sign billing authentication challenge");
        return Err(crate::error::AppError::Validation(e));
    }
    let formatted_sig = eth_signer
        .sign_message(cr.message.as_bytes())
        .map_err(|e| crate::error::AppError::Crypto(format!("Signing failed: {e}")))?;
    let substrate_sig = sign_challenge_sr25519(sr25519_pair, &cr.message).map_err(crate::error::AppError::Validation)?;

    let verify_res = client
        .post(verify_url)
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("X-Requested-With", "XMLHttpRequest")
        .json(&serde_json::json!({
            "signature": formatted_sig,
            "substrate_signature": substrate_sig,
            "address": eth_address,
            "substrate_address": substrate_address,
            "challenge": cr.challenge,
            "referral_code": "",
            "session_data": {
                "challenge": cr.challenge,
                "address": eth_address,
            },
        }))
        .send()
        .await?;

    if !verify_res.status().is_success() {
        let status = verify_res.status();
        let body = verify_res.text().await.unwrap_or_default();
        warn!(status = %status, "Verify request failed: {body}");
        return Err(crate::error::AppError::Api {
            status: status.as_u16(),
            body,
        });
    }

    let vr: VerifyResponse = verify_res.json().await?;

    Ok(BillingAuthResult {
        token: vr.token,
        user_id: vr.user_id,
        username: vr.username,
    })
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

    let client = state.api_client.clone();
    let base = base_url();
    let challenge_url = format!("{base}{CHALLENGE_PATH}");
    let verify_url = format!("{base}{VERIFY_PATH}");

    let mut last_err = crate::error::AppError::Auth("Billing auth failed".into());
    let mut result = None;
    for _ in 0..MAX_ATTEMPTS {
        match attempt(
            &client,
            &challenge_url,
            &verify_url,
            &sr25519_pair,
            &eth_signer,
            &eth_address,
            &substrate_address,
        )
        .await
        {
            Ok(r) => {
                result = Some(r);
                break;
            }
            Err(e @ crate::error::AppError::Validation(_)) => return Err(e),
            Err(e) => last_err = e,
        }
    }
    let result = result.ok_or(last_err)?;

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
