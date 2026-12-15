//! OAuth flow commands and state binding.
//!
//! Handles OAuth URL construction, token exchange, and session
//! persistence. The frontend never stores OAuth state in
//! localStorage/sessionStorage.
//!
//! # Binding a callback to the sign-in this app started
//!
//! Every call to [`start_oauth_flow`] mints a random `state` value
//! (RFC 6749 §10.12) and a PKCE `code_verifier` (RFC 7636), stores both in
//! [`OAuthState::pkce_states`] keyed by the state, and puts the state in the
//! callback URL. The Drive web app's callback page hands that `state` back to
//! the app in the `hippiusapp:///auth/callback` deep link, and refuses to open
//! the app for a desktop callback without one.
//!
//! [`complete_oauth_flow`] accepts a callback only when its `state` equals a
//! pending, unexpired flow (compared in constant time), and consumes that flow
//! so the same link cannot complete twice. A callback with no `state`, or one
//! this app never issued, is refused with [`SIGN_IN_MISMATCH`]. There is no
//! state-less path: `hippiusapp://` is registered OS-wide, so any program can
//! deliver a callback, and only the `state` tells this app's sign-in apart
//! from one it did not start.
//!
//! A callback that carries a bearer `token` instead of a one-time `code` is
//! refused outright: the account it names would never be checked with the
//! server.
//!
//! The authorize URL carries the S256 `code_challenge`, and the exchange
//! sends the flow's verifier, so the API can bind its one-time code to this
//! app once it stores and checks them (see [`exchange_code`] for what it does
//! until then).
//!
//! The server's `/accounts/<provider>/login/` endpoint also sets its
//! own Django `state` cookie for the upstream Google/GitHub/Apple leg; ours
//! binds the desktop leg and does NOT replace it.
//!
//! # Confirming an account switch
//!
//! When a completed sign-in names a different account from the one this
//! computer is signed in to (or was, without signing out), nothing is
//! committed yet: the exchanged session is held in
//! [`OAuthState::pending_confirm`] and the user is asked "Sign in as …?"
//! ([`confirm_oauth_sign_in`] / [`cancel_oauth_sign_in`]).

use std::collections::HashMap;
use tauri::Emitter;
use zeroize::Zeroizing;

/// Maximum age of a pending OAuth flow, in wall-clock milliseconds. Any
/// `PkceState` older than this is considered expired and discarded on
/// the next lookup.
///
/// Ten minutes covers a real Google, Apple or GitHub sign-in with room to
/// spare: the account picker, a password, a 2FA prompt and a consent screen
/// together take a couple of minutes, and the API's own one-time code lives
/// about two (`/api/auth/exchange/` docs), so a flow cannot usefully outlive
/// the browser leg by much. It is twice the five minutes that did run out
/// for slow first-time sign-ups, which is why it is not shorter, and every
/// minute a flow stays open is a minute its `state` is worth holding, which
/// is why it is not longer. A flow that does expire tells the user to try
/// again; starting over mints a fresh one.
///
/// Wall-clock (not `Instant`) on purpose: entries are mirrored to the
/// `oauth_pending_states` table so a restart mid-flow doesn't strand the
/// callback (audit M-2), and a wall clock also makes time spent asleep
/// count against the TTL — macOS `Instant` does not tick during sleep
/// (audit L-1).
const PKCE_STATE_TTL_MS: i64 = 10 * 60 * 1000;

/// How long an exchanged sign-in waits for the user to answer "Sign in as
/// …?" before it is dropped and has to be started again.
const PENDING_CONFIRM_TTL_MS: i64 = 5 * 60 * 1000;

/// What the user reads when a callback is not one this app is waiting for:
/// no `state`, a `state` it never issued, one already used or expired, a
/// bearer token instead of a code, or a confirmation that is no longer
/// pending. One sentence for all of them, because the fix is the same.
pub const SIGN_IN_MISMATCH: &str = "Sign-in didn't match. Please try again.";

/// In-flight OAuth flow states, keyed by the random `state` value.
///
/// Keying by state (not by provider) lets multiple overlapping flows
/// coexist — e.g. the user clicks "Sign in with Google" twice in a
/// row, or the first attempt is abandoned and a second is started.
/// Each flow's callback can still be matched to the correct entry
/// because the random token is unique per `start_oauth_flow` call.
pub struct OAuthState {
    /// Async mutex ON PURPOSE: the consume path holds this guard across
    /// the `oauth_pending_states` mirror I/O so memory and mirror can
    /// never be observed out of step — a load outside the lock (or a
    /// delete after it) lets a concurrent duplicate callback resurrect
    /// an already-consumed state and replay it (PR #105 review).
    pub pkce_states: tokio::sync::Mutex<HashMap<String, PkceState>>,
    /// A sign-in that would replace the account on this computer, already
    /// exchanged with the server but not yet persisted, waiting for the user
    /// to confirm it. One slot: a newer one replaces it. Never held across
    /// an `.await`.
    pending_confirm: std::sync::Mutex<Option<PendingSignIn>>,
}

impl Default for OAuthState {
    fn default() -> Self {
        Self::new()
    }
}

impl OAuthState {
    pub fn new() -> Self {
        Self {
            pkce_states: tokio::sync::Mutex::new(HashMap::new()),
            pending_confirm: std::sync::Mutex::new(None),
        }
    }
}

use crate::error::AppError;
use serde::{Deserialize, Serialize};
use tracing::{debug, error, info, warn};

/// Transient state for an in-flight OAuth authorization.
///
/// Stored in `OAuthState::pkce_states` under the random `state` value
/// minted by `start_oauth_flow` and embedded in the OAuth callback URL.
/// `created_at_ms` drives TTL expiry (see [`PKCE_STATE_TTL_MS`]) so a
/// deep link that surfaces long after the user abandoned the login
/// attempt is rejected.
pub struct PkceState {
    /// Upstream OAuth provider (`"google" | "github" | "apple"`), recorded
    /// on the session so the account menu can name it.
    provider: String,
    /// The flow's PKCE verifier. `None` only for a flow persisted by a
    /// build that predates PKCE and completed after an update.
    code_verifier: Option<Zeroizing<String>>,
    /// Wall-clock creation time (ms since epoch) — drives TTL expiry
    /// and is what `oauth_pending_states` persists across restarts.
    created_at_ms: i64,
}

/// Drop any `PkceState` entries older than [`PKCE_STATE_TTL_MS`] and
/// return how many remain. Called before reading the map in
/// `complete_oauth_flow` so an ancient entry can never match.
fn purge_expired(states: &mut HashMap<String, PkceState>, now_ms: i64) -> usize {
    let before = states.len();
    states.retain(|_, s| now_ms.saturating_sub(s.created_at_ms) < PKCE_STATE_TTL_MS);
    let purged = before - states.len();
    if purged > 0 {
        debug!(purged, "Expired OAuth PKCE state entries");
    }
    states.len()
}

/// Byte equality that looks at every byte whatever the first difference,
/// so the time a comparison takes says nothing about how close a guess was.
/// Lengths are not secret here (every `state` has the same shape).
fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let diff = a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y));
    std::hint::black_box(diff) == 0
}

/// Take the pending flow a callback's `state` names, if there is one.
///
/// Expired flows are purged first, so an old `state` never matches. Every
/// pending key is compared in constant time rather than looked up by hash,
/// so the lookup reveals nothing about the stored values. The matched flow
/// is removed (single use); a missing, empty or unknown `state` takes
/// nothing, so a stray callback cannot cancel the sign-in in progress.
/// Returns the matched key with the flow so the caller can drop its mirror
/// row.
fn take_matching_flow(states: &mut HashMap<String, PkceState>, received: Option<&str>, now_ms: i64) -> Option<(String, PkceState)> {
    purge_expired(states, now_ms);
    let received = received.filter(|s| !s.is_empty())?;
    let mut matched = None;
    for key in states.keys() {
        if constant_time_eq(key.as_bytes(), received.as_bytes()) {
            matched = Some(key.clone());
        }
    }
    let key = matched?;
    let flow = states.remove(&key)?;
    Some((key, flow))
}

// ── Restart-safe pending-state persistence (audit M-2) ──────────────
//
// The in-memory map dies with the process, but the OAuth round-trip
// spans an external browser session — an auto-update restart, crash, or
// plain quit between `start_oauth_flow` and the callback left ZERO
// pending flows, so every callback was rejected and the login had to be
// restarted from scratch. These helpers mirror the map into the
// `oauth_pending_states` table (`state` is a single-use random value; the
// verifier is useless without the one-time code). All call sites are
// best-effort: persistence only adds robustness on top of the in-memory
// path, so a DB hiccup must never fail a login that would otherwise work.

async fn persist_pending_state(pool: &sqlx::SqlitePool, state: &str, provider: &str, code_verifier: Option<&str>, created_at_ms: i64) {
    if let Err(e) = sqlx::query("INSERT OR REPLACE INTO oauth_pending_states (state, provider, created_at_ms, code_verifier) VALUES (?, ?, ?, ?)")
        .bind(state)
        .bind(provider)
        .bind(created_at_ms)
        .bind(code_verifier)
        .execute(pool)
        .await
    {
        warn!(error = %e, "Failed to persist pending OAuth state — login still works unless the app restarts mid-flow");
    }
    // Opportunistic prune so abandoned rows don't accumulate.
    if let Err(e) = sqlx::query("DELETE FROM oauth_pending_states WHERE created_at_ms < ?")
        .bind(created_at_ms - PKCE_STATE_TTL_MS)
        .execute(pool)
        .await
    {
        debug!(error = %e, "Failed to prune expired pending OAuth states");
    }
}

/// A pending flow as persisted: `(state, provider, created_at_ms, code_verifier)`.
type PersistedFlow = (String, String, i64, Option<String>);

/// Load the non-expired persisted flows, used to rebuild the in-memory
/// map after an app restart wiped it mid-flow.
async fn load_pending_states(pool: &sqlx::SqlitePool, now_ms: i64) -> Vec<PersistedFlow> {
    match sqlx::query_as::<_, PersistedFlow>(
        "SELECT state, provider, created_at_ms, code_verifier FROM oauth_pending_states WHERE created_at_ms >= ?",
    )
    .bind(now_ms - PKCE_STATE_TTL_MS)
    .fetch_all(pool)
    .await
    {
        Ok(rows) => rows,
        Err(e) => {
            warn!(error = %e, "Failed to load persisted pending OAuth states");
            Vec::new()
        }
    }
}

/// Remove one consumed flow from the mirror.
async fn delete_pending_state(pool: &sqlx::SqlitePool, state: &str) {
    if let Err(e) = sqlx::query("DELETE FROM oauth_pending_states WHERE state = ?")
        .bind(state)
        .execute(pool)
        .await
    {
        debug!(error = %e, "Failed to delete consumed pending OAuth state");
    }
}

const API_BASE_URL: &str = "https://api.hippius.com";

/// The web page the API sends the browser back to after the provider: the
/// Drive web app's `/auth/callback`, which sees `source=desktop` and hands
/// the code and `state` to the app as a `hippiusapp:///auth/callback` deep
/// link.
///
/// The channel's Drive and nothing else: no runtime override, because this
/// page receives the sign-in code, so where it lives is never configuration.
fn callback_url(channel: crate::release_channel::ReleaseChannel) -> String {
    format!("{}/auth/callback", channel.drive_origin())
}

/// Channel- and scheme-gated like every `HIPPIUS_API_BASE_URL` read — see
/// [`crate::api::endpoint`].
fn api_base_url() -> String {
    crate::api::endpoint::base_url_from_env("HIPPIUS_API_BASE_URL", API_BASE_URL)
}

/// The URL the browser opens to sign in.
///
/// `state` rides inside `callback_url`, which `/get-token/` passes through
/// untouched to the Drive callback page, which forwards it to the app.
/// The PKCE `code_challenge` (S256) goes on `/get-token/` itself, the step
/// that mints the one-time code, because that is where the API would record
/// it against the code. Today's API ignores both extra parameters.
fn authorize_url(api_base: &str, auth_path: &str, callback_page: &str, state: &str, code_challenge: &str) -> String {
    use crate::api::client::urlencoding;
    let callback = format!("{callback_page}?source=desktop&state={}", urlencoding(state));
    let next = format!(
        "/get-token/?callback_url={}&code_challenge={}&code_challenge_method=S256",
        urlencoding(&callback),
        urlencoding(code_challenge)
    );
    format!("{api_base}{auth_path}?next={}", urlencoding(&next))
}

/// The authorization URL and provider name returned to the frontend
/// so it can open the browser to the correct OAuth endpoint.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthUrlResult {
    pub url: String,
    pub provider: String,
}

/// Parameters received from the OAuth callback deep-link.
///
/// `code` is the one-time authorization code; error fields are populated
/// when the provider rejects the request. `state` must match a flow
/// [`start_oauth_flow`] started (see the module docs). `token` exists only
/// so a callback carrying one can be refused by name; identity fields
/// (username, email, address) in a callback URL are never read, because the
/// account comes from the server's exchange response alone.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthCallbackParams {
    pub token: Option<String>,
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
    pub error_description: Option<String>,
}

/// Authenticated session data returned to the frontend after a
/// successful OAuth flow, also persisted in the local SQLite DB.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OAuthSessionResult {
    pub token: String,
    pub user_id: i64,
    pub username: String,
    /// Empty when the account has no email to show: none on file, or a
    /// system placeholder (see `crate::utils::display_email`).
    pub email: String,
    pub substrate_address: String,
    pub provider: String,
    pub expires_at: String,
}

/// What [`complete_oauth_flow`] did with a callback.
#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum OAuthCompletion {
    /// Signed in and persisted.
    SignedIn { session: OAuthSessionResult },
    /// The callback is for a different account from the one on this
    /// computer. Nothing is persisted until the user answers "Sign in as
    /// `account`?" through [`confirm_oauth_sign_in`] with `confirm_id`.
    ConfirmAccount { confirm_id: String, account: String },
}

#[derive(Deserialize)]
struct ExchangeResponse {
    token: String,
    user: ExchangeUser,
}

#[derive(Deserialize)]
struct ExchangeUser {
    id: i64,
    username: String,
    email: String,
    substrate_address: Option<String>,
}

/// An account the server vouched for, not yet persisted.
pub(crate) struct SignedInAccount {
    token: String,
    user_id: i64,
    username: String,
    email: String,
    substrate_address: String,
    provider: String,
}

#[cfg(test)]
impl SignedInAccount {
    /// An OAuth account as the server vouches for it after the code exchange.
    pub(crate) fn for_test(substrate_address: &str, token: &str) -> Self {
        Self {
            token: token.into(),
            user_id: 7,
            username: "journey".into(),
            email: "journey@example.com".into(),
            substrate_address: substrate_address.into(),
            provider: "google".into(),
        }
    }
}

/// A [`SignedInAccount`] waiting for the user's "Sign in".
struct PendingSignIn {
    confirm_id: String,
    created_at_ms: i64,
    account: SignedInAccount,
}

/// Build the OAuth authorization URL for the given provider and return it.
/// The frontend opens this URL in the external browser.
///
/// Mints a random `state` and PKCE verifier, stashes a [`PkceState`] keyed
/// by the state in [`OAuthState::pkce_states`] (mirrored to the DB), and
/// returns the URL from [`authorize_url`].
#[tauri::command]
pub async fn start_oauth_flow(state: tauri::State<'_, crate::app_state::AppState>, provider: String) -> Result<OAuthUrlResult, AppError> {
    info!(provider = %provider, "OAuth flow started");
    let base = api_base_url();

    let auth_path = match provider.as_str() {
        "google" => "/accounts/google/login/",
        "github" => "/accounts/github/login/",
        "apple" => "/accounts/apple/login/",
        _ => return Err(AppError::Validation(format!("Unsupported OAuth provider: {provider}"))),
    };

    // UUID v4: 122 random bits from the OS generator, far past guessing
    // within the TTL.
    let oauth_state = uuid::Uuid::new_v4().to_string();
    let code_verifier = crate::chat::sign_in::new_code_verifier();
    let code_challenge = crate::chat::sign_in::code_challenge(&code_verifier);
    let created_at_ms = chrono::Utc::now().timestamp_millis();
    {
        let mut states = state.oauth.pkce_states.lock().await;
        // Drop any stale entries from a previous abandoned attempt
        // before inserting, so the map stays bounded.
        purge_expired(&mut states, created_at_ms);
        // Mirror to the DB so an app restart mid-flow (auto-update, crash)
        // doesn't strand the browser callback (audit M-2). Best-effort,
        // and inside the critical section so the mirror never diverges
        // from the map while a concurrent completion is looking.
        match state.pool() {
            Ok(pool) => persist_pending_state(pool, &oauth_state, &provider, Some(code_verifier.as_str()), created_at_ms).await,
            Err(e) => warn!(error = %e, "pool unavailable; pending OAuth state not persisted (login breaks only if the app restarts mid-flow)"),
        }
        states.insert(
            oauth_state.clone(),
            PkceState {
                provider: provider.clone(),
                code_verifier: Some(code_verifier),
                created_at_ms,
            },
        );
    }

    let url = authorize_url(
        &base,
        auth_path,
        &callback_url(crate::release_channel::current()),
        &oauth_state,
        &code_challenge,
    );

    Ok(OAuthUrlResult { url, provider })
}

/// Parse an OAuth deep link URL and extract callback parameters.
///
/// Handles malformed URLs (extra `?` chars), JSON `session` parameter,
/// and determines whether the URL is an OAuth callback at all. Keeping the
/// URL parsing in Rust avoids duplicating it in the frontend.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedDeepLink {
    /// Whether this URL is an OAuth callback
    pub is_callback: bool,
    /// The callback path with query string (e.g. "/auth/callback?code=...&state=...")
    pub callback_path: Option<String>,
    /// Opaque dedup key (hex SHA-256 of the raw URL), `Some` only for
    /// callbacks. The FE persists THIS — never the raw URL — to remember
    /// which callback it already routed, so a callback's query string
    /// (code, state) never lands in localStorage (RFC 6750 §2.3, audit S-1).
    pub dedup_key: Option<String>,
}

/// Hex SHA-256 of the raw deep-link URL — see [`ParsedDeepLink::dedup_key`].
fn deep_link_dedup_key(url: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut hasher = Sha256::new();
    hasher.update(url.as_bytes());
    hex::encode(hasher.finalize())
}

/// The loggable part of a deep link: everything before the query/fragment.
///
/// A callback's query string carries its one-time code and `state`, and a
/// hand-made link may carry a bearer token; logging the full URL wrote those
/// to the on-disk log (RFC 6750 §2.3, audit S-1). Support-bundle scrubbing
/// redacts at upload time, but the raw log file lingered. Callers that log
/// an inbound deep link must log only this part.
pub fn deep_link_public_part(url: &str) -> &str {
    url.split(['?', '#']).next().unwrap_or(url)
}

/// The callback parameters forwarded to the callback page. Anything else
/// in the URL (a bearer token, a username, an email, an address) is
/// dropped here: the account a sign-in lands on comes only from the
/// server's answer to the code exchange.
const FORWARDED_CALLBACK_PARAMS: [&str; 4] = ["code", "state", "error", "error_description"];

/// Parse an inbound `hippiusapp://` deep-link URL into a structured
/// `ParsedDeepLink`, extracting OAuth callback parameters.
///
/// Operates on **untrusted external input** — the URL is handed in by the OS
/// deep-link handler — so it is defensive. A malformed URL carrying more than
/// one `?` (a known server quirk) is repaired by treating only the first `?`
/// as the query separator and every later one as `&`. A URL whose path is not
/// `/auth/callback` is not an error: it returns `is_callback: false`. The
/// `state` query parameter is preserved verbatim because
/// `complete_oauth_flow` matches it against the pending flow.
///
/// # Errors
///
/// Returns `AppError::Other` if the (repaired) URL fails to parse as a URL.
#[tauri::command]
pub fn parse_oauth_deep_link(url: String) -> Result<ParsedDeepLink, AppError> {
    // Fix malformed URLs with multiple `?` characters (server workaround)
    let fixed_url = if url.matches('?').count() > 1 {
        let mut first = true;
        url.chars()
            .map(|c| {
                if c == '?' {
                    if first {
                        first = false;
                        '?'
                    } else {
                        '&'
                    }
                } else {
                    c
                }
            })
            .collect::<String>()
    } else {
        url.clone()
    };

    let url_obj = reqwest::Url::parse(&fixed_url).map_err(|e| AppError::Other(format!("Invalid deep link URL: {e}")))?;

    // Check if this is an OAuth callback
    if !url_obj.path().contains("/auth/callback") {
        return Ok(ParsedDeepLink {
            is_callback: false,
            callback_path: None,
            dedup_key: None,
        });
    }

    let params: std::collections::HashMap<String, String> = url_obj.query_pairs().into_owned().collect();

    let mut out = std::collections::HashMap::new();
    for key in FORWARDED_CALLBACK_PARAMS {
        if let Some(val) = params.get(key) {
            out.insert(key.to_string(), val.clone());
        }
    }

    // A JSON `session` parameter is a fallback source for the code only.
    if !out.contains_key("code")
        && let Some(session_str) = params.get("session")
        && let Ok(session_data) = serde_json::from_str::<serde_json::Value>(session_str)
        && let Some(c) = session_data.get("code").and_then(|v| v.as_str())
    {
        out.insert("code".to_string(), c.to_string());
    }

    // Build callback path with proper URL encoding via reqwest::Url
    let mut builder = reqwest::Url::parse("http://localhost/auth/callback").map_err(|e| AppError::Other(format!("URL build error: {e}")))?;
    for (k, v) in &out {
        builder.query_pairs_mut().append_pair(k, v);
    }
    let callback_params = builder.query().unwrap_or("").to_string();

    Ok(ParsedDeepLink {
        is_callback: true,
        callback_path: Some(format!("/auth/callback?{callback_params}")),
        // Keyed on the URL as delivered (pre-fixup) — that's the exact
        // string the OS would redeliver, so it's what dedup must match.
        dedup_key: Some(deep_link_dedup_key(&url)),
    })
}

/// The one-time code a callback carries, or why the callback is refused.
///
/// A provider error is reported as such. A bearer `token` is refused even
/// next to a code: the Drive callback page never sends one, so a callback
/// with a token was made by hand, and the old path that accepted it
/// persisted whatever account the URL named.
fn callback_code(params: &OAuthCallbackParams) -> Result<&str, AppError> {
    if let Some(ref err) = params.error {
        let desc = params.error_description.as_deref().unwrap_or("");
        error!("OAuth error from provider: {err} {desc}");
        let reason = if desc.is_empty() { err.as_str() } else { desc };
        return Err(AppError::Auth(format!("The sign-in provider rejected the request: {reason}")));
    }
    if params.token.is_some() {
        warn!("Rejected OAuth callback: it carried a token instead of a one-time code");
        return Err(AppError::Validation(SIGN_IN_MISMATCH.into()));
    }
    match params.code.as_deref() {
        Some(code) if !code.is_empty() => Ok(code),
        _ => Err(AppError::Validation("Missing authorization code".into())),
    }
}

/// One answer from `/api/auth/exchange/`.
enum ExchangeAnswer {
    Accepted(ExchangeResponse),
    Refused { status: u16, body: String },
}

async fn post_exchange(client: &reqwest::Client, api_base: &str, code: &str, code_verifier: &str) -> Result<ExchangeAnswer, AppError> {
    let resp = client
        .post(format!("{api_base}/api/auth/exchange/"))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .json(&serde_json::json!({
            "code": code,
            "code_verifier": code_verifier,
        }))
        .send()
        .await?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Ok(ExchangeAnswer::Refused { status, body });
    }
    Ok(ExchangeAnswer::Accepted(resp.json().await?))
}

/// Exchange the one-time `code` for a session, sending the flow's PKCE
/// verifier.
///
/// Every client used to send the provider name in `code_verifier`, and the
/// API documents the field without saying what it does with it. So if the
/// API refuses the code with the real verifier (HTTP 400), the exchange is
/// tried once more with the provider name, and a success that way is logged,
/// which is how we learn the API still reads the old value. Neither request
/// weakens anything: once the API checks the verifier against the challenge
/// sent at `/get-token/`, the provider name cannot match it either. Delete
/// the retry when the API verifies PKCE. A flow persisted by a build that
/// predates PKCE has no verifier and sends the provider name, as it would
/// have.
async fn exchange_code(client: &reqwest::Client, api_base: &str, code: &str, flow: &PkceState) -> Result<ExchangeResponse, AppError> {
    let refused = |status: u16, body: String| AppError::Api { status, body };
    let Some(verifier) = flow.code_verifier.as_deref() else {
        return match post_exchange(client, api_base, code, &flow.provider).await? {
            ExchangeAnswer::Accepted(data) => Ok(data),
            ExchangeAnswer::Refused { status, body } => Err(refused(status, body)),
        };
    };
    match post_exchange(client, api_base, code, verifier).await? {
        ExchangeAnswer::Accepted(data) => Ok(data),
        ExchangeAnswer::Refused { status: 400, .. } => match post_exchange(client, api_base, code, &flow.provider).await? {
            ExchangeAnswer::Accepted(data) => {
                warn!("Sign-in exchange accepted the code only with the provider name in code_verifier, not the PKCE verifier");
                Ok(data)
            }
            ExchangeAnswer::Refused { status, body } => Err(refused(status, body)),
        },
        ExchangeAnswer::Refused { status, body } => Err(refused(status, body)),
    }
}

/// Whether committing a sign-in to `next` would replace `previous`, the
/// account this computer is (or was last, without signing out) signed in to.
/// `Err` means the previous account could not be read; that asks too, since
/// it cannot be ruled out.
fn switches_account(previous: &Result<Option<String>, AppError>, next: &str) -> bool {
    match previous {
        Ok(Some(previous)) => previous != next,
        Ok(None) => false,
        Err(_) => true,
    }
}

/// The account on this computer before this sign-in: the active one, else
/// the one a launch would restore.
async fn previous_account(state: &crate::app_state::AppState) -> Result<Option<String>, AppError> {
    if let Ok(active) = state.current_account_id() {
        return Ok(Some(active));
    }
    crate::auth::auth_session_repo::latest_account(state.pool()?).await
}

/// How the confirmation names an account: its email, else its username,
/// else the start and end of its address.
fn account_label(email: &str, username: &str, address: &str) -> String {
    if let Some(email) = crate::utils::display_email::display_email(Some(email)) {
        return email;
    }
    let username = username.trim();
    if !username.is_empty() {
        return username.to_string();
    }
    let chars: Vec<char> = address.chars().collect();
    if chars.len() <= 12 {
        return address.to_string();
    }
    let head: String = chars[..6].iter().collect();
    let tail: String = chars[chars.len() - 6..].iter().collect();
    format!("{head}…{tail}")
}

/// Take the pending sign-in `confirm_id` names, if it is still waiting.
///
/// An expired one is dropped. A different id takes nothing and leaves the
/// pending one in place, so only the dialog that was shown can answer it.
fn take_pending(slot: &mut Option<PendingSignIn>, confirm_id: &str, now_ms: i64) -> Option<SignedInAccount> {
    let pending = slot.take()?;
    if now_ms.saturating_sub(pending.created_at_ms) >= PENDING_CONFIRM_TTL_MS {
        return None;
    }
    if !constant_time_eq(pending.confirm_id.as_bytes(), confirm_id.as_bytes()) {
        *slot = Some(pending);
        return None;
    }
    Some(pending.account)
}

/// Complete a sign-in from its callback: match the `state` to a pending
/// flow, exchange the code, then either persist the session or, when it
/// names a different account from the one on this computer, hold it for
/// [`confirm_oauth_sign_in`].
#[tauri::command]
pub async fn complete_oauth_flow(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::app_state::AppState>,
    params: OAuthCallbackParams,
) -> Result<OAuthCompletion, AppError> {
    // Refuse before touching the pending flows, so a callback that is
    // refused anyway leaves the sign-in in progress able to finish.
    let code = callback_code(&params)?;

    // ONE async critical section for load → merge → consume → mirror
    // delete. Splitting these apart (mirror load before the lock, mirror
    // delete after it) let a concurrent duplicate callback re-read the
    // not-yet-deleted mirror row and resurrect an already-consumed state
    // — a replay of the consume-once guarantee (PR #105 review). Holding
    // the tokio mutex across the awaits serializes completions; these
    // are rare, user-paced operations. In-memory entries win the merge
    // on key collision (they are fresher by construction).
    let now_ms = chrono::Utc::now().timestamp_millis();
    let flow = {
        let mut states = state.oauth.pkce_states.lock().await;
        let persisted = match state.pool() {
            Ok(pool) => load_pending_states(pool, now_ms).await,
            Err(e) => {
                warn!(error = %e, "pool unavailable; skipping persisted OAuth state reload");
                Vec::new()
            }
        };
        for (s, provider, created_at_ms, code_verifier) in persisted {
            states.entry(s).or_insert(PkceState {
                provider,
                code_verifier: code_verifier.map(Zeroizing::new),
                created_at_ms,
            });
        }
        let Some((matched_state, flow)) = take_matching_flow(&mut states, params.state.as_deref(), now_ms) else {
            warn!(
                has_state = params.state.as_deref().is_some_and(|s| !s.is_empty()),
                "Rejected OAuth callback: it does not match a pending sign-in"
            );
            return Err(AppError::Validation(SIGN_IN_MISMATCH.into()));
        };
        // Mirror the consume before releasing the lock (see above).
        if let Ok(pool) = state.pool() {
            delete_pending_state(pool, &matched_state).await;
        }
        flow
    };

    let data = exchange_code(&state.api_client, &api_base_url(), code, &flow).await?;

    // The SPECIFIC provider, from the PkceState this callback matched —
    // "google" / "github" / "apple". It used to be flattened to the
    // literal "oauth", which threw away the one fact the account menu
    // needs to show which service the user signed in with.
    //
    // Safe to store: every consumer of this column asks whether it equals
    // "mnemonic" (`check_provider`, and the `auth_type` that decides the
    // idle-logout timer), so any other value keeps reading as an OAuth
    // account. The empty fallback preserves that for a flow with no
    // provider.
    let provider = if flow.provider.is_empty() {
        "oauth".to_string()
    } else {
        flow.provider.clone()
    };

    let account = SignedInAccount {
        token: data.token,
        user_id: data.user.id,
        username: data.user.username,
        email: data.user.email,
        substrate_address: data.user.substrate_address.unwrap_or_default(),
        provider,
    };

    // A callback that yields no substrate address is unusable: nothing
    // below would be persisted and no AuthInfo set, yet the old code still
    // returned Ok — the FE then marked itself authenticated with no
    // account and stored a localStorage session that can never restore
    // (audit M-7, the half-login). The exchange response always carries
    // the address, so an empty one means a malformed answer: fail loudly
    // so the user retries.
    if account.substrate_address.is_empty() {
        error!("OAuth callback yielded no substrate_address; refusing half-login");
        return Err(AppError::Auth("Sign-in did not return an account address. Please try again.".into()));
    }

    if switches_account(&previous_account(&state).await, &account.substrate_address) {
        let confirm_id = uuid::Uuid::new_v4().to_string();
        let label = account_label(&account.email, &account.username, &account.substrate_address);
        *state.oauth.pending_confirm.lock()? = Some(PendingSignIn {
            confirm_id: confirm_id.clone(),
            created_at_ms: chrono::Utc::now().timestamp_millis(),
            account,
        });
        info!("OAuth sign-in names a different account; waiting for the user to confirm");
        return Ok(OAuthCompletion::ConfirmAccount { confirm_id, account: label });
    }

    let session = commit_sign_in(&app, &state, account).await?;
    Ok(OAuthCompletion::SignedIn { session })
}

/// Persist a sign-in the user confirmed ("Sign in as …?" → Sign in).
#[tauri::command]
pub async fn confirm_oauth_sign_in(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::app_state::AppState>,
    confirm_id: String,
) -> Result<OAuthSessionResult, AppError> {
    let now_ms = chrono::Utc::now().timestamp_millis();
    // The guard is dropped at the end of this block, before any `.await`.
    let taken = {
        let mut slot = state.oauth.pending_confirm.lock()?;
        take_pending(&mut slot, &confirm_id, now_ms)
    };
    let Some(account) = taken else {
        warn!("Rejected sign-in confirmation: nothing is waiting under that id");
        return Err(AppError::Validation(SIGN_IN_MISMATCH.into()));
    };
    commit_sign_in(&app, &state, account).await
}

/// Drop a sign-in the user declined ("Sign in as …?" → Cancel). The
/// exchanged token is discarded and nothing is persisted.
#[tauri::command]
pub async fn cancel_oauth_sign_in(state: tauri::State<'_, crate::app_state::AppState>, confirm_id: String) -> Result<(), AppError> {
    let now_ms = chrono::Utc::now().timestamp_millis();
    let mut slot = state.oauth.pending_confirm.lock()?;
    if take_pending(&mut slot, &confirm_id, now_ms).is_some() {
        info!("OAuth sign-in to a different account cancelled by the user");
    }
    Ok(())
}

/// Persist a sign-in the server vouched for and make it the active
/// account. Returns the session for the frontend.
///
/// Generic over the runtime so the sign-in journeys can run it on a mock app.
pub(crate) async fn commit_sign_in<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &tauri::State<'_, crate::app_state::AppState>,
    account: SignedInAccount,
) -> Result<OAuthSessionResult, AppError> {
    let SignedInAccount {
        token,
        user_id,
        username,
        email,
        substrate_address,
        provider: provider_name,
    } = account;

    let expires_at = {
        let now = chrono::Utc::now();
        let expiry = now + chrono::Duration::days(30);
        expiry.to_rfc3339()
    };
    let token_expiry_ms = chrono::Utc::now().timestamp_millis() + 30 * 24 * 60 * 60 * 1000;

    let pool = state.pool()?;

    // Route through the repo so OAuth sessions get the same
    // COALESCE-on-NULL behavior for logout_time_minutes as mnemonic
    // logins, preserving the user's logout-timeout preference across
    // OAuth callbacks.
    crate::auth::auth_session_repo::upsert(
        pool,
        crate::auth::auth_session_repo::UpsertSession {
            substrate_address: &substrate_address,
            token: &token,
            token_expiry_ms,
            user_id: Some(user_id),
            username: &username,
            provider: &provider_name,
            // Kept so the account menu can say who is signed in after a
            // restart; before this it only ever reached the frontend on
            // the callback itself and was lost on the next launch.
            email: (!email.is_empty()).then_some(email.as_str()),
            logout_time_minutes: None, // preserve existing preference
        },
    )
    .await?;

    // Persist the API token via the existing helper so there's one
    // writer for `objectstore_auth_scoped` (shared with the mnemonic
    // login flow).
    crate::auth::tokens::save_api_token(pool, &substrate_address, &token).await?;

    // An explicit sign-in: reconnect this computer's device if another
    // device unlinked it. Best effort; see `devices::registration`.
    if let Err(e) = crate::devices::store::mark_reconnect_pending(pool, &substrate_address).await {
        warn!(error = %e, "Could not note the sign-in for this computer's device");
    }

    // Populate AuthInfo so OAuth users participate in the same
    // get_mnemonic_for_account cache path as mnemonic-login users.
    // OAuth has no eth_address or sr25519_pair — those derive from a
    // BIP-39 mnemonic which is generated later by ensure_sync_mnemonic.
    state.set_active_account(&substrate_address, crate::auth::state::AuthCapabilities::OAuthOnly)?;

    // Ensure the one-time welcome notification exists for this
    // user. OAuth doesn't surface an `is_new` flag, so we rely on
    // the user-scoped dedup inside `ensure_welcome_notification`
    // to make repeat OAuth logins a no-op.
    if let Err(e) = crate::notifications::crud::ensure_welcome_notification(pool, &substrate_address).await {
        warn!(error = %e, "Failed to ensure welcome notification — will retry on next login");
    }

    // Probe recovery state before any sync init can race in.
    //
    // The recovery gate starts `Skipped` by default (so non-OAuth
    // login paths never block). We need to flip it to `Pending`
    // whenever the dialog is required so `ensure_sync_mnemonic`
    // parks until the user has entered their recovery password or
    // completed the signup wizard. The decision is based on the
    // `RecoveryCheck` we get from probing the server for a sealed
    // blob and checking local mnemonic presence.
    //
    // Bounded + best-effort (audit H-1): this probe hits hcfs-server
    // AFTER the session was persisted above, and the old unbounded
    // fatal `?` failed — or hung — the entire login at its last step
    // even though authentication had already succeeded (the user saw
    // "Authentication failed", then found themselves logged in on
    // the next launch). Timeout and error both collapse to `None`,
    // which parks the gate `Pending` — never `Skipped` — because an
    // unknown recovery state must not let `ensure_sync_mnemonic`
    // mint a fresh mnemonic that collides with a server blob. The
    // FE callback page runs its own `checkRecoveryState`, and
    // `restore_session` re-probes on the next launch.
    let recovery_check = crate::auth::session_restore::probe_recovery_state_bounded(crate::recovery::check_recovery_state_inner(state)).await;
    state.set_recovery_state(crate::auth::session_restore::recovery_gate_target(recovery_check.as_ref()));

    // Tell the FE which dialog to show, if any. Emit before
    // `auth_ready` so the recovery dialog is mounted before sync
    // init fires — though the gate also prevents the race.
    if let Some(ref recovery_check) = recovery_check {
        if let Err(e) = app.emit("oauth_recovery_check_needed", recovery_check) {
            warn!(error = %e, "Failed to emit oauth_recovery_check_needed");
        }
    } else {
        warn!("complete_oauth_flow: recovery probe unavailable; gate parked Pending (dialog re-fires on next launch)");
    }

    // Signal the FE that auth is ready so `tryAutoInitSync` can
    // retry its auto-init ladder. Without this, OAuth users with
    // existing sync drives hit the full 10s listener timeout on
    // every login before giving up — the mnemonic-race fix in
    // `useHcfsSync.ts` listens on `hippius_auth_ready`, which the
    // mnemonic-login and session-restore paths already emit.
    state.sync_bridge.emit_auth_ready();

    info!(
        provider = %provider_name,
        address = %substrate_address,
        "OAuth flow completed"
    );

    Ok(OAuthSessionResult {
        token,
        user_id,
        username,
        // Stored as the server sent it, but a system placeholder
        // (`@hippius.local`) is never shown, so the FE gets an empty email.
        email: crate::utils::display_email::display_email(Some(&email)).unwrap_or_default(),
        substrate_address,
        provider: provider_name,
        expires_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Sign-in returns through the Drive web app's callback page: production
    /// Drive on the public lanes, the staging deployment on staging.
    #[test]
    fn the_callback_is_drives_page_for_the_channel() {
        use crate::release_channel::ReleaseChannel;
        assert_eq!(callback_url(ReleaseChannel::Production), "https://drive.hippius.com/auth/callback");
        assert_eq!(callback_url(ReleaseChannel::Beta), "https://drive.hippius.com/auth/callback");
        assert_eq!(callback_url(ReleaseChannel::Staging), "https://drive.hippicode.com/auth/callback");
    }

    /// Fixed wall-clock "now" for the TTL tests — deterministic, no
    /// real clock reads.
    const NOW_MS: i64 = 1_700_000_000_000;

    fn make_state(age_ms: i64) -> PkceState {
        make_state_with("google", age_ms)
    }

    fn make_state_with(provider: &str, age_ms: i64) -> PkceState {
        PkceState {
            provider: provider.to_string(),
            code_verifier: Some(Zeroizing::new(format!("verifier-for-{provider}"))),
            created_at_ms: NOW_MS - age_ms,
        }
    }

    #[test]
    fn purge_expired_removes_stale_entries() {
        let mut states = HashMap::new();
        states.insert("a".to_string(), make_state(1_000));
        states.insert("b".to_string(), make_state(PKCE_STATE_TTL_MS + 1_000));
        states.insert("c".to_string(), make_state(10_000));

        let remaining = purge_expired(&mut states, NOW_MS);
        assert_eq!(remaining, 2, "one entry older than TTL should be dropped");
        assert!(states.contains_key("a"));
        assert!(!states.contains_key("b"));
        assert!(states.contains_key("c"));
    }

    /// The window has to fit a slow real sign-in (account picker, password,
    /// 2FA, consent), which runs past five minutes, and stay well short of
    /// the half hour it used to be. Pins both ends.
    #[test]
    fn the_pending_window_fits_a_slow_sign_in_and_no_more() {
        let mut states = HashMap::new();
        states.insert("slow".to_string(), make_state(9 * 60 * 1000));
        states.insert("abandoned".to_string(), make_state(11 * 60 * 1000));

        purge_expired(&mut states, NOW_MS);

        assert!(states.contains_key("slow"), "a sign-in started nine minutes ago must still complete");
        assert!(!states.contains_key("abandoned"), "a sign-in abandoned eleven minutes ago must be gone");
    }

    #[test]
    fn purge_expired_keeps_everything_fresh() {
        let mut states = HashMap::new();
        states.insert("x".to_string(), make_state(0));
        states.insert("y".to_string(), make_state(30_000));
        let remaining = purge_expired(&mut states, NOW_MS);
        assert_eq!(remaining, 2);
    }

    #[test]
    fn purge_expired_reports_zero_on_empty_map() {
        let mut states: HashMap<String, PkceState> = HashMap::new();
        assert_eq!(purge_expired(&mut states, NOW_MS), 0);
    }

    #[test]
    fn purge_expired_clears_all_when_all_stale() {
        let mut states = HashMap::new();
        let very_old = PKCE_STATE_TTL_MS * 2;
        states.insert("a".to_string(), make_state(very_old));
        states.insert("b".to_string(), make_state(very_old));
        assert_eq!(purge_expired(&mut states, NOW_MS), 0);
        assert!(states.is_empty());
    }

    // ─── Matching a callback to the sign-in it belongs to ──────────
    //
    // `take_matching_flow` is the whole decision `complete_oauth_flow`
    // makes about a callback's `state`; these pin every outcome.

    #[test]
    fn a_matching_state_takes_its_flow() {
        let mut states = HashMap::new();
        states.insert("state-google".to_string(), make_state_with("google", 1_000));
        states.insert("state-github".to_string(), make_state_with("github", 2_000));

        let (key, flow) = take_matching_flow(&mut states, Some("state-github"), NOW_MS).expect("the matching flow is taken");
        assert_eq!(key, "state-github");
        assert_eq!(flow.provider, "github");
        assert!(states.contains_key("state-google"), "the other sign-in must still be able to finish");
    }

    #[test]
    fn a_callback_without_a_state_is_refused_and_takes_nothing() {
        let mut states = HashMap::new();
        states.insert("only".to_string(), make_state(1_000));

        assert!(take_matching_flow(&mut states, None, NOW_MS).is_none());
        assert!(take_matching_flow(&mut states, Some(""), NOW_MS).is_none());
        assert!(
            states.contains_key("only"),
            "a callback with no state must neither complete the pending sign-in nor cancel it"
        );
    }

    #[test]
    fn an_unknown_state_is_refused_and_takes_nothing() {
        let mut states = HashMap::new();
        states.insert("issued".to_string(), make_state(1_000));

        assert!(take_matching_flow(&mut states, Some("never-issued"), NOW_MS).is_none());
        assert!(
            take_matching_flow(&mut states, Some("issue"), NOW_MS).is_none(),
            "a prefix is not a match"
        );
        assert!(
            take_matching_flow(&mut states, Some("issued "), NOW_MS).is_none(),
            "nor is a longer value"
        );
        assert!(states.contains_key("issued"), "the sign-in in progress must still be able to finish");
    }

    #[test]
    fn a_used_state_is_refused_the_second_time() {
        let mut states = HashMap::new();
        states.insert("once".to_string(), make_state(1_000));

        assert!(take_matching_flow(&mut states, Some("once"), NOW_MS).is_some());
        assert!(
            take_matching_flow(&mut states, Some("once"), NOW_MS).is_none(),
            "a replayed link must not complete again"
        );
    }

    #[test]
    fn an_expired_flow_is_refused() {
        let mut states = HashMap::new();
        states.insert("old".to_string(), make_state(PKCE_STATE_TTL_MS + 1_000));

        assert!(take_matching_flow(&mut states, Some("old"), NOW_MS).is_none());
        assert!(states.is_empty(), "the expired flow is purged, not kept for later");
    }

    #[test]
    fn constant_time_eq_is_plain_equality() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
        assert!(constant_time_eq(b"", b""));
    }

    // ─── What a callback may carry ─────────────────────────────────

    fn params(code: Option<&str>, token: Option<&str>) -> OAuthCallbackParams {
        OAuthCallbackParams {
            token: token.map(str::to_string),
            code: code.map(str::to_string),
            state: Some("s".to_string()),
            error: None,
            error_description: None,
        }
    }

    /// A bearer token in the callback (the old direct grant) is refused,
    /// with or without a code next to it, and says the sign-in didn't match.
    #[test]
    fn a_token_callback_is_refused() {
        for p in [params(None, Some("T")), params(Some("C"), Some("T"))] {
            let err = callback_code(&p).expect_err("a token callback must be refused");
            assert_eq!(err.to_string(), SIGN_IN_MISMATCH);
        }
    }

    #[test]
    fn a_code_callback_yields_its_code() {
        assert_eq!(callback_code(&params(Some("C"), None)).expect("code"), "C");
        assert!(callback_code(&params(None, None)).is_err());
        assert!(callback_code(&params(Some(""), None)).is_err());
    }

    #[test]
    fn a_provider_error_is_reported_as_such() {
        let mut p = params(None, None);
        p.error = Some("access_denied".into());
        let err = callback_code(&p).expect_err("provider error");
        assert!(err.to_string().contains("access_denied"), "{err}");
    }

    /// The direct-grant deep link reaches the callback page without any of
    /// the claims it used to carry, so nothing in the URL can name the
    /// account.
    #[test]
    fn a_direct_grant_deep_link_forwards_no_identity() {
        let parsed = parse_oauth_deep_link(
            "hippiusapp:///auth/callback?token=T&user_id=7&username=u&email=e%40x.com&substrate_address=5Abc&state=S".to_string(),
        )
        .expect("parses");
        let path = parsed.callback_path.expect("callback path");
        assert_eq!(path, "/auth/callback?state=S");

        let with_code = parse_oauth_deep_link(
            "hippiusapp:///auth/callback?code=C&state=S&username=u&session=%7B%22username%22%3A%22v%22%2C%22id%22%3A9%7D".to_string(),
        )
        .expect("parses");
        let path = with_code.callback_path.expect("callback path");
        assert!(path.contains("code=C") && path.contains("state=S"), "{path}");
        assert!(!path.contains("username") && !path.contains("user_id"), "{path}");
    }

    /// The `session` JSON fallback still supplies a code when the URL has
    /// none of its own.
    #[test]
    fn the_session_parameter_still_supplies_a_missing_code() {
        let parsed = parse_oauth_deep_link("hippiusapp:///auth/callback?state=S&session=%7B%22code%22%3A%22C2%22%7D".to_string()).expect("parses");
        let path = parsed.callback_path.expect("callback path");
        assert!(path.contains("code=C2"), "{path}");
    }

    // ─── PKCE ──────────────────────────────────────────────────────

    /// The challenge in the URL the browser opens is the S256 of the
    /// verifier the flow keeps, and `state` reaches the callback page.
    #[test]
    fn the_authorize_url_carries_the_s256_challenge_of_the_flows_verifier() {
        use sha2::{Digest, Sha256};

        let verifier = crate::chat::sign_in::new_code_verifier();
        assert!((43..=128).contains(&verifier.len()), "RFC 7636 verifier length");
        let challenge = crate::chat::sign_in::code_challenge(&verifier);
        let url = authorize_url(
            "https://api.example",
            "/accounts/google/login/",
            "https://drive.example/auth/callback",
            "the-state",
            &challenge,
        );

        let url = reqwest::Url::parse(&url).expect("url");
        assert_eq!(url.path(), "/accounts/google/login/");
        let next = url.query_pairs().find(|(k, _)| k == "next").expect("next").1.into_owned();
        let next = reqwest::Url::parse("https://api.example").expect("base").join(&next).expect("next url");
        assert_eq!(next.path(), "/get-token/");
        let q: HashMap<String, String> = next.query_pairs().into_owned().collect();
        assert_eq!(q["code_challenge_method"], "S256");

        let expected = base64::Engine::encode(&base64::engine::general_purpose::URL_SAFE_NO_PAD, Sha256::digest(verifier.as_bytes()));
        assert_eq!(q["code_challenge"], expected, "challenge must be BASE64URL(SHA256(verifier))");

        let callback = reqwest::Url::parse(&q["callback_url"]).expect("callback url");
        assert_eq!(callback.path(), "/auth/callback");
        let cq: HashMap<String, String> = callback.query_pairs().into_owned().collect();
        assert_eq!(cq["source"], "desktop");
        assert_eq!(cq["state"], "the-state");
        assert!(!cq.contains_key("code_challenge"), "the challenge is for the API, not the callback page");
    }

    /// A mock `/api/auth/exchange/` that answers 200 only to the verifier it
    /// was given, records every verifier it saw, and otherwise answers 400.
    async fn mock_exchange(accept: Option<&'static str>) -> (String, std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
        use axum::{Json, Router, http::StatusCode, response::IntoResponse, routing::post};
        let seen = std::sync::Arc::new(std::sync::Mutex::new(Vec::new()));
        let log = seen.clone();
        let router = Router::new().route(
            "/api/auth/exchange/",
            post(move |Json(body): Json<serde_json::Value>| {
                let log = log.clone();
                async move {
                    let verifier = body["code_verifier"].as_str().unwrap_or_default().to_string();
                    log.lock().unwrap().push(verifier.clone());
                    if accept.is_none_or(|a| a == verifier) {
                        let user = serde_json::json!({ "id": 1, "username": "u", "email": "u@x.com", "substrate_address": "5Addr" });
                        (StatusCode::OK, Json(serde_json::json!({ "token": "tok", "user": user }))).into_response()
                    } else {
                        (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": "Invalid or expired code" }))).into_response()
                    }
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            axum::serve(listener, router).await.expect("mock api");
        });
        (format!("http://{addr}"), seen)
    }

    /// The exchange sends the flow's real verifier, and needs nothing more
    /// from an API that accepts it.
    #[tokio::test]
    async fn the_exchange_sends_the_flows_verifier() {
        let (base, seen) = mock_exchange(None).await;
        let flow = make_state_with("google", 0);
        let data = exchange_code(&reqwest::Client::new(), &base, "C", &flow).await.expect("exchanged");
        assert_eq!(data.token, "tok");
        assert_eq!(*seen.lock().unwrap(), vec!["verifier-for-google".to_string()]);
    }

    /// An API that still reads the provider name in `code_verifier` gets it
    /// on a second try, so sign-in keeps working while the API catches up.
    #[tokio::test]
    async fn an_api_that_wants_the_provider_name_still_signs_in() {
        let (base, seen) = mock_exchange(Some("github")).await;
        let flow = make_state_with("github", 0);
        exchange_code(&reqwest::Client::new(), &base, "C", &flow)
            .await
            .expect("exchanged on the retry");
        assert_eq!(*seen.lock().unwrap(), vec!["verifier-for-github".to_string(), "github".to_string()]);
    }

    /// A refusal of both is the API's answer, not swallowed.
    #[tokio::test]
    async fn a_code_the_api_refuses_stays_refused() {
        let (base, _) = mock_exchange(Some("nothing-matches")).await;
        let flow = make_state_with("google", 0);
        let err = exchange_code(&reqwest::Client::new(), &base, "C", &flow).await.err().expect("refused");
        assert!(matches!(err, AppError::Api { status: 400, .. }), "{err}");
    }

    /// A flow an earlier build persisted has no verifier and sends the
    /// provider name, once.
    #[tokio::test]
    async fn a_flow_from_before_pkce_sends_the_provider_name() {
        let (base, seen) = mock_exchange(None).await;
        let flow = PkceState {
            provider: "apple".into(),
            code_verifier: None,
            created_at_ms: NOW_MS,
        };
        exchange_code(&reqwest::Client::new(), &base, "C", &flow).await.expect("exchanged");
        assert_eq!(*seen.lock().unwrap(), vec!["apple".to_string()]);
    }

    // ─── Confirming an account switch ──────────────────────────────

    #[test]
    fn only_a_different_account_asks_first() {
        assert!(!switches_account(&Ok(None), "5New"), "a first sign-in on this computer just signs in");
        assert!(
            !switches_account(&Ok(Some("5Same".into())), "5Same"),
            "signing in again as yourself just signs in"
        );
        assert!(switches_account(&Ok(Some("5Old".into())), "5New"), "a different account asks first");
        assert!(
            switches_account(&Err(AppError::Other("db".into())), "5New"),
            "an unreadable previous account asks, since a switch cannot be ruled out"
        );
    }

    #[test]
    fn the_confirmation_names_the_account_by_email_then_name_then_address() {
        assert_eq!(account_label("ann@example.com", "ann", "5Grw"), "ann@example.com");
        assert_eq!(account_label("", "ann", "5Grw"), "ann");
        assert_eq!(
            account_label("x@hippius.local", "ann", "5Grw"),
            "ann",
            "a placeholder email is never shown"
        );
        assert_eq!(
            account_label("", " ", "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY"),
            "5Grwva…GKutQY"
        );
    }

    fn pending(id: &str, age_ms: i64) -> Option<PendingSignIn> {
        Some(PendingSignIn {
            confirm_id: id.to_string(),
            created_at_ms: NOW_MS - age_ms,
            account: SignedInAccount {
                token: "tok".into(),
                user_id: 1,
                username: "u".into(),
                email: String::new(),
                substrate_address: "5New".into(),
                provider: "google".into(),
            },
        })
    }

    #[test]
    fn a_pending_sign_in_is_taken_once_by_its_own_id() {
        let mut slot = pending("id-1", 1_000);
        assert!(take_pending(&mut slot, "other", NOW_MS).is_none());
        assert!(slot.is_some(), "a wrong id must not drop the pending sign-in");

        let account = take_pending(&mut slot, "id-1", NOW_MS).expect("taken");
        assert_eq!(account.substrate_address, "5New");
        assert!(take_pending(&mut slot, "id-1", NOW_MS).is_none(), "a confirmation is single use");
    }

    #[test]
    fn an_unanswered_sign_in_expires() {
        let mut slot = pending("id-1", PENDING_CONFIRM_TTL_MS + 1);
        assert!(take_pending(&mut slot, "id-1", NOW_MS).is_none());
        assert!(slot.is_none(), "the expired sign-in and its token are dropped");
    }

    // ─── Restart-safe pending-state persistence (audit M-2) ────────

    async fn pending_pool() -> sqlx::SqlitePool {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS oauth_pending_states (
                state TEXT PRIMARY KEY, provider TEXT NOT NULL, created_at_ms INTEGER NOT NULL, code_verifier TEXT)",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    /// The restart scenario: rows persisted by `start_oauth_flow` survive
    /// the process with their verifier; the reload filters expired rows in
    /// the query itself so a stale flow can never re-enter the map.
    #[tokio::test]
    async fn persisted_states_reload_within_ttl() {
        let pool = pending_pool().await;
        persist_pending_state(&pool, "fresh", "google", Some("v-fresh"), NOW_MS - 1_000).await;
        persist_pending_state(&pool, "stale", "github", Some("v-stale"), NOW_MS - PKCE_STATE_TTL_MS - 1_000).await;

        let rows = load_pending_states(&pool, NOW_MS).await;
        assert_eq!(rows.len(), 1, "expired persisted flows must not reload");
        assert_eq!(rows[0].0, "fresh");
        assert_eq!(rows[0].1, "google");
        assert_eq!(rows[0].3.as_deref(), Some("v-fresh"), "the verifier must survive a restart");
    }

    /// The mirror follows the in-memory consume.
    #[tokio::test]
    async fn consumed_states_are_removed() {
        let pool = pending_pool().await;
        persist_pending_state(&pool, "s1", "google", None, NOW_MS).await;
        persist_pending_state(&pool, "s2", "github", None, NOW_MS).await;

        delete_pending_state(&pool, "s1").await;
        let rows = load_pending_states(&pool, NOW_MS).await;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, "s2");
    }

    /// The reload merge must not clobber a live in-memory entry — the
    /// in-memory map is fresher by construction (`or_insert` semantics
    /// mirrored from `complete_oauth_flow`).
    #[test]
    fn persisted_reload_does_not_clobber_memory() {
        let mut states = HashMap::new();
        states.insert("s".to_string(), make_state_with("google", 0));
        // Mirror the merge in `complete_oauth_flow`: a persisted row for a
        // key the live map already holds must not replace it.
        let (s, provider, created_at_ms) = ("s".to_string(), "github".to_string(), NOW_MS - 60_000);
        states.entry(s).or_insert(PkceState {
            provider,
            code_verifier: None,
            created_at_ms,
        });
        assert_eq!(states.get("s").unwrap().provider, "google", "in-memory entry must win the merge");
    }

    // ─── Deep-link hygiene (audit S-1) ─────────────────────────────

    /// The loggable part must never include the query or fragment —
    /// that's where a callback carries its code, state, or a token.
    #[test]
    fn deep_link_public_part_strips_query_and_fragment() {
        assert_eq!(
            deep_link_public_part("hippiusapp://auth/callback?token=SECRET&state=x"),
            "hippiusapp://auth/callback"
        );
        assert_eq!(
            deep_link_public_part("hippiusapp://auth/callback#token=SECRET"),
            "hippiusapp://auth/callback"
        );
        assert_eq!(deep_link_public_part("hippiusapp://auth/callback"), "hippiusapp://auth/callback");
    }

    /// Callbacks get a stable, token-free dedup key; the same URL keys
    /// identically (so an OS redelivery is recognized) and different
    /// URLs key differently (so a retry with a fresh code is not
    /// swallowed as a duplicate).
    #[test]
    fn parse_deep_link_returns_stable_token_free_dedup_key() {
        // Triple-slash form: the exact shape the Drive callback page emits
        // (`hippiusapp:///auth/callback?...`), which parses with an empty
        // host and path `/auth/callback`.
        let url = "hippiusapp:///auth/callback?token=SECRET&state=x".to_string();
        let a = parse_oauth_deep_link(url.clone()).expect("parses");
        let b = parse_oauth_deep_link(url).expect("parses");
        assert!(a.is_callback);

        let key_a = a.dedup_key.expect("callback must carry a dedup key");
        let key_b = b.dedup_key.expect("callback must carry a dedup key");
        assert_eq!(key_a, key_b, "same URL must dedup to the same key");
        assert_eq!(key_a.len(), 64, "hex SHA-256");
        assert!(!key_a.contains("SECRET"), "dedup key must not embed the token");

        let other = parse_oauth_deep_link("hippiusapp:///auth/callback?token=OTHER&state=y".to_string()).expect("parses");
        assert_ne!(Some(key_a), other.dedup_key, "a different callback must not be treated as a duplicate");
    }

    /// Non-callback deep links carry no dedup key — there is nothing to
    /// dedup and the FE must not store anything for them.
    #[test]
    fn parse_deep_link_non_callback_has_no_dedup_key() {
        let parsed = parse_oauth_deep_link("hippiusapp://some/other/route".to_string()).expect("parses");
        assert!(!parsed.is_callback);
        assert!(parsed.dedup_key.is_none());
    }
}
