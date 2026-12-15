//! Every billing action's failures, from the billing API's answer to the
//! exact IPC payload the screen receives.
//!
//! Drives the REAL command bodies (Subscribe and Cancel on Subscription
//! Plans, the Drive plans card's card checkout, subscribe, change and
//! cancel) through the real `ApiClient` against a stand-in billing API, plus
//! two neighbours on the same client: saving notification settings and the
//! Golden Hippo state read. What each sends is serialised the way Tauri does
//! and must equal the shared fixture
//! `app/components/page-sections/billing/__tests__/fixtures/billingPaymentIpc.json`,
//! which the screen journeys (`billingPaymentJourney.test.tsx`,
//! `drivePlansJourney.test.tsx`, `notificationSettingsJourney.test.tsx`,
//! `goldenHippoSession.test.ts`) feed to the real screens.

use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::{get, patch, post};
use axum::{Json, Router};
use serde_json::{Value, json};
use sqlx::sqlite::SqlitePool;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

use tauri_project_lib::api::client::ApiClient;
use tauri_project_lib::app_state::{AppState, SessionAccount};
use tauri_project_lib::auth::auth_session_repo::{UpsertSession, upsert};
use tauri_project_lib::billing::drive_plans::{
    cancel_drive_subscription_with, change_drive_plan_with, start_drive_card_checkout_with, subscribe_drive_plan_with,
};
use tauri_project_lib::billing::golden_hippo::golden_hippo_state_with;
use tauri_project_lib::billing::subscriptions::{create_subscription_with, get_customer_portal_url_with};
use tauri_project_lib::error::AppError;
use tauri_project_lib::notifications::settings::update_notification_settings_with;

const ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const FIXTURE: &str = include_str!("../../app/components/page-sections/billing/__tests__/fixtures/billingPaymentIpc.json");

/// What the stand-in API answers on every route, set per step.
#[derive(Clone)]
enum Answer {
    Json(u16, Value),
    Text(u16, &'static str),
}

#[derive(Clone)]
struct Mock(Arc<Mutex<Answer>>);

impl Mock {
    fn set(&self, answer: Answer) {
        *self.0.lock().unwrap() = answer;
    }
}

async fn answer(State(m): State<Mock>) -> Response {
    match m.0.lock().unwrap().clone() {
        Answer::Json(code, body) => (StatusCode::from_u16(code).unwrap(), Json(body)).into_response(),
        Answer::Text(code, body) => (StatusCode::from_u16(code).unwrap(), body).into_response(),
    }
}

async fn spawn_mock() -> (String, Mock) {
    let mock = Mock(Arc::new(Mutex::new(Answer::Text(500, "unset"))));
    let app = Router::new()
        .route("/api/billing/stripe/create-subscription/", post(answer))
        .route("/api/billing/stripe/customer-portal/", post(answer))
        .route("/api/drive/subscription/", post(answer).patch(answer).delete(answer))
        .route("/api/notifications/settings/", patch(answer))
        .route("/api/drive/golden-hippo/state/", get(answer))
        .with_state(mock.clone());
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), mock)
}

/// How the session's token is stored.
enum Session {
    /// A token in the session row: signed in.
    SignedIn,
    /// No session row at all: no token to send.
    NoToken,
    /// A session whose token lives only in the OS keychain, which cannot be
    /// read (`HIPPIUS_DISABLE_TOKEN_KEYCHAIN=1` stands in for a locked one).
    KeychainLocked,
}

async fn client_for(session: Session) -> ApiClient {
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
    if !matches!(session, Session::NoToken) {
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
    }
    if matches!(session, Session::KeychainLocked) {
        sqlx::query("UPDATE auth_session SET auth_token = NULL").execute(&pool).await.unwrap();
    }
    ApiClient::new(reqwest::Client::new(), pool)
}

/// What the frontend's `invoke` resolves or rejects with.
fn wire<T: serde::Serialize>(out: Result<T, AppError>) -> Result<Value, Value> {
    out.map(|v| serde_json::to_value(v).unwrap())
        .map_err(|e| serde_json::to_value(e).unwrap())
}

/// Every billing action, named as the screen calls it.
async fn billing_actions(client: &ApiClient, account: &SessionAccount) -> Vec<(&'static str, Result<Value, Value>)> {
    vec![
        (
            "subscribe",
            wire(create_subscription_with(client, account, "price_1".into(), None, None).await),
        ),
        ("portal", wire(get_customer_portal_url_with(client, account, None).await)),
        (
            "drive card checkout",
            wire(start_drive_card_checkout_with(client, account, "duo".into(), None, None).await),
        ),
        (
            "drive subscribe",
            wire(subscribe_drive_plan_with(client, account, "duo".into(), None).await),
        ),
        (
            "drive plan change",
            wire(change_drive_plan_with(client, account, "solo".into(), None).await),
        ),
        ("drive cancel", wire(cancel_drive_subscription_with(client, account).await)),
    ]
}

/// The three actions that ask for a page to open.
async fn payment_page_actions(client: &ApiClient, account: &SessionAccount) -> Vec<(&'static str, Result<Value, Value>)> {
    let mut all = billing_actions(client, account).await;
    all.truncate(3);
    all
}

/// Shared state of the journey's steps.
struct Journey {
    fx: Value,
    mock: Mock,
    account: SessionAccount,
    signed_in: ApiClient,
    settings: Value,
}

/// One test: the env vars below are process-global.
#[tokio::test]
async fn billing_failures_reach_each_screen_as_the_fixture_payloads() {
    let (base_url, mock) = spawn_mock().await;
    // SAFETY: the only test in this binary, set before any client is built.
    unsafe {
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_API_BASE_URL", &base_url);
    }
    let state = AppState::new();
    state.set_pool(SqlitePool::connect("sqlite::memory:").await.unwrap());
    state
        .set_active_account(ACCOUNT, tauri_project_lib::auth::state::AuthCapabilities::Full)
        .unwrap();
    let j = Journey {
        fx: serde_json::from_str(FIXTURE).unwrap(),
        mock,
        account: state.require_session_account_typed(ACCOUNT).unwrap(),
        signed_in: client_for(Session::SignedIn).await,
        settings: json!({ "marketing_emails": true }),
    };
    successes_still_work(&j).await;
    a_missing_link_says_so(&j).await;
    an_expired_session_asks_to_sign_in(&j).await;
    no_token_asks_to_sign_in(&j).await;
    a_locked_keychain_asks_to_unlock(&j).await;
    a_403_or_5xx_stays_generic(&j).await;
    a_plan_refusal_keeps_only_its_reason(&j).await;
}

/// 1. The happy paths still work end to end.
async fn successes_still_work(j: &Journey) {
    let (fx, c, a) = (&j.fx, &j.signed_in, &j.account);
    j.mock.set(Answer::Json(200, fx["subscribeOk"].clone()));
    assert_eq!(
        wire(create_subscription_with(c, a, "price_1".into(), None, None).await),
        Ok(fx["subscribeOk"].clone())
    );
    j.mock.set(Answer::Json(200, fx["portalOk"].clone()));
    assert_eq!(wire(get_customer_portal_url_with(c, a, None).await), Ok(fx["portalOk"].clone()));
    j.mock.set(Answer::Json(200, fx["driveCheckoutOk"].clone()));
    assert_eq!(
        wire(start_drive_card_checkout_with(c, a, "duo".into(), None, None).await),
        Ok(fx["driveCheckoutOk"].clone())
    );
    j.mock.set(Answer::Json(200, fx["planChangeOk"].clone()));
    assert_eq!(
        wire(change_drive_plan_with(c, a, "duo".into(), None).await),
        Ok(fx["planChangeOk"].clone())
    );
    assert_eq!(
        wire(subscribe_drive_plan_with(c, a, "duo".into(), None).await),
        Ok(fx["planChangeOk"].clone())
    );
    assert_eq!(wire(cancel_drive_subscription_with(c, a).await), Ok(Value::Null));
    j.mock.set(Answer::Json(200, j.settings.clone()));
    assert_eq!(
        wire(update_notification_settings_with(c, a, j.settings.clone()).await),
        Ok(j.settings.clone())
    );
}

/// 2. No page to open: a missing, null or blank link says so.
async fn a_missing_link_says_so(j: &Journey) {
    for body in [
        json!({ "intent_id": "intent-1" }),
        json!({ "checkout_url": null, "portal_url": null, "intent_id": "intent-1" }),
        json!({ "checkout_url": "   ", "portal_url": "", "intent_id": "intent-1" }),
    ] {
        j.mock.set(Answer::Json(200, body.clone()));
        for (name, out) in payment_page_actions(&j.signed_in, &j.account).await {
            assert_eq!(out, Err(j.fx["missingLink"].clone()), "{name} on {body}");
        }
    }
}

/// 3. An expired session (401), on every billing action and on the
///    non-billing settings save, asks the user to sign in again.
async fn an_expired_session_asks_to_sign_in(j: &Journey) {
    j.mock.set(Answer::Json(401, json!({ "detail": "Invalid token." })));
    for (name, out) in billing_actions(&j.signed_in, &j.account).await {
        assert_eq!(out, Err(j.fx["sessionRejected"].clone()), "{name} on a 401");
    }
    assert_eq!(
        wire(update_notification_settings_with(&j.signed_in, &j.account, j.settings.clone()).await),
        Err(j.fx["sessionRejected"].clone()),
        "notification settings on a 401"
    );
    // Golden Hippo reads a 401 as a refusal, as it did before: the card hides.
    assert_eq!(
        wire(golden_hippo_state_with(&j.signed_in, &j.account).await),
        Ok(j.fx["goldenHippoUnauthorized"].clone())
    );
}

/// 4. No token stored: sign in again, before any request is sent.
async fn no_token_asks_to_sign_in(j: &Journey) {
    j.mock.set(Answer::Json(200, j.fx["subscribeOk"].clone()));
    let no_token = client_for(Session::NoToken).await;
    for (name, out) in billing_actions(&no_token, &j.account).await {
        assert_eq!(out, Err(j.fx["sessionRejected"].clone()), "{name} with no token");
    }
    assert_eq!(
        wire(golden_hippo_state_with(&no_token, &j.account).await),
        Err(j.fx["sessionRejected"].clone())
    );
}

/// 5. A locked keychain asks to unlock it, never to sign in again.
async fn a_locked_keychain_asks_to_unlock(j: &Journey) {
    let locked = client_for(Session::KeychainLocked).await;
    for (name, out) in billing_actions(&locked, &j.account).await {
        assert_eq!(out, Err(j.fx["keychainLocked"].clone()), "{name} with a locked keychain");
    }
    assert_eq!(
        wire(update_notification_settings_with(&locked, &j.account, j.settings.clone()).await),
        Err(j.fx["keychainLocked"].clone())
    );
}

/// 6. A 403 or a 5xx stays a plain `Api` error: the screens show their own
///    sentence, never this message.
async fn a_403_or_5xx_stays_generic(j: &Journey) {
    for (answer, expected) in [
        (Answer::Text(403, "forbidden"), &j.fx["forbidden"]),
        (Answer::Text(502, "bad gateway"), &j.fx["serverError"]),
    ] {
        j.mock.set(answer);
        for (name, out) in billing_actions(&j.signed_in, &j.account).await {
            assert_eq!(out, Err(expected.clone()), "{name}");
        }
    }
}

/// 7. A plan write refused with a `detail` sentence carries only that
///    sentence; a refusal without a readable one stays a plain `Api` error.
async fn a_plan_refusal_keeps_only_its_reason(j: &Journey) {
    let (fx, c, a) = (&j.fx, &j.signed_in, &j.account);
    let reason = fx["planRefused"]["message"].as_str().unwrap();
    for status in [402u16, 409] {
        j.mock.set(Answer::Json(status, json!({ "detail": reason })));
        assert_eq!(
            wire(change_drive_plan_with(c, a, "solo".into(), None).await),
            Err(fx["planRefused"].clone()),
            "{status}"
        );
        assert_eq!(
            wire(subscribe_drive_plan_with(c, a, "solo".into(), None).await),
            Err(fx["planRefused"].clone()),
            "{status}"
        );
        assert_eq!(
            wire(cancel_drive_subscription_with(c, a).await),
            Err(fx["planRefused"].clone()),
            "{status}"
        );
    }
    j.mock.set(Answer::Json(409, json!({ "plan": ["Unknown plan."] })));
    assert_eq!(
        wire(change_drive_plan_with(c, a, "solo".into(), None).await),
        Err(fx["malformedRefusal"].clone())
    );
    for body in [
        json!({ "detail": "<b>no</b>" }),
        json!({ "detail": 42 }),
        json!({ "detail": "two\nlines" }),
    ] {
        j.mock.set(Answer::Json(409, body.clone()));
        let out = wire(change_drive_plan_with(c, a, "solo".into(), None).await);
        assert_eq!(out.unwrap_err()["kind"], "Api", "{body}");
    }
}
