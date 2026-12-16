//! Payment links against a stand-in for the billing API.
//!
//! Drives the REAL command bodies (`create_subscription_with`,
//! `get_customer_portal_url_with`, `start_drive_card_checkout_with`) through
//! the real `ApiClient`: a Stripe link comes back to the frontend, and any
//! other link is refused with `UntrustedPaymentLink` and never returned.

use axum::extract::State;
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

/// The link every endpoint answers with, set per case.
#[derive(Clone, Default)]
struct Mock {
    link: Arc<Mutex<String>>,
}

async fn checkout(State(m): State<Mock>) -> Json<Value> {
    let link = m.link.lock().unwrap().clone();
    Json(json!({ "intent_id": "intent-1", "checkout_url": link, "credits": "4", "amount_cents": 400 }))
}

async fn portal(State(m): State<Mock>) -> Json<Value> {
    let link = m.link.lock().unwrap().clone();
    Json(json!({ "portal_url": link }))
}

async fn spawn_mock() -> (String, Mock) {
    let mock = Mock::default();
    let app = Router::new()
        .route("/api/billing/stripe/create-subscription/", post(checkout))
        .route("/api/billing/stripe/customer-portal/", post(portal))
        .route("/api/drive/subscription/", post(checkout))
        .with_state(mock.clone());
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), mock)
}

/// In-memory pool with a session row, so `ApiClient` has a token to send.
async fn pool_with_token() -> SqlitePool {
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
    upsert(
        &pool,
        UpsertSession {
            substrate_address: ACCOUNT,
            token: "test-token",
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
    pool
}

async fn call_all(client: &ApiClient, account: &SessionAccount) -> [Result<Value, AppError>; 3] {
    [
        create_subscription_with(client, account, "price_1".into(), None, None).await,
        get_customer_portal_url_with(client, account, None).await,
        start_drive_card_checkout_with(client, account, "duo".into(), None, None).await,
    ]
}

/// One test: the env vars below are process-global.
#[tokio::test]
async fn only_stripe_payment_links_reach_the_frontend() {
    let (base_url, mock) = spawn_mock().await;
    // SAFETY: the only test in this binary, set before any client is built.
    unsafe {
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_API_BASE_URL", &base_url);
    }
    let pool = pool_with_token().await;
    let state = AppState::new();
    state.set_pool(pool.clone());
    state
        .set_active_account(ACCOUNT, tauri_project_lib::auth::state::AuthCapabilities::Full)
        .unwrap();
    let account = state.require_session_account_typed(ACCOUNT).unwrap();
    let client = ApiClient::new(reqwest::Client::new(), pool);

    // Genuine Stripe pages come back, each in the field the frontend opens.
    for link in [
        "https://checkout.stripe.com/c/pay/cs_live_1",
        "https://billing.stripe.com/p/session/live_1",
    ] {
        *mock.link.lock().unwrap() = link.into();
        let [sub, portal, drive] = call_all(&client, &account).await;
        assert_eq!(sub.unwrap()["checkout_url"], link);
        assert_eq!(portal.unwrap()["portal_url"], link);
        let drive = drive.unwrap();
        assert_eq!(drive["checkout_url"], link);
        assert_eq!(drive["intent_id"], "intent-1", "the rest of the answer is forwarded as-is");
    }

    // Anything else is refused, so no command hands the link to the frontend.
    for link in [
        "https://checkout.stripe.com.evil.example/c/pay",
        "https://checkout.stripe.com@evil.example/c/pay",
        "http://checkout.stripe.com/c/pay",
        "https://evil.example/c/pay",
    ] {
        *mock.link.lock().unwrap() = link.into();
        for (i, out) in call_all(&client, &account).await.into_iter().enumerate() {
            match out {
                Err(AppError::UntrustedPaymentLink) => {}
                other => panic!("command {i} must refuse {link}, got {other:?}"),
            }
        }
    }

    // The refusal reaches the frontend as a structured kind with Rust's copy.
    let wire = serde_json::to_value(AppError::UntrustedPaymentLink).unwrap();
    assert_eq!(wire["kind"], "UntrustedPaymentLink");
    assert!(wire["message"].as_str().unwrap().contains("Stripe"));
}
