//! The Storage & Plan commands ported from Drive web, through the real
//! `ApiClient` against a stand-in billing API: a card top up (amount to the
//! cent, return links, the payment-link check), switching how a plan is paid,
//! the invoices list and PDF, and the invoice details.
//!
//! One test: `HIPPIUS_API_BASE_URL` is process-global.

use axum::body::Bytes;
use axum::extract::{Path, Query, State};
use axum::http::{Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use serde_json::{Value, json};
use sqlx::sqlite::SqlitePool;
use std::collections::HashMap;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;

use tauri_project_lib::api::client::ApiClient;
use tauri_project_lib::app_state::{AppState, SessionAccount};
use tauri_project_lib::auth::auth_session_repo::{UpsertSession, upsert};
use tauri_project_lib::billing::drive_plans::set_drive_funding_with;
use tauri_project_lib::billing::invoices::{get_invoices_with, save_invoice_pdf_with, update_billing_profile_with};
use tauri_project_lib::billing::top_up::start_card_top_up_with;
use tauri_project_lib::error::AppError;

const ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
const PDF: &[u8] = b"%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n";

#[derive(Clone, Default)]
struct Mock {
    /// Every request body (or query) the API saw, with its method and path.
    seen: Arc<Mutex<Vec<(String, String, Value)>>>,
    /// The checkout link the top up answers with.
    link: Arc<Mutex<String>>,
    /// The PDF bytes the invoice route answers with.
    pdf: Arc<Mutex<Vec<u8>>>,
    /// No card is saved at Stripe: a switch to card answers 409.
    no_card: Arc<Mutex<bool>>,
}

impl Mock {
    fn saw(&self, method: &str, path: &str, body: Value) {
        self.seen.lock().unwrap().push((method.into(), path.into(), body));
    }
    fn last(&self) -> (String, String, Value) {
        self.seen.lock().unwrap().last().cloned().expect("a request")
    }
    fn count(&self) -> usize {
        self.seen.lock().unwrap().len()
    }
}

async fn checkout(State(m): State<Mock>, Json(body): Json<Value>) -> Response {
    m.saw("POST", "checkout", body);
    Json(json!({ "session_id": "cs_1", "checkout_url": m.link.lock().unwrap().clone() })).into_response()
}

async fn subscription(State(m): State<Mock>, method: Method, Json(body): Json<Value>) -> Response {
    m.saw(method.as_str(), "subscription", body.clone());
    if *m.no_card.lock().unwrap() && body["funding"] == "card" {
        return (StatusCode::CONFLICT, "no card").into_response();
    }
    Json(json!({ "active": true, "plan": "solo", "funding": body["funding"] })).into_response()
}

async fn invoices(State(m): State<Mock>, Query(q): Query<HashMap<String, String>>) -> Response {
    m.saw("GET", "invoices", json!(q));
    Json(json!({ "results": [{ "id": 7, "number": "HIP-2026-0007" }], "count": 1, "next": null, "previous": null })).into_response()
}

async fn invoice_pdf(State(m): State<Mock>, Path(id): Path<u64>) -> Response {
    m.saw("GET", "pdf", json!(id));
    if id == 404 {
        return (StatusCode::NOT_FOUND, "missing").into_response();
    }
    (
        StatusCode::OK,
        [("content-type", "application/pdf")],
        Bytes::from(m.pdf.lock().unwrap().clone()),
    )
        .into_response()
}

async fn profile(State(m): State<Mock>, Json(body): Json<Value>) -> Response {
    m.saw("PUT", "profile", body.clone());
    let mut out = body;
    out["updated_at"] = json!("2026-12-17T12:00:00Z");
    Json(out).into_response()
}

async fn spawn_mock() -> (String, Mock) {
    let mock = Mock::default();
    let app = Router::new()
        .route("/api/billing/stripe/create-checkout-session/", post(checkout))
        .route("/api/drive/subscription/", axum::routing::patch(subscription))
        .route("/api/billing/invoices/", get(invoices))
        .route("/api/billing/invoices/{id}/pdf/", get(invoice_pdf))
        .route("/api/billing/profile/", axum::routing::put(profile))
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

fn kind(err: AppError) -> String {
    serde_json::to_value(err).unwrap()["kind"].as_str().unwrap().to_string()
}

#[tokio::test]
async fn the_storage_and_plan_commands_send_what_drive_web_sends_and_refuse_what_they_must() {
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

    // A card top up: the amount to the cent, Stripe sends the browser back to
    // the page given with the outcome, and a genuine Stripe link comes back.
    *mock.link.lock().unwrap() = "https://checkout.stripe.com/c/pay/cs_live_1".into();
    let out = start_card_top_up_with(&client, &account, "25.5", Some("https://drive.hippius.com/billing".into()))
        .await
        .unwrap();
    assert_eq!(out["checkout_url"], "https://checkout.stripe.com/c/pay/cs_live_1");
    let (_, _, body) = mock.last();
    assert_eq!(body["amount"], "25.50");
    assert_eq!(body["success_url"], "https://drive.hippius.com/billing?topup=success");
    assert_eq!(body["cancel_url"], "https://drive.hippius.com/billing?topup=cancel");

    // A link that is not Stripe's is refused, in Rust's words.
    *mock.link.lock().unwrap() = "https://checkout.stripe.com.example.net/c/pay/cs_1".into();
    let err = start_card_top_up_with(&client, &account, "25", None).await.unwrap_err();
    assert_eq!(kind(err), "UntrustedPaymentLink");

    // An amount Stripe would refuse never reaches the API.
    let before = mock.count();
    for bad in ["5", "12.345", "abc"] {
        let err = start_card_top_up_with(&client, &account, bad, None).await.unwrap_err();
        assert_eq!(kind(err), "Validation", "{bad}");
    }
    assert_eq!(mock.count(), before, "a refused amount sends nothing");

    // Switching how renewals are paid is a PATCH with only `funding`.
    let out = set_drive_funding_with(&client, &account, "card").await.unwrap();
    assert_eq!(out["funding"], "card");
    assert_eq!(mock.last(), ("PATCH".into(), "subscription".into(), json!({ "funding": "card" })));
    let before = mock.count();
    assert_eq!(kind(set_drive_funding_with(&client, &account, "stripe").await.unwrap_err()), "Validation");
    assert_eq!(mock.count(), before);
    // No card saved: the 409 is said as the one thing to do about it.
    *mock.no_card.lock().unwrap() = true;
    let err = serde_json::to_value(set_drive_funding_with(&client, &account, "card").await.unwrap_err()).unwrap();
    assert_eq!(err["kind"], "Validation");
    assert_eq!(err["message"], tauri_project_lib::billing::drive_plans::NO_SAVED_CARD);
    // A move to the balance is never read as a missing card.
    assert!(set_drive_funding_with(&client, &account, "credits").await.is_ok());

    // Invoices: the page and its size, bounded.
    let out = get_invoices_with(&client, &account, Some(2), Some(500)).await.unwrap();
    assert_eq!(out["count"], 1);
    assert_eq!(mock.last().2, json!({ "page": "2", "page_size": "100" }));

    // The invoice details: only the printed fields, trimmed.
    let out = update_billing_profile_with(&client, &account, &json!({ "company_name": " Acme ", "country": "de", "is_staff": true }))
        .await
        .unwrap();
    assert_eq!(out["company_name"], "Acme");
    let sent = mock.last().2;
    assert_eq!(sent["country"], "DE");
    assert!(sent.get("is_staff").is_none());

    // An invoice PDF is written whole where the dialog said, never over a
    // file already there, and only when it is a PDF.
    let dir = tempfile::tempdir().unwrap();
    let dest = dir.path().join("HIP-2026-0007.pdf");
    *mock.pdf.lock().unwrap() = PDF.to_vec();
    save_invoice_pdf_with(&client, &account, 7, dest.to_str().unwrap()).await.unwrap();
    assert_eq!(std::fs::read(&dest).unwrap(), PDF);
    assert_eq!(
        kind(save_invoice_pdf_with(&client, &account, 7, dest.to_str().unwrap()).await.unwrap_err()),
        "Validation"
    );

    let not_pdf = dir.path().join("not.pdf");
    *mock.pdf.lock().unwrap() = b"<html>login</html>".to_vec();
    assert_eq!(
        kind(save_invoice_pdf_with(&client, &account, 7, not_pdf.to_str().unwrap()).await.unwrap_err()),
        "Validation"
    );
    assert!(!not_pdf.exists(), "nothing is left behind");

    let before = mock.count();
    for bad in ["relative.pdf", "/tmp/../etc/x.pdf"] {
        assert_eq!(
            kind(save_invoice_pdf_with(&client, &account, 7, bad).await.unwrap_err()),
            "Validation",
            "{bad}"
        );
    }
    let txt = dir.path().join("invoice.txt");
    assert_eq!(
        kind(save_invoice_pdf_with(&client, &account, 7, txt.to_str().unwrap()).await.unwrap_err()),
        "Validation"
    );
    assert_eq!(mock.count(), before, "a refused destination downloads nothing");

    let missing = dir.path().join("missing.pdf");
    assert!(save_invoice_pdf_with(&client, &account, 404, missing.to_str().unwrap()).await.is_err());
    assert!(!missing.exists());
}
