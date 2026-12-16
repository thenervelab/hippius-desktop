//! Journey: a recovery-phrase account signs in with its phrase, sets up a
//! drive, signs out, and signs in again with the phrase pasted messily. The
//! drive still opens. A neighbour of PR #914, which changed how the drive
//! password is stored and what sign-out seals.
//!
//! Real `login_with_mnemonic` against an axum mock of the Hippius
//! challenge/verify API (the same contract as `tests/auth_commands.rs`), a
//! real SQLite file and key files under a temp `$HOME`, OS keychains off.
//! Sign-out runs the session steps of `logout_full`
//! (`seal_drive_password_before_sign_out`, then `auth_logout_internal`;
//! `tests/auth_wiring_pins.rs` pins that order there).
//!
//! One `#[tokio::test]` in this binary: it sets the process-global `$HOME`
//! and `HIPPIUS_API_BASE_URL`.

use axum::{Json, Router, http::StatusCode, response::IntoResponse, routing::post};
use serde_json::{Value, json};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use tauri::Manager;
use tokio::net::TcpListener;

use tauri_project_lib::app_state::AppState;
use tauri_project_lib::auth::account_key::account_key;
use tauri_project_lib::auth::login::login_with_mnemonic;
use tauri_project_lib::auth::logout::{auth_logout_internal, seal_drive_password_before_sign_out};
use tauri_project_lib::auth::state::AuthCapabilities;
use tauri_project_lib::crypto::store::{decrypt_with_aad, drive_password_key};
use tauri_project_lib::sync::config::{get_hcfs_config, save_hcfs_config};
use tauri_project_lib::sync::mnemonic::{get_drive_mnemonic, get_mnemonic_for_account};
use tauri_project_lib::utils::schema::ensure_table_schema;

/// Its addresses are frozen in `auth::service::tests`.
const MNEMONIC: &str = "test test test test test test test test test test test junk";
const ACCOUNT: &str = "5GmS1wtCfR4tK5SSgnZbVT4kYw5W8NmxmijcsxCQE6oLW6A8";
const DRIVE_PW: &str = "phrase account drive password";

const CHALLENGE: &str = "fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c";
const CHALLENGE_MESSAGE: &str = "Please sign this message to verify your ownership: fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c";

/// Verify like the API: only a body signed by the account's own sr25519 key
/// is accepted.
async fn verify(Json(body): Json<Value>) -> impl IntoResponse {
    let key = body["substrate_address"]
        .as_str()
        .and_then(|a| a.parse::<subxt::utils::AccountId32>().ok())
        .map(|account| subxt_signer::sr25519::PublicKey(account.0));
    let sig = body["substrate_signature"]
        .as_str()
        .and_then(|s| s.strip_prefix("0x"))
        .and_then(|s| hex::decode(s).ok())
        .and_then(|b| <[u8; 64]>::try_from(b).ok())
        .map(subxt_signer::sr25519::Signature);
    let proved = matches!((sig, key), (Some(sig), Some(key)) if subxt_signer::sr25519::verify(&sig, CHALLENGE_MESSAGE.as_bytes(), &key));
    if !proved {
        return (StatusCode::UNAUTHORIZED, Json(json!({ "error": "Invalid signature" })));
    }
    (
        StatusCode::OK,
        Json(json!({ "token": "phrase-token", "user_id": 9, "username": "phrase", "is_new": false })),
    )
}

async fn start_api() -> String {
    let router = Router::new()
        .route(
            "/api/auth/mnemonic/",
            post(|| async { Json(json!({ "challenge": CHALLENGE, "message": CHALLENGE_MESSAGE })) }),
        )
        .route("/api/auth/verify/", post(verify));
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    format!("http://{addr}")
}

async fn open_db(path: &std::path::Path) -> SqlitePool {
    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(SqliteConnectOptions::new().filename(path).create_if_missing(true))
        .await
        .unwrap();
    ensure_table_schema(&pool).await.unwrap();
    pool
}

/// A process start over the same database file.
async fn launch(db: &std::path::Path) -> tauri::App<tauri::test::MockRuntime> {
    let state = AppState::new();
    state.set_pool(open_db(db).await);
    let app = tauri::test::mock_app();
    app.manage(state);
    app
}

/// The drive password the row holds, opened with the master.
async fn row_password(pool: &SqlitePool, master: &str) -> (String, i32) {
    let (stored, version): (String, i32) = sqlx::query_as("SELECT drive_password, encryption_version FROM hcfs_config WHERE owner = ?")
        .bind(account_key(ACCOUNT))
        .fetch_one(pool)
        .await
        .unwrap();
    let key = drive_password_key(master, ACCOUNT).unwrap();
    (decrypt_with_aad(&key, &stored, ACCOUNT.as_bytes()).unwrap().to_string(), version)
}

#[tokio::test]
async fn phrase_account_signs_out_and_back_in_and_the_drive_still_opens() {
    let home = tempfile::TempDir::new().unwrap();
    let api = start_api().await;
    // SAFETY: the only test in this binary; set before anything reads them.
    unsafe {
        std::env::set_var("HOME", home.path());
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_DISABLE_MNEMONIC_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_API_BASE_URL", &api);
    }
    let db = home.path().join("hippius.db");

    // Sign in with the phrase and set up a drive.
    let app = launch(&db).await;
    let state = app.state::<AppState>();
    let login = login_with_mnemonic(state.clone(), MNEMONIC.into(), None, None)
        .await
        .expect("phrase login");
    assert_eq!(login.substrate_address, ACCOUNT);
    save_hcfs_config(state.clone(), ACCOUNT.into(), String::new(), DRIVE_PW.into())
        .await
        .expect("the drive password is saved");
    let pool = state.pool().unwrap().clone();
    assert_eq!(
        row_password(&pool, MNEMONIC).await,
        (DRIVE_PW.to_string(), 2),
        "saved encrypted under the phrase"
    );
    let key_file = home
        .path()
        .join(".hippius/drives")
        .join(account_key(ACCOUNT))
        .join("master_enc_mnemonic.json");
    assert_eq!(
        hcfs_client::auth::recover_mnemonic(&key_file, DRIVE_PW).unwrap().to_string(),
        MNEMONIC,
        "the key file opens with the drive password"
    );

    // Sign out: nothing left in memory, and nothing on disk opens the phrase.
    seal_drive_password_before_sign_out(&state, ACCOUNT).await;
    auth_logout_internal(&state, ACCOUNT).await.expect("sign-out");
    assert_eq!(state.auth.lock().unwrap().capabilities, AuthCapabilities::None);
    assert!(get_mnemonic_for_account(&state, ACCOUNT).await.is_err());
    assert_eq!(row_password(&pool, MNEMONIC).await.1, 2, "the row stays encrypted");
    drop(app);

    // Sign in again (a fresh process) with the phrase pasted messily.
    let app = launch(&db).await;
    let state = app.state::<AppState>();
    let messy = format!("  {}\n", MNEMONIC.replace(' ', " \t\n ").replacen("test", "TEST", 2));
    let again = login_with_mnemonic(state.clone(), messy, None, None).await.expect("messy phrase logs in");
    assert_eq!(again.substrate_address, ACCOUNT, "the same account");
    assert_eq!(
        get_drive_mnemonic(state.clone(), ACCOUNT.into()).await.unwrap(),
        MNEMONIC,
        "the session holds the canonical phrase"
    );
    let config = get_hcfs_config(state.clone(), ACCOUNT.into()).await.unwrap();
    assert!(config.has_password, "drive setup does not ask again");
    let pool = state.pool().unwrap().clone();
    assert_eq!(row_password(&pool, MNEMONIC).await.0, DRIVE_PW, "sync reads the same drive password");
}
