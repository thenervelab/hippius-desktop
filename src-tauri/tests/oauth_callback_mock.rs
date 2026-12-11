//! OAuth callbacks end to end against a mock Hippius API (F-07).
//!
//! Drives the real `start_oauth_flow` → `complete_oauth_flow` →
//! `resolve_oauth_sign_in` commands with a managed `AppState`, an in-memory
//! database built through the production schema, and an axum mock serving
//! `/api/auth/exchange/` and hcfs-server's `/v1/mnemonic-blob` (the recovery
//! probe that runs after a commit), so nothing leaves loopback.
//!
//! The rule under test: a callback is exchanged only against a pending flow
//! this device started, a direct-grant link is refused without consuming
//! that flow, and a state-less callback writes NOTHING (session row, API
//! token, `AuthInfo`) until the user confirms the account they were shown.
//!
//! One `#[tokio::test]` because the cases share the process-global
//! `HIPPIUS_API_BASE_URL`.

use axum::{Json, Router, http::StatusCode, routing::get, routing::post};
use serde_json::{Value, json};
use sqlx::sqlite::SqlitePool;
use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};
use tauri::Manager;
use tokio::net::TcpListener;

use tauri_project_lib::app_state::AppState;
use tauri_project_lib::auth::account_key::account_key;
use tauri_project_lib::auth::oauth::{OAuthCallbackParams, OAuthCompletion, complete_oauth_flow, resolve_oauth_sign_in, start_oauth_flow};
use tauri_project_lib::auth::state::AuthCapabilities;
use tauri_project_lib::error::AppError;
use tauri_project_lib::utils::schema::ensure_table_schema;

/// The account the mock exchange signs in as.
const ACCOUNT: &str = "5GmS1wtCfR4tK5SSgnZbVT4kYw5W8NmxmijcsxCQE6oLW6A8";
const OTHER_ACCOUNT: &str = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

/// Redirect `$HOME` so the recovery probe's local-mnemonic check reads a temp
/// tree, and keep the OS keychain out of the test.
static TEST_HOME: std::sync::LazyLock<PathBuf> = std::sync::LazyLock::new(|| {
    let dir = tempfile::TempDir::new().expect("home tempdir");
    let path = dir.path().to_path_buf();
    std::mem::forget(dir);
    // SAFETY: test-only, set once by the LazyLock before any command runs;
    // this file has a single test, so no other Rust thread reads the
    // environment during the write.
    unsafe {
        std::env::set_var("HOME", &path);
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_DISABLE_MNEMONIC_KEYCHAIN", "1");
    }
    path
});

fn mock_router(exchanges: Arc<AtomicUsize>) -> Router {
    Router::new()
        .route(
            "/api/auth/exchange/",
            post(move |Json(body): Json<Value>| {
                let exchanges = exchanges.clone();
                async move {
                    exchanges.fetch_add(1, Ordering::SeqCst);
                    assert!(body.get("code").and_then(Value::as_str).is_some(), "exchange carries the code");
                    Json(json!({
                        "token": "exchanged-bearer",
                        "user": {
                            "id": 42,
                            "username": "alice",
                            "email": "alice@example.com",
                            "substrate_address": ACCOUNT,
                        }
                    }))
                }
            }),
        )
        // The recovery probe after a commit: no sealed blob yet.
        .route("/v1/mnemonic-blob", get(|| async { StatusCode::NOT_FOUND }))
}

async fn start_server(router: Router) -> String {
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0)))
        .await
        .expect("bind ephemeral port");
    let addr = listener.local_addr().expect("local addr");
    tokio::spawn(async move {
        axum::serve(listener, router).await.expect("mock server crashed");
    });
    format!("http://{addr}")
}

async fn managed_app(hcfs_base: &str) -> tauri::App<tauri::test::MockRuntime> {
    let pool = SqlitePool::connect("sqlite::memory:").await.expect("open in-memory sqlite");
    ensure_table_schema(&pool).await.expect("ensure schema");
    // Point the account's hcfs-server at the mock, so the post-commit
    // recovery probe never auto-detects a real region.
    sqlx::query("INSERT INTO hcfs_config (owner, server_url) VALUES (?, ?)")
        .bind(account_key(ACCOUNT))
        .bind(hcfs_base)
        .execute(&pool)
        .await
        .expect("seed hcfs_config");
    let app = tauri::test::mock_app();
    let state = AppState::new();
    state.set_pool(pool);
    app.manage(state);
    app
}

fn code_callback(state: Option<&str>) -> OAuthCallbackParams {
    serde_json::from_value(json!({ "code": "one-time-code", "state": state })).expect("params")
}

/// Everything a commit writes, so "nothing persisted" is checked in one place.
async fn assert_nothing_persisted(app: &tauri::App<tauri::test::MockRuntime>, when: &str) {
    let st = app.state::<AppState>();
    let pool = st.pool().expect("pool");
    let sessions: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM auth_session WHERE substrate_address IS NOT NULL")
        .fetch_one(pool)
        .await
        .expect("count sessions");
    assert_eq!(sessions, 0, "{when}: no session row may be written");
    let tokens: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM objectstore_auth_scoped")
        .fetch_one(pool)
        .await
        .expect("count tokens");
    assert_eq!(tokens, 0, "{when}: no API token may be written");
    let auth = st.auth.lock().expect("auth lock");
    assert_eq!(auth.capabilities, AuthCapabilities::None, "{when}: AuthInfo must stay signed out");
    assert!(auth.substrate_address.is_none(), "{when}: no active account");
}

async fn complete(app: &tauri::App<tauri::test::MockRuntime>, params: OAuthCallbackParams) -> Result<OAuthCompletion, AppError> {
    complete_oauth_flow(app.handle().clone(), app.state::<AppState>(), params).await
}

async fn resolve(
    app: &tauri::App<tauri::test::MockRuntime>,
    confirm: bool,
    address: &str,
) -> Result<Option<tauri_project_lib::auth::oauth::OAuthSessionResult>, AppError> {
    resolve_oauth_sign_in(app.handle().clone(), app.state::<AppState>(), confirm, address.to_string()).await
}

async fn begin(app: &tauri::App<tauri::test::MockRuntime>) {
    start_oauth_flow(app.state::<AppState>(), "google".to_string()).await.expect("start flow");
}

#[tokio::test]
async fn oauth_callbacks_commit_only_a_bound_or_confirmed_account() {
    let _home = &*TEST_HOME;
    let exchanges = Arc::new(AtomicUsize::new(0));
    let base = start_server(mock_router(exchanges.clone())).await;
    // SAFETY: single test in this binary, see the module note.
    unsafe {
        std::env::set_var("HIPPIUS_API_BASE_URL", &base);
    }

    // ── No sign-in in progress: a cold callback is refused, unexchanged. ──
    let app = managed_app(&base).await;
    let Err(err) = complete(&app, code_callback(None)).await else {
        panic!("a callback with no pending flow must be refused");
    };
    assert!(matches!(err, AppError::Auth(_)), "got {err:?}");
    assert_eq!(exchanges.load(Ordering::SeqCst), 0, "a refused callback is never exchanged");
    assert_nothing_persisted(&app, "no pending flow").await;

    // ── A stale flow (here: one a previous run left in the restart mirror)
    // does not count as a sign-in in progress. ──
    let app = managed_app(&base).await;
    let sixteen_minutes_ago = chrono::Utc::now().timestamp_millis() - 16 * 60 * 1000;
    sqlx::query("INSERT INTO oauth_pending_states (state, provider, created_at_ms) VALUES ('old', 'google', ?)")
        .bind(sixteen_minutes_ago)
        .execute(app.state::<AppState>().pool().expect("pool"))
        .await
        .expect("seed stale flow");
    assert!(
        complete(&app, code_callback(None)).await.is_err(),
        "a stale flow must not admit a callback"
    );
    assert_eq!(exchanges.load(Ordering::SeqCst), 0);
    assert_nothing_persisted(&app, "stale flow").await;

    // ── The direct-grant shape is refused, and does not consume the real
    // sign-in in progress. ──
    let app = managed_app(&base).await;
    begin(&app).await;
    let direct: OAuthCallbackParams = serde_json::from_value(json!({
        "token": "forged-bearer",
        "userId": 9,
        "username": "mallory",
        "substrateAddress": OTHER_ACCOUNT,
    }))
    .expect("params");
    let Err(err) = complete(&app, direct).await else {
        panic!("a direct-grant callback must be refused");
    };
    assert!(matches!(err, AppError::Auth(_)), "got {err:?}");
    assert_nothing_persisted(&app, "direct grant").await;

    // ── A state-less code callback exchanges, then waits: nothing is
    // written until the user answers. The flow above is still pending. ──
    let Ok(OAuthCompletion::ConfirmAccount { account }) = complete(&app, code_callback(None)).await else {
        panic!("a state-less callback must ask for confirmation");
    };
    assert_eq!(exchanges.load(Ordering::SeqCst), 1);
    assert_eq!(account.substrate_address, ACCOUNT);
    assert_eq!(account.label, "alice@example.com");
    assert_nothing_persisted(&app, "before confirmation").await;

    // Cancel discards it; there is then nothing left to confirm.
    assert!(matches!(resolve(&app, false, ACCOUNT).await, Ok(None)));
    assert_nothing_persisted(&app, "after cancel").await;
    assert!(
        resolve(&app, true, ACCOUNT).await.is_err(),
        "a cancelled sign-in cannot be confirmed later"
    );
    assert_nothing_persisted(&app, "confirm after cancel").await;

    // ── Confirming an account other than the one shown commits nothing. ──
    begin(&app).await;
    assert!(matches!(
        complete(&app, code_callback(None)).await,
        Ok(OAuthCompletion::ConfirmAccount { .. })
    ));
    assert!(resolve(&app, true, OTHER_ACCOUNT).await.is_err());
    assert_nothing_persisted(&app, "confirmed the wrong account").await;

    // ── Confirming the shown account commits it. ──
    begin(&app).await;
    assert!(matches!(
        complete(&app, code_callback(None)).await,
        Ok(OAuthCompletion::ConfirmAccount { .. })
    ));
    let session = resolve(&app, true, ACCOUNT)
        .await
        .expect("the shown account confirms")
        .expect("a confirm returns the session");
    assert_eq!(session.substrate_address, ACCOUNT);
    assert_eq!(session.provider, "google");
    {
        let st = app.state::<AppState>();
        let row = tauri_project_lib::auth::auth_session_repo::get_by_account(st.pool().expect("pool"), ACCOUNT)
            .await
            .expect("query")
            .expect("the confirmed account has a session row");
        assert_eq!(row.auth_token.as_deref(), Some("exchanged-bearer"));
        assert_eq!(st.auth.lock().expect("auth").capabilities, AuthCapabilities::OAuthOnly);
    }

    // ── A callback whose `state` matches a flow this device started
    // commits at once, with no question. ──
    let app = managed_app(&base).await;
    begin(&app).await;
    let state: String = sqlx::query_scalar("SELECT state FROM oauth_pending_states")
        .fetch_one(app.state::<AppState>().pool().expect("pool"))
        .await
        .expect("the started flow is mirrored");
    let Ok(OAuthCompletion::SignedIn { session }) = complete(&app, code_callback(Some(&state))).await else {
        panic!("a state-bound callback signs in directly");
    };
    assert_eq!(session.substrate_address, ACCOUNT);
    // And its `state` is single-use.
    assert!(complete(&app, code_callback(Some(&state))).await.is_err());

    // SAFETY: as above.
    unsafe {
        std::env::remove_var("HIPPIUS_API_BASE_URL");
    }
}
