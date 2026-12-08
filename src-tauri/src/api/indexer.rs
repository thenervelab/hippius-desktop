//! Indexer API client — base URL resolution and typed HTTP wrappers.

use super::client::url_with_params;
use crate::app_state::AppState;
use crate::error::AppError;
use reqwest::header::{ACCEPT, AUTHORIZATION, HeaderValue};
use serde::de::DeserializeOwned;
use std::sync::OnceLock;
use zeroize::Zeroizing;

const DEFAULT_INDEXER_URL: &str = "https://indexer.hippius.network";

/// Cache the resolved indexer base URL for the process lifetime.
static INDEXER_BASE_URL: OnceLock<String> = OnceLock::new();

/// `HIPPIUS_INDEXER_URL` is honored only on dev and staging builds and only
/// over https (http for loopback in debug builds; trusted Hippius hosts in
/// non-debug staging builds) — see [`super::endpoint`]. Every request carries
/// the user's API token, so the public lanes always talk to
/// [`DEFAULT_INDEXER_URL`].
fn indexer_base_url() -> &'static str {
    INDEXER_BASE_URL
        .get_or_init(|| super::endpoint::base_url_from_env("HIPPIUS_INDEXER_URL", DEFAULT_INDEXER_URL))
        .as_str()
}

/// HTTP client for the Hippius indexer, authenticated as the logged-in user.
///
/// Each request sends the active session account's Hippius API token as
/// `Authorization: Token <token>`, so the indexer authenticates the caller
/// directly instead of relying on a shared static key.
///
/// **The credential and the queried account are deliberately separate.** The
/// token is always the *session* account's, read in [`Self::for_session`]
/// from [`AppState::current_session_account`]. What a given call asks *about*
/// stays in its query parameters.
///
/// The token is read once per client and kept in [`Zeroizing`] storage, so a
/// paginated walk issues one SQLite read rather than one per page.
pub struct IndexerClient {
    client: reqwest::Client,
    base_url: String,
    auth_header: Zeroizing<String>,
}

impl IndexerClient {
    /// Build a client that authenticates as the current session account.
    ///
    /// # Errors
    ///
    /// - [`AppError::Auth`] when nobody is logged in yet (the boot gap the
    ///   frontend renders as a neutral state).
    /// - [`AppError::SessionRejected`] when a session is active but no API
    ///   token is stored for it — signing in again is the fix, so it reads
    ///   the same as an indexer 401 rather than a confident zero.
    /// - [`AppError::KeychainUnavailable`] (retryable, never a re-login) when
    ///   the OS keychain is locked and the token cannot be read.
    /// - [`AppError::Db`] if the token lookup fails.
    pub async fn for_session(state: &AppState, client: reqwest::Client) -> Result<Self, AppError> {
        let session_account = state.current_session_account()?;
        let pool = state.pool()?;
        let status = crate::auth::auth_session_repo::get_token_and_expiry(pool, &session_account).await?;
        let token = match status {
            Some(status) if status.keychain_unavailable => return Err(AppError::KeychainUnavailable),
            Some(status) => status
                .token
                .filter(|token| !token.is_empty())
                .map(Zeroizing::new)
                .ok_or(AppError::SessionRejected)?,
            None => return Err(AppError::SessionRejected),
        };
        Ok(Self::with_token(client, indexer_base_url().to_string(), &token))
    }

    /// Build a client from explicit parts. `for_session` is the production
    /// entry point; this exists so the request shape is testable against a
    /// local server without a session or database.
    fn with_token(client: reqwest::Client, base_url: String, token: &str) -> Self {
        Self {
            client,
            base_url,
            auth_header: Zeroizing::new(format!("Token {token}")),
        }
    }

    /// Build a sensitive `Authorization` [`HeaderValue`] so `Debug` formatting
    /// of requests or headers prints a placeholder instead of the token.
    fn auth_header_value(&self) -> Result<HeaderValue, AppError> {
        let mut hv = HeaderValue::from_str(self.auth_header.as_str()).map_err(|_| AppError::SessionRejected)?;
        hv.set_sensitive(true);
        Ok(hv)
    }

    /// GET with query parameters.
    ///
    /// # Errors
    ///
    /// [`AppError::SessionRejected`] when the indexer answers 401 (the session
    /// token was rejected); [`AppError::Api`] for any other non-success status (including
    /// 403, so cross-account or WAF denials do not trigger re-login loops);
    /// [`AppError::Other`] for transport or JSON decode failures.
    pub async fn get<T: DeserializeOwned>(&self, path: &str, params: &[(&str, &str)]) -> Result<T, AppError> {
        let url = url_with_params(&self.base_url, path, params);
        let auth_header = self.auth_header_value()?;
        let resp = self
            .client
            .get(&url)
            .header(ACCEPT, "application/json")
            .header(AUTHORIZATION, auth_header)
            .send()
            .await
            .map_err(|e| AppError::Other(e.to_string()))?;

        let status = resp.status();
        if status.is_success() {
            return resp.json::<T>().await.map_err(|e| AppError::Other(format!("JSON parse error: {e}")));
        }
        // Capture the request path before consuming `resp` with `.text()`, so
        // a failed indexer call is attributable in the logs.
        let req_path = resp.url().path().to_string();
        let body = resp.text().await.unwrap_or_default();
        // Status and length only: the response body is server-controlled text
        // and has no place in the support bundle.
        tracing::warn!(
            status = status.as_u16(),
            path = %req_path,
            body_len = body.len(),
            "Indexer API request failed"
        );
        if status == reqwest::StatusCode::UNAUTHORIZED {
            return Err(AppError::SessionRejected);
        }
        Err(AppError::Api {
            status: status.as_u16(),
            body,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::{Query, State};
    use axum::http::{HeaderMap, StatusCode};
    use axum::routing::get;
    use std::collections::HashMap;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct Seen {
        authorization: Vec<Option<String>>,
        query: Vec<HashMap<String, String>>,
    }

    /// Local indexer stand-in: records each request's `Authorization` header
    /// and query, and answers with `status` and a fixed JSON body.
    async fn spawn_indexer(status: StatusCode) -> (String, Arc<Mutex<Seen>>) {
        let seen = Arc::new(Mutex::new(Seen::default()));
        let app =
            axum::Router::new()
                .route(
                    "/system-account-balance",
                    get(
                        |State((seen, status)): State<(Arc<Mutex<Seen>>, StatusCode)>,
                         headers: HeaderMap,
                         Query(q): Query<HashMap<String, String>>| async move {
                            let mut s = seen.lock().unwrap();
                            s.authorization
                                .push(headers.get("authorization").map(|v| v.to_str().unwrap().to_string()));
                            s.query.push(q);
                            (status, axum::Json(serde_json::json!({ "data": [] })))
                        },
                    ),
                )
                .with_state((seen.clone(), status));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        (format!("http://{addr}"), seen)
    }

    #[tokio::test]
    async fn for_session_requires_an_authenticated_session() {
        let state = AppState::new();
        let err = IndexerClient::for_session(&state, reqwest::Client::new())
            .await
            .err()
            .expect("must refuse without a logged-in session");
        assert!(matches!(err, AppError::Auth(_)), "expected AppError::Auth, got: {err:?}");
    }

    async fn make_session_state(account: &str) -> (AppState, sqlx::SqlitePool) {
        // SAFETY: test-only, always set to the same value (as in
        // `auth::tokens` tests), so the keychain returns `Unavailable`
        // deterministically without touching the real OS keychain.
        unsafe {
            std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        }
        let pool = sqlx::SqlitePool::connect("sqlite::memory:").await.unwrap();
        sqlx::query(
            "CREATE TABLE auth_session (
                owner TEXT PRIMARY KEY, auth_token TEXT, token_expiry INTEGER,
                user_id INTEGER, username TEXT, provider TEXT, email TEXT, substrate_address TEXT,
                logout_time_minutes INTEGER DEFAULT 1440, last_login_at TEXT,
                updated_at TEXT NOT NULL DEFAULT (datetime('now')))",
        )
        .execute(&pool)
        .await
        .unwrap();
        let state = AppState::new();
        state.set_pool(pool.clone());
        state.set_active_account(account, crate::auth::state::AuthCapabilities::Full).unwrap();
        (state, pool)
    }

    /// A session with no stored API token is `SessionRejected` (sign in
    /// again), not a request sent with an empty credential.
    #[tokio::test]
    async fn for_session_without_a_stored_token_is_session_rejected() {
        let (state, _pool) = make_session_state("5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY").await;

        let err = IndexerClient::for_session(&state, reqwest::Client::new())
            .await
            .err()
            .expect("must refuse without a stored token");
        assert!(matches!(err, AppError::SessionRejected), "got: {err:?}");
    }

    /// When a session row exists with a NULL plaintext column (token lives in
    /// the OS keychain) and the keychain cannot be read, `for_session` must
    /// return `KeychainUnavailable` rather than prompting a re-login.
    #[tokio::test]
    async fn for_session_returns_retryable_error_when_keychain_unavailable() {
        const ALICE: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
        let (state, pool) = make_session_state(ALICE).await;
        let owner = crate::auth::account_key::account_key(ALICE);
        sqlx::query("INSERT INTO auth_session (owner, auth_token, token_expiry, substrate_address) VALUES (?, NULL, ?, ?)")
            .bind(&owner)
            .bind(chrono::Utc::now().timestamp_millis() + 86_400_000)
            .bind(ALICE)
            .execute(&pool)
            .await
            .unwrap();

        let err = IndexerClient::for_session(&state, reqwest::Client::new())
            .await
            .err()
            .expect("must return retryable error when keychain is unavailable");
        assert!(matches!(err, AppError::KeychainUnavailable), "got: {err:?}");
        assert_eq!(serde_json::to_value(&err).unwrap()["kind"], "KeychainUnavailable");
    }

    /// The outgoing `Authorization` header must be marked sensitive so `Debug`
    /// formatting of requests or headers never prints the session token.
    #[test]
    fn authorization_header_is_marked_sensitive() {
        let client = IndexerClient::with_token(reqwest::Client::new(), "https://indexer.hippius.network".into(), "super-secret-token");
        let hv = client.auth_header_value().expect("valid header value");
        assert!(hv.is_sensitive(), "Authorization header must be marked sensitive");
        let debug_repr = format!("{hv:?}");
        assert!(
            !debug_repr.contains("super-secret-token"),
            "Debug formatting must not reveal token, got: {debug_repr}"
        );
    }

    /// Pins the exact credential header the indexer receives, on every page of
    /// a multi-request walk from one client.
    #[tokio::test]
    async fn sends_the_session_token_as_a_token_authorization_header() {
        let (base, seen) = spawn_indexer(StatusCode::OK).await;
        let client = IndexerClient::with_token(reqwest::Client::new(), base, "user-token-123");

        for page in ["1", "2"] {
            let _: serde_json::Value = client
                .get("/system-account-balance", &[("account_id", "5Grw"), ("page", page)])
                .await
                .expect("success response");
        }

        let seen = seen.lock().unwrap();
        assert_eq!(seen.authorization, vec![Some("Token user-token-123".to_string()); 2]);
        assert_eq!(seen.query[1].get("page").map(String::as_str), Some("2"));
        assert_eq!(seen.query[1].get("account_id").map(String::as_str), Some("5Grw"));
    }

    /// A 401 token rejection surfaces as `kind: "SessionRejected"`, not the
    /// `Auth` kind the frontend silences as a boot gap.
    #[tokio::test]
    async fn a_401_rejected_token_maps_to_session_rejected() {
        let (base, _) = spawn_indexer(StatusCode::UNAUTHORIZED).await;
        let client = IndexerClient::with_token(reqwest::Client::new(), base, "stale");
        let err = client
            .get::<serde_json::Value>("/system-account-balance", &[])
            .await
            .expect_err("401 must be an error");
        assert!(matches!(err, AppError::SessionRejected), "401: {err:?}");
        assert_eq!(serde_json::to_value(&err).unwrap()["kind"], "SessionRejected");
    }

    /// 403 Forbidden (e.g., cross-account query denial or WAF rule) must stay
    /// `AppError::Api { status: 403, .. }` rather than triggering a re-login.
    #[tokio::test]
    async fn a_403_stays_an_api_error() {
        let (base, _) = spawn_indexer(StatusCode::FORBIDDEN).await;
        let client = IndexerClient::with_token(reqwest::Client::new(), base, "valid");
        let err = client
            .get::<serde_json::Value>("/system-account-balance", &[])
            .await
            .expect_err("403 must be an error");
        assert!(matches!(err, AppError::Api { status: 403, .. }), "403 must stay Api, got: {err:?}");
        assert_eq!(serde_json::to_value(&err).unwrap()["kind"], "Api");
    }

    #[tokio::test]
    async fn other_failures_stay_api_errors() {
        let (base, _) = spawn_indexer(StatusCode::BAD_GATEWAY).await;
        let client = IndexerClient::with_token(reqwest::Client::new(), base, "t");
        let err = client.get::<serde_json::Value>("/system-account-balance", &[]).await.expect_err("502");
        assert!(matches!(err, AppError::Api { status: 502, .. }), "got: {err:?}");
    }
}
