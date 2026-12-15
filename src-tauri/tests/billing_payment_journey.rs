//! Subscribe and Cancel Subscription, from the billing API's answer to the
//! exact IPC payload the plan screens receive.
//!
//! Drives the REAL command bodies (`create_subscription_with`,
//! `get_customer_portal_url_with`) through the real `ApiClient` against a
//! stand-in billing API, and serialises what each returns the way Tauri does.
//! Those payloads must equal the shared fixture
//! `app/components/page-sections/billing/__tests__/fixtures/billingPaymentIpc.json`,
//! which the frontend journey (`billingPaymentJourney.test.tsx`) feeds to the
//! real Subscription Plans screen and Cancel dialog. So a change to what Rust
//! sends fails here, and a change to what the screens do with it fails there.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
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
use tauri_project_lib::billing::subscriptions::{create_subscription_with, get_customer_portal_url_with};
use tauri_project_lib::error::AppError;

const ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const FIXTURE: &str = include_str!("../../app/components/page-sections/billing/__tests__/fixtures/billingPaymentIpc.json");

/// What the stand-in billing API answers on both endpoints, set per step.
#[derive(Clone)]
enum Answer {
    Link(String),
    Status(u16, &'static str),
}

#[derive(Clone)]
struct Mock {
    answer: Arc<Mutex<Answer>>,
    hits: Arc<Mutex<u32>>,
}

impl Mock {
    fn set(&self, answer: Answer) {
        *self.answer.lock().unwrap() = answer;
    }
}

fn reply(m: &Mock, field: &str) -> Response {
    *m.hits.lock().unwrap() += 1;
    match m.answer.lock().unwrap().clone() {
        Answer::Link(link) if field == "checkout_url" => Json(json!({ "session_id": "cs_1", "checkout_url": link })).into_response(),
        Answer::Link(link) => Json(json!({ "portal_url": link })).into_response(),
        Answer::Status(code, body) => (StatusCode::from_u16(code).unwrap(), body).into_response(),
    }
}

async fn checkout(State(m): State<Mock>) -> Response {
    reply(&m, "checkout_url")
}

async fn portal(State(m): State<Mock>) -> Response {
    reply(&m, "portal_url")
}

async fn spawn_mock() -> (String, Mock) {
    let mock = Mock {
        answer: Arc::new(Mutex::new(Answer::Status(500, "unset"))),
        hits: Arc::default(),
    };
    let app = Router::new()
        .route("/api/billing/stripe/create-subscription/", post(checkout))
        .route("/api/billing/stripe/customer-portal/", post(portal))
        .with_state(mock.clone());
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), mock)
}

/// In-memory pool holding a signed-in session, so `ApiClient` has a token.
async fn signed_in_pool() -> SqlitePool {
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

/// What the frontend's `invoke` resolves or rejects with: Tauri serialises
/// the command's `Ok` value or its `AppError` the same way.
fn wire(out: Result<Value, AppError>) -> Result<Value, Value> {
    out.map_err(|e| serde_json::to_value(e).unwrap())
}

/// One test: the env vars below are process-global.
#[tokio::test]
async fn subscribe_and_cancel_hand_the_plan_screens_exactly_the_fixture_payloads() {
    let fixture: Value = serde_json::from_str(FIXTURE).unwrap();
    let (base_url, mock) = spawn_mock().await;
    // SAFETY: the only test in this binary, set before any client is built.
    unsafe {
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_API_BASE_URL", &base_url);
    }
    let pool = signed_in_pool().await;
    let state = AppState::new();
    state.set_pool(pool.clone());
    state
        .set_active_account(ACCOUNT, tauri_project_lib::auth::state::AuthCapabilities::Full)
        .unwrap();
    let account: SessionAccount = state.require_session_account_typed(ACCOUNT).unwrap();
    let client = ApiClient::new(reqwest::Client::new(), pool);
    let subscribe = || create_subscription_with(&client, &account, "price_1".into(), None, None);
    let cancel = || get_customer_portal_url_with(&client, &account, None);

    // Step 1: a genuine Stripe Checkout page reaches Subscribe unchanged.
    mock.set(Answer::Link("https://checkout.stripe.com/c/pay/cs_live_1".into()));
    assert_eq!(wire(subscribe().await), Ok(fixture["subscribeOk"].clone()));

    // Step 2: a genuine Stripe portal page reaches Cancel unchanged.
    mock.set(Answer::Link("https://billing.stripe.com/p/session/live_1".into()));
    assert_eq!(wire(cancel().await), Ok(fixture["portalOk"].clone()));

    // Step 3: a link that is not Stripe's is refused by both, and what the
    // screens receive is the structured kind carrying Rust's sentence; the
    // link itself is never in it.
    let foreign = "https://checkout.stripe.com.example.net/c/pay/cs_1";
    mock.set(Answer::Link(foreign.into()));
    for (name, out) in [("subscribe", subscribe().await), ("cancel", cancel().await)] {
        let err = wire(out).expect_err(name);
        assert_eq!(err, fixture["refusedLink"], "{name}");
        assert!(!err.to_string().contains("example.net"), "{name} must not echo the link");
    }

    // Step 4: any other failure stays a non-user-copy kind, so the screens
    // fall back to their own generic sentence.
    mock.set(Answer::Status(502, "bad gateway"));
    for (name, out) in [("subscribe", subscribe().await), ("cancel", cancel().await)] {
        assert_eq!(wire(out).expect_err(name), fixture["serverError"], "{name}");
    }

    assert_eq!(*mock.hits.lock().unwrap(), 6, "every step reached the billing API");
}
