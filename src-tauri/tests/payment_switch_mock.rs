//! Switching how a Drive plan is paid, step 1, through the real `ApiClient`
//! against a stand-in billing API: the cancel is the plan's own `DELETE`,
//! sent once and only after the subscription was read; every refusal sends
//! no cancel; the switch is kept per account and read back by stage.
//!
//! One test: `HIPPIUS_API_BASE_URL` is process-global.

use axum::Json;
use axum::Router;
use axum::extract::State;
use axum::http::Method;
use axum::response::{IntoResponse, Response};
use serde_json::{Value, json};
use sqlx::sqlite::SqlitePool;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

use tauri_project_lib::api::client::ApiClient;
use tauri_project_lib::app_state::{AppState, SessionAccount};
use tauri_project_lib::auth::auth_session_repo::{UpsertSession, upsert};
use tauri_project_lib::billing::payment_switch::{Funding, Stage, get_payment_switch_with, remind_if_ended, start_payment_switch_with};
use tauri_project_lib::error::AppError;

const ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";

#[derive(Clone, Default)]
struct Mock {
    /// Every method the subscription route saw, in order.
    seen: Arc<Mutex<Vec<String>>>,
    /// What GET answers; a DELETE sets it to end at the period's end.
    current: Arc<Mutex<Value>>,
}

impl Mock {
    fn methods(&self) -> Vec<String> {
        self.seen.lock().unwrap().clone()
    }
    fn set(&self, v: Value) {
        *self.current.lock().unwrap() = v;
    }
}

async fn subscription(State(m): State<Mock>, method: Method) -> Response {
    m.seen.lock().unwrap().push(method.as_str().to_owned());
    if method == Method::DELETE {
        let mut cur = m.current.lock().unwrap();
        cur["cancel_at_period_end"] = json!(true);
        let end = cur["period_end"].clone();
        return (
            axum::http::StatusCode::ACCEPTED,
            Json(json!({ "status": "canceled", "effective_at": end })),
        )
            .into_response();
    }
    Json(m.current.lock().unwrap().clone()).into_response()
}

async fn spawn_mock() -> (String, Mock) {
    let mock = Mock::default();
    let app = Router::new()
        .route("/api/drive/subscription/", axum::routing::get(subscription).delete(subscription))
        .with_state(mock.clone());
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (format!("http://{addr}"), mock)
}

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
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_address TEXT NOT NULL, \
         notification_type TEXT, notification_subtype TEXT, title_text TEXT, description TEXT, link_text TEXT, link TEXT, \
         is_unread INTEGER DEFAULT 1, creation_time INTEGER, is_deleted INTEGER DEFAULT 0, deleted_at INTEGER, release_notes TEXT)",
    )
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("CREATE TABLE IF NOT EXISTS user_preferences (preference_key TEXT PRIMARY KEY, preference_value TEXT NOT NULL, updated_at INTEGER)")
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

fn message(err: AppError) -> (String, String) {
    let v = serde_json::to_value(err).unwrap();
    (
        v["kind"].as_str().unwrap().to_owned(),
        v["message"].as_str().unwrap_or_default().to_owned(),
    )
}

/// Starter, paid by card, its period ending `end`.
fn card_plan(end: &str) -> Value {
    json!({
        "active": true, "plan": "solo", "plan_name": "Starter", "funding": "card",
        "managed_by": "console", "billed_by": "backend", "period_end": end,
        "cancel_at_period_end": false,
    })
}

#[tokio::test]
async fn step_one_cancels_once_after_reading_and_refuses_without_cancelling() {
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
    let client = ApiClient::new(reqwest::Client::new(), pool.clone());
    // Real time: the reminder reads the clock itself. The period ends in 15 days.
    let now = chrono::Utc::now().timestamp_millis();
    let end = (chrono::Utc::now() + chrono::Duration::days(15)).to_rfc3339();

    // Nothing kept: no read of the subscription at all.
    let view = get_payment_switch_with(&client, &pool, &account, now).await.unwrap();
    assert_eq!(view.stage, Stage::None);
    assert!(mock.methods().is_empty());

    // Refusals send no cancel: an unknown method, the method already in use,
    // a plan already set to end, one managed in an app store, no paid plan.
    mock.set(card_plan(&end));
    let (kind, _) = message(start_payment_switch_with(&client, &pool, &account, "paypal", now).await.unwrap_err());
    assert_eq!(kind, "Validation");
    let (kind, text) = message(start_payment_switch_with(&client, &pool, &account, "card", now).await.unwrap_err());
    assert_eq!((kind.as_str(), text.as_str()), ("Validation", "This plan is already paid by card."));
    for (key, value) in [
        ("cancel_at_period_end", json!(true)),
        ("managed_by", json!("app_store")),
        ("plan", json!("free")),
    ] {
        let mut sub = card_plan(&end);
        sub[key] = value;
        mock.set(sub);
        let (kind, _) = message(start_payment_switch_with(&client, &pool, &account, "credits", now).await.unwrap_err());
        assert_eq!(kind, "Validation", "{key}");
    }
    assert!(!mock.methods().iter().any(|m| m == "DELETE"), "a refused switch never cancels");

    // Card to Account Balance: read, then one DELETE, then the switch is kept.
    mock.set(card_plan(&end));
    mock.seen.lock().unwrap().clear();
    let view = start_payment_switch_with(&client, &pool, &account, "credits", now).await.unwrap();
    assert_eq!(mock.methods(), vec!["GET", "DELETE"]);
    assert_eq!(
        view.stage,
        Stage::Waiting {
            ends_at: Some(end.clone()),
            due: false
        }
    );
    let sw = view.switch.expect("kept");
    assert_eq!(sw.to, Funding::Credits);
    assert_eq!(sw.plan, "solo");

    // A second step 1 while the first applies is refused, with no cancel.
    mock.seen.lock().unwrap().clear();
    let (_, text) = message(start_payment_switch_with(&client, &pool, &account, "credits", now).await.unwrap_err());
    assert_eq!(text, "A payment switch is already under way.");
    assert_eq!(mock.methods(), vec!["GET"]);

    // Read back: waiting for the end date, then ended once the plan is gone.
    // The read changes nothing it reads.
    let view = get_payment_switch_with(&client, &pool, &account, now).await.unwrap();
    assert_eq!(
        view.stage,
        Stage::Waiting {
            ends_at: Some(end.clone()),
            due: false
        }
    );
    let free = json!({ "active": true, "plan": "free", "funding": "credits", "billed_by": "backend" });
    mock.set(free.clone());
    let later = now;
    let first = get_payment_switch_with(&client, &pool, &account, later).await.unwrap();
    assert_eq!(first.stage, Stage::Ended);
    assert!(!first.switch.as_ref().expect("kept").saw_ended, "a read writes nothing");
    assert_eq!(get_payment_switch_with(&client, &pool, &account, later).await.unwrap(), first);

    // The overview's reminder notes the end; a plan held again is then step 2
    // done, by how it is really paid, and stays until the page clears it.
    remind_if_ended(&pool, ACCOUNT, &free).await.unwrap();
    let mut on_balance = card_plan(&end);
    on_balance["funding"] = json!("credits");
    mock.set(on_balance);
    for _ in 0..2 {
        let view = get_payment_switch_with(&client, &pool, &account, later).await.unwrap();
        assert_eq!(view.stage, Stage::Done { funding: Funding::Credits });
    }
}
