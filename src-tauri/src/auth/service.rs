//! Core authentication logic shared between Tauri commands and the sync engine.
//!
//! Extracted from `commands/auth.rs` so that `hcfs_drive.rs` can refresh tokens
//! without importing the IPC layer.

use crate::auth::evm_signer::EvmSigner;
use crate::auth::tokens::save_api_token;
use crate::sync::mnemonic::get_mnemonic_for_account;
use sqlx::sqlite::SqlitePool;
use tauri::Emitter;
use tracing::{info, warn};

pub(crate) const DEFAULT_BASE_URL: &str = "https://api.hippius.com";
pub(crate) const CHALLENGE_PATH: &str = "/api/auth/mnemonic/";
pub(crate) const VERIFY_PATH: &str = "/api/auth/verify/";

pub(crate) fn base_url() -> String {
    std::env::var("HIPPIUS_API_BASE_URL").unwrap_or_else(|_| DEFAULT_BASE_URL.to_string())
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
    #[serde(default)]
    is_new: bool,
}

/// Derive both Substrate (sr25519) and Ethereum (secp256k1) keypairs from a
/// BIP-39 mnemonic. Returns both keypairs and their formatted addresses.
///
/// Uses `subxt_signer::sr25519::Keypair` for the Substrate side, which
/// implements `subxt::tx::Signer<PolkadotConfig>` directly — no `PairSigner`
/// wrapper, no `sp-core` dependency on the signing path.
pub(crate) fn derive_keys(mnemonic: &str) -> Result<(subxt_signer::sr25519::Keypair, String, EvmSigner, String), String> {
    use subxt_signer::bip39::Mnemonic as SubxtMnemonic;
    use subxt_signer::sr25519::Keypair as SrKeypair;

    // parse_normalized (NFKD) to match the wallet/signing derivation paths
    // (helpers.rs, wallet/commands.rs, recovery_binding.rs) — a non-NFKD phrase
    // must not derive a different address here than it does there (audit INFO-1).
    let parsed = SubxtMnemonic::parse_normalized(mnemonic).map_err(|e| format!("Invalid BIP-39 mnemonic: {e}"))?;
    let sr25519_pair = SrKeypair::from_phrase(&parsed, None).map_err(|e| format!("Failed to derive sr25519 keypair: {e}"))?;
    // subxt_signer's account_id uses the generic `42` SS58 prefix by
    // default, matching the previous `sp_core::sr25519::Pair::public().to_ss58check()`
    // behaviour and what the Hippius API expects.
    let substrate_address = sr25519_pair.public_key().to_account_id().to_string();

    let eth_signer = EvmSigner::from_phrase(mnemonic)?;
    let eth_address = eth_signer.address();

    Ok((sr25519_pair, substrate_address, eth_signer, eth_address))
}

/// Why a mnemonic-derived keypair failed to authenticate as a specific account.
///
/// Split into a typed enum (not a `String`) because the two cases demand
/// different handling at the call sites: a `DeriveFailed` is a hard error
/// everywhere, while `Mismatch` is the OAuth-account case — the sync
/// mnemonic is a locally minted key that is NOT the account's login
/// identity, so callers must refuse to authenticate but may treat it as a
/// non-fatal "this account cannot self-refresh" condition
/// (`ensure_billing_auth` skips; the token refresh errors so the engine's
/// 401/auth-required path takes over).
#[derive(Debug)]
pub(crate) enum IdentityError {
    /// The mnemonic itself failed key derivation (invalid phrase, etc.).
    DeriveFailed(String),
    /// The mnemonic derives a valid keypair, but for a different account.
    /// Carries the derived SS58 so logs can show both identities.
    Mismatch { derived: String },
}

impl std::fmt::Display for IdentityError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::DeriveFailed(e) => write!(f, "key derivation failed: {e}"),
            Self::Mismatch { derived } => write!(
                f,
                "mnemonic-derived identity {derived} does not match the account — refusing to re-authenticate as a different identity"
            ),
        }
    }
}

/// Derive keys from `mnemonic` and verify they belong to `account_id`.
///
/// Every path that RE-authenticates an EXISTING account from a stored
/// mnemonic must go through this guard instead of bare [`derive_keys`].
/// For mnemonic-login accounts the two identities always coincide; for
/// OAuth accounts the login SS58 is server-custodied while the sync
/// mnemonic is minted locally by `ensure_sync_mnemonic` — challenge-
/// response with it would authenticate as (and potentially CREATE) a
/// different server account, then persist that phantom identity's
/// session/token rows (audit `AUDIT_LOGIN_2026-08-06.md` H-3/H-4).
/// Fresh logins (`login_with_mnemonic`) have no expected account yet and
/// correctly use `derive_keys` directly.
pub(crate) fn derive_verified_keys(
    mnemonic: &str,
    account_id: &str,
) -> Result<(subxt_signer::sr25519::Keypair, String, EvmSigner, String), IdentityError> {
    let (sr25519_pair, substrate_address, eth_signer, eth_address) = derive_keys(mnemonic).map_err(IdentityError::DeriveFailed)?;
    if substrate_address != account_id {
        return Err(IdentityError::Mismatch { derived: substrate_address });
    }
    Ok((sr25519_pair, substrate_address, eth_signer, eth_address))
}

/// Minimum byte length of a server-issued login challenge message.
///
/// The login signs the message's raw bytes with sr25519 in the `substrate`
/// context, the same scheme a Substrate transaction payload is signed with: a
/// payload of 256 bytes or fewer is signed raw (and always carries NUL bytes
/// from its little-endian version fields), a longer one as its 32-byte
/// blake2_256 hash. Refusing control characters and anything of 32 bytes or
/// fewer means the text we sign can be neither form. The real message is
/// 115 bytes (pinned by `validate_challenge_message_accepts_the_live_api_message`).
const MIN_CHALLENGE_MESSAGE_BYTES: usize = 33;

/// Maximum byte length of a server-issued login challenge message.
///
/// Not a protocol limit: the API (`POST /api/auth/mnemonic/`, swagger
/// `MnemonicChallengeResponse.message`) documents no length, and the observed
/// message is `"Please sign this message to verify your ownership: "` + a
/// 64-hex challenge, 115 bytes. The ceiling only bounds what we sign; it sits
/// far above that so a longer (e.g. SIWE-style, multi-line) server message
/// cannot lock every user out of sign-in.
const MAX_CHALLENGE_MESSAGE_BYTES: usize = 2048;

/// The text a user sees when a challenge is refused. The message came from
/// the server, not from anything the user typed, so the copy does not ask them
/// to change their input; the precise reason goes to the log.
pub(crate) const CHALLENGE_REFUSED_USER_MESSAGE: &str = "Sign-in couldn't be completed. Please try again later.";

/// Why a server-issued challenge message was not signed. The `Display` text is
/// for logs; the user is shown [`CHALLENGE_REFUSED_USER_MESSAGE`] instead.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub(crate) enum ChallengeRefusal {
    #[error("challenge message is {0} bytes, minimum is {MIN_CHALLENGE_MESSAGE_BYTES}")]
    TooShort(usize),
    #[error("challenge message is {0} bytes, maximum is {MAX_CHALLENGE_MESSAGE_BYTES}")]
    TooLong(usize),
    #[error("challenge message is blank")]
    Blank,
    #[error("challenge message contains control character U+{0:04X}")]
    ControlCharacter(u32),
    #[error("challenge message contains invisible formatting character U+{0:04X}")]
    InvisibleFormatCharacter(u32),
}

impl From<ChallengeRefusal> for crate::error::AppError {
    /// An `Auth` failure, not `Validation`: nothing the user entered is wrong.
    fn from(_: ChallengeRefusal) -> Self {
        Self::Auth(CHALLENGE_REFUSED_USER_MESSAGE.to_string())
    }
}

/// Characters that render as nothing or reorder the text around them: bidi
/// marks/embeddings/overrides/isolates (U+061C, U+200E/F, U+202A-202E,
/// U+2066-2069), zero-width space/joiners and word joiner (U+200B-200D,
/// U+2060), and the BOM / zero-width no-break space (U+FEFF). `char::is_control`
/// does not cover them (they are format characters, category Cf), yet they make
/// the bytes signed differ from the text a person would read.
fn is_invisible_format_char(c: char) -> bool {
    matches!(
        c,
        '\u{061C}' | '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}' | '\u{2066}'..='\u{2069}' | '\u{FEFF}'
    )
}

/// Validate a server-issued login challenge message before signing it.
///
/// Accepts non-blank text of `MIN_CHALLENGE_MESSAGE_BYTES..=MAX_CHALLENGE_MESSAGE_BYTES`
/// bytes with LF or CRLF line endings; refuses every other control character
/// (bare CR included) and the invisible formatting characters of
/// [`is_invisible_format_char`].
pub(crate) fn validate_challenge_message(message: &str) -> Result<(), ChallengeRefusal> {
    let len = message.len();
    if len < MIN_CHALLENGE_MESSAGE_BYTES {
        return Err(ChallengeRefusal::TooShort(len));
    }
    if len > MAX_CHALLENGE_MESSAGE_BYTES {
        return Err(ChallengeRefusal::TooLong(len));
    }
    if message.trim().is_empty() {
        return Err(ChallengeRefusal::Blank);
    }
    let normalized = message.replace("\r\n", "\n");
    if let Some(c) = normalized.chars().find(|&c| c.is_control() && c != '\n') {
        return Err(ChallengeRefusal::ControlCharacter(c as u32));
    }
    if let Some(c) = normalized.chars().find(|&c| is_invisible_format_char(c)) {
        return Err(ChallengeRefusal::InvisibleFormatCharacter(c as u32));
    }
    Ok(())
}

/// The `substrate_signature` of a wallet login: an sr25519 signature of the
/// challenge message's raw bytes by the account's own key, `0x` + hex. The
/// EVM signature alone proves only the EVM key, so the API needs this to
/// prove the account's Substrate address; it refuses an account that never
/// proved it (`substrate_signature_required`). The console sends the same.
///
/// Validates `message` itself so no caller can sign an unchecked one.
pub(crate) fn sign_challenge_sr25519(sr25519_pair: &subxt_signer::sr25519::Keypair, message: &str) -> Result<String, ChallengeRefusal> {
    validate_challenge_message(message)?;
    Ok(format!("0x{}", hex::encode(sr25519_pair.sign(message.as_bytes()).0)))
}

/// The user-facing error of a refused `/api/auth/verify/`. A 401 carries a
/// `code`; `substrate_signature_required` (the account never proved its
/// Substrate key) is not fixed by retrying, so it says what does.
pub(crate) fn verify_failure_message(status: reqwest::StatusCode, body: &str) -> String {
    let code = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("code").and_then(|c| c.as_str()).map(str::to_owned));
    if status == reqwest::StatusCode::UNAUTHORIZED && code.as_deref() == Some("substrate_signature_required") {
        return "This wallet must be verified once: update Hippius, or sign in at console.hippius.com with the same recovery phrase, then try again."
            .to_string();
    }
    format!("Authentication failed (HTTP {status}). Please try again.")
}

/// Execute the two-step challenge-response authentication against the Hippius API.
///
/// 1. POST to `/api/auth/mnemonic/` with addresses to receive a challenge
/// 2. Sign the challenge message with the Ethereum key (EIP-191 personal_sign)
///    and with the sr25519 key ([`sign_challenge_sr25519`])
/// 3. POST to `/api/auth/verify/` with both signatures to receive a session token
pub(crate) async fn challenge_response(
    client: &reqwest::Client,
    sr25519_pair: &subxt_signer::sr25519::Keypair,
    eth_signer: &EvmSigner,
    eth_address: &str,
    substrate_address: &str,
    referral_code: Option<&str>,
) -> Result<(String, serde_json::Value, String, bool, i64), String> {
    let base = base_url();

    let challenge_res = client
        .post(format!("{base}{CHALLENGE_PATH}"))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("X-Requested-With", "XMLHttpRequest")
        .json(&serde_json::json!({
            "address": eth_address,
            "substrate_address": substrate_address,
        }))
        .send()
        .await
        .map_err(|e| format!("Challenge request failed: {e}"))?;

    if !challenge_res.status().is_success() {
        let status = challenge_res.status();
        let body = challenge_res.text().await.unwrap_or_default();
        warn!(status = %status, "Challenge request failed: {body}");
        return Err(format!("Authentication failed (HTTP {status}). Please try again."));
    }

    let cr: ChallengeResponse = challenge_res.json().await.map_err(|e| format!("Failed to parse challenge: {e}"))?;

    if let Err(reason) = validate_challenge_message(&cr.message) {
        warn!(%reason, "Not signing the login challenge: unexpected message shape");
        return Err(CHALLENGE_REFUSED_USER_MESSAGE.to_string());
    }
    let formatted_sig = eth_signer
        .sign_message(cr.message.as_bytes())
        .map_err(|e| format!("Signing failed: {e}"))?;
    let substrate_sig = sign_challenge_sr25519(sr25519_pair, &cr.message).map_err(|_| CHALLENGE_REFUSED_USER_MESSAGE.to_string())?;

    let verify_res = client
        .post(format!("{base}{VERIFY_PATH}"))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("X-Requested-With", "XMLHttpRequest")
        .json(&serde_json::json!({
            "signature": formatted_sig,
            "substrate_signature": substrate_sig,
            "address": eth_address,
            "substrate_address": substrate_address,
            "challenge": cr.challenge,
            "referral_code": referral_code.unwrap_or(""),
            "session_data": {
                "challenge": cr.challenge,
                "address": eth_address,
            },
        }))
        .send()
        .await
        .map_err(|e| format!("Verify request failed: {e}"))?;

    if !verify_res.status().is_success() {
        let status = verify_res.status();
        let body = verify_res.text().await.unwrap_or_default();
        warn!(status = %status, "Verify request failed: {body}");
        return Err(verify_failure_message(status, &body));
    }

    let vr: VerifyResponse = verify_res.json().await.map_err(|e| format!("Failed to parse verify response: {e}"))?;

    // Token expires in 30 days (matching frontend authService behavior)
    let token_expiry = chrono::Utc::now().timestamp_millis() + 30 * 24 * 60 * 60 * 1000;

    Ok((vr.token, vr.user_id, vr.username, vr.is_new, token_expiry))
}

/// Internal implementation for token refresh, callable from both the Tauri
/// command and the sync loop (which only has an AppHandle, not tauri::State).
///
/// Acquires a [`hcfs_client::engine::runner::TokenRefreshGuard`] to pause sync while
/// the token is being replaced, preventing 401 races.
pub(crate) async fn refresh_auth_token_internal(pool: &SqlitePool, app: &tauri::AppHandle, account_id: &str) -> Result<(), String> {
    use tauri::Manager;
    let app_state = app.state::<crate::app_state::AppState>();

    // Serialize refreshes per account (F23): two concurrent callers for the same
    // account would otherwise each run challenge_response + upsert + save_api_token
    // in parallel, racing the two writes. Clone the per-account async lock (the
    // outer std lock guards only the map insert and is dropped immediately) and
    // hold its guard across the whole refresh so the second caller waits.
    let refresh_lock = {
        let mut locks = app_state.refresh_locks.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        locks
            .entry(account_id.to_string())
            .or_insert_with(|| std::sync::Arc::new(tokio::sync::Mutex::new(())))
            .clone()
    };
    let _refresh_serialize = refresh_lock.lock().await;

    info!(account_id = %account_id, "Auth token refresh started");
    let sync = app_state.sync.clone();
    let _guard = hcfs_client::engine::runner::TokenRefreshGuard::new(sync);
    // get_mnemonic_for_account now returns Zeroizing<String> directly — no double-wrap needed.
    let mnemonic = get_mnemonic_for_account(&app_state, account_id)
        .await
        .map_err(|e| format!("get_mnemonic_for_account failed: {e}"))?;

    // Re-derive keys from the mnemonic. We can't reuse `AuthInfo.sr25519_pair`
    // alone because the challenge-response also needs the secp256k1
    // `eth_signer` to sign the challenge — and we don't cache the
    // `eth_signer` (only `eth_address`) in `AuthInfo`. The derive runs
    // ~50ms and fires roughly every 4 hours, so the perf cost is
    // negligible. If this becomes hot, cache `EvmSigner` in
    // `AuthInfo` alongside `eth_address`.
    //
    // VERIFIED derive: refuse to refresh when the mnemonic does not derive
    // `account_id`. For OAuth accounts the sync mnemonic is a different
    // identity than the login SS58 — the old unverified path challenge-
    // responded as that derived identity (creating a phantom server
    // account + phantom `auth_session` row) and never refreshed the real
    // token (audit H-3). OAuth tokens cannot be refreshed client-side;
    // on this refusal the engine's 401 path emits AUTH_RELOGIN_REQUIRED —
    // surfaced by `useSyncEvents` as a persistent session-expired toast —
    // and the boot-time expiry check bounces to the login screen.
    let (sr25519_pair, substrate_address, eth_signer, eth_address) = derive_verified_keys(&mnemonic, account_id).map_err(|e| {
        warn!(account_id = %account_id, error = %e, "Refusing token refresh: mnemonic does not derive this account's identity");
        format!("token refresh refused: {e}")
    })?;

    let (token, user_id, username, _is_new, token_expiry) =
        challenge_response(&app_state.api_client, &sr25519_pair, &eth_signer, &eth_address, &substrate_address, None).await?;

    crate::auth::auth_session_repo::upsert(
        pool,
        crate::auth::auth_session_repo::UpsertSession {
            substrate_address: &substrate_address,
            token: &token,
            token_expiry_ms: token_expiry,
            user_id: user_id.as_i64(),
            username: &username,
            provider: "mnemonic",
            // Refresh path: `None` preserves the stored email, like the
            // logout preference beside it.
            email: None,
            logout_time_minutes: None, // refresh path: don't clobber the user's preference
        },
    )
    .await
    .map_err(|e| format!("Failed to save auth session: {e}"))?;

    save_api_token(pool, &substrate_address, &token)
        .await
        .map_err(|e| format!("Failed to persist API token: {e}"))?;

    if let Err(e) = app_state.sync.update_all_drive_tokens(&token).await {
        warn!("Could not update live drive token: {e}");
    }

    info!(address = %substrate_address, "Auth token refreshed");

    if let Err(e) = app.emit(
        "auth_token_refreshed",
        serde_json::json!({
            "substrateAddress": substrate_address,
        }),
    ) {
        warn!(error = %e, "Failed to emit auth_token_refreshed");
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::derive_keys;

    /// Frozen derivation vectors (audit R-28). `derive_keys` turns one BIP-39
    /// mnemonic into the user's funds-bearing Substrate (sr25519) and Ethereum
    /// (secp256k1, `m/44'/60'/0'/0/0`) addresses. A silent change in either
    /// derivation — e.g. a `subxt_signer` or secp256k1 signer change that alters the
    /// scheme — would hand the user a *different* address: deposits to the old
    /// one, or signatures the chain rejects. This pins both so such a change
    /// fails CI instead of shipping.
    ///
    /// The mnemonic is the well-known Foundry/Anvil/Hardhat test phrase. Its
    /// Ethereum account-0 address is a published, cross-implementation constant
    /// (`0xf39F…2266`), so the ETH assertion is an INDEPENDENT correctness check
    /// of the Ethereum derivation path — not merely a snapshot. The Substrate
    /// address is the value subxt_signer produces today (SS58 prefix 42); it is
    /// a regression anchor — if it changes, the sr25519 derivation moved and
    /// must be investigated before release.
    #[test]
    fn derive_keys_matches_frozen_vectors() {
        const MNEMONIC: &str = "test test test test test test test test test test test junk";
        // Independent ground truth: Foundry/Anvil/Hardhat default account 0.
        const EXPECTED_ETH: &str = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
        // Regression anchor: subxt_signer sr25519, generic-substrate SS58 (42).
        const EXPECTED_SUBSTRATE: &str = "5GmS1wtCfR4tK5SSgnZbVT4kYw5W8NmxmijcsxCQE6oLW6A8";

        let (_sr, substrate, _eth_signer, eth) = derive_keys(MNEMONIC).expect("valid mnemonic derives");
        assert_eq!(eth, EXPECTED_ETH, "Ethereum derivation drifted from the published Foundry vector");
        assert_eq!(
            substrate, EXPECTED_SUBSTRATE,
            "sr25519 Substrate derivation changed — funds-critical, investigate"
        );
    }

    #[test]
    fn derive_keys_rejects_invalid_mnemonic() {
        assert!(derive_keys("not a valid bip39 mnemonic at all").is_err());
    }

    /// The API verifies `substrate_signature` as sr25519 over the challenge
    /// message's raw bytes by the login address's key (py-substrate-interface
    /// `Keypair.verify`, the same "substrate" signing context). sr25519
    /// signatures are randomized, so this asserts verification, never bytes.
    #[test]
    fn substrate_signature_verifies_over_the_challenge_message() {
        use super::sign_challenge_sr25519;
        use subxt_signer::sr25519::{Signature, verify};

        let (pair, _substrate, _eth_signer, _eth) =
            derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");
        let message = "Please sign this message to verify your ownership: abc123";

        let encoded = sign_challenge_sr25519(&pair, message).expect("valid challenge signs");
        let hex_sig = encoded.strip_prefix("0x").expect("0x-prefixed");
        assert_eq!(hex_sig.len(), 128, "64-byte signature");
        let sig = Signature(hex::decode(hex_sig).expect("hex").try_into().expect("64 bytes"));
        assert!(verify(&sig, message.as_bytes(), &pair.public_key()));
        assert!(!verify(&sig, b"another message", &pair.public_key()));
    }

    /// The message `POST /api/auth/mnemonic/` actually returns: this prefix
    /// plus the 64-hex `challenge`, 115 bytes (observed against
    /// api.hippius.com; the swagger schema gives no format). If the server
    /// changes it, update this pin and re-check the bounds in
    /// `validate_challenge_message`.
    #[test]
    fn validate_challenge_message_accepts_the_live_api_message() {
        use super::validate_challenge_message;

        let live = format!("Please sign this message to verify your ownership: {}", "fccb3705".repeat(8));
        assert_eq!(live.len(), 115);
        assert_eq!(validate_challenge_message(&live), Ok(()));
    }

    #[test]
    fn validate_challenge_message_bounds_length() {
        use super::{ChallengeRefusal, MAX_CHALLENGE_MESSAGE_BYTES, sign_challenge_sr25519, validate_challenge_message};

        let (pair, _, _, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        assert_eq!(validate_challenge_message(&"a".repeat(33)), Ok(()));
        assert_eq!(validate_challenge_message(&"a".repeat(32)), Err(ChallengeRefusal::TooShort(32)));
        assert_eq!(validate_challenge_message(""), Err(ChallengeRefusal::TooShort(0)));
        // The 32-byte refusal also holds when signing directly.
        assert_eq!(sign_challenge_sr25519(&pair, &"a".repeat(32)), Err(ChallengeRefusal::TooShort(32)));

        // A multi-line SIWE-style message well past the old 512-byte ceiling
        // still signs: the ceiling is headroom, not a format guess.
        let siwe = format!(
            "api.hippius.com wants you to sign in with your account:\n5GmS1wtCfR4tK5SSgnZbVT4kYw5W8NmxmijcsxCQE6oLW6A8\n\n{}\n\nURI: https://api.hippius.com\nVersion: 1\nNonce: {}\nIssued At: 2026-12-07T10:00:00Z",
            "I accept the Hippius Terms of Service. ".repeat(20),
            "f".repeat(64)
        );
        assert!(siwe.len() > 512 && siwe.len() <= MAX_CHALLENGE_MESSAGE_BYTES, "{}", siwe.len());
        assert_eq!(validate_challenge_message(&siwe), Ok(()));

        let max = "a".repeat(MAX_CHALLENGE_MESSAGE_BYTES);
        assert_eq!(validate_challenge_message(&max), Ok(()));
        assert_eq!(
            validate_challenge_message(&"a".repeat(MAX_CHALLENGE_MESSAGE_BYTES + 1)),
            Err(ChallengeRefusal::TooLong(MAX_CHALLENGE_MESSAGE_BYTES + 1))
        );
        assert_eq!(validate_challenge_message(&" ".repeat(40)), Err(ChallengeRefusal::Blank));
    }

    #[test]
    fn validate_challenge_message_refuses_control_characters_but_not_line_endings() {
        use super::{ChallengeRefusal, sign_challenge_sr25519, validate_challenge_message};

        let (pair, _, _, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        assert_eq!(validate_challenge_message("Hippius login\nAddress: 5GrwvaEF\nNonce: 1234567890"), Ok(()));
        assert_eq!(
            validate_challenge_message("Hippius login\r\nAddress: 5GrwvaEF\r\nNonce: 1234567890"),
            Ok(())
        );

        for (c, code) in [
            ('\0', 0x00),
            ('\x07', 0x07),
            ('\r', 0x0D),
            ('\t', 0x09),
            ('\u{7F}', 0x7F),
            ('\u{85}', 0x85),
        ] {
            let msg = format!("Please sign this message to verify{c}your ownership: 1234");
            assert_eq!(
                validate_challenge_message(&msg),
                Err(ChallengeRefusal::ControlCharacter(code)),
                "U+{code:04X}"
            );
        }
        assert_eq!(
            sign_challenge_sr25519(&pair, "Please sign this message\0with control bytes 1234"),
            Err(ChallengeRefusal::ControlCharacter(0))
        );
    }

    #[test]
    fn validate_challenge_message_refuses_bidi_and_zero_width_characters() {
        use super::{ChallengeRefusal, sign_challenge_sr25519, validate_challenge_message};

        let (pair, _, _, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        let refused = [
            0x061C, 0x200B, 0x200C, 0x200D, 0x200E, 0x200F, 0x202A, 0x202B, 0x202C, 0x202D, 0x202E, 0x2060, 0x2066, 0x2067, 0x2068, 0x2069, 0xFEFF,
        ];
        for code in refused {
            let c = char::from_u32(code).expect("valid scalar");
            let msg = format!("Please sign this message to verify{c}your ownership: 1234");
            assert_eq!(
                validate_challenge_message(&msg),
                Err(ChallengeRefusal::InvisibleFormatCharacter(code)),
                "U+{code:04X}"
            );
        }
        // A leading BOM is refused too, and signing directly honours it.
        assert_eq!(
            sign_challenge_sr25519(&pair, "\u{FEFF}Please sign this message to verify your ownership: 1234"),
            Err(ChallengeRefusal::InvisibleFormatCharacter(0xFEFF))
        );
        // Ordinary non-ASCII text is not caught by the format-character check.
        assert_eq!(
            validate_challenge_message("Bitte signieren Sie diese Nachricht für Hippius: 1234"),
            Ok(())
        );
    }

    #[test]
    fn a_refused_challenge_is_an_auth_error_with_plain_copy() {
        use super::{CHALLENGE_REFUSED_USER_MESSAGE, ChallengeRefusal};
        use crate::error::AppError;

        let err = AppError::from(ChallengeRefusal::ControlCharacter(0));
        let AppError::Auth(msg) = &err else {
            panic!("expected AppError::Auth, got {err:?}");
        };
        assert_eq!(msg, CHALLENGE_REFUSED_USER_MESSAGE);
        let wire = serde_json::to_value(&err).expect("serialize");
        assert_eq!(wire["kind"], "Auth");
        assert!(!wire["message"].as_str().unwrap_or_default().contains("challenge"), "{wire}");
    }

    #[test]
    fn verify_failure_message_explains_a_missing_substrate_proof() {
        use super::verify_failure_message;
        use reqwest::StatusCode;

        let required = r#"{"error": "Invalid signature", "code": "substrate_signature_required"}"#;
        assert!(verify_failure_message(StatusCode::UNAUTHORIZED, required).contains("console.hippius.com"));
        let mismatch = r#"{"error": "Invalid signature", "code": "evm_key_mismatch"}"#;
        for (status, body) in [
            (StatusCode::UNAUTHORIZED, mismatch),
            (StatusCode::UNAUTHORIZED, "not json"),
            (StatusCode::BAD_REQUEST, required),
        ] {
            assert_eq!(
                verify_failure_message(status, body),
                format!("Authentication failed (HTTP {status}). Please try again.")
            );
        }
    }

    // ─── Identity guard (audit H-3/H-4) ────────────────────────────
    //
    // `derive_verified_keys` is the chokepoint that stops a stored
    // mnemonic from re-authenticating as a DIFFERENT account — the
    // OAuth phantom-account bug: an OAuth account's sync mnemonic
    // derives an identity that is not the login SS58, and the
    // unguarded path minted server accounts / session rows for it.

    use super::{IdentityError, derive_verified_keys};

    const TEST_MNEMONIC: &str = "test test test test test test test test test test test junk";
    /// The SS58 this mnemonic derives (pinned by `derive_keys_matches_frozen_vectors`).
    const TEST_MNEMONIC_SS58: &str = "5GmS1wtCfR4tK5SSgnZbVT4kYw5W8NmxmijcsxCQE6oLW6A8";
    /// A valid, unrelated SS58 — stands in for an OAuth login address.
    const OTHER_ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";

    /// The mnemonic-login shape: mnemonic derives exactly the session
    /// account → the guard passes keys through unchanged.
    #[test]
    fn derive_verified_keys_accepts_matching_account() {
        let (_sr, substrate, _eth_signer, _eth) = derive_verified_keys(TEST_MNEMONIC, TEST_MNEMONIC_SS58).expect("matching identity must derive");
        assert_eq!(substrate, TEST_MNEMONIC_SS58);
    }

    /// The OAuth shape: the sync mnemonic derives a different identity
    /// than the login account. The guard must refuse with `Mismatch`
    /// (carrying the derived address for the log line) BEFORE any
    /// network call could authenticate as the wrong identity.
    #[test]
    fn derive_verified_keys_refuses_foreign_account() {
        let err = derive_verified_keys(TEST_MNEMONIC, OTHER_ACCOUNT).expect_err("foreign identity must be refused");
        let IdentityError::Mismatch { derived } = err else {
            panic!("expected Mismatch, got {err:?}");
        };
        assert_eq!(derived, TEST_MNEMONIC_SS58, "Mismatch must carry the derived SS58");
    }

    /// A garbage mnemonic is a hard derive failure, not a mismatch —
    /// callers treat the two differently (mismatch can be a non-fatal
    /// skip in billing auth; a derive failure never is).
    #[test]
    fn derive_verified_keys_distinguishes_derive_failure() {
        let err = derive_verified_keys("not a valid bip39 mnemonic at all", OTHER_ACCOUNT).expect_err("invalid phrase must fail");
        let IdentityError::DeriveFailed(_) = err else {
            panic!("expected DeriveFailed, got {err:?}");
        };
    }
}
