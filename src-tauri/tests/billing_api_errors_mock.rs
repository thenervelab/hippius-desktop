//! Billing errors against a stand-in for the billing API.
//!
//! Drives the REAL command bodies (`create_subscription_with`,
//! `get_customer_portal_url_with`, `start_drive_card_checkout_with`) through
//! the real `ApiClient`, and checks the error kind each failure reaches the
//! frontend as. The screens pick their copy by that kind alone:
//!
//! - an expired session (HTTP 401) or no stored token is `SessionRejected`,
//!   whose message asks the user to sign in again;
//! - a 403 or a server failure stays `Api`, shown as the screen's own text;
//! - an answer with no page to open is `PaymentLinkMissing`, so the button
//!   says why nothing opened instead of doing nothing.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::routing::post;
use axum::{Json, Router};
use serde_json::{Value, json};
use sqlx::sqlite::SqlitePool;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

use tauri_project_lib::api::client::ApiClient;
use tauri_project_lib::app_state::{AppState, SessionAccount};
use tauri_project_lib::auth::auth_session_repo::{UpsertSession, upsert};
use tauri_project_lib::billing::drive_plans::start_drive_card_checkout_with;
use tauri_project_lib::billing::subscriptions::{create_subscription_with, get_customer_portal_url_with};
use tauri_project_lib::error::AppError;

const ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";

/// What every endpoint answers with, set per case.
#[derive(Clone)]
struct Mock {
    reply: Arc<Mutex<(u16, Value)>>,
}

async fn answer(State(m): State<Mock>) -> impl IntoResponse {
    let (status, body) = m.reply.lock().unwrap().clone();
    (StatusCode::from_u16(status).unwrap(), Json(body))
}

async fn spawn_mock() -> (String, Mock) {
    let mock = Mock {
        reply: Arc::new(Mutex::new((200, json!({})))),
    };
    let app = Router::new()
        .route("/api/billing/stripe/create-subscription/", post(answer))
        .route("/api/billing/stripe/customer-portal/", post(answer))
        .route("/api/drive/subscription/", post(answer))
        .with_state(mock.clone());
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), mock)
}

/// In-memory pool with the session table, and a token row when `token` is set.
async fn pool(token: Option<&str>) -> SqlitePool {
    let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS auth_session (
            owner TEXT PRIMARY KEY, auth_token TEXT, token_expiry INTEGER, user_id INTEGER,
            username TEXT, provider TEXT, email TEXT, substrate_address TEXT,
            logout_time_minutes INTEGER, last_login_at TEXT,
            updated_at TEXT DEFAULT (datetime('now'))
        )",
    )
    .execute(&pool)
    .await
    .unwrap();
    if let Some(token) = token {
        upsert(
            &pool,
            UpsertSession {
                substrate_address: ACCOUNT,
                token,
                token_expiry_ms: chrono::Utc::now().timestamp_millis() + 3_600_000,
                user_id: Some(1),
                username: "tester",
                provider: "test",
                email: None,
                logout_time_minutes: None,
            },
        )
        .await
        .unwrap();
    }
    pool
}

async fn call_all(client: &ApiClient, account: &SessionAccount) -> [Result<Value, AppError>; 3] {
    [
        create_subscription_with(client, account, "price_1".into(), None, None).await,
        get_customer_portal_url_with(client, account, None).await,
        start_drive_card_checkout_with(client, account, "duo".into(), None, None).await,
    ]
}

/// The kind the frontend matches on.
fn kind(out: &Result<Value, AppError>) -> String {
    match out {
        Ok(v) => format!("Ok({v})"),
        Err(e) => serde_json::to_value(e).unwrap()["kind"].as_str().unwrap().to_owned(),
    }
}

/// One test: the env vars below are process-global.
#[tokio::test]
async fn billing_failures_reach_the_frontend_with_the_kind_their_copy_needs() {
    let (base_url, mock) = spawn_mock().await;
    // SAFETY: the only test in this binary, set before any client is built.
    unsafe {
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_API_BASE_URL", &base_url);
    }
    let state = AppState::new();
    let with_token = pool(Some("test-token")).await;
    state.set_pool(with_token.clone());
    state
        .set_active_account(ACCOUNT, tauri_project_lib::auth::state::AuthCapabilities::Full)
        .unwrap();
    let account = state.require_session_account_typed(ACCOUNT).unwrap();
    let client = ApiClient::new(reqwest::Client::new(), with_token);

    // An expired session asks the user to sign in again.
    *mock.reply.lock().unwrap() = (401, json!({ "detail": "Invalid token." }));
    for (i, out) in call_all(&client, &account).await.iter().enumerate() {
        assert_eq!(kind(out), "SessionRejected", "command {i} on a 401");
    }

    // A refusal of the request or a server failure is not a session problem.
    for status in [403u16, 500, 502] {
        *mock.reply.lock().unwrap() = (status, json!({ "detail": "nope" }));
        for (i, out) in call_all(&client, &account).await.iter().enumerate() {
            assert_eq!(kind(out), "Api", "command {i} on a {status}");
        }
    }

    // An answer with no page to open says so instead of opening nothing.
    for body in [
        json!({}),
        json!({ "checkout_url": null, "portal_url": null }),
        json!({ "checkout_url": "", "portal_url": "", "intent_id": "intent-1" }),
    ] {
        *mock.reply.lock().unwrap() = (200, body.clone());
        for (i, out) in call_all(&client, &account).await.iter().enumerate() {
            assert_eq!(kind(out), "PaymentLinkMissing", "command {i} on {body}");
        }
    }

    // A genuine link still comes back (the check above is not a blanket refusal).
    *mock.reply.lock().unwrap() = (
        200,
        json!({ "checkout_url": "https://checkout.stripe.com/c/pay/cs_1", "portal_url": "https://billing.stripe.com/p/session/1" }),
    );
    for (i, out) in call_all(&client, &account).await.iter().enumerate() {
        assert!(out.is_ok(), "command {i}: {out:?}");
    }

    // No token stored for the session: sign in again.
    let no_token = ApiClient::new(reqwest::Client::new(), pool(None).await);
    for (i, out) in call_all(&no_token, &account).await.iter().enumerate() {
        assert_eq!(kind(out), "SessionRejected", "command {i} with no token");
    }
}
