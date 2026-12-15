//! End-to-end journeys for the drive password and the account's master key
//! (PR #914): first drive setup, an older install whose drive password was
//! stored unencrypted, a computer without a keychain, setting and changing
//! the unlock password, the sign-out warning, and saving a drive password
//! while the key is locked.
//!
//! Each journey runs the real command bodies, in the order the app calls
//! them, across sign-in, sign-out and restart. Only the outer edge is
//! replaced:
//! - hcfs-server's `/v1/mnemonic-blob` is an axum mock ([`HcfsServer`]);
//! - Tauri is the mock runtime, so commands that take an `AppHandle` run as
//!   they do in the app, except that starting sync after an unlock is
//!   recorded instead of run (`recovery::post_unlock_sync_requests`);
//! - the OS keychain is disabled; an account that needs a keychain hit at
//!   the next launch opts into `recovery::keychain_mirror::serve_as_keychain`,
//!   which `session_restore` reads and sign-out deletes;
//! - `$HOME` is a temp dir and the database a real SQLite file in it.
//!
//! A restart is a fresh `AppState` over the same database file and `$HOME`,
//! brought up by the real `restore_session`. Sign-out runs the two steps
//! `logout_full` runs for the session (`seal_drive_password_before_sign_out`,
//! then `auth_logout_internal`); `tests/auth_wiring_pins.rs` pins
//! `logout_full` to that order.
//!
//! These live in the crate rather than `tests/` because the seams they need
//! (the keychain mirror, the recorded sync start, `pub(crate)` readers such
//! as `get_drive_password`) exist only in the crate's own test build.

#![cfg(test)]
#![expect(
    clippy::await_holding_lock,
    reason = "every journey holds HOME_LOCK across awaits on a current-thread runtime; see test_helpers.rs"
)]

use std::net::SocketAddr;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::extract::State as AxumState;
use axum::http::{HeaderMap, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use sqlx::SqlitePool;
use tauri::{Listener, Manager};

use crate::app_state::AppState;
use crate::auth::account_key::account_key;
use crate::auth::state::AuthCapabilities;
use crate::error::{AppError, NotReadyKind};
use crate::recovery::{RecoveryGateState, keychain_mirror, post_unlock_sync_requests};

type MockApp = tauri::App<tauri::test::MockRuntime>;

const TOKEN: &str = "journey-bearer-token";
/// The account's master on every journey that starts from an existing key.
const MASTER: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
/// Some other valid seed.
const OTHER_SEED: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";
/// The drive password an older build stored unencrypted.
const LEGACY_PW: &str = "the legacy drive password";
const UNLOCK_PW: &str = "Violet-Octopus-Hammer-Spruce-41";
const CHANGED_PW: &str = "Copper-Lantern-Meadow-Quartz-77";

// ───────────────────────────── hcfs-server mock ─────────────────────────────

/// `/v1/mnemonic-blob` as hcfs-server serves it to a bearer: 404 until a
/// blob is posted, then that blob. `down` answers 503.
#[derive(Default)]
struct HcfsServer {
    blob: Mutex<Option<serde_json::Value>>,
    gets: AtomicUsize,
    posts: AtomicUsize,
    down: AtomicBool,
}

impl HcfsServer {
    fn has_blob(&self) -> bool {
        self.blob.lock().unwrap().is_some()
    }

    fn set_blob(&self, sealed: &hcfs_client::mnemonic_blob::SealedBlob) {
        *self.blob.lock().unwrap() = Some(serde_json::to_value(sealed).unwrap());
    }

    fn blob(&self) -> hcfs_client::mnemonic_blob::SealedBlob {
        serde_json::from_value(self.blob.lock().unwrap().clone().expect("a blob on the server")).unwrap()
    }
}

fn bearer_ok(headers: &HeaderMap) -> bool {
    headers.get("authorization").and_then(|v| v.to_str().ok()) == Some(&format!("Bearer {TOKEN}"))
}

async fn get_blob(AxumState(server): AxumState<Arc<HcfsServer>>, headers: HeaderMap) -> Response {
    server.gets.fetch_add(1, Ordering::SeqCst);
    if !bearer_ok(&headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    if server.down.load(Ordering::SeqCst) {
        return StatusCode::SERVICE_UNAVAILABLE.into_response();
    }
    match server.blob.lock().unwrap().clone() {
        Some(mut blob) => {
            blob["updatedAt"] = serde_json::json!("2026-12-01T00:00:00Z");
            Json(blob).into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

async fn post_blob(AxumState(server): AxumState<Arc<HcfsServer>>, headers: HeaderMap, Json(body): Json<serde_json::Value>) -> Response {
    if !bearer_ok(&headers) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    server.posts.fetch_add(1, Ordering::SeqCst);
    *server.blob.lock().unwrap() = Some(body);
    Json(serde_json::json!({ "status": "ok" })).into_response()
}

async fn start_server() -> (Arc<HcfsServer>, String) {
    let server = Arc::new(HcfsServer::default());
    let router = Router::new()
        .route("/v1/mnemonic-blob", get(get_blob).post(post_blob))
        .with_state(server.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr: SocketAddr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, router).await.unwrap();
    });
    (server, format!("http://{addr}"))
}

// ───────────────────────────── the computer ─────────────────────────────

/// One computer: `$HOME`, the database file in it, and the server it talks to.
struct Computer {
    _home: tempfile::TempDir,
    _home_guard: std::sync::MutexGuard<'static, ()>,
    db: PathBuf,
    server: Arc<HcfsServer>,
    url: String,
    account: &'static str,
}

impl Computer {
    async fn new(account: &'static str) -> Self {
        // SAFETY: test-only, process-global flags set to a constant value,
        // the same pattern as `auth::logout::tests`.
        unsafe {
            std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
            std::env::set_var("HIPPIUS_DISABLE_MNEMONIC_KEYCHAIN", "1");
        }
        let home = tempfile::TempDir::new().unwrap();
        let home_guard = crate::test_helpers::set_test_home(home.path());
        keychain_mirror::forget(account);
        let (server, url) = start_server().await;
        let db = home.path().join("hippius.db");
        Self {
            _home: home,
            _home_guard: home_guard,
            db,
            server,
            url,
            account,
        }
    }

    /// Open the database file as a fresh process would.
    async fn pool(&self) -> SqlitePool {
        let options = sqlx::sqlite::SqliteConnectOptions::new().filename(&self.db).create_if_missing(true);
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(4)
            .connect_with(options)
            .await
            .unwrap();
        crate::utils::schema::ensure_table_schema(&pool).await.unwrap();
        pool
    }

    /// A process start: a fresh `AppState` over the same database and HOME,
    /// nobody signed in yet.
    async fn launch(&self) -> MockApp {
        let state = AppState::new();
        state.set_pool(self.pool().await);
        let app = tauri::test::mock_app();
        app.manage(state);
        app
    }

    /// The hcfs_config row a device pointed at this server starts from (what
    /// `seed_hcfs_server_url_if_missing` writes, with the server's URL), so
    /// nothing races the real regions.
    async fn point_at_server(&self, pool: &SqlitePool) {
        sqlx::query("INSERT OR IGNORE INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, ?, '', 0)")
            .bind(account_key(self.account))
            .bind(&self.url)
            .execute(pool)
            .await
            .unwrap();
    }

    /// What an older build left on disk for a Google account that set up a
    /// drive: the master file under the drive password, that password in the
    /// row unencrypted, one own drive whose folder seal the master derives,
    /// and a signed-in session.
    async fn older_install(&self) {
        let pool = self.pool().await;
        let master_path = self.master_path();
        std::fs::create_dir_all(master_path.parent().unwrap()).unwrap();
        hcfs_client::auth::save_encrypted_mnemonic(&master_path, MASTER, LEGACY_PW).unwrap();
        sqlx::query("INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, ?, ?, 0)")
            .bind(account_key(self.account))
            .bind(&self.url)
            .bind(LEGACY_PW)
            .execute(&pool)
            .await
            .unwrap();
        self.add_own_drive(&pool, "docs", LEGACY_PW).await;
        self.persist_session(&pool, "google").await;
        pool.close().await;
    }

    async fn add_own_drive(&self, pool: &SqlitePool, label: &str, drive_pw: &str) {
        sqlx::query("INSERT INTO sync_paths (owner, path, type, label, timestamp) VALUES (?, ?, 'private', ?, 0)")
            .bind(account_key(self.account))
            .bind(format!("/nonexistent/journey/{label}"))
            .bind(label)
            .execute(pool)
            .await
            .unwrap();
        let dir = crate::sync::mnemonic::config_dir_for_folder(self.account, label).unwrap();
        std::fs::create_dir_all(&dir).unwrap();
        let phrase = hcfs_client::drive::keys::derive_folder_mnemonic(MASTER, label).unwrap();
        hcfs_client::auth::save_encrypted_mnemonic(dir.join("enc_mnemonic.json"), &phrase, drive_pw).unwrap();
    }

    /// The session row and API token a sign-in leaves behind.
    async fn persist_session(&self, pool: &SqlitePool, provider: &str) {
        crate::auth::auth_session_repo::upsert(
            pool,
            crate::auth::auth_session_repo::UpsertSession {
                substrate_address: self.account,
                token: TOKEN,
                token_expiry_ms: chrono::Utc::now().timestamp_millis() + 86_400_000,
                user_id: Some(7),
                username: "journey",
                provider,
                email: None,
                logout_time_minutes: None,
            },
        )
        .await
        .unwrap();
        crate::auth::tokens::save_api_token(pool, self.account, TOKEN).await.unwrap();
    }

    fn master_path(&self) -> PathBuf {
        crate::sync::mnemonic::master_mnemonic_path(self.account).unwrap()
    }

    /// The seed `master_enc_mnemonic.json` holds under `password`, if it opens.
    fn master_file_opens_with(&self, password: &str) -> Option<String> {
        hcfs_client::auth::recover_mnemonic(self.master_path(), password)
            .ok()
            .map(|m| m.to_string())
    }
}

fn state(app: &MockApp) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

/// Every `oauth_recovery_check_needed` payload, i.e. which recovery dialog
/// the frontend is told to show.
fn recovery_dialogs(app: &MockApp) -> Arc<Mutex<Vec<String>>> {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let sink = seen.clone();
    app.listen_any("oauth_recovery_check_needed", move |event| {
        let payload: serde_json::Value = serde_json::from_str(event.payload()).unwrap();
        sink.lock()
            .unwrap()
            .push(payload["recommendedFlow"].as_str().unwrap_or_default().to_string());
    });
    seen
}

fn last_dialog(seen: &Arc<Mutex<Vec<String>>>) -> Option<String> {
    seen.lock().unwrap().last().cloned()
}

/// Sign in with Google: the server vouched for the account and the app
/// commits the sign-in (`complete_oauth_flow` / `confirm_oauth_sign_in`).
async fn sign_in_with_google(app: &MockApp, account: &str) {
    crate::auth::oauth::commit_sign_in(app.handle(), &state(app), crate::auth::oauth::SignedInAccount::for_test(account, TOKEN))
        .await
        .expect("sign-in commits");
}

/// The session part of `logout_full`.
async fn sign_out(app: &MockApp, account: &str) {
    crate::auth::logout::seal_drive_password_before_sign_out(&state(app), account).await;
    crate::auth::logout::auth_logout_internal(&state(app), account)
        .await
        .expect("sign-out clears the session");
}

async fn restore(app: &MockApp) -> crate::auth::session_restore::SessionRestoreResult {
    crate::auth::session_restore::restore_session(app.handle().clone(), state(app))
        .await
        .expect("restore runs")
}

async fn drive_row(pool: &SqlitePool, account: &str) -> Option<(String, i32)> {
    sqlx::query_as("SELECT drive_password, encryption_version FROM hcfs_config WHERE owner = ?")
        .bind(account_key(account))
        .fetch_optional(pool)
        .await
        .unwrap()
}

/// The drive password sync init reads, through the master.
async fn drive_password_for_sync(app: &MockApp, account: &str) -> Result<String, AppError> {
    let master = crate::sync::mnemonic::get_mnemonic_for_account(&state(app), account).await?;
    let pw = crate::sync::config::get_drive_password(state(app).pool()?, account, Some(&master)).await?;
    Ok(pw.to_string())
}

/// Every own drive's folder seal opens under the row's password to the
/// folder key `master` derives.
async fn folder_seals_match(app: &MockApp, account: &str, master: &str) {
    crate::recovery::validate_folders_for_journey(state(app).pool().unwrap(), account, master)
        .await
        .expect("every folder seal matches the master under the row's password");
}

/// A fresh process's view: nobody signed in, nothing cached. Can the master
/// be rebuilt from what is on disk?
async fn master_rebuildable_from_disk(c: &Computer) -> bool {
    let app = c.launch().await;
    crate::sync::mnemonic::get_mnemonic_for_account(&state(&app), c.account).await.is_ok()
}

/// Drive `fut` until it parks (it must not finish within a short window).
async fn assert_parked<F: std::future::Future + Unpin>(fut: &mut F, what: &str) {
    assert!(
        tokio::time::timeout(Duration::from_millis(100), fut).await.is_err(),
        "{what} must wait for the unlock"
    );
}

fn is_unrecoverable(e: &AppError) -> bool {
    matches!(e, AppError::NotReady(NotReadyKind::MasterMnemonicUnrecoverable))
}

// ───────────────────────────── journeys ─────────────────────────────

/// First drive setup with Google on a computer with no Hippius data. The
/// drive password chosen before the account has a master is held in memory
/// only; finishing "Protect your account" mints the master, and the recovery
/// password it seals wins over the held one. Sync starts, and after a
/// restart the drive still opens without asking.
#[tokio::test]
async fn first_drive_setup_with_google_then_restart() {
    const ACCOUNT: &str = "5JourneyFirstSetupWithGoogle000000000000000000";
    let c = Computer::new(ACCOUNT).await;
    keychain_mirror::serve_as_keychain(ACCOUNT);
    c.point_at_server(&c.pool().await).await;

    let app = c.launch().await;
    let dialogs = recovery_dialogs(&app);
    sign_in_with_google(&app, ACCOUNT).await;
    assert_eq!(last_dialog(&dialogs).as_deref(), Some("signup"), "a new account is asked to protect it");
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);

    // Drive setup first: no master yet, so nothing is written.
    crate::sync::config::save_hcfs_config(state(&app), ACCOUNT.into(), c.url.clone(), "first drive pw".into())
        .await
        .expect("the drive password is accepted");
    let pool = state(&app).pool().unwrap().clone();
    assert_eq!(
        drive_row(&pool, ACCOUNT).await.map(|r| r.0),
        Some(String::new()),
        "nothing written to the row"
    );
    assert!(!c.master_path().exists(), "no key on disk yet");
    let config = crate::sync::config::get_hcfs_config(state(&app), ACCOUNT.into()).await.unwrap();
    assert!(config.has_password, "the setup dialog does not ask again this session");

    // Sync init waits for the account to be protected.
    let ensure = crate::sync::mnemonic::ensure_sync_mnemonic(state(&app), ACCOUNT.into());
    tokio::pin!(ensure);
    assert_parked(&mut ensure, "sync's master resolution").await;

    crate::recovery::seal_and_upload_mnemonic(app.handle().clone(), state(&app), UNLOCK_PW.into())
        .await
        .expect("protecting the account mints and uploads the master");
    assert_eq!(c.server.posts.load(Ordering::SeqCst), 1);
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Resolved);
    ensure.await.expect("sync's master resolution proceeds");

    let master = state(&app).auth.lock().unwrap().mnemonic.clone().expect("the session holds the master");
    let opened = hcfs_client::mnemonic_blob::open_mnemonic(&c.server.blob(), UNLOCK_PW, ACCOUNT).unwrap();
    assert_eq!(opened.as_str(), master.as_str(), "the server copy is this master");
    let (_, version) = drive_row(&pool, ACCOUNT).await.unwrap();
    assert_eq!(version, 2, "the row is encrypted");
    assert_eq!(
        drive_password_for_sync(&app, ACCOUNT).await.unwrap(),
        UNLOCK_PW,
        "the recovery password wins"
    );
    assert_eq!(c.master_file_opens_with(UNLOCK_PW).as_deref(), Some(master.as_str()));
    assert!(
        state(&app).auth.lock().unwrap().pending_drive_password_for(ACCOUNT).is_none(),
        "the held copy is gone"
    );
    // (the first process stays alive until the end of the test: the parked future borrows it)

    // Quit and reopen: the keychain copy opens the drive without asking.
    let app = c.launch().await;
    let dialogs = recovery_dialogs(&app);
    let restored = restore(&app).await;
    assert!(restored.authenticated);
    assert_eq!(last_dialog(&dialogs).as_deref(), Some("proceed"));
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Skipped, "nothing to unlock");
    crate::sync::mnemonic::ensure_sync_mnemonic(state(&app), ACCOUNT.into()).await.unwrap();
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), UNLOCK_PW);
}

/// First drive setup on a Google session whose recovery gate is open (the
/// state in which sync mints the master itself): the held password is
/// written encrypted once the master exists, the key file is saved under it,
/// and a restart opens the drive through the keychain copy.
#[tokio::test]
async fn first_drive_setup_mints_and_writes_the_held_password() {
    const ACCOUNT: &str = "5JourneyFirstSetupMintsTheMaster00000000000000";
    let c = Computer::new(ACCOUNT).await;
    keychain_mirror::serve_as_keychain(ACCOUNT);
    let pool = c.pool().await;
    c.persist_session(&pool, "google").await;
    let app = c.launch().await;
    state(&app).set_active_account(ACCOUNT, AuthCapabilities::OAuthOnly).unwrap();

    crate::sync::config::save_hcfs_config(state(&app), ACCOUNT.into(), c.url.clone(), "first drive pw".into())
        .await
        .unwrap();
    assert_eq!(drive_row(&pool, ACCOUNT).await, None, "nothing written before the master exists");
    assert!(!c.master_path().exists());

    crate::sync::mnemonic::ensure_sync_mnemonic(state(&app), ACCOUNT.into())
        .await
        .expect("sync mints the first master");
    let master = state(&app).auth.lock().unwrap().mnemonic.clone().unwrap();
    let (stored, version) = drive_row(&pool, ACCOUNT).await.expect("the row is written");
    assert_eq!(version, 2);
    assert!(!stored.contains("first drive pw"), "the password never reaches disk in clear");
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), "first drive pw");
    assert_eq!(c.master_file_opens_with("first drive pw").as_deref(), Some(master.as_str()));
    assert_eq!(keychain_mirror::last(ACCOUNT).as_deref().map(String::as_str), Some(master.as_str()));
    drop(app);

    let app = c.launch().await;
    assert!(restore(&app).await.authenticated);
    assert_eq!(
        drive_password_for_sync(&app, ACCOUNT).await.unwrap(),
        "first drive pw",
        "the drive opens after a restart without a password"
    );
}

/// An older install whose drive password was stored unencrypted, and whose
/// key has no copy on the server:
/// 1. the first launch on this build encrypts the row and keeps the master
///    in the keychain, with no prompt;
/// 2. a second launch still opens the drive without a password;
/// 3. signing out leaves nothing that opens the master without the user;
/// 4. signing back in asks for the password on this computer (no server
///    copy) and parks sync;
/// 5. a wrong password changes nothing; the right one opens the drive and
///    starts sync in the same session.
#[tokio::test]
async fn older_install_with_an_unencrypted_drive_password() {
    const ACCOUNT: &str = "5JourneyOlderInstallUnencryptedRow000000000000";
    let c = Computer::new(ACCOUNT).await;
    keychain_mirror::serve_as_keychain(ACCOUNT);
    c.older_install().await;

    // 1. First launch on this build.
    let app = c.launch().await;
    assert!(restore(&app).await.authenticated);
    assert_eq!(
        drive_password_for_sync(&app, ACCOUNT).await.unwrap(),
        LEGACY_PW,
        "sync carries on with no prompt"
    );
    let pool = state(&app).pool().unwrap().clone();
    let (stored, version) = drive_row(&pool, ACCOUNT).await.unwrap();
    assert_eq!(version, 2, "the row is encrypted on first use");
    assert_ne!(stored, LEGACY_PW);
    assert_eq!(keychain_mirror::last(ACCOUNT).as_deref().map(String::as_str), Some(MASTER));
    drop(app);

    // 2. Second launch: through the keychain copy, still no password
    //    prompt. (With no server copy the account is still offered "Protect
    //    your account", as before this build; sync init does not wait on it.)
    let app = c.launch().await;
    let dialogs = recovery_dialogs(&app);
    assert!(restore(&app).await.authenticated);
    assert_eq!(last_dialog(&dialogs).as_deref(), Some("signup"), "not an unlock prompt");
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), LEGACY_PW);

    // 3. Sign out.
    sign_out(&app, ACCOUNT).await;
    assert!(keychain_mirror::keychain_read(ACCOUNT).is_none(), "the keychain copy is deleted");
    drop(app);
    assert!(!master_rebuildable_from_disk(&c).await, "nothing on disk opens the master alone");

    // 4. Sign back in: no copy on the server, so unlock on this computer.
    let app = c.launch().await;
    let dialogs = recovery_dialogs(&app);
    sign_in_with_google(&app, ACCOUNT).await;
    assert_eq!(last_dialog(&dialogs).as_deref(), Some("unlock_local"));
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);
    let ensure = crate::sync::mnemonic::ensure_sync_mnemonic(state(&app), ACCOUNT.into());
    tokio::pin!(ensure);
    assert_parked(&mut ensure, "sync").await;

    // 5. A wrong password changes nothing.
    let pool = state(&app).pool().unwrap().clone();
    let file_before = std::fs::read(c.master_path()).unwrap();
    let row_before = drive_row(&pool, ACCOUNT).await;
    let requests_before = post_unlock_sync_requests::count(ACCOUNT);
    let err = crate::recovery::unlock_with_local_password(app.handle().clone(), state(&app), ACCOUNT.into(), "not it".into())
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::WrongUnlockPassword), "got {err:?}");
    assert_eq!(err.to_string(), "Wrong password. Try again.");
    assert_eq!(std::fs::read(c.master_path()).unwrap(), file_before);
    assert_eq!(drive_row(&pool, ACCOUNT).await, row_before);
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);
    assert_eq!(post_unlock_sync_requests::count(ACCOUNT), requests_before);
    assert_parked(&mut ensure, "sync after a wrong password").await;

    // The right one opens the drive, and sync starts in this session.
    crate::recovery::unlock_with_local_password(app.handle().clone(), state(&app), ACCOUNT.into(), LEGACY_PW.into())
        .await
        .expect("the password the key is saved under unlocks it");
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Resolved);
    ensure.await.expect("sync's master resolution proceeds");
    assert_eq!(post_unlock_sync_requests::count(ACCOUNT), requests_before + 1, "sync init is started");
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), LEGACY_PW);
    folder_seals_match(&app, ACCOUNT, MASTER).await;
    assert_eq!(c.server.posts.load(Ordering::SeqCst), 0, "nothing is uploaded");
}

/// An older install that signs out on its first launch of this build,
/// before anything opened the master: sign-out encrypts the row itself.
/// When the server does hold a copy, signing back in asks for the unlock
/// password instead, and unlocking with it opens the drive.
#[tokio::test]
async fn older_install_signs_out_at_once_and_unlocks_from_the_server() {
    const ACCOUNT: &str = "5JourneyOlderInstallSignsOutAtOnce000000000000";
    let c = Computer::new(ACCOUNT).await;
    c.older_install().await;

    let app = c.launch().await;
    state(&app).set_active_account(ACCOUNT, AuthCapabilities::OAuthOnly).unwrap();
    let pool = state(&app).pool().unwrap().clone();
    assert_eq!(drive_row(&pool, ACCOUNT).await.unwrap().1, 0, "still unencrypted");
    sign_out(&app, ACCOUNT).await;
    assert_eq!(drive_row(&pool, ACCOUNT).await.unwrap().1, 2, "sign-out encrypted the row");
    drop(app);
    assert!(!master_rebuildable_from_disk(&c).await);

    // The account's key was saved to the server from another device.
    let sealed = hcfs_client::mnemonic_blob::seal_mnemonic(MASTER, LEGACY_PW, ACCOUNT).unwrap();
    c.server.set_blob(&sealed);

    let app = c.launch().await;
    let dialogs = recovery_dialogs(&app);
    sign_in_with_google(&app, ACCOUNT).await;
    assert_eq!(last_dialog(&dialogs).as_deref(), Some("unlock"));
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);

    let err = crate::recovery::recover_mnemonic(app.handle().clone(), state(&app), "not it".into())
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::WrongUnlockPassword), "got {err:?}");
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);

    let before = post_unlock_sync_requests::count(ACCOUNT);
    crate::recovery::recover_mnemonic(app.handle().clone(), state(&app), LEGACY_PW.into())
        .await
        .expect("the server copy opens with the unlock password");
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Resolved);
    assert_eq!(post_unlock_sync_requests::count(ACCOUNT), before + 1);
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), LEGACY_PW);
    folder_seals_match(&app, ACCOUNT, MASTER).await;
}

/// A computer without a working keychain: after the first launch encrypts
/// the row, the next launch cannot open the master on its own. It asks for
/// the password (it does not open silently, and sync waits); after the
/// unlock, sync resumes in the same session.
#[tokio::test]
async fn a_computer_without_a_keychain_asks_after_a_restart() {
    const ACCOUNT: &str = "5JourneyComputerWithoutAKeychain00000000000000";
    let c = Computer::new(ACCOUNT).await;
    // No `serve_as_keychain`: the keychain is disabled and nothing stands in.
    c.older_install().await;

    let app = c.launch().await;
    assert!(restore(&app).await.authenticated);
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), LEGACY_PW);
    drop(app);

    let app = c.launch().await;
    let dialogs = recovery_dialogs(&app);
    assert!(restore(&app).await.authenticated, "the session itself is restored");
    assert_eq!(last_dialog(&dialogs).as_deref(), Some("unlock_local"));
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending, "the gate is parked, not opened");
    let err = drive_password_for_sync(&app, ACCOUNT).await.unwrap_err();
    assert!(is_unrecoverable(&err), "the drive does not open without the password: {err:?}");

    let ensure = crate::sync::mnemonic::ensure_sync_mnemonic(state(&app), ACCOUNT.into());
    tokio::pin!(ensure);
    assert_parked(&mut ensure, "sync").await;
    let before = post_unlock_sync_requests::count(ACCOUNT);
    crate::recovery::unlock_with_local_password(app.handle().clone(), state(&app), ACCOUNT.into(), LEGACY_PW.into())
        .await
        .unwrap();
    ensure.await.expect("sync resumes in the same session");
    assert_eq!(post_unlock_sync_requests::count(ACCOUNT), before + 1);
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), LEGACY_PW);
}

/// Set an unlock password in Settings, then change it. After a restart the
/// new password opens the server copy, the key file and the row, the old one
/// is refused everywhere, and every drive's folder seal still matches.
#[tokio::test]
async fn set_then_change_the_unlock_password() {
    const ACCOUNT: &str = "5JourneySetThenChangeUnlockPassword00000000000";
    let c = Computer::new(ACCOUNT).await;
    c.older_install().await;
    let app = c.launch().await;
    assert!(restore(&app).await.authenticated);
    drive_password_for_sync(&app, ACCOUNT).await.unwrap();

    // Settings → Set Unlock Password.
    crate::recovery::seal_and_upload_mnemonic(app.handle().clone(), state(&app), UNLOCK_PW.into())
        .await
        .expect("the unlock password is set");
    assert_eq!(
        hcfs_client::mnemonic_blob::open_mnemonic(&c.server.blob(), UNLOCK_PW, ACCOUNT)
            .unwrap()
            .as_str(),
        MASTER
    );
    assert_eq!(c.master_file_opens_with(UNLOCK_PW).as_deref(), Some(MASTER));
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), UNLOCK_PW);
    folder_seals_match(&app, ACCOUNT, MASTER).await;

    // Settings → Change Unlock Password.
    let wrong = crate::recovery::change_recovery_password(state(&app), "not it".into(), CHANGED_PW.into())
        .await
        .err()
        .expect("a wrong current password is refused");
    assert!(matches!(wrong, AppError::WrongUnlockPassword), "got {wrong:?}");
    let result = crate::recovery::change_recovery_password(state(&app), UNLOCK_PW.into(), CHANGED_PW.into())
        .await
        .expect("the password changes");
    assert!(!result.align_pending);
    drop(app);

    // Restart without a keychain copy: the server copy needs the password.
    let app = c.launch().await;
    let dialogs = recovery_dialogs(&app);
    assert!(restore(&app).await.authenticated);
    assert_eq!(last_dialog(&dialogs).as_deref(), Some("unlock"));
    let old = crate::recovery::recover_mnemonic(app.handle().clone(), state(&app), UNLOCK_PW.into())
        .await
        .unwrap_err();
    assert!(matches!(old, AppError::WrongUnlockPassword), "the old password is refused: {old:?}");
    crate::recovery::recover_mnemonic(app.handle().clone(), state(&app), CHANGED_PW.into())
        .await
        .expect("the new password unlocks");

    assert_eq!(c.master_file_opens_with(CHANGED_PW).as_deref(), Some(MASTER));
    assert_eq!(c.master_file_opens_with(UNLOCK_PW), None, "the key file no longer opens with the old one");
    assert_eq!(c.master_file_opens_with(LEGACY_PW), None);
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), CHANGED_PW);
    folder_seals_match(&app, ACCOUNT, MASTER).await;
}

/// The sign-out warning, as the account menu asks for it.
#[tokio::test]
async fn the_sign_out_warning_appears_only_when_the_way_back_is_at_risk() {
    const ACCOUNT: &str = "5JourneySignOutWarning0000000000000000000000000";
    let c = Computer::new(ACCOUNT).await;
    c.older_install().await;
    let app = c.launch().await;
    assert!(restore(&app).await.authenticated);
    let check = || crate::auth::logout::sign_out_check(state(&app), ACCOUNT.into());

    // Google account, key only on this computer, no server copy: warn.
    let warning = check().await.unwrap();
    assert!(warning.backup_recommended);
    assert_eq!(warning.title.as_deref(), Some(crate::auth::logout::SIGN_OUT_BACKUP_TITLE));
    assert_eq!(warning.message.as_deref(), Some(crate::auth::logout::SIGN_OUT_BACKUP_MESSAGE));

    // The server does not answer: warn to be safe.
    c.server.down.store(true, Ordering::SeqCst);
    assert!(check().await.unwrap().backup_recommended);
    c.server.down.store(false, Ordering::SeqCst);

    // A server copy exists (an unlock password is set): no warning.
    c.server
        .set_blob(&hcfs_client::mnemonic_blob::seal_mnemonic(MASTER, UNLOCK_PW, ACCOUNT).unwrap());
    let quiet = check().await.unwrap();
    assert!(!quiet.backup_recommended);
    assert_eq!((quiet.title, quiet.message), (None, None));

    // The check never signs out by itself: the session is intact.
    assert_eq!(state(&app).current_account_id().unwrap(), ACCOUNT);
    drop(app);

    // A recovery-phrase account: no warning, and the server is not asked.
    let app = c.launch().await;
    *c.server.blob.lock().unwrap() = None;
    state(&app).set_active_account(ACCOUNT, AuthCapabilities::Full).unwrap();
    let gets = c.server.gets.load(Ordering::SeqCst);
    let phrase_account = crate::auth::logout::sign_out_check(state(&app), ACCOUNT.into()).await.unwrap();
    assert!(!phrase_account.backup_recommended);
    assert_eq!(c.server.gets.load(Ordering::SeqCst), gets, "the server is not asked");

    // Only the signed-in account can be asked about.
    assert!(crate::auth::logout::sign_out_check(state(&app), "5SomeoneElse".into()).await.is_err());
}

/// Saving a drive password while this computer's key is locked: a password
/// the key does not open with is refused and writes nothing; the one it
/// opens with unlocks the key (proven first) and is saved encrypted.
#[tokio::test]
async fn saving_a_drive_password_while_the_key_is_locked() {
    const ACCOUNT: &str = "5JourneySaveWhileTheKeyIsLocked000000000000000";
    let c = Computer::new(ACCOUNT).await;
    c.older_install().await;
    let app = c.launch().await;
    state(&app).set_active_account(ACCOUNT, AuthCapabilities::OAuthOnly).unwrap();
    sign_out(&app, ACCOUNT).await;
    drop(app);

    let app = c.launch().await;
    sign_in_with_google(&app, ACCOUNT).await;
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);
    let pool = state(&app).pool().unwrap().clone();
    let row_before = drive_row(&pool, ACCOUNT).await;
    let file_before = std::fs::read(c.master_path()).unwrap();

    let err = crate::sync::config::save_hcfs_config(state(&app), ACCOUNT.into(), c.url.clone(), "a new password".into())
        .await
        .unwrap_err();
    assert!(is_unrecoverable(&err), "refused as locked: {err:?}");
    assert_eq!(drive_row(&pool, ACCOUNT).await, row_before, "the row is unchanged");
    assert_eq!(std::fs::read(c.master_path()).unwrap(), file_before, "the key file is unchanged");
    assert!(
        state(&app).auth.lock().unwrap().pending_drive_password_for(ACCOUNT).is_none(),
        "nothing held"
    );
    assert!(state(&app).auth.lock().unwrap().mnemonic.is_none());
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);

    crate::sync::config::save_hcfs_config(state(&app), ACCOUNT.into(), c.url.clone(), LEGACY_PW.into())
        .await
        .expect("the password the key opens with is accepted");
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Resolved, "the save unlocked the key");
    assert_eq!(keychain_mirror::last(ACCOUNT).as_deref().map(String::as_str), Some(MASTER));
    assert_eq!(drive_row(&pool, ACCOUNT).await.unwrap().1, 2);
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), LEGACY_PW);
}

/// Neighbour: "Forgot your password?" on a locked Google account restores
/// with the recovery phrase pasted with stray spaces, line breaks and
/// capitals. Words that are not this account's are refused before anything
/// is uploaded.
#[tokio::test]
async fn restore_with_a_messy_pasted_phrase() {
    const ACCOUNT: &str = "5JourneyRestoreWithAMessyPhrase000000000000000";
    let c = Computer::new(ACCOUNT).await;
    c.older_install().await;
    let app = c.launch().await;
    state(&app).set_active_account(ACCOUNT, AuthCapabilities::OAuthOnly).unwrap();
    sign_out(&app, ACCOUNT).await;
    drop(app);

    let app = c.launch().await;
    sign_in_with_google(&app, ACCOUNT).await;
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);

    let messy_other = format!("  {}\n", OTHER_SEED.to_uppercase().replace(' ', "  \n "));
    let err = crate::recovery::restore_with_mnemonic(app.handle().clone(), state(&app), messy_other, CHANGED_PW.into())
        .await
        .err()
        .expect("another account's words are refused");
    assert!(matches!(err, AppError::Validation(_)), "got {err:?}");
    assert_eq!(c.server.posts.load(Ordering::SeqCst), 0, "nothing uploaded");
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Pending);

    let messy = format!("\t {} \r\n", MASTER.replacen("abandon", "Abandon", 3).replace(' ', "   \n"));
    let before = post_unlock_sync_requests::count(ACCOUNT);
    let result = crate::recovery::restore_with_mnemonic(app.handle().clone(), state(&app), messy, CHANGED_PW.into())
        .await
        .expect("the account's own words restore it");
    assert!(!result.align_pending);
    assert_eq!(state(&app).recovery_state(), RecoveryGateState::Resolved);
    assert_eq!(post_unlock_sync_requests::count(ACCOUNT), before + 1, "sync starts");
    assert_eq!(
        hcfs_client::mnemonic_blob::open_mnemonic(&c.server.blob(), CHANGED_PW, ACCOUNT)
            .unwrap()
            .as_str(),
        MASTER,
        "the canonical phrase is what is sealed"
    );
    assert_eq!(c.master_file_opens_with(CHANGED_PW).as_deref(), Some(MASTER));
    assert_eq!(drive_password_for_sync(&app, ACCOUNT).await.unwrap(), CHANGED_PW);
    folder_seals_match(&app, ACCOUNT, MASTER).await;
    assert!(c.server.has_blob());
}
