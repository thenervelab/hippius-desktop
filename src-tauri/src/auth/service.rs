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

/// Channel- and scheme-gated like every `HIPPIUS_API_BASE_URL` read — see
/// [`crate::api::endpoint`].
pub(crate) fn base_url() -> String {
    crate::api::endpoint::base_url_from_env("HIPPIUS_API_BASE_URL", DEFAULT_BASE_URL)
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

    // parse_normalized (NFKD) to match the other derivation paths
    // (recovery_binding.rs) — a non-NFKD phrase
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
/// session/token rows (login audit of 2026-08-06, findings H-3/H-4).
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
    #[error("challenge message contains invisible format character U+{0:04X}")]
    FormatCharacter(u32),
    #[error("challenge message matches disallowed cross-protocol marker {0:?}")]
    DisallowedProtocolPrefix(&'static str),
    #[error("challenge message names a non-Hippius sign-in domain")]
    ForeignSignInDomain,
    #[error("issued challenge is {0} bytes, not 64 hex characters")]
    MalformedChallenge(usize),
    #[error("challenge message does not end with the issued challenge")]
    NotBoundToChallenge,
}

/// Length of the challenge BOTH issuers send, 32 random bytes as hex: the
/// login API's `POST /api/auth/mnemonic/` and hcfs-server's recovery-binding
/// nonce. Changing it for one changes [`is_issued_challenge`] for the other.
const CHALLENGE_HEX_LEN: usize = 64;

/// True when `challenge` is what both Hippius challenge issuers send: 32 random
/// bytes as 64 ASCII hex characters (`POST /api/auth/mnemonic/`'s `challenge`,
/// and hcfs-server's `POST /v1/recovery-binding/challenge`). Anything else is
/// refused before any key signs over it.
pub(crate) fn is_issued_challenge(challenge: &str) -> bool {
    challenge.len() == CHALLENGE_HEX_LEN && challenge.bytes().all(|b| b.is_ascii_hexdigit())
}

impl From<ChallengeRefusal> for crate::error::AppError {
    /// Its own kind, not `Validation` (nothing the user entered is wrong) and
    /// not `Auth` (whose wire message carries an "Authentication error: "
    /// prefix and which the frontend reads as "not signed in").
    fn from(_: ChallengeRefusal) -> Self {
        Self::ChallengeRefused
    }
}

/// The text a user sees when signing the sign-in challenge itself fails. The
/// signer's own error is logged, not shown: its wording is a library's.
pub(crate) const SIGNING_FAILED_USER_MESSAGE: &str = "Sign-in couldn't be completed. Please try again.";

/// The `AppError` for a failed challenge signature: plain copy for every
/// surface that shows the message as is, with the detail going to the log.
pub(crate) fn signing_failed_error(detail: &str) -> crate::error::AppError {
    warn!(error = %detail, "Signing the sign-in challenge failed");
    crate::error::AppError::Other(SIGNING_FAILED_USER_MESSAGE.to_string())
}

/// True for a single lowercase DNS label (RFC 1123): non-empty ASCII letters,
/// digits, or interior hyphens.
fn is_valid_dns_label(label: &str) -> bool {
    !label.is_empty()
        && !label.starts_with('-')
        && !label.ends_with('-')
        && label.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

/// True only for `hippius.com`, `*.hippius.com`, `hippius.network`, or
/// `*.hippius.network` with valid DNS subdomain labels (no path, userinfo,
/// spaces, or lookalike suffixes like `my-hippius.com`).
fn is_hippius_domain(domain: &str) -> bool {
    let lower = domain.to_ascii_lowercase();
    let Some(prefix) = lower.strip_suffix("hippius.com").or_else(|| lower.strip_suffix("hippius.network")) else {
        return false;
    };
    if prefix.is_empty() {
        return true;
    }
    let Some(subdomains) = prefix.strip_suffix('.') else {
        return false;
    };
    !subdomains.is_empty() && subdomains.split('.').all(is_valid_dns_label)
}

/// True for every character of Unicode general category `Cf` (format), as of
/// Unicode 16. Spelled out because no crate in the tree exposes general
/// categories and one is not worth adding for this; a `Cf` character added
/// in a later Unicode version is not refused until listed here.
fn is_format_character(c: char) -> bool {
    matches!(
        c as u32,
        0x00AD                  // soft hyphen
            | 0x0600..=0x0605   // Arabic number signs
            | 0x061C            // Arabic letter mark
            | 0x06DD            // Arabic end of ayah
            | 0x070F            // Syriac abbreviation mark
            | 0x0890..=0x0891   // Arabic pound / piastre mark above
            | 0x08E2            // Arabic disputed end of ayah
            | 0x180E            // Mongolian vowel separator
            | 0x200B..=0x200F   // ZWSP, ZWNJ, ZWJ, LRM, RLM
            | 0x202A..=0x202E   // LRE, RLE, PDF, LRO, RLO
            | 0x2060..=0x2064   // word joiner, invisible operators
            | 0x2066..=0x206F   // LRI, RLI, FSI, PDI, deprecated format chars
            | 0xFEFF            // BOM / zero-width no-break space
            | 0xFFF9..=0xFFFB   // interlinear annotation controls
            | 0x110BD | 0x110CD // Kaithi number signs
            | 0x13430..=0x1343F // Egyptian hieroglyph format controls
            | 0x1BCA0..=0x1BCA3 // shorthand format controls
            | 0x1D173..=0x1D17A // musical symbol format controls
            | 0xE0001 | 0xE0020..=0xE007F // language tag, tag characters
    )
}

/// Validate a server-issued login challenge message before signing it.
///
/// Checks, in order:
/// - `challenge` is exactly 64 ASCII hex characters ([`is_issued_challenge`]).
/// - Length in UTF-8 bytes (the bytes that get signed, not characters) in
///   `MIN_CHALLENGE_MESSAGE_BYTES..=MAX_CHALLENGE_MESSAGE_BYTES`, and non-blank.
///   A multi-byte character counts as its encoded length, e.g. `—` is 3.
/// - A character denylist, not an allowlist, so ordinary punctuation such as
///   `’` or `—` in a future server message does not break every sign-in. It
///   refuses every control character (Unicode `Cc`) except LF and CRLF line
///   endings (bare CR and tab are refused), and every format character
///   (`Cf`, see [`is_format_character`]): bidi controls, zero-width
///   characters, BOM, soft hyphen and the like, which change how the text
///   reads without being visible.
/// - Rejects cross-protocol markers (`hippius-recovery-binding:` from
///   `recovery_binding.rs`, and `<Bytes>` / `</Bytes>` from Polkadot.js /
///   SubWallet `signRaw` / SIWS).
/// - If any line contains an EIP-4361-style `"wants you to sign in"` header,
///   requires the leading domain before `" wants you to sign in"` to be a
///   Hippius domain (`hippius.com`, `*.hippius.com`, `hippius.network`, or
///   `*.hippius.network`).
/// - Requires `message` to end with `challenge` (the response's separate
///   `challenge` field, which the app sends back to `/api/auth/verify/`),
///   with nothing after it. The
///   live message is `"Please sign this message to verify your ownership: "`
///   followed by the challenge, so this ties the signature to the challenge
///   issued for this sign-in rather than to whatever text the response carries.
pub(crate) fn validate_challenge_message(message: &str, challenge: &str) -> Result<(), ChallengeRefusal> {
    if !is_issued_challenge(challenge) {
        return Err(ChallengeRefusal::MalformedChallenge(challenge.len()));
    }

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
    for c in normalized.chars() {
        if c == '\n' {
            continue;
        }
        // `char::is_control` is exactly general category Cc.
        if c.is_control() {
            return Err(ChallengeRefusal::ControlCharacter(c as u32));
        }
        if is_format_character(c) {
            return Err(ChallengeRefusal::FormatCharacter(c as u32));
        }
    }

    let lower = normalized.to_ascii_lowercase();
    if lower.lines().any(|line| line.trim_start().starts_with("hippius-recovery-binding:")) {
        return Err(ChallengeRefusal::DisallowedProtocolPrefix("hippius-recovery-binding:"));
    }
    if lower.contains("<bytes>") || lower.contains("</bytes>") {
        return Err(ChallengeRefusal::DisallowedProtocolPrefix("<Bytes>"));
    }

    for line in normalized.lines() {
        let line_lower = line.to_ascii_lowercase();
        if line_lower.contains("wants you to sign in") {
            let domain = line_lower.find(" wants you to sign in").map_or("", |idx| &line[..idx]);
            if !is_hippius_domain(domain) {
                return Err(ChallengeRefusal::ForeignSignInDomain);
            }
        }
    }

    if !message.ends_with(challenge) {
        return Err(ChallengeRefusal::NotBoundToChallenge);
    }

    Ok(())
}

/// Both signatures required by `POST /api/auth/verify/` over a single validated
/// login challenge message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct SignedChallenge {
    /// EIP-191 `personal_sign` signature (`0x` + 130 lowercase hex) by the Ethereum key.
    pub(crate) evm_signature: String,
    /// sr25519 signature (`0x` + 128 lowercase hex) over the challenge's raw bytes
    /// by the Substrate key — proves the account's Substrate address so the API
    /// does not refuse with `substrate_signature_required`.
    pub(crate) substrate_signature: String,
}

/// Failure from [`sign_validated_challenge`]. Distinguishes a refused challenge
/// (which callers must never retry) from a signing error.
#[derive(Debug, PartialEq, Eq, thiserror::Error)]
pub(crate) enum SignChallengeError {
    #[error(transparent)]
    Refused(#[from] ChallengeRefusal),
    #[error("Signing failed: {0}")]
    SigningFailed(String),
}

/// Single validated dual-signing chokepoint for login and billing auth.
///
/// Runs [`validate_challenge_message`] ONCE against the `challenge` issued
/// alongside `message`, then signs `message` with both the
/// Ethereum key (EIP-191 `personal_sign`) and the Substrate key (sr25519 over
/// raw bytes). Neither key can sign an unvalidated server challenge, and
/// validation never runs redundantly twice.
pub(crate) fn sign_validated_challenge(
    sr25519_pair: &subxt_signer::sr25519::Keypair,
    eth_signer: &EvmSigner,
    message: &str,
    challenge: &str,
) -> Result<SignedChallenge, SignChallengeError> {
    validate_challenge_message(message, challenge)?;
    let evm_signature = eth_signer.sign_message(message.as_bytes()).map_err(SignChallengeError::SigningFailed)?;
    let substrate_signature = format!("0x{}", hex::encode(sr25519_pair.sign(message.as_bytes()).0));
    Ok(SignedChallenge {
        evm_signature,
        substrate_signature,
    })
}

/// The user-facing error of a refused `/api/auth/verify/`. A 401 carries a
/// `code`; `substrate_signature_required` (the account never proved its
/// Substrate key) is not fixed by retrying, so it says what does.
pub(crate) fn verify_failure_message(status: reqwest::StatusCode, body: &str) -> String {
    let code = serde_json::from_str::<serde_json::Value>(body)
        .ok()
        .and_then(|v| v.get("code").and_then(|c| c.as_str()).map(str::to_owned));
    if status == reqwest::StatusCode::UNAUTHORIZED && code.as_deref() == Some("substrate_signature_required") {
        return "This wallet must be verified once: update Hippius, or sign in at drive.hippius.com with the same recovery phrase, then try again."
            .to_string();
    }
    format!("Authentication failed (HTTP {status}). Please try again.")
}

/// Outcome of one challenge-response exchange against `{base}`.
pub(crate) struct ChallengeExchange {
    pub(crate) token: String,
    pub(crate) user_id: serde_json::Value,
    pub(crate) username: String,
    pub(crate) is_new: bool,
}

/// Typed failure of one challenge-response exchange so [`challenge_response`]
/// and `billing_auth::attempt` can share the HTTP + validated-signing flow
/// while keeping their distinct error/retry contracts type-safe.
#[derive(Debug)]
pub(crate) enum ChallengeExchangeError {
    ChallengeTransport(reqwest::Error),
    ChallengeStatus { status: reqwest::StatusCode, body: String },
    ChallengeParse(reqwest::Error),
    ChallengeRefused(ChallengeRefusal),
    SigningFailed(String),
    VerifyTransport(reqwest::Error),
    VerifyStatus { status: reqwest::StatusCode, body: String },
    VerifyParse(reqwest::Error),
}

/// Execute one two-step challenge-response exchange against `base`:
///
/// 1. POST `{base}/api/auth/mnemonic/` with addresses to receive a challenge
/// 2. Validate and dual-sign via [`sign_validated_challenge`]
/// 3. POST `{base}/api/auth/verify/` with both signatures to receive a token
pub(crate) async fn execute_challenge_response(
    client: &reqwest::Client,
    base: &str,
    sr25519_pair: &subxt_signer::sr25519::Keypair,
    eth_signer: &EvmSigner,
    eth_address: &str,
    substrate_address: &str,
    referral_code: Option<&str>,
) -> Result<ChallengeExchange, ChallengeExchangeError> {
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
        .map_err(ChallengeExchangeError::ChallengeTransport)?;

    if !challenge_res.status().is_success() {
        let status = challenge_res.status();
        let body = challenge_res.text().await.unwrap_or_default();
        warn!(status = %status, "Challenge request failed: {body}");
        return Err(ChallengeExchangeError::ChallengeStatus { status, body });
    }

    let cr: ChallengeResponse = challenge_res.json().await.map_err(ChallengeExchangeError::ChallengeParse)?;

    let signed = match sign_validated_challenge(sr25519_pair, eth_signer, &cr.message, &cr.challenge) {
        Ok(signed) => signed,
        Err(SignChallengeError::Refused(reason)) => {
            warn!(%reason, "Not signing the auth challenge: unexpected message shape");
            return Err(ChallengeExchangeError::ChallengeRefused(reason));
        }
        Err(SignChallengeError::SigningFailed(err)) => {
            return Err(ChallengeExchangeError::SigningFailed(err));
        }
    };

    let verify_res = client
        .post(format!("{base}{VERIFY_PATH}"))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .header("X-Requested-With", "XMLHttpRequest")
        .json(&serde_json::json!({
            "signature": signed.evm_signature,
            "substrate_signature": signed.substrate_signature,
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
        .map_err(ChallengeExchangeError::VerifyTransport)?;

    if !verify_res.status().is_success() {
        let status = verify_res.status();
        let body = verify_res.text().await.unwrap_or_default();
        warn!(status = %status, "Verify request failed: {body}");
        return Err(ChallengeExchangeError::VerifyStatus { status, body });
    }

    let vr: VerifyResponse = verify_res.json().await.map_err(ChallengeExchangeError::VerifyParse)?;

    Ok(ChallengeExchange {
        token: vr.token,
        user_id: vr.user_id,
        username: vr.username,
        is_new: vr.is_new,
    })
}

/// Execute the two-step challenge-response authentication against the Hippius API.
///
/// Delegates the HTTP + validated dual-signing flow to
/// [`execute_challenge_response`], mapping a refused challenge to
/// `AppError::ChallengeRefused` (matching `billing_auth`)
/// and verify rejections through [`verify_failure_message`].
pub(crate) async fn challenge_response(
    client: &reqwest::Client,
    sr25519_pair: &subxt_signer::sr25519::Keypair,
    eth_signer: &EvmSigner,
    eth_address: &str,
    substrate_address: &str,
    referral_code: Option<&str>,
) -> Result<(String, serde_json::Value, String, bool, i64), crate::error::AppError> {
    let base = base_url();
    let exchange = execute_challenge_response(client, &base, sr25519_pair, eth_signer, eth_address, substrate_address, referral_code)
        .await
        .map_err(|err| match err {
            ChallengeExchangeError::ChallengeTransport(e) => crate::error::AppError::Other(format!("Challenge request failed: {e}")),
            ChallengeExchangeError::ChallengeStatus { status, .. } => {
                crate::error::AppError::Other(format!("Authentication failed (HTTP {status}). Please try again."))
            }
            ChallengeExchangeError::ChallengeParse(e) => crate::error::AppError::Other(format!("Failed to parse challenge: {e}")),
            ChallengeExchangeError::ChallengeRefused(reason) => reason.into(),
            ChallengeExchangeError::SigningFailed(e) => signing_failed_error(&e),
            ChallengeExchangeError::VerifyTransport(e) => crate::error::AppError::Other(format!("Verify request failed: {e}")),
            ChallengeExchangeError::VerifyStatus { status, body } => crate::error::AppError::Other(verify_failure_message(status, &body)),
            ChallengeExchangeError::VerifyParse(e) => crate::error::AppError::Other(format!("Failed to parse verify response: {e}")),
        })?;

    // Token expires in 30 days (matching frontend authService behavior)
    let token_expiry = chrono::Utc::now().timestamp_millis() + 30 * 24 * 60 * 60 * 1000;

    Ok((exchange.token, exchange.user_id, exchange.username, exchange.is_new, token_expiry))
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
        challenge_response(&app_state.api_client, &sr25519_pair, &eth_signer, &eth_address, &substrate_address, None)
            .await
            .map_err(|e| e.to_string())?;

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

    /// A 64-hex challenge as `POST /api/auth/mnemonic/` issues one. Tests that
    /// expect another refusal pass it so the binding check is not what fires.
    const CH: &str = "fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c";

    /// A Substrate signing payload for `Balances.transfer_all(dest, keep_alive)`,
    /// laid out as the runtime signs it: call, era, nonce, tip, metadata-hash
    /// mode, then spec_version, transaction_version, genesis and block hash,
    /// metadata hash. The 32-byte fields are printable only so the payload is
    /// valid UTF-8, the form a hostile API must send it in (the `message`
    /// field is a JSON string). Kept in step with hippius-console's
    /// `substrate-challenge.test.ts` and with the copy in
    /// `tests/auth_commands.rs` (an integration test cannot import this one);
    /// both assert the 113-byte length.
    fn transfer_all_signing_payload() -> Vec<u8> {
        let mut p = vec![0x05, 0x04]; // pallet 5, call 4
        p.push(0x00); // MultiAddress::Id
        p.extend_from_slice(&[b'A'; 32]); // dest
        p.push(0x00); // keep_alive: false
        p.push(0x00); // immortal era
        p.push(0x04); // compact nonce 1
        p.push(0x00); // compact tip 0
        p.push(0x00); // CheckMetadataHash mode: disabled
        p.extend_from_slice(&100u32.to_le_bytes()); // spec_version
        p.extend_from_slice(&1u32.to_le_bytes()); // transaction_version
        p.extend_from_slice(&[b'G'; 32]); // genesis hash
        p.extend_from_slice(&[b'B'; 32]); // block hash
        p.push(0x00); // metadata hash: None
        p
    }

    /// The attack in #875: the API sends a transaction's signing payload as the
    /// challenge `message`. The login signs the message's bytes raw in the
    /// `substrate` context, exactly as the runtime signs a payload of 256 bytes
    /// or fewer, so that signature would authorize the transaction and the
    /// chokepoint must refuse it. Appending the issued challenge (to pass the
    /// binding check) must not help: the character check refuses it alone.
    #[test]
    fn a_transfer_all_signing_payload_sent_as_the_challenge_is_never_signed() {
        use super::{ChallengeRefusal, SignChallengeError, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");
        let message = String::from_utf8(transfer_all_signing_payload()).expect("payload survives as a JSON string");
        assert_eq!(message.len(), 113, "at most 256 bytes: the runtime signs it raw, not hashed");

        for msg in [message.clone(), format!("{message}{CH}")] {
            assert_eq!(validate_challenge_message(&msg, CH), Err(ChallengeRefusal::ControlCharacter(0x05)));
            assert_eq!(
                sign_validated_challenge(&pair, &eth_signer, &msg, CH),
                Err(SignChallengeError::Refused(ChallengeRefusal::ControlCharacter(0x05)))
            );
        }
    }

    /// A payload over 256 bytes is signed as its 32-byte blake2_256 hash, which
    /// an attacker can grind until it is valid UTF-8. Any 32-byte message is
    /// refused, counted in bytes, not characters (the ASCII case is in
    /// `validate_challenge_message_bounds_length`).
    #[test]
    fn a_32_byte_message_the_shape_of_a_payload_hash_is_never_signed() {
        use super::{ChallengeRefusal, SignChallengeError, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");
        assert_eq!(
            sign_validated_challenge(&pair, &eth_signer, &"\u{e9}".repeat(16), CH),
            Err(SignChallengeError::Refused(ChallengeRefusal::TooShort(32)))
        );
        assert_eq!(validate_challenge_message(&"\u{e9}".repeat(16), CH), Err(ChallengeRefusal::TooShort(32)));
    }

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

    /// The API verifies `signature` (EIP-191 personal_sign) and
    /// `substrate_signature` (sr25519 over the challenge message's raw bytes by
    /// the login address's key, matching py-substrate-interface `Keypair.verify`).
    /// sr25519 signatures are randomized, so this asserts verification on the
    /// Substrate side and pins the deterministic RFC 6979 EVM signature.
    #[test]
    fn sign_validated_challenge_produces_both_verifiable_signatures() {
        use super::sign_validated_challenge;
        use subxt_signer::sr25519::{Signature, verify};

        let (pair, _substrate, eth_signer, _eth) =
            derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");
        let message = format!("Please sign this message to verify your ownership: {CH}");
        let message = message.as_str();

        let signed = sign_validated_challenge(&pair, &eth_signer, message, CH).expect("valid challenge signs");
        // Deterministic RFC 6979 signature by Foundry account 0 over the live
        // message shape (the signer itself is pinned in evm_signer.rs).
        assert_eq!(
            signed.evm_signature,
            "0x50aaf171818b65cba84005c5311b651730a3ff7fc59a52bc598ccdd3ed225e416adaa1e546da698b7eec5a56f62c5a0aef37f4f549679a0c42af2cb2143240a01c"
        );
        let hex_sig = signed.substrate_signature.strip_prefix("0x").expect("0x-prefixed");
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
        assert_eq!(validate_challenge_message(&live, &"fccb3705".repeat(8)), Ok(()));
    }

    /// The signature is tied to the challenge issued for this sign-in: the
    /// message must end with the response's `challenge`, which must itself be
    /// 64 hex characters.
    #[test]
    fn validate_challenge_message_requires_the_message_to_end_with_the_issued_challenge() {
        use super::{ChallengeRefusal, SignChallengeError, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");
        let prefix = "Please sign this message to verify your ownership: ";

        // Matching challenge, either hex case as issued.
        assert_eq!(validate_challenge_message(&format!("{prefix}{CH}"), CH), Ok(()));
        let upper = CH.to_ascii_uppercase();
        assert_eq!(validate_challenge_message(&format!("{prefix}{upper}"), &upper), Ok(()));

        // A different 64-hex value at the end.
        let other = "0123456789abcdef".repeat(4);
        assert_eq!(
            validate_challenge_message(&format!("{prefix}{other}"), CH),
            Err(ChallengeRefusal::NotBoundToChallenge)
        );
        assert_eq!(
            sign_validated_challenge(&pair, &eth_signer, &format!("{prefix}{other}"), CH),
            Err(SignChallengeError::Refused(ChallengeRefusal::NotBoundToChallenge))
        );

        // The challenge in the middle, or followed by anything (even whitespace).
        for msg in [
            format!("{prefix}{CH} and also {other}"),
            format!("Nonce: {CH}\nPlease sign this message to verify your ownership"),
            format!("{prefix}{CH}\n"),
            format!("{prefix}{CH} "),
        ] {
            assert_eq!(
                validate_challenge_message(&msg, CH),
                Err(ChallengeRefusal::NotBoundToChallenge),
                "{msg:?}"
            );
        }

        // A challenge that is not 64 hex characters is refused even when the
        // message ends with it.
        for bad in [
            String::new(),
            "c0ffee".to_string(),
            CH[..63].to_string(),
            format!("{CH}0"),
            format!("{}g", &CH[..63]),
            format!("{}\u{e9}", &CH[..62]),
            format!("0x{}", &CH[..62]),
        ] {
            let bad = bad.as_str();
            assert_eq!(
                validate_challenge_message(&format!("{prefix}{bad}"), bad),
                Err(ChallengeRefusal::MalformedChallenge(bad.len())),
                "{bad:?}"
            );
            assert_eq!(
                sign_validated_challenge(&pair, &eth_signer, &format!("{prefix}{bad}"), bad),
                Err(SignChallengeError::Refused(ChallengeRefusal::MalformedChallenge(bad.len()))),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn validate_challenge_message_bounds_length() {
        use super::{ChallengeRefusal, MAX_CHALLENGE_MESSAGE_BYTES, SignChallengeError, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        // 33 bytes clears the length floor (it is refused only for not ending
        // with the challenge); 32 does not.
        assert_eq!(
            validate_challenge_message(&"a".repeat(33), CH),
            Err(ChallengeRefusal::NotBoundToChallenge)
        );
        assert_eq!(validate_challenge_message(&"a".repeat(32), CH), Err(ChallengeRefusal::TooShort(32)));
        assert_eq!(validate_challenge_message("", CH), Err(ChallengeRefusal::TooShort(0)));
        // The 32-byte refusal also holds when signing through the chokepoint.
        assert_eq!(
            sign_validated_challenge(&pair, &eth_signer, &"a".repeat(32), CH),
            Err(SignChallengeError::Refused(ChallengeRefusal::TooShort(32)))
        );

        // A multi-line Hippius SIWE-style message well past 512 bytes still
        // signs: the ceiling is headroom, not a format guess.
        let siwe = format!(
            "api.hippius.com wants you to sign in with your account:\n5GmS1wtCfR4tK5SSgnZbVT4kYw5W8NmxmijcsxCQE6oLW6A8\n\n{}\n\nURI: https://api.hippius.com\nVersion: 1\nIssued At: 2026-12-07T10:00:00Z\nNonce: {CH}",
            "I accept the Hippius Terms of Service. ".repeat(20),
        );
        assert!(siwe.len() > 512 && siwe.len() <= MAX_CHALLENGE_MESSAGE_BYTES, "{}", siwe.len());
        assert_eq!(validate_challenge_message(&siwe, CH), Ok(()));

        let max = format!("{}{CH}", "a".repeat(MAX_CHALLENGE_MESSAGE_BYTES - CH.len()));
        assert_eq!(validate_challenge_message(&max, CH), Ok(()));
        assert_eq!(
            validate_challenge_message(&"a".repeat(MAX_CHALLENGE_MESSAGE_BYTES + 1), CH),
            Err(ChallengeRefusal::TooLong(MAX_CHALLENGE_MESSAGE_BYTES + 1))
        );
        assert_eq!(validate_challenge_message(&" ".repeat(40), CH), Err(ChallengeRefusal::Blank));
    }

    #[test]
    fn validate_challenge_message_refuses_control_characters_but_not_line_endings() {
        use super::{ChallengeRefusal, SignChallengeError, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        assert_eq!(
            validate_challenge_message(&format!("Hippius login\nAddress: 5GrwvaEF\nNonce: {CH}"), CH),
            Ok(())
        );
        assert_eq!(
            validate_challenge_message(&format!("Hippius login\r\nAddress: 5GrwvaEF\r\nNonce: {CH}"), CH),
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
                validate_challenge_message(&msg, CH),
                Err(ChallengeRefusal::ControlCharacter(code)),
                "U+{code:04X}"
            );
        }
        assert_eq!(
            sign_validated_challenge(&pair, &eth_signer, "Please sign this message\0with control bytes 1234", CH),
            Err(SignChallengeError::Refused(ChallengeRefusal::ControlCharacter(0)))
        );
    }

    /// Typographic punctuation is ordinary text: refusing it would fail every
    /// sign-in the day the server message gains a curly apostrophe or a dash.
    #[test]
    fn validate_challenge_message_accepts_typographic_punctuation() {
        use super::{ChallengeRefusal, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        let msg = format!("Please sign this message \u{2014} it\u{2019}s how we verify your ownership: {CH}");
        assert_eq!(validate_challenge_message(&msg, CH), Ok(()));
        let signed = sign_validated_challenge(&pair, &eth_signer, &msg, CH).expect("typographic message signs");
        // The signature is over the message's exact UTF-8 bytes.
        let sig_bytes: [u8; 64] = hex::decode(signed.substrate_signature.trim_start_matches("0x"))
            .expect("hex")
            .try_into()
            .expect("64 bytes");
        assert!(subxt_signer::sr25519::verify(
            &subxt_signer::sr25519::Signature(sig_bytes),
            msg.as_bytes(),
            &pair.public_key()
        ));

        // Other languages pass too.
        assert_eq!(
            validate_challenge_message(&format!("Bitte signieren Sie diese Nachricht f\u{fc}r Hippius: {CH}"), CH),
            Ok(())
        );

        // Length is counted in UTF-8 bytes: eleven 3-byte em dashes are 33
        // bytes, so they clear the length floor and fail only the binding.
        assert_eq!(
            validate_challenge_message(&"\u{2014}".repeat(11), CH),
            Err(ChallengeRefusal::NotBoundToChallenge)
        );
        assert_eq!(
            validate_challenge_message(&"\u{2014}".repeat(10), CH),
            Err(ChallengeRefusal::TooShort(30))
        );
    }

    #[test]
    fn validate_challenge_message_refuses_invisible_format_characters() {
        use super::{ChallengeRefusal, SignChallengeError, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        let refused = [
            0x00AD,  // soft hyphen
            0x0600,  // Arabic number sign
            0x061C,  // Arabic letter mark
            0x180E,  // Mongolian vowel separator
            0x200B,  // ZWSP
            0x200C,  // ZWNJ
            0x200D,  // ZWJ
            0x200E,  // LRM
            0x200F,  // RLM
            0x202A,  // LRE
            0x202B,  // RLE
            0x202C,  // PDF
            0x202D,  // LRO
            0x202E,  // RLO
            0x2060,  // word joiner
            0x2062,  // invisible times
            0x2066,  // LRI
            0x2067,  // RLI
            0x2068,  // FSI
            0x2069,  // PDI
            0x206F,  // nominal digit shapes
            0xFEFF,  // BOM / ZWNBSP
            0xFFF9,  // interlinear annotation anchor
            0x1BCA0, // shorthand format letter overlap
            0xE0001, // language tag
            0xE0041, // tag Latin capital letter A
        ];
        for code in refused {
            let c = char::from_u32(code).expect("valid scalar");
            let msg = format!("Please sign this message to verify{c}your ownership: 1234");
            assert_eq!(
                validate_challenge_message(&msg, CH),
                Err(ChallengeRefusal::FormatCharacter(code)),
                "U+{code:04X}"
            );
        }
        // A leading BOM is refused through the signing chokepoint too.
        assert_eq!(
            sign_validated_challenge(&pair, &eth_signer, "\u{FEFF}Please sign this message to verify your ownership: 1234", CH),
            Err(SignChallengeError::Refused(ChallengeRefusal::FormatCharacter(0xFEFF)))
        );

        // Visible non-ASCII next to a refused character does not mask it.
        assert_eq!(
            validate_challenge_message("Please sign \u{2014} it\u{2019}s yours\u{202E}: 0123456789abcdef", CH),
            Err(ChallengeRefusal::FormatCharacter(0x202E))
        );
    }

    #[test]
    fn validate_challenge_message_refuses_cross_protocol_markers() {
        use super::{ChallengeRefusal, SignChallengeError, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        // Recovery-binding domain prefix (the format `recovery_binding.rs` signs).
        for msg in [
            "hippius-recovery-binding:0123456789abcdef0123456789abcdef",
            "HIPPIUS-RECOVERY-BINDING:0123456789abcdef0123456789abcdef",
            "   hippius-recovery-binding:0123456789abcdef0123456789abcdef",
            "Hippius login\nhippius-recovery-binding:0123456789abcdef",
        ] {
            assert_eq!(
                validate_challenge_message(msg, CH),
                Err(ChallengeRefusal::DisallowedProtocolPrefix("hippius-recovery-binding:")),
                "{msg:?}"
            );
            assert_eq!(
                sign_validated_challenge(&pair, &eth_signer, msg, CH),
                Err(SignChallengeError::Refused(ChallengeRefusal::DisallowedProtocolPrefix(
                    "hippius-recovery-binding:"
                ))),
                "{msg:?}"
            );
        }

        // Polkadot.js / SubWallet signRaw / SIWS <Bytes>...</Bytes> envelope.
        for msg in [
            "<Bytes>Transfer 1000 TAO to 5GrwvaEF</Bytes>",
            "<bytes>0xdeadbeef0123456789abcdef0123456789abcdef</bytes>",
            "  <BYTES>Sign in with Substrate payload of enough length</BYTES>  ",
            "<Bytes>Unclosed signRaw payload of sufficient length",
            "Unopened signRaw payload of sufficient length</Bytes>",
        ] {
            assert_eq!(
                validate_challenge_message(msg, CH),
                Err(ChallengeRefusal::DisallowedProtocolPrefix("<Bytes>")),
                "{msg:?}"
            );
            assert_eq!(
                sign_validated_challenge(&pair, &eth_signer, msg, CH),
                Err(SignChallengeError::Refused(ChallengeRefusal::DisallowedProtocolPrefix("<Bytes>"))),
                "{msg:?}"
            );
        }
    }

    #[test]
    fn validate_challenge_message_gates_siwe_domains_to_hippius() {
        use super::{ChallengeRefusal, SignChallengeError, sign_validated_challenge, validate_challenge_message};

        let (pair, _, eth_signer, _) = derive_keys("test test test test test test test test test test test junk").expect("valid mnemonic derives");

        // Legitimate Hippius SIWE headers pass.
        for domain in [
            "hippius.com",
            "api.hippius.com",
            "console.hippius.com",
            "sub.api.hippius.com",
            "hippius.network",
            "api.hippius.network",
            "API.HIPPIUS.COM",
        ] {
            let msg = format!("{domain} wants you to sign in with your Ethereum account:\n0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266\n\nNonce: {CH}");
            assert_eq!(validate_challenge_message(&msg, CH), Ok(()), "domain {domain} should be accepted");
        }

        // Third-party and lookalike SIWE headers are refused.
        for bad_header in [
            "uniswap.org wants you to sign in with your Ethereum account:",
            "UNISWAP.ORG WANTS YOU TO SIGN IN WITH YOUR ETHEREUM ACCOUNT:",
            "my-hippius.com wants you to sign in with your Ethereum account:",
            "hippius.com.example.org wants you to sign in with your Ethereum account:",
            ".hippius.com wants you to sign in with your Ethereum account:",
            "a..hippius.com wants you to sign in with your Ethereum account:",
            "-bad.hippius.com wants you to sign in with your Ethereum account:",
            "example.com@api.hippius.com wants you to sign in with your Ethereum account:",
            "example.com/api.hippius.com wants you to sign in with your Ethereum account:",
            "example.com api.hippius.com wants you to sign in with your Ethereum account:",
            "localhost wants you to sign in with your Ethereum account:",
            // Cyrillic U+0456: visible non-ASCII is fine in the text, never in the domain.
            "h\u{456}ppius.com wants you to sign in with your Ethereum account:",
            "wants you to sign in with your Ethereum account:",
            "Header\nuniswap.org wants you to sign in with your Ethereum account:",
        ] {
            let msg = format!("{bad_header}\n0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266\n\nNonce: {CH}");
            assert_eq!(
                validate_challenge_message(&msg, CH),
                Err(ChallengeRefusal::ForeignSignInDomain),
                "header {bad_header:?} must be refused"
            );
            assert_eq!(
                sign_validated_challenge(&pair, &eth_signer, &msg, CH),
                Err(SignChallengeError::Refused(ChallengeRefusal::ForeignSignInDomain)),
                "signing chokepoint must refuse {bad_header:?}"
            );
        }
    }

    #[test]
    fn a_refused_challenge_is_its_own_kind_with_plain_copy() {
        use super::{CHALLENGE_REFUSED_USER_MESSAGE, ChallengeRefusal};
        use crate::error::AppError;

        let err = AppError::from(ChallengeRefusal::ControlCharacter(0));
        assert!(matches!(err, AppError::ChallengeRefused), "got {err:?}");
        // Display is the copy itself: `?`-propagating callers and
        // `e.to_string()` show it without an error-kind prefix.
        assert_eq!(err.to_string(), CHALLENGE_REFUSED_USER_MESSAGE);
        let wire = serde_json::to_value(&err).expect("serialize");
        assert_eq!(wire["kind"], "ChallengeRefused");
        assert_eq!(wire["message"], CHALLENGE_REFUSED_USER_MESSAGE);
    }

    #[test]
    fn a_failed_challenge_signature_shows_plain_copy_not_the_signer_error() {
        use super::{SIGNING_FAILED_USER_MESSAGE, signing_failed_error};

        let err = signing_failed_error("k256: signature error");
        assert_eq!(err.to_string(), SIGNING_FAILED_USER_MESSAGE);
        let wire = serde_json::to_value(&err).expect("serialize");
        assert_eq!(wire["message"], SIGNING_FAILED_USER_MESSAGE);
    }

    #[test]
    fn verify_failure_message_explains_a_missing_substrate_proof() {
        use super::verify_failure_message;
        use reqwest::StatusCode;

        let required = r#"{"error": "Invalid signature", "code": "substrate_signature_required"}"#;
        assert!(verify_failure_message(StatusCode::UNAUTHORIZED, required).contains("drive.hippius.com"));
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
