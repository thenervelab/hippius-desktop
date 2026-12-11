//! OAuth flow commands and state binding.
//!
//! Handles OAuth URL construction, token exchange, and session
//! persistence. The frontend never stores OAuth state in
//! localStorage/sessionStorage.
//!
//! # CSRF / state binding
//!
//! Every call to [`start_oauth_flow`] mints a cryptographically random
//! `state` token (RFC 6749 §10.12) and stores it in
//! [`OAuthState::pkce_states`] keyed by the state value. The token is
//! threaded through the callback URL as a query parameter so the
//! Hippius API server and (for code-grant flows) the upstream OAuth
//! provider pass it back untouched on redirect. [`complete_oauth_flow`]
//! matches an incoming callback that carries a `state` value against a
//! non-expired entry in the store and rejects an unknown/expired one as
//! untrusted.
//!
//! CAVEAT — the deployed reality is weaker than the strict binding:
//! hippius-console does not yet forward `state` on desktop deep links
//! (mobile only), so today every real callback arrives state-less and
//! takes the TEMPORARY fallback in `complete_oauth_flow`: consume the
//! NEWEST pending flow and drain the rest (see `consume_fallback_flow`).
//! A pending flow proves only that a login is in progress, not that this
//! code came from it: someone else's unredeemed code exchanges just as
//! well and would sign this device into THEIR account (F-07). So a
//! state-less callback is exchanged but not committed. It parks in
//! [`OAuthState::pending_confirmation`] and the user is asked "Sign in as
//! <account>?"; only [`resolve_oauth_sign_in`] with that same account
//! persists anything. A callback whose `state` matched commits at once.
//! Restoring the strict binding (and deleting the fallback and the
//! confirmation) only needs console to forward `state` for desktop.
//!
//! The direct grant (a bearer token and the account's identity in the
//! deep link itself, no server round-trip) is refused outright: nothing
//! about that account was ever checked with the server.
//!
//! The server's `/accounts/<provider>/login/` endpoint also sets its
//! own Django `state` cookie for the upstream Google/GitHub leg; ours
//! is a defence-in-depth check on the desktop side and does NOT
//! replace it.
//!
//! Full RFC 7636 PKCE (code_challenge/code_verifier) is not used: the
//! Hippius `/api/auth/exchange/` endpoint does not consume those fields
//! and the upstream provider handshake is brokered by the Hippius
//! server, not the desktop. Adding PKCE end-to-end would require
//! server-side changes. The state binding implemented here closes the
//! specific desktop-side CSRF hole — that a stale deep link could
//! impersonate a session — without needing server cooperation.

use std::collections::HashMap;
use tauri::Emitter;

/// Maximum age of a pending OAuth flow, in wall-clock milliseconds. Any
/// `PkceState` older than this is considered expired and discarded on
/// the next lookup. Five minutes is long enough to complete a legitimate
/// browser-based login (user opens browser → signs in → redirected back)
/// while short enough that a dormant entry can't be weaponized hours
/// after the user abandoned their login attempt.
///
/// Wall-clock (not `Instant`) on purpose: entries are mirrored to the
/// `oauth_pending_states` table so a restart mid-flow doesn't strand the
/// callback (audit M-2), and a wall clock also makes time spent asleep
/// count against the TTL — macOS `Instant` does not tick during sleep
/// (audit L-1).
///
/// 15 minutes. A pending flow is what lets a state-less callback in at all,
/// so its lifetime is how long a forged callback has to land (F-07); 30
/// minutes was too generous. It is not 5 because the browser leg is not
/// just a sign-in: a first-time user creates the Hippius account, clears a
/// provider consent screen and often a 2FA challenge inside this window,
/// and 5 minutes overran routinely (every retry of the console's "Open
/// Hippius" button then fails too, the pending entry being gone); a
/// 10-minute sign-up must still complete
/// (`a_slow_first_time_signup_still_has_a_pending_flow`). The account
/// confirmation in front of every state-less commit is what makes the
/// remaining window acceptable.
const PKCE_STATE_TTL_MS: i64 = 15 * 60 * 1000;

/// How long an exchanged-but-unconfirmed sign-in waits for the user's answer.
/// The question is on screen when it starts, so this only bounds how long a
/// token nobody confirmed stays in memory.
const CONFIRM_TTL_MS: i64 = 5 * 60 * 1000;

/// In-flight OAuth flow states, keyed by the random `state` CSRF token.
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
    /// A state-less callback's exchanged account, waiting for the user to
    /// confirm it is theirs. Memory only, never persisted: an app restart
    /// drops it, and the user signs in again. One slot: a newer callback
    /// replaces it, and [`resolve_oauth_sign_in`] commits only the account
    /// the user was shown.
    pub pending_confirmation: tokio::sync::Mutex<Option<PendingConfirmation>>,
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
            pending_confirmation: tokio::sync::Mutex::new(None),
        }
    }
}

use crate::error::AppError;
use serde::{Deserialize, Serialize};
use tracing::{debug, error, info, warn};

/// Transient state for an in-flight OAuth authorization.
///
/// Stored in `OAuthState::pkce_states` under the random CSRF `state`
/// token that was minted by `start_oauth_flow` and embedded in the
/// OAuth callback URL. `created_at_ms` drives TTL expiry (see
/// [`PKCE_STATE_TTL_MS`]) so a deep link that surfaces long after the
/// user abandoned the login attempt is rejected as untrusted.
pub struct PkceState {
    /// Upstream OAuth provider (`"google" | "github" | "apple"`). Used
    /// as the `code_verifier` placeholder the Hippius server currently
    /// expects on `/api/auth/exchange/`.
    provider: String,
    /// Wall-clock creation time (ms since epoch) — drives TTL expiry
    /// and is what `oauth_pending_states` persists across restarts.
    created_at_ms: i64,
}

/// Drop any `PkceState` entries older than [`PKCE_STATE_TTL_MS`] and
/// return how many remain. Called before reading the map in
/// `complete_oauth_flow` so the pending-flow check can't be satisfied
/// by an ancient entry.
fn purge_expired(states: &mut HashMap<String, PkceState>, now_ms: i64) -> usize {
    let before = states.len();
    states.retain(|_, s| now_ms.saturating_sub(s.created_at_ms) < PKCE_STATE_TTL_MS);
    let purged = before - states.len();
    if purged > 0 {
        debug!(purged, "Expired OAuth PKCE state entries");
    }
    states.len()
}

// ── Restart-safe pending-state persistence (audit M-2) ──────────────
//
// The in-memory map dies with the process, but the OAuth round-trip
// spans an external browser session — an auto-update restart, crash, or
// plain quit between `start_oauth_flow` and the callback left ZERO
// pending flows, so every callback was rejected and the login had to be
// restarted from scratch. These helpers mirror the map into the
// `oauth_pending_states` table (no secrets: `state` is a single-use
// random nonce). All call sites are best-effort — persistence only adds
// robustness on top of the in-memory path, so a DB hiccup must never
// fail a login that would otherwise work.

async fn persist_pending_state(pool: &sqlx::SqlitePool, state: &str, provider: &str, created_at_ms: i64) {
    if let Err(e) = sqlx::query("INSERT OR REPLACE INTO oauth_pending_states (state, provider, created_at_ms) VALUES (?, ?, ?)")
        .bind(state)
        .bind(provider)
        .bind(created_at_ms)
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

/// Load the non-expired persisted flows, used to rebuild the in-memory
/// map after an app restart wiped it mid-flow.
async fn load_pending_states(pool: &sqlx::SqlitePool, now_ms: i64) -> Vec<(String, String, i64)> {
    match sqlx::query_as::<_, (String, String, i64)>("SELECT state, provider, created_at_ms FROM oauth_pending_states WHERE created_at_ms >= ?")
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

/// Remove one consumed flow from the mirror (strict `state` match path).
async fn delete_pending_state(pool: &sqlx::SqlitePool, state: &str) {
    if let Err(e) = sqlx::query("DELETE FROM oauth_pending_states WHERE state = ?")
        .bind(state)
        .execute(pool)
        .await
    {
        debug!(error = %e, "Failed to delete consumed pending OAuth state");
    }
}

/// Drain the mirror entirely (state-less fallback path, matching
/// `consume_fallback_flow`'s in-memory drain).
async fn clear_pending_states(pool: &sqlx::SqlitePool) {
    if let Err(e) = sqlx::query("DELETE FROM oauth_pending_states").execute(pool).await {
        debug!(error = %e, "Failed to clear pending OAuth states");
    }
}

/// Consume the pending flow for a callback that arrived WITHOUT a `state`
/// parameter (the console does not yet forward it for desktop): the newest
/// entry wins and the whole map is drained.
///
/// Newest-wins because a state-less callback carries nothing to
/// disambiguate on, and the newest entry is the flow whose browser tab the
/// user most recently opened. The old rule — accept only when EXACTLY one
/// flow was pending — rejected every callback for the full state TTL
/// whenever the user double-started a login (the sign-in button re-enables
/// on window refocus, so "click → switch to browser → come back → click
/// again" was routine), the top intermittent OAuth failure (audit H-2).
///
/// Draining the remainder (not just the winner) preserves the fallback's
/// replay value: with no `state` nothing can legitimately complete the
/// older entries, and leaving them pending would let a later forged
/// state-less deep link satisfy the pending-flow check without the user
/// having started a new login. Returns `None` when nothing is pending.
fn consume_fallback_flow(states: &mut HashMap<String, PkceState>) -> Option<PkceState> {
    let newest_key = states.iter().max_by_key(|(_, s)| s.created_at_ms).map(|(k, _)| k.clone())?;
    let entry = states.remove(&newest_key);
    states.clear();
    entry
}

const API_BASE_URL: &str = "https://api.hippius.com";

/// The web page the API sends the browser back to after the provider: the
/// Drive web app's `/auth/callback`, which sees `source=desktop` and hands
/// the code and `state` to the app as a `hippiusapp:///auth/callback` deep
/// link (the console's page does the same, for builds that still use it).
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
/// when the provider rejects the request. `token` is read only so that a
/// direct-grant callback (bearer token in the link) is refused by name
/// rather than read as "no code"; the identity fields that came with it
/// are no longer read at all.
///
/// `state` is the CSRF token that was minted in [`start_oauth_flow`]
/// and embedded in the callback URL. `complete_oauth_flow` requires
/// this field to match a non-expired entry in
/// [`OAuthState::pkce_states`] before accepting the rest of the
/// payload — this closes the cold-deep-link attack where a malicious
/// `hippiusapp://auth/callback?token=…` could impersonate a session.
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

/// Build the OAuth authorization URL for the given provider and return it.
/// The frontend opens this URL in the external browser.
///
/// Mints a random `state` token, stashes a [`PkceState`] keyed by that
/// token in [`OAuthState::pkce_states`], and embeds the token in the
/// callback URL as `&state=<state>`. The Hippius API server preserves
/// the `callback_url` query string byte-for-byte through the
/// OAuth-provider redirect dance, so the `state` comes back in the
/// final `hippiusapp://auth/callback?state=…&token=…` deep link and
/// [`complete_oauth_flow`] can bind the callback to this specific
/// in-progress flow.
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

    // Cryptographically random CSRF token. UUID v4 gives us 122 bits
    // of entropy from `OsRng` — more than enough for a 15-minute TTL
    // and a map that is purged on every access.
    let oauth_state = uuid::Uuid::new_v4().to_string();
    let created_at_ms = chrono::Utc::now().timestamp_millis();
    // A new sign-in supersedes any question still waiting for an answer.
    state.oauth.pending_confirmation.lock().await.take();
    {
        let mut states = state.oauth.pkce_states.lock().await;
        // Drop any stale entries from a previous abandoned attempt
        // before inserting. Keeps the map bounded and removes stale
        // flows that would otherwise satisfy the pending-flow check
        // in `complete_oauth_flow`.
        purge_expired(&mut states, created_at_ms);
        states.insert(
            oauth_state.clone(),
            PkceState {
                provider: provider.clone(),
                created_at_ms,
            },
        );
        // Mirror to the DB so an app restart mid-flow (auto-update, crash)
        // doesn't strand the browser callback (audit M-2). Best-effort,
        // and inside the critical section so the mirror never diverges
        // from the map while a concurrent completion is looking.
        match state.pool() {
            Ok(pool) => persist_pending_state(pool, &oauth_state, &provider, created_at_ms).await,
            Err(e) => warn!(error = %e, "pool unavailable; pending OAuth state not persisted (login breaks only if the app restarts mid-flow)"),
        }
    }

    // Include the `state` CSRF token in the deep-link callback so we
    // can match the returned deep link to this in-progress flow. The
    // Hippius `/get-token/` endpoint passes `callback_url` through
    // untouched, so anything we append here survives the OAuth
    // provider redirect round-trip.
    let callback = format!(
        "{}?source=desktop&state={}",
        callback_url(crate::release_channel::current()),
        crate::api::client::urlencoding(&oauth_state)
    );
    let next = format!("/get-token/?callback_url={}", crate::api::client::urlencoding(&callback));

    let url = format!("{base}{auth_path}?next={}", crate::api::client::urlencoding(&next));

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
    /// The callback path with query string (e.g. "/auth/callback?token=...&code=...")
    pub callback_path: Option<String>,
    /// Opaque dedup key (hex SHA-256 of the raw URL), `Some` only for
    /// callbacks. The FE persists THIS — never the raw URL — to remember
    /// which callback it already routed: direct-grant callbacks carry the
    /// bearer token in the query string, and persisting the raw URL kept
    /// that token in localStorage indefinitely (RFC 6750 §2.3, audit S-1).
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
/// Direct-grant OAuth callbacks carry the bearer token in the query
/// string; logging the full URL wrote that token to the on-disk log
/// (RFC 6750 §2.3, audit S-1) — support-bundle scrubbing redacts at
/// upload time, but the raw log file lingered. Callers that log an
/// inbound deep link must log only this part.
pub fn deep_link_public_part(url: &str) -> &str {
    url.split(['?', '#']).next().unwrap_or(url)
}

/// Parse an inbound `hippiusapp://` deep-link URL into a structured
/// `ParsedDeepLink`, extracting OAuth callback parameters.
///
/// Operates on **untrusted external input** — the URL is handed in by the OS
/// deep-link handler — so it is defensive. A malformed URL carrying more than
/// one `?` (a known server quirk) is repaired by treating only the first `?`
/// as the query separator and every later one as `&`. A URL whose path is not
/// `/auth/callback` is not an error: it returns `is_callback: false`. The
/// `state` query parameter is preserved verbatim because it is the CSRF token
/// that `complete_oauth_flow` later matches against the pending flow.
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

    // Extract standard parameters. `state` is the CSRF token minted by
    // `start_oauth_flow` — it must be preserved here so the downstream
    // `complete_oauth_flow` call can match it against a pending flow.
    //
    // Only what a code exchange uses is forwarded. A direct grant's `token`
    // and the identity fields beside it (`username`, `email`, `user_id`,
    // `substrate_address`) are dropped: `complete_oauth_flow` refuses that
    // shape, and the token must not ride into the router URL either.
    let mut out = std::collections::HashMap::new();
    for key in &["code", "state", "error", "error_description"] {
        if let Some(val) = params.get(*key) {
            out.insert(key.to_string(), val.clone());
        }
    }

    // Handle JSON `session` parameter (fallback source for the code)
    if let Some(session_str) = params.get("session")
        && let Ok(session_data) = serde_json::from_str::<serde_json::Value>(session_str)
        && !out.contains_key("code")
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

/// The account a code exchange returned, before anything about it is
/// persisted. Holds the bearer token, so it is deliberately not `Debug`.
pub struct ExchangedAccount {
    token: String,
    user_id: i64,
    username: String,
    email: String,
    substrate_address: String,
    provider: String,
}

/// A state-less callback's exchanged account, waiting in
/// [`OAuthState::pending_confirmation`] for the user's answer.
pub struct PendingConfirmation {
    account: ExchangedAccount,
    created_at_ms: i64,
}

/// Who a state-less callback would sign this device in as, for the
/// "Sign in as …?" question. Carries no token.
#[derive(Serialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OAuthAccountToConfirm {
    /// The account's email when it has a real one, else its username, else
    /// empty (the address alone then names it).
    pub label: String,
    pub substrate_address: String,
    pub provider: String,
}

impl OAuthAccountToConfirm {
    fn of(account: &ExchangedAccount) -> Self {
        let label = crate::utils::display_email::display_email(Some(&account.email))
            .filter(|e| !e.is_empty())
            .unwrap_or_else(|| account.username.trim().to_string());
        Self {
            label,
            substrate_address: account.substrate_address.clone(),
            provider: account.provider.clone(),
        }
    }
}

/// What a callback led to: signed in, or a question for the user first.
#[derive(Serialize)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum OAuthCompletion {
    /// The callback's `state` matched a flow this device started; the session
    /// is persisted.
    SignedIn { session: OAuthSessionResult },
    /// The callback carried no `state`. Nothing is persisted until the user
    /// confirms this account through [`resolve_oauth_sign_in`].
    ConfirmAccount { account: OAuthAccountToConfirm },
}

/// Take the parked sign-in and decide what the user's answer does with it.
///
/// The slot is emptied whatever the answer, so an answer is single-use.
/// `Ok(None)` is a cancel; `Ok(Some(_))` is the account to commit. Confirming
/// is refused when the question has outlived [`CONFIRM_TTL_MS`], or when the
/// parked account is not the one the user was shown (`shown_address`): a
/// second callback can replace the slot while the question is on screen.
fn take_confirmation(
    slot: &mut Option<PendingConfirmation>,
    now_ms: i64,
    confirm: bool,
    shown_address: &str,
) -> Result<Option<ExchangedAccount>, AppError> {
    let Some(pending) = slot.take() else {
        return Err(AppError::Auth(
            "This sign-in expired or was already completed. Please start a new sign-in from the Hippius app.".into(),
        ));
    };
    if !confirm {
        return Ok(None);
    }
    if now_ms.saturating_sub(pending.created_at_ms) >= CONFIRM_TTL_MS {
        return Err(AppError::Auth(
            "This sign-in waited too long to be confirmed. Please start a new sign-in from the Hippius app.".into(),
        ));
    }
    if pending.account.substrate_address != shown_address.trim() {
        return Err(AppError::Auth(
            "The account to sign in to changed while you were confirming. Please start a new sign-in from the Hippius app.".into(),
        ));
    }
    Ok(Some(pending.account))
}

/// Finish an OAuth callback: bind it to a pending flow, exchange its code,
/// and either commit the session or park it for the user to confirm.
///
/// A callback whose `state` matched a pending flow commits at once. A
/// state-less one (all of them today, see the module docs) is exchanged and
/// parked: nothing is written to the database, the keychain or `AuthInfo`
/// until [`resolve_oauth_sign_in`] confirms the account the user was shown.
/// A direct-grant callback (`token` in the link) is refused before any flow
/// is consumed.
#[tauri::command]
#[expect(clippy::too_many_lines, reason = "OAuth protocol flow; splitting loses coherence")]
pub async fn complete_oauth_flow<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, crate::app_state::AppState>,
    params: OAuthCallbackParams,
) -> Result<OAuthCompletion, AppError> {
    if let Some(ref err) = params.error {
        let desc = params.error_description.as_deref().unwrap_or("");
        error!("OAuth error from provider: {err} {desc}");
        let reason = if desc.is_empty() { err.as_str() } else { desc };
        return Err(AppError::Auth(format!("The sign-in provider rejected the request: {reason}")));
    }

    // The direct grant put a bearer token and the account's identity in the
    // deep link itself, with no server round-trip, so any program able to
    // open a `hippiusapp://` URL could name the account. hippius-console has
    // only ever sent `code`. Refused before the pending flow is consumed, so
    // a forged link of this shape cannot cancel a real sign-in in progress.
    if params.token.is_some() {
        warn!("Refused an OAuth callback carrying a token in the link (direct grant is no longer accepted)");
        return Err(AppError::Auth(
            "This sign-in link isn't supported. Please start a new sign-in from the Hippius app.".into(),
        ));
    }
    let Some(code) = params.code.as_deref() else {
        return Err(AppError::Validation("Missing authorization code".into()));
    };

    // CSRF binding: every incoming callback MUST match a non-expired
    // pending flow, consumed on first use so a replayed deep link can't
    // re-authenticate. The `hippiusapp://` custom scheme is OS-wide, so any
    // program or compromised browser tab could deliver one.
    // TEMPORARY — console bridge (`hippius-console`) currently drops the
    // `state` param when building the desktop deep link (its callback
    // page forwards it for mobile only), so an OAuth callback arrives
    // without one. Until that's fixed upstream, a state-less callback
    // consumes the NEWEST pending flow and drains the rest (see
    // `consume_fallback_flow`), and its account must be confirmed by the
    // user before it is committed (see below). Remove this branch once
    // console forwards `state` for desktop.
    // ONE async critical section for load → merge → consume → mirror
    // delete. Splitting these apart (mirror load before the lock, mirror
    // delete after it) let a concurrent duplicate callback re-read the
    // not-yet-deleted mirror row and resurrect an already-consumed state
    // — a replay of the consume-once guarantee (PR #105 review). Holding
    // the tokio mutex across the awaits serializes completions; these
    // are rare, user-paced operations. In-memory entries win the merge
    // on key collision (they are fresher by construction).
    let now_ms = chrono::Utc::now().timestamp_millis();
    let (matched_provider, bound_by_state) = {
        let mut states = state.oauth.pkce_states.lock().await;
        let persisted = match state.pool() {
            Ok(pool) => load_pending_states(pool, now_ms).await,
            Err(e) => {
                warn!(error = %e, "pool unavailable; skipping persisted OAuth state reload");
                Vec::new()
            }
        };
        for (s, provider, created_at_ms) in persisted {
            states.entry(s).or_insert(PkceState { provider, created_at_ms });
        }
        purge_expired(&mut states, now_ms);
        if let Some(received_state) = params.state.as_deref() {
            let Some(entry) = states.remove(received_state) else {
                warn!("Rejected OAuth callback: state did not match any pending flow");
                return Err(AppError::Auth(
                    "This sign-in link has expired or was already used. \
                     Please start a new sign-in from the Hippius app."
                        .into(),
                ));
            };
            // Mirror the consume before releasing the lock (see above).
            if let Ok(pool) = state.pool() {
                delete_pending_state(pool, received_state).await;
            }
            (entry.provider, true)
        } else {
            let Some(entry) = consume_fallback_flow(&mut states) else {
                warn!("Rejected OAuth callback: no state parameter and no pending flow to bind it to");
                return Err(AppError::Auth(
                    "This sign-in expired or was already completed. Please start a new sign-in \
                     from the Hippius app — reopening the link from your browser won't work."
                        .into(),
                ));
            };
            // The fallback drained the whole map; drain the mirror too,
            // before releasing the lock (see above).
            if let Ok(pool) = state.pool() {
                clear_pending_states(pool).await;
            }
            warn!(
                "OAuth callback missing state parameter; consuming the newest pending flow and asking the user \
                 to confirm the account. Temporary — fix console to propagate `state` for desktop \
                 (its callback page already does so for mobile)."
            );
            (entry.provider, false)
        }
    };

    // The matched provider becomes the `code_verifier` placeholder the
    // Hippius server currently expects on `/api/auth/exchange/`. It ignores
    // the value: this is not PKCE, and the server-side fix is tracked with
    // the console's `state` forwarding.
    let base = api_base_url();
    let resp = state
        .api_client
        .post(format!("{base}/api/auth/exchange/"))
        .header("Content-Type", "application/json")
        .header("Accept", "application/json")
        .json(&serde_json::json!({
            "code": code,
            "code_verifier": matched_provider,
        }))
        .send()
        .await?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let body = resp.text().await.unwrap_or_default();
        return Err(AppError::Api { status, body });
    }

    let data: ExchangeResponse = resp.json().await?;

    // The SPECIFIC provider, from the PkceState this callback matched —
    // "google" / "github" / "apple". It used to be flattened to the
    // literal "oauth", which threw away the one fact the account menu
    // needs to show which service the user signed in with.
    //
    // Safe to store: every consumer of this column asks whether it equals
    // "mnemonic" (`check_provider`, and the `auth_type` that decides the
    // idle-logout timer), so any other value keeps reading as an OAuth
    // account. The empty fallback preserves that for a callback whose
    // state carried no provider.
    let provider = if matched_provider.is_empty() {
        "oauth".to_string()
    } else {
        matched_provider
    };
    let account = ExchangedAccount {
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
    // the address, so an empty one means a malformed response: fail
    // loudly so the user retries, before asking them to confirm it.
    if account.substrate_address.is_empty() {
        error!("OAuth callback yielded no substrate_address; refusing half-login");
        return Err(AppError::Auth("Sign-in did not return an account address. Please try again.".into()));
    }

    if bound_by_state {
        let session = commit_oauth_session(&app, &state, account).await?;
        return Ok(OAuthCompletion::SignedIn { session });
    }

    let to_confirm = OAuthAccountToConfirm::of(&account);
    *state.oauth.pending_confirmation.lock().await = Some(PendingConfirmation {
        account,
        created_at_ms: chrono::Utc::now().timestamp_millis(),
    });
    info!(provider = %to_confirm.provider, "OAuth sign-in exchanged; waiting for the user to confirm the account");
    Ok(OAuthCompletion::ConfirmAccount { account: to_confirm })
}

/// The user's answer to "Sign in as <account>?" after a state-less callback.
///
/// `confirm: false` discards the exchanged session and returns `None`.
/// `confirm: true` persists it and returns the session, but only for the
/// account the user was shown (`substrate_address`) and within
/// [`CONFIRM_TTL_MS`]. Either way the question is consumed.
#[tauri::command]
pub async fn resolve_oauth_sign_in<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, crate::app_state::AppState>,
    confirm: bool,
    substrate_address: String,
) -> Result<Option<OAuthSessionResult>, AppError> {
    let now_ms = chrono::Utc::now().timestamp_millis();
    let taken = {
        let mut slot = state.oauth.pending_confirmation.lock().await;
        take_confirmation(&mut slot, now_ms, confirm, &substrate_address)
    };
    let account = match taken {
        Ok(Some(account)) => account,
        Ok(None) => {
            info!("OAuth sign-in cancelled at the account confirmation; nothing was saved");
            return Ok(None);
        }
        Err(e) => {
            warn!(error = %e, "OAuth account confirmation refused");
            return Err(e);
        }
    };
    commit_oauth_session(&app, &state, account).await.map(Some)
}

/// Persist an exchanged OAuth account as this device's session: the
/// `auth_session` row, the API token, `AuthInfo`, the recovery gate, and the
/// events the frontend waits on. The only writer for an OAuth sign-in.
async fn commit_oauth_session<R: tauri::Runtime>(
    app: &tauri::AppHandle<R>,
    state: &tauri::State<'_, crate::app_state::AppState>,
    account: ExchangedAccount,
) -> Result<OAuthSessionResult, AppError> {
    let ExchangedAccount {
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

    /// A first-time signup — create the Hippius account, clear the provider
    /// consent screen, answer a 2FA prompt — routinely runs past five minutes,
    /// and the whole flow is dead the moment its pending entry is purged. Pins
    /// the window against a well-meaning reduction.
    #[test]
    fn a_slow_first_time_signup_still_has_a_pending_flow() {
        let ten_minutes = 10 * 60 * 1000;
        let mut states = HashMap::new();
        states.insert("slow-signup".to_string(), make_state(ten_minutes));

        purge_expired(&mut states, NOW_MS);

        assert!(
            states.contains_key("slow-signup"),
            "a sign-in started {ten_minutes} ms ago must still complete"
        );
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

    // ─── State-binding semantics ───────────────────────────────────
    //
    // These tests pin the invariants that protect the desktop from
    // a cold-deep-link CSRF. They don't spin up a Tauri runtime —
    // they exercise `pkce_states` directly the same way
    // `complete_oauth_flow` does.

    #[test]
    fn state_lookup_removes_entry_on_first_match() {
        let mut states = HashMap::new();
        states.insert("csrf-token-1".to_string(), make_state(1_000));

        // First match succeeds and removes the entry (mirrors the
        // `complete_oauth_flow` path: `states.remove(received_state)`).
        let entry = states.remove("csrf-token-1");
        assert!(entry.is_some(), "first lookup should succeed");
        assert_eq!(entry.unwrap().provider, "google");

        // Second lookup fails: a replayed deep link with the same
        // state cannot re-authenticate the session.
        assert!(states.remove("csrf-token-1").is_none(), "replay must fail");
    }

    #[test]
    fn state_lookup_fails_for_unknown_state() {
        let mut states = HashMap::new();
        states.insert("csrf-token-legit".to_string(), make_state(1_000));

        // An attacker delivers `hippiusapp://auth/callback?state=attacker-forged&...`
        // while a legitimate flow is in progress. The lookup must
        // miss — any forged state that doesn't collide with a minted
        // UUID v4 (2^122 entropy) is rejected.
        assert!(states.remove("attacker-forged").is_none());
        // And the legit entry is untouched so the real user can
        // still complete their flow.
        assert!(states.contains_key("csrf-token-legit"));
    }

    #[test]
    fn state_lookup_fails_after_ttl_purge() {
        let mut states = HashMap::new();
        states.insert("csrf-token-old".to_string(), make_state(PKCE_STATE_TTL_MS + 1_000));

        // Mirror `complete_oauth_flow`: purge_expired runs BEFORE the
        // state lookup. A deep link that surfaces after the
        // TTL is therefore rejected even though the state string
        // matches a once-valid entry.
        purge_expired(&mut states, NOW_MS);
        assert!(states.remove("csrf-token-old").is_none(), "expired state must be purged before lookup");
    }

    // ─── State-less fallback selection (audit H-2) ─────────────────
    //
    // The console does not yet forward `state` for desktop, so every
    // real callback takes the fallback path. These pin the tolerant
    // newest-wins rule that replaced the "exactly one pending" rule —
    // the old rule rejected every callback for the whole TTL after
    // a routine double-started login.

    /// The regression case: TWO pending flows (double-started login)
    /// must resolve to the newest one, not reject the callback.
    #[test]
    fn fallback_consumes_newest_of_multiple_flows_and_drains_map() {
        let mut states = HashMap::new();
        states.insert("flow-old".to_string(), make_state_with("google", 60_000));
        states.insert("flow-new".to_string(), make_state_with("github", 1_000));

        let entry = consume_fallback_flow(&mut states).expect("a pending flow must be consumed");
        assert_eq!(entry.provider, "github", "the newest flow must win");
        assert!(
            states.is_empty(),
            "remaining state-less flows must be drained — nothing can legitimately complete them, \
             and leaving them pending would let a later forged deep link satisfy the check"
        );
    }

    /// The single-flow case behaves exactly like the old rule.
    #[test]
    fn fallback_consumes_single_flow() {
        let mut states = HashMap::new();
        states.insert("only".to_string(), make_state(1_000));
        let entry = consume_fallback_flow(&mut states).expect("single pending flow must be consumed");
        assert_eq!(entry.provider, "google");
        assert!(states.is_empty());
    }

    /// No pending flow at all → the callback stays rejected (the cold
    /// deep-link CSRF protection is unchanged).
    #[test]
    fn fallback_rejects_when_nothing_pending() {
        let mut states: HashMap<String, PkceState> = HashMap::new();
        assert!(consume_fallback_flow(&mut states).is_none());
    }

    // ─── Restart-safe pending-state persistence (audit M-2) ────────

    async fn pending_pool() -> sqlx::SqlitePool {
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query(
            "CREATE TABLE IF NOT EXISTS oauth_pending_states (
                state TEXT PRIMARY KEY, provider TEXT NOT NULL, created_at_ms INTEGER NOT NULL)",
        )
        .execute(&pool)
        .await
        .unwrap();
        pool
    }

    /// The restart scenario: rows persisted by `start_oauth_flow` survive
    /// the process; the reload filters expired rows in the query itself
    /// so a stale flow can never re-enter the map.
    #[tokio::test]
    async fn persisted_states_reload_within_ttl() {
        let pool = pending_pool().await;
        persist_pending_state(&pool, "fresh", "google", NOW_MS - 1_000).await;
        persist_pending_state(&pool, "stale", "github", NOW_MS - PKCE_STATE_TTL_MS - 1_000).await;

        let rows = load_pending_states(&pool, NOW_MS).await;
        assert_eq!(rows.len(), 1, "expired persisted flows must not reload");
        assert_eq!(rows[0].0, "fresh");
        assert_eq!(rows[0].1, "google");
    }

    /// The mirror follows the in-memory consume: strict match deletes
    /// one row, the state-less fallback drains everything.
    #[tokio::test]
    async fn consumed_and_drained_states_are_removed() {
        let pool = pending_pool().await;
        persist_pending_state(&pool, "s1", "google", NOW_MS).await;
        persist_pending_state(&pool, "s2", "github", NOW_MS).await;

        delete_pending_state(&pool, "s1").await;
        let rows = load_pending_states(&pool, NOW_MS).await;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, "s2");

        clear_pending_states(&pool).await;
        assert!(load_pending_states(&pool, NOW_MS).await.is_empty());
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
        states.entry(s).or_insert(PkceState { provider, created_at_ms });
        assert_eq!(states.get("s").unwrap().provider, "google", "in-memory entry must win the merge");
    }

    // ─── Deep-link hygiene (audit S-1) ─────────────────────────────

    /// The loggable part must never include the query or fragment —
    /// that's where a direct-grant callback carries the bearer token.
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
        // Triple-slash form: the exact shape hippius-console emits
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

    #[test]
    fn multiple_concurrent_flows_do_not_interfere() {
        // Two overlapping flows for the SAME provider are legal —
        // e.g. user clicks "Sign in with Google" twice. State-keyed
        // storage keeps both alive and lets each complete
        // independently.
        let mut states = HashMap::new();
        states.insert("flow-1".to_string(), make_state(1_000));
        states.insert("flow-2".to_string(), make_state(1_000));

        assert_eq!(states.len(), 2);

        // Completing flow-1 must not affect flow-2.
        let completed = states.remove("flow-1");
        assert!(completed.is_some());
        assert!(states.contains_key("flow-2"));
    }

    // ── Account confirmation for state-less callbacks (F-07) ───────────

    fn exchanged(address: &str, username: &str, email: &str) -> ExchangedAccount {
        ExchangedAccount {
            token: "bearer".into(),
            user_id: 7,
            username: username.into(),
            email: email.into(),
            substrate_address: address.into(),
            provider: "google".into(),
        }
    }

    fn parked(address: &str, age_ms: i64) -> Option<PendingConfirmation> {
        Some(PendingConfirmation {
            account: exchanged(address, "alice", "alice@example.com"),
            created_at_ms: NOW_MS - age_ms,
        })
    }

    #[test]
    fn confirming_the_shown_account_hands_it_over_once() {
        let mut slot = parked("5Alice", 1_000);
        let account = take_confirmation(&mut slot, NOW_MS, true, " 5Alice ")
            .expect("the shown account confirms")
            .expect("a confirm returns the account");
        assert_eq!(account.substrate_address, "5Alice");
        assert!(slot.is_none(), "the answer consumes the question");
        assert!(
            take_confirmation(&mut slot, NOW_MS, true, "5Alice").is_err(),
            "a second confirm finds nothing to commit"
        );
    }

    #[test]
    fn cancelling_discards_the_exchanged_session() {
        let mut slot = parked("5Alice", 1_000);
        assert!(matches!(take_confirmation(&mut slot, NOW_MS, false, ""), Ok(None)));
        assert!(slot.is_none(), "cancel drops the token");
    }

    #[test]
    fn a_swapped_account_is_never_committed() {
        // A second callback replaced the slot while the question for the
        // first account was on screen.
        let mut slot = parked("5Mallory", 1_000);
        let err = take_confirmation(&mut slot, NOW_MS, true, "5Alice").err().expect("refused");
        assert!(matches!(err, AppError::Auth(_)), "got {err:?}");
        assert!(slot.is_none(), "the refused account is discarded, not left to confirm later");
    }

    #[test]
    fn a_confirmation_past_its_ttl_is_refused() {
        let mut slot = parked("5Alice", CONFIRM_TTL_MS);
        assert!(take_confirmation(&mut slot, NOW_MS, true, "5Alice").is_err());
        assert!(slot.is_none());

        let mut fresh = parked("5Alice", CONFIRM_TTL_MS - 1);
        assert!(matches!(take_confirmation(&mut fresh, NOW_MS, true, "5Alice"), Ok(Some(_))));
    }

    #[test]
    fn nothing_pending_is_refused_even_as_a_cancel() {
        let mut slot = None;
        assert!(take_confirmation(&mut slot, NOW_MS, true, "5Alice").is_err());
        assert!(take_confirmation(&mut slot, NOW_MS, false, "5Alice").is_err());
    }

    #[test]
    fn the_question_names_the_account_by_email_then_username() {
        let named = OAuthAccountToConfirm::of(&exchanged("5A", "alice", "alice@example.com"));
        assert_eq!(named.label, "alice@example.com");
        assert_eq!(named.substrate_address, "5A");
        assert_eq!(named.provider, "google");

        // A system placeholder email is never shown; the username stands in.
        let placeholder = OAuthAccountToConfirm::of(&exchanged("5B", "bob", "user_5b@hippius.local"));
        assert_eq!(placeholder.label, "bob");

        let bare = OAuthAccountToConfirm::of(&exchanged("5C", "  ", ""));
        assert_eq!(bare.label, "", "with neither, the address alone names the account");
    }

    #[test]
    fn parse_drops_the_direct_grant_token_and_identity() {
        let url = "hippiusapp:///auth/callback?token=SECRET&username=mallory&email=m%40x.io&user_id=9\
                   &substrate_address=5Mallory&code=abc&state=s1&session=%7B%22username%22%3A%22eve%22%7D"
            .to_string();
        let parsed = parse_oauth_deep_link(url).expect("parses");
        let path = parsed.callback_path.expect("a callback");
        for leaked in [
            "SECRET",
            "token=",
            "mallory",
            "username",
            "user_id",
            "substrate_address",
            "5Mallory",
            "eve",
        ] {
            assert!(!path.contains(leaked), "{leaked} must not reach the callback route: {path}");
        }
        assert!(path.contains("code=abc"), "{path}");
        assert!(path.contains("state=s1"), "{path}");
    }
}
