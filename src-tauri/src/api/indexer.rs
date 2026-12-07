//! Indexer API client — base URL resolution and typed HTTP wrappers.

use super::client::{ApiError, get_auth_token_for_account, url_with_params};
use crate::app_state::{AppState, SessionAccount};
use crate::error::AppError;
use reqwest::header::{ACCEPT, AUTHORIZATION};
use serde::de::DeserializeOwned;
use sqlx::SqlitePool;
use std::sync::OnceLock;
use zeroize::Zeroizing;

const DEFAULT_INDEXER_URL: &str = "https://indexer.hippius.network";

/// Cache the resolved indexer base URL for the process lifetime.
static INDEXER_BASE_URL: OnceLock<String> = OnceLock::new();

fn indexer_base_url() -> &'static str {
    INDEXER_BASE_URL
        .get_or_init(|| std::env::var("HIPPIUS_INDEXER_URL").unwrap_or_else(|_| DEFAULT_INDEXER_URL.to_string()))
        .as_str()
}

/// HTTP client for the Hippius indexer, authenticated as the logged-in user.
///
/// Each request sends the active session account's Hippius API token so the
/// indexer authenticates the caller directly instead of relying on a shared
/// static key.
///
/// **The credential and the queried account are deliberately separate.** The
/// token is always the *session* account's, minted here from
/// [`AppState::current_session_account`]. What a given call asks *about* stays
/// in its query parameters.
pub struct IndexerClient {
    client: reqwest::Client,
    base_url: &'static str,
    pool: SqlitePool,
    session_account: SessionAccount,
}

impl IndexerClient {
    /// Build a client that authenticates as the current session account.
    ///
    /// # Errors
    ///
    /// [`AppError::Auth`] when nobody is logged in — indexer-backed screens
    /// then surface an error rather than a confident zero.
    pub fn for_session(state: &AppState, client: reqwest::Client) -> Result<Self, AppError> {
        let session_account = state.current_session_account()?;
        let pool = state.pool()?.clone();
        Ok(Self {
            client,
            base_url: indexer_base_url(),
            pool,
            session_account,
        })
    }

    /// GET with query parameters.
    pub async fn get<T: DeserializeOwned>(&self, path: &str, params: &[(&str, &str)]) -> Result<T, ApiError> {
        let token = Zeroizing::new(get_auth_token_for_account(&self.pool, &self.session_account).await?);
        let auth_header = Zeroizing::new(format!("Token {}", token.as_str()));
        let url = url_with_params(self.base_url, path, params);
        let resp = self
            .client
            .get(&url)
            .header(ACCEPT, "application/json")
            .header(AUTHORIZATION, auth_header.as_str())
            .send()
            .await
            .map_err(|e| ApiError::Other(e.to_string()))?;

        let status = resp.status();
        if status.is_success() {
            resp.json::<T>().await.map_err(|e| ApiError::Other(format!("JSON parse error: {e}")))
        } else {
            // Capture the request path before consuming `resp` with `.text()`, so
            // a failed indexer call is attributable in the logs.
            let req_path = resp.url().path().to_string();
            let body = resp.text().await.unwrap_or_default();
            tracing::warn!(status = status.as_u16(), path = %req_path, "Indexer API request failed");
            Err(ApiError::Http {
                status: status.as_u16(),
                body,
            })
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn for_session_requires_an_authenticated_session() {
        let state = AppState::new();
        let err = IndexerClient::for_session(&state, reqwest::Client::new())
            .err()
            .expect("must refuse without a logged-in session");
        assert!(matches!(err, AppError::Auth(_)), "expected AppError::Auth, got: {err:?}");
    }
}
