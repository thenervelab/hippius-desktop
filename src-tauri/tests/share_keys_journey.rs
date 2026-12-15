//! Journeys through saved share link keys across sign-in, sign-out, restart
//! and "Log out and remove share keys" (F-32), plus the chat sign-out that
//! rides the same sign-out (F-49).
//!
//! Everything runs the real code: sign-in is `login_with_mnemonic` against a
//! mock Hippius auth API; links are made, listed, copied and revoked through
//! the command bodies (`share_synced_file`, `create_folder_share_inner`,
//! `hcfs_list_shares`, `list_folder_shares_inner`, `hcfs_revoke_share`,
//! `existing_links`, `share_key_for`, `mint_reporting_link`); the database is
//! a real SQLite file built by `ensure_table_schema`. Only the edges are
//! stood in for: a stateful mock hcfs-server (each account sees only its own
//! links, keyed by the bearer its sign-in got), the keychains switched to
//! their in-memory stores, and a temp `$HOME`.
//!
//! `logout_full` needs a real `AppHandle`, so [`sign_out`] runs its steps
//! that need none, in its order. `the_sign_out_here_is_logout_fulls` pins
//! that order against `logout_full`'s source, so the two cannot drift.
//!
//! A restart is a fresh `AppState` over the same database file and `$HOME`.
// A journey reads top to bottom as the user lives it, and the mock router
// lists every route in one place; splitting either hides the order.
#![allow(clippy::too_many_lines)]

use axum::{
    Json, Router,
    body::Bytes,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{get, post, put},
};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use zeroize::Zeroizing;

use hcfs_client::client::folder_share::{ShareTtl, folder_share_token_hash};
use hcfs_client::client::share::{ShareKeystore, ShareSecret};
use tauri::Manager;
use tauri_project_lib::app_state::AppState;
use tauri_project_lib::auth::account_key::account_key;
use tauri_project_lib::auth::logout::{
    CHAT_REVOKE_TIMEOUT, auth_logout_internal, own_shares_for_removal, remove_chat_session, remove_share_keys_after_sign_out, revoke_chat_session,
};
use tauri_project_lib::error::{AppError, NotReadyKind};
use tauri_project_lib::shares::SqliteShareKeystore;
use tauri_project_lib::shares::commands::{
    ShareChoice, create_folder_share_inner, hcfs_list_shares, hcfs_revoke_share, list_folder_shares_inner, preview_key_allows,
    revoke_folder_share_inner, share_synced_file,
};
use tauri_project_lib::shares::keystore::{
    ShareSealKey, finish_share_key_move_before_sign_out, forget_seal_key, keystore_for, seal_plaintext_rows_before_sign_out,
};

// ── Fixtures (published BIP-39 test vectors, never real wallets) ───────────

/// Account A's phrase.
const PHRASE_A: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
/// Account B's phrase.
const PHRASE_B: &str = "test test test test test test test test test test test junk";
/// A phrase that replaces an account's sync phrase mid-session.
const PHRASE_RECOVERED: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";
const DRIVE_PW: &str = "drive-pw";
const LABEL: &str = "docs";
const FILE: &str = "report.pdf";
const FILE_BYTES: &[u8] = b"quarterly numbers, nothing secret";

// ── Process-wide edges: $HOME, keychains, the Hippius auth API ─────────────

/// One `$HOME` for the binary (env is process-global and tests run in
/// parallel); every test keeps to its own database file. The auth API mock
/// runs on its own thread and runtime so it outlives each test's runtime.
static ENV: LazyLock<PathBuf> = LazyLock::new(|| {
    let home = tempfile::TempDir::new().expect("home");
    let path = home.path().to_path_buf();
    std::mem::forget(home);
    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread().enable_all().build().expect("runtime");
        rt.block_on(async move {
            let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind auth");
            tx.send(listener.local_addr().expect("addr")).expect("send addr");
            axum::serve(listener, auth_api()).await.expect("auth api");
        });
    });
    let auth_addr = rx.recv().expect("auth api address");
    // SAFETY: test-only, set once by this LazyLock before any test reads
    // these (every test forces ENV first); std serialises its own env access.
    unsafe {
        std::env::set_var("HOME", &path);
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_DISABLE_MNEMONIC_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_DISABLE_CHAT_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_API_BASE_URL", format!("http://{auth_addr}"));
    }
    path
});

const CHALLENGE_MESSAGE: &str = "Please sign this message to verify your ownership: fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c";

/// The Hippius auth API's challenge and verify, handing each account a
/// bearer of its own so the hcfs mock can tell them apart.
fn auth_api() -> Router {
    Router::new()
        .route(
            "/api/auth/mnemonic/",
            post(|| async {
                Json(json!({
                    "challenge": "fccb3705abd3f828a2741fd4655fabaf130158c998d7b7166b78e9043f31ec9c",
                    "message": CHALLENGE_MESSAGE,
                }))
            }),
        )
        .route(
            "/api/auth/verify/",
            post(|Json(body): Json<Value>| async move {
                let address = body["substrate_address"].as_str().unwrap_or_default();
                Json(json!({
                    "token": bearer_for(address),
                    "user_id": 7,
                    "username": "journey",
                    "is_new": false,
                }))
            }),
        )
}

fn bearer_for(account: &str) -> String {
    format!("bearer-{account}")
}

// ── The mock hcfs-server ───────────────────────────────────────────────────

struct FileRow {
    token: String,
    owner: String,
    filename: String,
    size: u64,
    /// The link envelope the mint stored, handed to any recipient.
    envelope: Option<String>,
}

struct FolderRow {
    token: String,
    owner: String,
    folder_hash: String,
    path_prefix: String,
    display_name: String,
}

/// hcfs-server as far as these journeys reach it: each account (by bearer)
/// lists, mints and revokes only its own links; a recipient opens a file
/// link's envelope anonymously.
#[derive(Default)]
struct Server {
    files: Mutex<Vec<FileRow>>,
    folders: Mutex<Vec<FolderRow>>,
    revoked: Mutex<Vec<String>>,
    mints: AtomicU32,
    next: AtomicU32,
    /// The listing routes answer 503: the server can't be asked.
    listing_down: AtomicBool,
    /// Chat tokens revoked through the issuer's revocation endpoint.
    chat_revoked: Mutex<Vec<(String, String)>>,
}

impl Server {
    fn token(&self) -> String {
        format!("JourneyTok{:033}", self.next.fetch_add(1, Ordering::SeqCst))
    }

    /// A file link made by `owner` on another install: listed for `owner`.
    fn add_file(&self, owner: &str, token: &str, filename: &str, size: u64) {
        self.files.lock().unwrap().push(FileRow {
            token: token.into(),
            owner: owner.into(),
            filename: filename.into(),
            size,
            envelope: None,
        });
    }

    fn add_folder(&self, owner: &str, token: &str) {
        self.folders.lock().unwrap().push(FolderRow {
            token: token.into(),
            owner: owner.into(),
            folder_hash: hcfs_client::drive::keys::folder_hash(LABEL),
            path_prefix: String::new(),
            display_name: LABEL.into(),
        });
    }

    fn live(&self, token: &str) -> bool {
        self.files.lock().unwrap().iter().any(|f| f.token == token) || self.folders.lock().unwrap().iter().any(|f| f.token == token)
    }
}

/// The account a request's bearer belongs to.
fn caller(headers: &HeaderMap) -> Option<String> {
    headers
        .get("authorization")?
        .to_str()
        .ok()?
        .strip_prefix("Bearer bearer-")
        .map(str::to_owned)
}

fn unauthorized() -> axum::response::Response {
    (StatusCode::UNAUTHORIZED, Json(json!({"error": "unauthorized", "message": "bad bearer"}))).into_response()
}

/// The JSON `metadata` part of a single-shot share's multipart body.
fn metadata_part(body: &[u8]) -> Value {
    let start = body
        .windows(b"{\"ciphertext_size\"".len())
        .position(|w| w == b"{\"ciphertext_size\"")
        .expect("a metadata part");
    serde_json::Deserializer::from_slice(&body[start..])
        .into_iter::<Value>()
        .next()
        .expect("metadata json")
        .expect("metadata parses")
}

fn hcfs(server: Arc<Server>) -> Router {
    let created_at = "2026-12-01T00:00:00+00:00";
    Router::new()
        .route(
            "/v1/capabilities",
            get(|| async { Json(json!({ "shares": true, "folder_shares": true, "folder_share_link_envelopes": true })) }),
        )
        .route("/can_upload", post(|| async { Json(json!({ "result": true, "error": null })) }))
        .route(
            "/v1/shares",
            post(|State(s): State<Arc<Server>>, headers: HeaderMap, body: Bytes| async move {
                let Some(owner) = caller(&headers) else { return unauthorized() };
                let meta = metadata_part(&body);
                let token = s.token();
                s.mints.fetch_add(1, Ordering::SeqCst);
                let envelope = meta["link_envelope"].as_str().map(str::to_owned);
                let stored = envelope.is_some();
                s.files.lock().unwrap().push(FileRow {
                    token: token.clone(),
                    owner,
                    filename: meta["filename"].as_str().unwrap_or_default().into(),
                    size: meta["plaintext_size"].as_u64().unwrap_or_default(),
                    envelope,
                });
                (
                    StatusCode::CREATED,
                    Json(json!({ "share_token": token, "expires_at": null, "link_envelope": stored })),
                )
                    .into_response()
            })
            .get(move |State(s): State<Arc<Server>>, headers: HeaderMap| async move {
                let Some(owner) = caller(&headers) else { return unauthorized() };
                if s.listing_down.load(Ordering::SeqCst) {
                    return StatusCode::SERVICE_UNAVAILABLE.into_response();
                }
                let rows: Vec<Value> = s
                    .files
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|f| f.owner == owner)
                    .map(|f| {
                        json!({
                            "share_token": f.token, "filename": f.filename, "plaintext_size": f.size,
                            "ciphertext_size": f.size + 16, "mime_type": "application/pdf",
                            "created_at": created_at, "expires_at": null, "owner_wrap": null,
                        })
                    })
                    .collect();
                Json(rows).into_response()
            }),
        )
        .route("/v1/shares/owner-wraps", put(|| async { Json(json!({ "applied": 0 })) }))
        .route(
            "/v1/shares/{token}",
            axum::routing::delete(|State(s): State<Arc<Server>>, headers: HeaderMap, Path(token): Path<String>| async move {
                let Some(owner) = caller(&headers) else { return unauthorized() };
                let mut files = s.files.lock().unwrap();
                let before = files.len();
                files.retain(|f| !(f.token == token && f.owner == owner));
                if files.len() == before {
                    return StatusCode::NOT_FOUND.into_response();
                }
                s.revoked.lock().unwrap().push(token);
                StatusCode::NO_CONTENT.into_response()
            }),
        )
        .route(
            "/v1/shares/{token}/link-key",
            get(|State(s): State<Arc<Server>>, Path(token): Path<String>| async move {
                let files = s.files.lock().unwrap();
                match files.iter().find(|f| f.token == token).and_then(|f| f.envelope.clone()) {
                    Some(envelope) => Json(json!({ "envelope": envelope })).into_response(),
                    None => StatusCode::NOT_FOUND.into_response(),
                }
            }),
        )
        .route(
            "/v1/folder-shares",
            post(|State(s): State<Arc<Server>>, headers: HeaderMap, Json(body): Json<Value>| async move {
                let Some(owner) = caller(&headers) else { return unauthorized() };
                let token = s.token();
                s.mints.fetch_add(1, Ordering::SeqCst);
                s.folders.lock().unwrap().push(FolderRow {
                    token: token.clone(),
                    owner,
                    folder_hash: body["folder_hash"].as_str().unwrap_or_default().into(),
                    path_prefix: body["path_prefix"].as_str().unwrap_or_default().into(),
                    display_name: body["display_name"].as_str().unwrap_or_default().into(),
                });
                let stored = body.get("link_envelope").is_some();
                (
                    StatusCode::CREATED,
                    Json(json!({ "share_token": token, "expires_at": null, "link_envelope": stored })),
                )
                    .into_response()
            })
            .get(move |State(s): State<Arc<Server>>, headers: HeaderMap| async move {
                let Some(owner) = caller(&headers) else { return unauthorized() };
                if s.listing_down.load(Ordering::SeqCst) {
                    return StatusCode::SERVICE_UNAVAILABLE.into_response();
                }
                let rows: Vec<Value> = s
                    .folders
                    .lock()
                    .unwrap()
                    .iter()
                    .filter(|f| f.owner == owner)
                    .map(|f| {
                        json!({
                            "token_hash": folder_share_token_hash(&f.token), "folder_hash": f.folder_hash,
                            "path_prefix": f.path_prefix, "display_name": f.display_name,
                            "created_at": created_at, "expires_at": null, "revoked_at": null, "owner_wrap": null,
                        })
                    })
                    .collect();
                Json(rows).into_response()
            }),
        )
        .route("/v1/folder-shares/owner-wraps", put(|| async { Json(json!({ "applied": 0 })) }))
        .route(
            "/v1/folder-shares/{token}",
            axum::routing::delete(|State(s): State<Arc<Server>>, headers: HeaderMap, Path(token): Path<String>| async move {
                let Some(owner) = caller(&headers) else { return unauthorized() };
                let mut folders = s.folders.lock().unwrap();
                let before = folders.len();
                folders.retain(|f| !(f.token == token && f.owner == owner));
                if folders.len() == before {
                    return StatusCode::NOT_FOUND.into_response();
                }
                s.revoked.lock().unwrap().push(token);
                StatusCode::NO_CONTENT.into_response()
            }),
        )
        // The chat issuer: its metadata and the token revocation endpoint.
        .route(
            "/_matrix/client/v1/auth_metadata",
            get(|headers: HeaderMap| async move {
                let host = headers.get("host").and_then(|h| h.to_str().ok()).unwrap_or_default().to_owned();
                let base = format!("http://{host}");
                Json(json!({
                    "issuer": format!("{base}/"),
                    "authorization_endpoint": format!("{base}/authorize"),
                    "token_endpoint": format!("{base}/token"),
                    "revocation_endpoint": format!("{base}/revoke"),
                }))
            }),
        )
        .route(
            "/revoke",
            post(
                |State(s): State<Arc<Server>>, axum::extract::Form(form): axum::extract::Form<std::collections::HashMap<String, String>>| async move {
                    s.chat_revoked
                        .lock()
                        .unwrap()
                        .push((form["token_type_hint"].clone(), form["token"].clone()));
                },
            ),
        )
        .with_state(server)
}

async fn serve(server: Arc<Server>) -> String {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move { axum::serve(listener, hcfs(server)).await.expect("serve") });
    format!("http://{addr}")
}

// ── This computer: database, app sessions, accounts ────────────────────────

/// One computer: a database file and a drive folder on disk, and the mock
/// server it talks to.
struct Computer {
    dir: tempfile::TempDir,
    server: Arc<Server>,
    base: String,
}

impl Computer {
    async fn new() -> Self {
        let _ = &*ENV;
        let dir = tempfile::TempDir::new().expect("tempdir");
        let server = Arc::new(Server::default());
        let base = serve(server.clone()).await;
        Self { dir, server, base }
    }

    fn db_path(&self) -> PathBuf {
        self.dir.path().join("hippius.db")
    }

    /// Start the app (again): a fresh `AppState` over the same database file,
    /// as a restart has.
    async fn start_app(&self) -> tauri::App<tauri::test::MockRuntime> {
        let pool = open_pool(&self.db_path()).await;
        tauri_project_lib::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        let app = tauri::test::mock_app();
        let state = AppState::new();
        state.set_pool(pool);
        app.manage(state);
        app
    }

    /// The account's drive on this computer, its server and its encrypted
    /// drive password, as its first set-up on this computer leaves them.
    async fn set_up_drive(&self, state: &AppState, account: &str, phrase: &str) {
        let pool = state.pool().expect("pool");
        let key = tauri_project_lib::crypto::store::drive_password_key(phrase, account).expect("key");
        let sealed_pw = tauri_project_lib::crypto::store::encrypt(&key, DRIVE_PW).expect("encrypt pw");
        sqlx::query(
            "INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, ?, ?, 1) \
             ON CONFLICT(owner) DO UPDATE SET server_url = excluded.server_url",
        )
        .bind(account_key(account))
        .bind(&self.base)
        .bind(&sealed_pw)
        .execute(pool)
        .await
        .expect("hcfs_config");
        let root = self.dir.path().join(account_key(account)).join(LABEL);
        std::fs::create_dir_all(&root).expect("drive dir");
        std::fs::write(root.join(FILE), FILE_BYTES).expect("file");
        sqlx::query("INSERT OR IGNORE INTO sync_paths (owner, path, type, label, timestamp) VALUES (?, ?, 'private', ?, 0)")
            .bind(account_key(account))
            .bind(root.display().to_string())
            .bind(LABEL)
            .execute(pool)
            .await
            .expect("sync_paths");
        write_master_seal(account, phrase);
    }
}

async fn open_pool(path: &std::path::Path) -> sqlx::SqlitePool {
    use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
    let opts = SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(Duration::from_secs(5));
    SqlitePoolOptions::new().max_connections(4).connect_with(opts).await.expect("pool")
}

/// The account's master phrase sealed under its drive password, where the
/// own-drive key derivation reads it. Written once per account per process:
/// tests share `$HOME`.
fn write_master_seal(account: &str, phrase: &str) {
    static WRITTEN: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Mutex::default);
    let mut written = WRITTEN.lock().unwrap();
    if !written.insert(account.to_owned()) {
        return;
    }
    let path = ENV
        .join(".hippius")
        .join("drives")
        .join(account_key(account))
        .join("master_enc_mnemonic.json");
    hcfs_client::auth::save_encrypted_mnemonic(&path, phrase, DRIVE_PW).expect("master seal");
}

fn st(app: &tauri::App<tauri::test::MockRuntime>) -> tauri::State<'_, AppState> {
    app.state::<AppState>()
}

/// Sign in with a recovery phrase, through the real command.
async fn sign_in(app: &tauri::App<tauri::test::MockRuntime>, phrase: &str) -> String {
    tauri_project_lib::auth::login::login_with_mnemonic(st(app), phrase.to_owned(), None, None)
        .await
        .expect("sign in")
        .substrate_address
}

/// `logout_full`'s steps that need no `AppHandle`, in its order (pinned by
/// `the_sign_out_here_is_logout_fulls`): finish a pending move of the share
/// keys, seal plaintext ones, clear the session, drop the cached key, then
/// sign out of chat. The chat revocation is awaited here (`logout_full`
/// spawns it) so a journey can see it land.
async fn sign_out(state: &AppState, account: &str) -> Result<(), AppError> {
    finish_share_key_move_before_sign_out(state, account).await;
    seal_plaintext_rows_before_sign_out(state, account).await;
    auth_logout_internal(state, account).await?;
    forget_seal_key(state, account);
    if let Some(session) = remove_chat_session(account).await {
        let http = reqwest::Client::builder().timeout(CHAT_REVOKE_TIMEOUT).build().expect("http");
        revoke_chat_session(&http, &session, CHAT_REVOKE_TIMEOUT).await;
    }
    Ok(())
}

/// "Log out and remove share keys": `remove_account_share_keys_and_sign_out`'s
/// body, with [`sign_out`] for its `logout_full`.
async fn remove_share_keys(state: &AppState, account: &str) -> Result<tauri_project_lib::auth::logout::RemovedShareKeys, AppError> {
    let pool = state.pool().expect("pool").clone();
    let listed = own_shares_for_removal(&pool, account).await;
    remove_share_keys_after_sign_out(&pool, account, listed, sign_out(state, account)).await
}

/// The URL each listed file link shows, by token.
async fn file_urls(state: tauri::State<'_, AppState>) -> Vec<(String, Option<String>)> {
    hcfs_list_shares(state)
        .await
        .expect("list file links")
        .into_iter()
        .map(|s| (s.share_token, s.share_url))
        .collect()
}

/// The URL each listed folder link shows, by token hash.
async fn folder_urls(state: &AppState, account: &str) -> Vec<(String, Option<String>)> {
    list_folder_shares_inner(state, account)
        .await
        .expect("list folder links")
        .into_iter()
        .map(|s| (s.token_hash, s.share_url))
        .collect()
}

/// `(owner, sealed)` of every row in both key tables holding `token`.
async fn rows_for(pool: &sqlx::SqlitePool, token: &str) -> Vec<(String, bool)> {
    let mut rows: Vec<(String, bool)> = sqlx::query_as("SELECT owner, sealed FROM share_keystore WHERE share_token = ?")
        .bind(token)
        .fetch_all(pool)
        .await
        .expect("keystore rows");
    let kept: Vec<(String, bool)> = sqlx::query_as("SELECT owner, sealed FROM share_file_link_key WHERE share_token = ?")
        .bind(token)
        .fetch_all(pool)
        .await
        .expect("kept rows");
    rows.extend(kept);
    rows
}

async fn mint_file(state: &AppState, account: &str) -> tauri_project_lib::shares::commands::ShareLink {
    share_synced_file(state, account, LABEL, FILE, ShareTtl::Days7, ShareChoice::Public, None)
        .await
        .expect("file link made")
}

async fn mint_folder(state: &AppState, account: &str) -> tauri_project_lib::shares::commands::ShareLink {
    create_folder_share_inner(state, account, LABEL, "", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect("folder link made")
}

/// A recipient opens a file link: the server hands its envelope to anyone,
/// and the URL's secret opens it.
async fn recipient_opens(base: &str, url: &str, token: &str) -> bool {
    let Some((_, secret)) = url.split_once("#s=") else {
        return false;
    };
    let Ok(secret) = URL_SAFE_NO_PAD.decode(secret) else {
        return false;
    };
    let Ok(secret): Result<[u8; 32], _> = secret.try_into() else {
        return false;
    };
    let resp = reqwest::get(format!("{base}/v1/shares/{token}/link-key")).await.expect("recipient get");
    if !resp.status().is_success() {
        return false;
    }
    let body: Value = resp.json().await.expect("json");
    let envelope = STANDARD.decode(body["envelope"].as_str().unwrap_or_default()).unwrap_or_default();
    hcfs_client::client::folder_link::open_folder_link_envelope(&secret, &envelope).is_ok()
}

fn chat_session(base: &str, user: &str) -> tauri_project_lib::chat::session::ChatSession {
    tauri_project_lib::chat::session::ChatSession {
        base_url: base.into(),
        issuer: format!("{base}/"),
        client_id: "client-1".into(),
        user_id: format!("@{user}:hippius.com"),
        device_id: "DEVICE".into(),
        access_token: format!("access-{user}"),
        refresh_token: Some(format!("refresh-{user}")),
        expires_at: None,
        store_layout: tauri_project_lib::chat::session::ChatStoreLayout::UserDevice,
    }
}

// ── Journeys ───────────────────────────────────────────────────────────────

/// Two accounts take turns on one computer. A makes a file link and a folder
/// link and signs out (chat signs out with it); B signs in and sees none of
/// A's links and cannot open A's keys; B makes a link and signs out; A signs
/// back in and every link of A's has its full address again, Copy works,
/// and B's link is not A's.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_accounts_take_turns_and_each_keeps_its_own_links() {
    let pc = Computer::new().await;
    let app = pc.start_app().await;
    let pool = st(&app).pool().expect("pool").clone();

    // A signs in, makes a file link and a folder link.
    let a = sign_in(&app, PHRASE_A).await;
    pc.set_up_drive(&st(&app), &a, PHRASE_A).await;
    let a_file = mint_file(&st(&app), &a).await;
    let a_folder = mint_folder(&st(&app), &a).await;
    assert!(a_file.share_url.contains("#s="), "{}", a_file.share_url);
    assert!(a_folder.share_url.contains("#s="), "{}", a_folder.share_url);
    assert_eq!(
        file_urls(st(&app)).await,
        vec![(a_file.share_token.clone(), Some(a_file.share_url.clone()))]
    );
    let a_folder_hash = folder_share_token_hash(&a_folder.share_token);
    assert_eq!(
        folder_urls(&st(&app), &a).await,
        vec![(a_folder_hash.clone(), Some(a_folder.share_url.clone()))]
    );

    // A is signed in to chat too; signing out of Hippius signs out of chat.
    tauri_project_lib::chat::session::save_session(&a, &chat_session(&pc.base, "alice")).expect("chat session");
    let started = Instant::now();
    sign_out(&st(&app), &a).await.expect("A signs out");
    assert!(started.elapsed() < CHAT_REVOKE_TIMEOUT, "sign-out took {:?}", started.elapsed());
    assert!(
        tauri_project_lib::chat::session::load_session(&a).expect("keyring").is_none(),
        "no chat session left for A on this computer"
    );
    assert_eq!(
        *pc.server.chat_revoked.lock().unwrap(),
        vec![
            ("refresh_token".to_string(), "refresh-alice".to_string()),
            ("access_token".to_string(), "access-alice".to_string()),
        ],
        "both chat tokens are revoked at the issuer"
    );
    // Signing out keeps A's keys here, sealed.
    for token in [&a_file.share_token, &a_folder.share_token] {
        let rows = rows_for(&pool, token).await;
        assert!(!rows.is_empty(), "sign-out deletes no key");
        assert!(rows.iter().all(|(owner, sealed)| *owner == account_key(&a) && *sealed), "{rows:?}");
    }

    // B signs in on the same computer: none of A's links, and A's keys don't
    // open for B.
    let b = sign_in(&app, PHRASE_B).await;
    assert_ne!(a, b);
    pc.set_up_drive(&st(&app), &b, PHRASE_B).await;
    assert!(file_urls(st(&app)).await.is_empty(), "B is shown no link of A's");
    assert!(folder_urls(&st(&app), &b).await.is_empty());
    let b_keys = keystore_for(&st(&app), &b).await.expect("B's keystore");
    assert_eq!(b_keys.get(&a_file.share_token).expect("read"), None, "A's row is not B's");
    assert!(b_keys.all_entries().expect("entries").is_empty(), "B reads no key of A's");
    let a_rows_under_b = SqliteShareKeystore::for_account(pool.clone(), &a, ShareSealKey::derive(PHRASE_B, &a).expect("key"));
    assert!(
        a_rows_under_b.get(&a_file.share_token).is_err(),
        "B's phrase does not open A's sealed key"
    );

    // B makes a link and signs out.
    let b_file = mint_file(&st(&app), &b).await;
    sign_out(&st(&app), &b).await.expect("B signs out");

    // A signs back in: full addresses again, Copy works, B's link is not A's.
    let a_again = sign_in(&app, PHRASE_A).await;
    assert_eq!(a_again, a);
    assert_eq!(
        file_urls(st(&app)).await,
        vec![(a_file.share_token.clone(), Some(a_file.share_url.clone()))],
        "A's file link has its full address, and B's is not listed"
    );
    assert_eq!(folder_urls(&st(&app), &a).await, vec![(a_folder_hash, Some(a_folder.share_url.clone()))]);
    let (links, unlocked) = tauri_project_lib::shares::quick_link::existing_links(&st(&app), &a, LABEL, FILE, None)
        .await
        .expect("Copy link looks up the file's link");
    assert!(unlocked);
    match tauri_project_lib::shares::quick_link::decide_reuse(&links, chrono::Utc::now()) {
        tauri_project_lib::shares::quick_link::Reuse::Link(link) => {
            assert_eq!(link.url.as_deref(), Some(a_file.share_url.as_str()), "Copy hands out A's link again");
        }
        other => panic!("Copy must reuse A's link, got {other:?}"),
    }
    let a_keys = keystore_for(&st(&app), &a).await.expect("A's keystore");
    assert_eq!(a_keys.get(&b_file.share_token).expect("read"), None, "B's key is not A's");
    assert!(
        tauri_project_lib::shares::insights::share_key_for(&st(&app), &a, &a_file.share_token)
            .await
            .is_ok(),
        "A's link's comments open again"
    );
    assert_eq!(pc.server.revoked.lock().unwrap().len(), 0, "nothing was revoked along the way");
}

/// An account whose phrase is not loaded after a restart (an unlock password
/// set, not yet unlocked): links are listed without addresses, a new link
/// asks to unlock and nothing is made, Copy says to unlock, and revoking
/// still removes this account's own key. After Unlock, everything works.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_locked_session_lists_without_addresses_and_unlocking_restores_them() {
    use tauri_project_lib::shares::quick_link::{LINK_LOCKED_HERE, Reuse, decide_reuse, existing_links, keyless_link_refusal};

    let pc = Computer::new().await;
    let app = pc.start_app().await;
    let a = sign_in(&app, PHRASE_A).await;
    pc.set_up_drive(&st(&app), &a, PHRASE_A).await;
    let file = mint_file(&st(&app), &a).await;
    let folder = mint_folder(&st(&app), &a).await;
    drop(app);

    // Restart: the session is restored, the phrase is not (Unlock pending).
    let app = pc.start_app().await;
    let pool = st(&app).pool().expect("pool").clone();
    st(&app)
        .set_active_account(&a, tauri_project_lib::auth::state::AuthCapabilities::default())
        .expect("restored session");
    assert!(st(&app).auth.lock().unwrap().mnemonic.is_none());

    assert_eq!(file_urls(st(&app)).await, vec![(file.share_token.clone(), None)], "listed, no address");
    let folder_hash = folder_share_token_hash(&folder.share_token);
    assert_eq!(folder_urls(&st(&app), &a).await, vec![(folder_hash.clone(), None)]);

    let mints = pc.server.mints.load(Ordering::SeqCst);
    let refused = share_synced_file(&st(&app), &a, LABEL, FILE, ShareTtl::Days7, ShareChoice::Public, None)
        .await
        .expect_err("a locked Drive makes no link");
    assert!(
        matches!(refused, AppError::NotReady(NotReadyKind::MasterMnemonicUnrecoverable)),
        "the unlock prompt's kind: {refused:?}"
    );
    assert!(
        create_folder_share_inner(&st(&app), &a, LABEL, "", ShareTtl::Days7, ShareChoice::Public)
            .await
            .is_err(),
        "nor a folder link"
    );
    assert_eq!(pc.server.mints.load(Ordering::SeqCst), mints, "nothing reached the server");

    let (links, unlocked) = existing_links(&st(&app), &a, LABEL, FILE, None).await.expect("lookup");
    assert!(!unlocked);
    assert!(matches!(decide_reuse(&links, chrono::Utc::now()), Reuse::NotOnThisDevice));
    assert_eq!(keyless_link_refusal(unlocked), LINK_LOCKED_HERE, "Copy says to unlock");

    // Revoking while locked removes this account's own key, in both tables.
    assert!(!rows_for(&pool, &file.share_token).await.is_empty());
    hcfs_revoke_share(st(&app), file.share_token.clone()).await.expect("revoke while locked");
    assert!(!pc.server.live(&file.share_token));
    assert!(rows_for(&pool, &file.share_token).await.is_empty(), "the revoked link's key is gone");

    // Unlock: addresses come back and links can be made.
    st(&app).auth.lock().unwrap().mnemonic = Some(Zeroizing::new(PHRASE_A.to_owned()));
    assert_eq!(folder_urls(&st(&app), &a).await, vec![(folder_hash, Some(folder.share_url.clone()))]);
    let again = mint_file(&st(&app), &a).await;
    assert_eq!(file_urls(st(&app)).await, vec![(again.share_token.clone(), Some(again.share_url))]);
    revoke_folder_share_inner(&st(&app), &a, &folder.share_token)
        .await
        .expect("revoke unlocked");
    assert!(rows_for(&pool, &folder.share_token).await.is_empty());
}

/// "Log out and remove share keys", online: the server is asked first which
/// older keys are this account's, the account is signed out, then its own
/// keys go with the listed older ones. Another account's keys and older keys
/// the server does not list stay. The links still work for recipients, and
/// after signing back in they are listed without full addresses.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn removing_share_keys_online_takes_this_accounts_keys_and_no_others() {
    let pc = Computer::new().await;
    let app = pc.start_app().await;
    let pool = st(&app).pool().expect("pool").clone();

    let b = sign_in(&app, PHRASE_B).await;
    pc.set_up_drive(&st(&app), &b, PHRASE_B).await;
    let b_file = mint_file(&st(&app), &b).await;
    sign_out(&st(&app), &b).await.expect("B signs out");

    let a = sign_in(&app, PHRASE_A).await;
    pc.set_up_drive(&st(&app), &a, PHRASE_A).await;
    let a_file = mint_file(&st(&app), &a).await;
    let a_folder = mint_folder(&st(&app), &a).await;
    // Keys an older version saved, with no owner: one of A's links, and one
    // the server lists for nobody signed in here.
    pc.server.add_file(&a, "OlderAliceToken", "old.pdf", 3);
    insert_unowned(&pool, "OlderAliceToken").await;
    insert_unowned(&pool, "OlderStrangerToken").await;

    let outcome = remove_share_keys(&st(&app), &a).await.expect("signed out");
    assert!(outcome.keys_removed);
    assert!(!outcome.older_keys_may_remain);
    assert!(st(&app).current_account_id().is_err(), "A is signed out");
    for token in [&a_file.share_token, &a_folder.share_token, &"OlderAliceToken".to_string()] {
        assert!(rows_for(&pool, token).await.is_empty(), "{token} removed");
    }
    assert_eq!(
        rows_for(&pool, "OlderStrangerToken").await,
        vec![(String::new(), false)],
        "unlisted older key stays"
    );
    assert!(!rows_for(&pool, &b_file.share_token).await.is_empty(), "B's keys stay");

    // The links still work for whoever has them.
    assert!(pc.server.revoked.lock().unwrap().is_empty(), "nothing revoked");
    assert!(recipient_opens(&pc.base, &a_file.share_url, &a_file.share_token).await);

    // A signs back in: links listed, no full addresses.
    sign_in(&app, PHRASE_A).await;
    assert_eq!(
        file_urls(st(&app)).await,
        vec![(a_file.share_token.clone(), None), ("OlderAliceToken".to_string(), None)]
    );
    assert_eq!(
        folder_urls(&st(&app), &a).await,
        vec![(folder_share_token_hash(&a_folder.share_token), None)]
    );
    sign_out(&st(&app), &a).await.expect("A signs out");

    // B's link is untouched.
    sign_in(&app, PHRASE_B).await;
    assert_eq!(file_urls(st(&app)).await, vec![(b_file.share_token.clone(), Some(b_file.share_url))]);
}

/// The same removal with the server unreachable: this account's own keys go,
/// no older unowned key is deleted, and the result says older keys may
/// remain. Online again, removing again takes the listed older key and the
/// warning is gone.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn removing_share_keys_offline_keeps_older_keys_and_says_so() {
    let pc = Computer::new().await;
    let app = pc.start_app().await;
    let pool = st(&app).pool().expect("pool").clone();
    let a = sign_in(&app, PHRASE_A).await;
    pc.set_up_drive(&st(&app), &a, PHRASE_A).await;
    let a_file = mint_file(&st(&app), &a).await;
    pc.server.add_file(&a, "OlderAliceToken", "old.pdf", 3);
    insert_unowned(&pool, "OlderAliceToken").await;

    pc.server.listing_down.store(true, Ordering::SeqCst);
    let outcome = remove_share_keys(&st(&app), &a).await.expect("signed out");
    assert!(outcome.keys_removed);
    assert!(outcome.older_keys_may_remain, "the warning that older keys may remain");
    assert!(rows_for(&pool, &a_file.share_token).await.is_empty(), "A's own key is removed");
    assert_eq!(
        rows_for(&pool, "OlderAliceToken").await,
        vec![(String::new(), false)],
        "no unowned key is deleted unchecked"
    );

    pc.server.listing_down.store(false, Ordering::SeqCst);
    sign_in(&app, PHRASE_A).await;
    let outcome = remove_share_keys(&st(&app), &a).await.expect("signed out");
    assert!(outcome.keys_removed);
    assert!(!outcome.older_keys_may_remain, "no warning once the server was asked");
    assert!(rows_for(&pool, "OlderAliceToken").await.is_empty());
}

/// A sign-out that fails (the session could not be cleared) deletes nothing
/// and leaves the account signed in.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_failed_sign_out_removes_no_share_key() {
    let pc = Computer::new().await;
    let app = pc.start_app().await;
    let pool = st(&app).pool().expect("pool").clone();
    let a = sign_in(&app, PHRASE_A).await;
    pc.set_up_drive(&st(&app), &a, PHRASE_A).await;
    let a_file = mint_file(&st(&app), &a).await;
    // The session's row cannot be cleared, so sign-out fails.
    sqlx::query("CREATE TRIGGER refuse_sign_out BEFORE UPDATE ON auth_session BEGIN SELECT RAISE(ABORT, 'refused'); END")
        .execute(&pool)
        .await
        .expect("trigger");

    assert!(remove_share_keys(&st(&app), &a).await.is_err(), "the sign-out's error comes back");
    assert_eq!(st(&app).current_account_id().expect("still signed in"), a);
    assert!(!rows_for(&pool, &a_file.share_token).await.is_empty(), "nothing deleted");
    assert_eq!(
        file_urls(st(&app)).await,
        vec![(a_file.share_token.clone(), Some(a_file.share_url))],
        "the link still has its address"
    );
}

/// The pre-upgrade `share_keystore` / `share_file_link_key`: no `owner`, no
/// `sealed`.
async fn older_install_tables(pool: &sqlx::SqlitePool) {
    for ddl in [
        "CREATE TABLE share_keystore (
            share_token TEXT PRIMARY KEY,
            secret_kind TEXT NOT NULL DEFAULT 'public',
            share_key BLOB NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )",
        "CREATE TABLE share_file_link_key (
            share_token TEXT PRIMARY KEY,
            share_key BLOB NOT NULL CHECK (length(share_key) = 32),
            created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )",
        "CREATE TABLE share_origin (
            share_token TEXT PRIMARY KEY,
            owner TEXT NOT NULL,
            folder_label TEXT NOT NULL,
            relative_path TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )",
    ] {
        sqlx::query(ddl).execute(pool).await.expect("older table");
    }
}

/// An unowned plaintext row, as an older version saved it.
async fn insert_unowned(pool: &sqlx::SqlitePool, token: &str) {
    sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key, sealed) VALUES (?, '', 'public', ?, 0)")
        .bind(token)
        .bind(vec![9u8; 32])
        .execute(pool)
        .await
        .expect("unowned row");
}

/// Keys saved by an older install, after the upgrade: the one the old
/// install recorded an origin for belongs to its account at once; the rest
/// have no owner until the server lists them as the signed-in account's,
/// through Insights, the tray's Copy link or the Shares page. Signing out
/// seals every one of them, and they open again after the next sign-in.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_older_installs_keys_are_claimed_sealed_at_sign_out_and_open_after_sign_in() {
    let pc = Computer::new().await;
    let a = {
        // Learn A's address on a throwaway database.
        let scratch = Computer::new().await;
        let app = scratch.start_app().await;
        sign_in(&app, PHRASE_A).await
    };
    let key = |b: u8| [b; 32];
    // The older install's database, before this version first opens it.
    {
        let pool = open_pool(&pc.db_path()).await;
        older_install_tables(&pool).await;
        for (token, b) in [("OlderOriginToken", 1u8), ("OlderInsightsToken", 2), ("OlderListedToken", 4)] {
            sqlx::query("INSERT INTO share_keystore (share_token, secret_kind, share_key) VALUES (?, 'public', ?)")
                .bind(token)
                .bind(key(b).to_vec())
                .execute(&pool)
                .await
                .expect("older row");
        }
        sqlx::query("INSERT INTO share_keystore (share_token, secret_kind, share_key) VALUES ('OlderFolderToken', 'folder_link', ?)")
            .bind(key(5).to_vec())
            .execute(&pool)
            .await
            .expect("older folder row");
        sqlx::query("INSERT INTO share_origin (share_token, owner, folder_label, relative_path) VALUES ('OlderOriginToken', ?, ?, 'other.pdf')")
            .bind(account_key(&a))
            .bind(LABEL)
            .execute(&pool)
            .await
            .expect("origin");
        pool.close().await;
    }
    for (token, name) in [
        ("OlderOriginToken", "other.pdf"),
        ("OlderInsightsToken", "insights.pdf"),
        ("OlderListedToken", "listed.pdf"),
    ] {
        pc.server.add_file(&a, token, name, 3);
    }
    pc.server.add_folder(&a, "OlderFolderToken");

    // This version opens it: the schema upgrade runs here.
    let app = pc.start_app().await;
    let pool = st(&app).pool().expect("pool").clone();
    assert_eq!(
        rows_for(&pool, "OlderOriginToken").await,
        vec![(account_key(&a), false)],
        "attributed by its origin"
    );
    assert_eq!(rows_for(&pool, "OlderInsightsToken").await, vec![(String::new(), false)], "no owner yet");
    sign_in(&app, PHRASE_A).await;
    pc.set_up_drive(&st(&app), &a, PHRASE_A).await;

    // Insights: the comments key of an unowned key, claimed from the listing.
    let k = tauri_project_lib::shares::insights::share_key_for(&st(&app), &a, "OlderInsightsToken")
        .await
        .expect("Insights opens the older key");
    assert_eq!(*k, key(2));
    assert_eq!(
        rows_for(&pool, "OlderInsightsToken").await,
        vec![(account_key(&a), true)],
        "claimed and sealed"
    );

    // The tray's Copy link: a link made by the older install for this file,
    // whose key has no owner yet, is reused rather than read as made elsewhere.
    pc.server.add_file(&a, "OlderQuickToken", FILE, FILE_BYTES.len() as u64);
    insert_unowned(&pool, "OlderQuickToken").await;
    let (links, _) = tauri_project_lib::shares::quick_link::existing_links(&st(&app), &a, LABEL, FILE, Some(FILE_BYTES.len() as u64))
        .await
        .expect("lookup");
    assert!(
        matches!(
            tauri_project_lib::shares::quick_link::decide_reuse(&links, chrono::Utc::now()),
            tauri_project_lib::shares::quick_link::Reuse::Link(link) if link.share_token == "OlderQuickToken" && link.url.is_some()
        ),
        "Copy link reuses the older link: {links:?}"
    );
    assert_eq!(rows_for(&pool, "OlderQuickToken").await, vec![(account_key(&a), true)]);

    // The Shares page: every listed older key has its address.
    let listed = file_urls(st(&app)).await;
    assert_eq!(listed.len(), 4);
    assert!(listed.iter().all(|(_, url)| url.is_some()), "{listed:?}");
    assert_eq!(rows_for(&pool, "OlderListedToken").await, vec![(account_key(&a), true)]);
    let folders = folder_urls(&st(&app), &a).await;
    assert!(
        matches!(folders.as_slice(), [(_, Some(url))] if url.contains("#s=")),
        "the older folder link has its address: {folders:?}"
    );
    assert_eq!(rows_for(&pool, "OlderFolderToken").await, vec![(account_key(&a), true)]);

    // A row the upgrade attributed but nothing has opened yet stays
    // plaintext until sign-out seals it.
    sqlx::query("UPDATE share_keystore SET sealed = 0, share_key = ? WHERE share_token = 'OlderOriginToken'")
        .bind(key(1).to_vec())
        .execute(&pool)
        .await
        .expect("plaintext again");
    sign_out(&st(&app), &a).await.expect("A signs out");
    for token in [
        "OlderOriginToken",
        "OlderInsightsToken",
        "OlderQuickToken",
        "OlderListedToken",
        "OlderFolderToken",
    ] {
        assert_eq!(
            rows_for(&pool, token).await,
            vec![(account_key(&a), true)],
            "{token} is sealed after sign-out"
        );
    }
    let raw: Vec<u8> = sqlx::query_scalar("SELECT share_key FROM share_keystore WHERE share_token = 'OlderOriginToken'")
        .fetch_one(&pool)
        .await
        .expect("bytes");
    assert_ne!(raw, key(1).to_vec(), "the key is not on disk in the clear");

    // Next sign-in: every one opens again.
    sign_in(&app, PHRASE_A).await;
    let listed = file_urls(st(&app)).await;
    assert_eq!(listed.len(), 4);
    assert!(listed.iter().all(|(_, url)| url.is_some()), "{listed:?}");
    assert!(folder_urls(&st(&app), &a).await.iter().all(|(_, url)| url.is_some()));
    let keys = keystore_for(&st(&app), &a).await.expect("keystore");
    assert_eq!(keys.get("OlderOriginToken").expect("read"), Some(ShareSecret::Public(key(1))));
}

/// The account's sync phrase is replaced mid-session (recovery installed
/// another): its keys move to the new phrase. A move that fails is retried
/// on the next use; one still pending at sign-out is finished before the key
/// is dropped; after signing in with the new phrase the links open.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_phrase_change_moves_the_keys_even_when_the_move_waits_for_sign_out() {
    // An OAuth account: its sync phrase does not derive its address, so the
    // phrase can change while the account stays the same.
    const ACCOUNT: &str = "5OAuthAccountWhosePhraseChanges";
    let pc = Computer::new().await;
    let app = pc.start_app().await;
    let pool = st(&app).pool().expect("pool").clone();
    let sign_in_oauth = |phrase: &'static str| {
        let state = st(&app);
        state
            .set_active_account(ACCOUNT, tauri_project_lib::auth::state::AuthCapabilities::default())
            .expect("account");
        state.auth.lock().unwrap().mnemonic = Some(Zeroizing::new(phrase.to_owned()));
    };
    let seed_bearer = || async {
        sqlx::query("INSERT OR REPLACE INTO objectstore_auth_scoped (owner, temp_auth_key) VALUES (?, ?)")
            .bind(ACCOUNT)
            .bind(bearer_for(ACCOUNT))
            .execute(&pool)
            .await
            .expect("bearer");
    };
    sign_in_oauth(PHRASE_A);
    seed_bearer().await;
    pc.set_up_drive(&st(&app), ACCOUNT, PHRASE_A).await;
    let first = mint_file(&st(&app), ACCOUNT).await;

    // The phrase is replaced, and the move cannot land yet.
    let refuse = "CREATE TRIGGER refuse_moves BEFORE UPDATE ON share_keystore BEGIN SELECT RAISE(ABORT, 'refused'); END";
    sqlx::query(refuse).execute(&pool).await.expect("trigger");
    st(&app).auth.lock().unwrap().mnemonic = Some(Zeroizing::new(PHRASE_RECOVERED.to_owned()));
    let _ = file_urls(st(&app)).await;
    let under = |phrase: &str| SqliteShareKeystore::for_account(pool.clone(), ACCOUNT, ShareSealKey::derive(phrase, ACCOUNT).expect("key"));
    assert!(
        under(PHRASE_A).get(&first.share_token).expect("old key").is_some(),
        "kept under the old phrase"
    );

    // The next use retries, and the link has its address.
    sqlx::query("DROP TRIGGER refuse_moves").execute(&pool).await.expect("drop");
    assert_eq!(
        file_urls(st(&app)).await,
        vec![(first.share_token.clone(), Some(first.share_url.clone()))]
    );
    assert!(
        under(PHRASE_RECOVERED).get(&first.share_token).expect("new key").is_some(),
        "moved on retry"
    );

    // Replaced again, the move fails all session long, and sign-out finishes it.
    sqlx::query(refuse).execute(&pool).await.expect("trigger");
    st(&app).auth.lock().unwrap().mnemonic = Some(Zeroizing::new(PHRASE_B.to_owned()));
    let _ = file_urls(st(&app)).await;
    sqlx::query("DROP TRIGGER refuse_moves").execute(&pool).await.expect("drop");
    sign_out(&st(&app), ACCOUNT).await.expect("signs out");

    sign_in_oauth(PHRASE_B);
    seed_bearer().await;
    assert_eq!(
        file_urls(st(&app)).await,
        vec![(first.share_token.clone(), Some(first.share_url))],
        "the link opens after signing in with the current phrase"
    );
}

/// The everyday journeys around the same code: one account makes a link,
/// lists and copies it, the tray's Copy link reuses it, a capture's link is
/// made and listed, the chat preview can be turned on (and not for a
/// password link), and a revoked link leaves the list and this computer.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn one_account_makes_copies_reuses_previews_and_revokes_links() {
    use tauri_project_lib::capture::deliver::{LinkSource, mint_reporting_link};
    use tauri_project_lib::shares::quick_link::{Reuse, decide_reuse, existing_links};

    let pc = Computer::new().await;
    let app = pc.start_app().await;
    let pool = st(&app).pool().expect("pool").clone();
    let a = sign_in(&app, PHRASE_A).await;
    pc.set_up_drive(&st(&app), &a, PHRASE_A).await;

    let link = mint_file(&st(&app), &a).await;
    assert_eq!(file_urls(st(&app)).await, vec![(link.share_token.clone(), Some(link.share_url.clone()))]);
    assert!(
        recipient_opens(&pc.base, &link.share_url, &link.share_token).await,
        "the copied link opens"
    );

    let (links, _) = existing_links(&st(&app), &a, LABEL, FILE, None).await.expect("lookup");
    assert!(
        matches!(decide_reuse(&links, chrono::Utc::now()), Reuse::Link(l) if l.url.as_deref() == Some(link.share_url.as_str())),
        "the tray's Copy link reuses it: {links:?}"
    );

    preview_key_allows(&st(&app), &a, &link.share_token)
        .await
        .expect("the preview can be turned on for this link");
    let private = share_synced_file(
        &st(&app),
        &a,
        LABEL,
        FILE,
        ShareTtl::Days7,
        ShareChoice::Private {
            password: "correct-horse-battery".into(),
        },
        None,
    )
    .await
    .expect("password link");
    let refused = preview_key_allows(&st(&app), &a, &private.share_token)
        .await
        .expect_err("no preview for a password link");
    assert!(matches!(refused, AppError::Validation(ref m) if m.contains("password")), "{refused:?}");

    let capture = mint_reporting_link(
        &st(&app),
        &a,
        &LinkSource::Synced {
            label: LABEL.into(),
            rel_path: FILE.into(),
        },
        None,
        None,
    )
    .await
    .expect("capture link");
    assert!(
        file_urls(st(&app))
            .await
            .contains(&(capture.share_token.clone(), Some(capture.share_url.clone()))),
        "the capture's link is listed with its address"
    );

    hcfs_revoke_share(st(&app), link.share_token.clone()).await.expect("revoke");
    assert!(!pc.server.live(&link.share_token));
    assert!(
        !file_urls(st(&app)).await.iter().any(|(t, _)| *t == link.share_token),
        "gone from the list"
    );
    assert!(rows_for(&pool, &link.share_token).await.is_empty(), "its key is gone from this computer");
}

/// [`sign_out`] runs `logout_full`'s own steps in `logout_full`'s order, so
/// the journeys above sign out the way the app does.
#[test]
fn the_sign_out_here_is_logout_fulls() {
    let src = include_str!("../src/auth/logout.rs");
    let start = src.find("pub async fn logout_full").expect("logout_full");
    let body = &src[start..start + src[start..].find("\n}\n").expect("end")];
    let steps = [
        "crate::shares::keystore::finish_share_key_move_before_sign_out(&state, &account_id).await",
        "crate::shares::keystore::seal_plaintext_rows_before_sign_out(&state, &account_id).await",
        "auth_logout_internal(&state, &account_id).await?",
        "crate::shares::keystore::forget_seal_key(&state, &account_id)",
        "remove_chat_session(&account_id).await",
        "revoke_chat_session(&http, &session, CHAT_REVOKE_TIMEOUT)",
    ];
    let at: Vec<usize> = steps
        .iter()
        .map(|s| body.find(s).unwrap_or_else(|| panic!("logout_full must call {s}")))
        .collect();
    assert!(at.windows(2).all(|w| w[0] < w[1]), "logout_full's order changed: update sign_out here");
    let command = &src[src.find("pub async fn remove_account_share_keys_and_sign_out").expect("command")..];
    let command = &command[..command.find("\n}\n").expect("end")];
    assert!(command.contains("let listed = own_shares_for_removal(&pool, &account_id).await;"));
    assert!(command.contains("remove_share_keys_after_sign_out(&pool, &account_id, listed, logout_full(app, account_id.clone())).await"));
}
