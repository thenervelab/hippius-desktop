//! Behavioral integration tests for the folder-share transport layer
//! (`shares::commands`), against a mock axum server — the
//! `shared_drive_server_mock` seam: no live server, no Tauri AppHandle.
//!
//! These replace the guarantees the string-match wiring pins in
//! `folder_share_wiring.rs` could only approximate: instead of asserting
//! that `identity.is_member` appears in the source, the tests here seed a
//! member drive and watch the funnel refuse WITHOUT a request reaching the
//! mint route.
//!
//! Covers:
//! - The happy public mint through the real funnel: the POST body is the
//!   four metadata fields carrying the drive's real `folder_hash` plus the
//!   link envelope sealing the drive's derived file key, the returned URL is
//!   the `#s=` link-secret link, and the SQLite keystore holds that secret.
//! - The password mint: `#sp=` URL, keystore holds the wrapped link secret,
//!   the raw key appears nowhere.
//! - The member-drive refusal and the capability gate, behaviorally: the
//!   distinct Validation messages, with the mint route provably uncalled.
//! - Owner ops: the listing joins server `token_hash` rows to locally
//!   stored tokens (hash computed with `folder_share_token_hash`, never
//!   hardcoded), revoke sends the plaintext token and forgets the secret,
//!   the 404-revoke forgets ONLY when the capability probe confirms a
//!   folder-shares-capable server, and the expiry PATCH pins its `{ttl}`
//!   body and consumes the token-less `{expires_at}` response.
//! - Path-prefix validation refusing `..` and friends before any request.
//! - The uploaded-copy (outside-folder) share: open → files → chunks → seal,
//!   ciphertext under the fragment key, an owner wrap sealed exactly like a
//!   drive folder link's, a Finder Cancel mid-upload aborting the
//!   half-built link through the real Finder mint path, the quota gate
//!   before any upload, and the capability refusal before any work.
//! - The uploaded copy's failures as a user meets them: a file that changes
//!   mid-upload fails the share by name and aborts the link, the server's
//!   own 402 at open opens the plans dialog with nothing sent, the
//!   per-account cap on uploading links reads as a sentence, a link that
//!   vanishes mid-upload says to share again, and an empty folder is
//!   refused before any request. Empty folders, nested ones included, reach
//!   the open request; a password link round-trips through its `#p=` blob
//!   and its owner wrap.
//! - An uploaded copy in the owner listing: labelled `UploadedCopy` with no
//!   drive identity, no Finder badge row, and Copy / Change expiry / Revoke
//!   working by its token, and by its `token_hash` from another device. A
//!   row with a `null` drive identity still parses.

use axum::{
    Json, Router,
    extract::Path,
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::{delete, get, post, put},
};
use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use hcfs_crypto::FileKey;
use serde_json::json;
use std::net::SocketAddr;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tokio::net::TcpListener;
use tokio_util::sync::CancellationToken;
use zeroize::Zeroizing;

use hcfs_client::client::folder_share::{ShareTtl, folder_share_token_hash};
use hcfs_client::client::share::{ShareKeystore, SharePhase, ShareProgress, ShareSecret};
use tauri_project_lib::app_state::AppState;
use tauri_project_lib::auth::account_key::account_key;
use tauri_project_lib::auth::state::AuthCapabilities;
use tauri_project_lib::error::{AppError, NotReadyKind};
use tauri_project_lib::finder_bridge::dispatch::{FinderMint, mint_confirmed};
use tauri_project_lib::shares::SqliteShareKeystore;
use tauri_project_lib::shares::commands::{
    FolderLinkKind, FolderShareOrigin, RESHARE_ELSEWHERE, ShareChoice, create_folder_share_inner, list_folder_shares_inner,
    reshare_folder_link_inner, revoke_folder_share_by_hash_inner, revoke_folder_share_inner, update_folder_share_expiry_inner,
};
use tauri_project_lib::shares::origin::{folder_origin, record_folder};
use tauri_project_lib::shares::outside_folder::{
    CANCELLED_BUT_LINK_LIVE, OutsideFolderShare, SHARE_CANCELLED, UPLOAD_FOLDER_SHARES_UNAVAILABLE, share_outside_folder,
};

/// One shared `$HOME` for every test in this binary that touches config dirs
/// (the master-mnemonic seal lives under `~/.hippius`). Same discipline as
/// `shared_drive_server_mock`: `HOME` is process-global and tests run in
/// parallel, so the first accessor pins ONE tempdir for the process lifetime
/// and every test keeps its writes disjoint via its own account. The token
/// keychain is disabled in the same breath — `get_api_token` would otherwise
/// read the developer's real OS keychain and, on an opportunistic upgrade,
/// scrub the seeded plaintext token row mid-suite.
static TEST_HOME: std::sync::LazyLock<std::path::PathBuf> = std::sync::LazyLock::new(|| {
    let dir = tempfile::TempDir::new().expect("home tempdir");
    let path = dir.path().to_path_buf();
    std::mem::forget(dir);
    // SAFETY: not fully discharged, and accepted because this is test-only.
    // `set_var` requires that no other thread reads or writes the
    // environment during the call. What holds: LazyLock runs this once, every
    // test that reads what is set here forces TEST_HOME first, and std
    // serializes its own env access, so no Rust code sees a torn value. What
    // is not ruled out: a parallel test's C code (SQLite, the system
    // resolver) calling `getenv` during this write.
    unsafe {
        std::env::set_var("HOME", &path);
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
    }
    path
});

// ── Fixtures (published BIP-39 vector — never a real wallet) ───────────────

const MASTER: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const DRIVE_PW: &str = "drive-pw";
const BEARER: &str = "test-bearer-token";

/// Owner identity of the seeded MEMBER drive (someone else's drive).
const OWNER_SS58: &str = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";
const WIRE_HASH: &str = "0123456789abcdef";

// ── Mock server ────────────────────────────────────────────────────────────

#[derive(Clone, Default)]
struct Recorded {
    /// How many times `GET /v1/capabilities` was hit — the pre-network
    /// refusal tests assert this stays 0.
    capability_hits: Arc<Mutex<u32>>,
    /// The raw JSON body of every `POST /v1/folder-shares`, in arrival
    /// order — the seam that pins the exact metadata-only wire body.
    create_bodies: Arc<Mutex<Vec<serde_json::Value>>>,
    /// The `{token}` path segment of every DELETE, in arrival order.
    revoked_tokens: Arc<Mutex<Vec<String>>>,
    /// The raw JSON body of every PATCH, in arrival order.
    patch_bodies: Arc<Mutex<Vec<serde_json::Value>>>,
}

/// What the mint route answers.
#[derive(Clone)]
enum CreateReply {
    Created {
        share_token: &'static str,
        expires_at: Option<&'static str>,
    },
    /// The owner-facing 404 envelope for an unregistered drive.
    FolderNotFound,
}

/// Per-test server behavior. `Default` is a fully folder-shares-capable
/// server with an empty listing.
#[derive(Clone)]
struct MockOptions {
    /// Body of `GET /v1/capabilities` (the route is anonymous, mirroring
    /// hcfs-server).
    capabilities: serde_json::Value,
    create: CreateReply,
    /// Rows of `GET /v1/folder-shares`.
    list: serde_json::Value,
    /// Tokens whose DELETE/PATCH answers the server's bodiless 404.
    missing_tokens: Vec<String>,
    /// Tokens whose DELETE answers 500: a revoke that did not happen.
    unrevokable_tokens: Vec<String>,
    /// `expires_at` echoed by a successful PATCH — the response carries
    /// nothing else (no token echo).
    patch_expires_at: serde_json::Value,
    /// Body of `GET /v1/drive-memberships`: the member-mint role gate.
    memberships: serde_json::Value,
    /// Fired when `GET /v1/capabilities` is served: the modal's Cancel
    /// arriving while a share is still preparing.
    cancel_on_capabilities: Option<CancellationToken>,
    /// Answer `link_envelope: false` even when the create body carried one:
    /// a server that dropped the envelope (hcfs #665).
    drop_envelope: bool,
}

impl Default for MockOptions {
    fn default() -> Self {
        Self {
            capabilities: json!({ "shares": true, "folder_shares": true }),
            create: CreateReply::Created {
                share_token: "tok_mock",
                expires_at: None,
            },
            list: json!([]),
            missing_tokens: Vec::new(),
            unrevokable_tokens: Vec::new(),
            patch_expires_at: json!(null),
            memberships: json!({ "memberships": [] }),
            cancel_on_capabilities: None,
            drop_envelope: false,
        }
    }
}

/// `Some(401)` when the bearer is missing/wrong, `None` when it checks out.
fn bearer_rejection(headers: &HeaderMap) -> Option<axum::response::Response> {
    let ok = headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v == format!("Bearer {BEARER}"));
    if ok {
        None
    } else {
        Some((StatusCode::UNAUTHORIZED, Json(json!({"error": "unauthorized", "message": "bad bearer"}))).into_response())
    }
}

/// `GET /v1/capabilities`: counts the hit, fires the cancel hook, and serves
/// `body`.
fn capabilities_reply(hits: &Mutex<u32>, body: serde_json::Value, cancel: Option<&CancellationToken>) -> axum::response::Response {
    *hits.lock().unwrap() += 1;
    if let Some(cancel) = cancel {
        cancel.cancel();
    }
    Json(body).into_response()
}

/// The folder-share routes, mimicking hcfs-server's response shapes.
fn share_router(opts: MockOptions, recorded: Recorded) -> Router {
    let caps_hits = recorded.capability_hits.clone();
    let caps_body = opts.capabilities.clone();
    let create_recorder = recorded.create_bodies.clone();
    let create_reply = opts.create.clone();
    let list_body = opts.list.clone();
    let revoke_recorder = recorded.revoked_tokens.clone();
    let patch_recorder = recorded.patch_bodies.clone();
    let delete_missing = opts.missing_tokens.clone();
    let delete_failing = opts.unrevokable_tokens.clone();
    let patch_missing = opts.missing_tokens.clone();
    let patch_expires = opts.patch_expires_at.clone();
    let memberships_body = opts.memberships.clone();
    let caps_cancel = opts.cancel_on_capabilities.clone();
    let drop_envelope = opts.drop_envelope;

    Router::new()
        .route(
            "/v1/drive-memberships",
            get(move |headers: HeaderMap| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                Json(memberships_body).into_response()
            }),
        )
        .route(
            "/v1/capabilities",
            get(move || async move { capabilities_reply(&caps_hits, caps_body, caps_cancel.as_ref()) }),
        )
        .route(
            "/v1/folder-shares",
            post(move |headers: HeaderMap, Json(body): Json<serde_json::Value>| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                // Like hcfs-server: `link_envelope` says whether the pair in
                // the body was stored.
                let stored = body.get("link_envelope").is_some() && !drop_envelope;
                create_recorder.lock().unwrap().push(body);
                match create_reply {
                    CreateReply::Created { share_token, expires_at } => (
                        StatusCode::CREATED,
                        Json(json!({ "share_token": share_token, "expires_at": expires_at, "link_envelope": stored })),
                    )
                        .into_response(),
                    CreateReply::FolderNotFound => (
                        StatusCode::NOT_FOUND,
                        Json(json!({
                            "error": "folder_not_found",
                            "message": "No registered drive with this folder_hash for your account"
                        })),
                    )
                        .into_response(),
                }
            })
            .get(move |headers: HeaderMap| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                Json(list_body).into_response()
            }),
        )
        .route(
            "/v1/folder-shares/{token}",
            delete(move |headers: HeaderMap, Path(token): Path<String>| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                revoke_recorder.lock().unwrap().push(token.clone());
                if delete_missing.contains(&token) {
                    // Bodiless, like the server's collapsed 404.
                    return StatusCode::NOT_FOUND.into_response();
                }
                if delete_failing.contains(&token) {
                    return (StatusCode::INTERNAL_SERVER_ERROR, Json(json!({"error": "internal", "message": "boom"}))).into_response();
                }
                StatusCode::NO_CONTENT.into_response()
            })
            .patch(
                move |headers: HeaderMap, Path(token): Path<String>, Json(body): Json<serde_json::Value>| async move {
                    if let Some(resp) = bearer_rejection(&headers) {
                        return resp;
                    }
                    patch_recorder.lock().unwrap().push(body);
                    if patch_missing.contains(&token) {
                        return StatusCode::NOT_FOUND.into_response();
                    }
                    Json(json!({ "expires_at": patch_expires })).into_response()
                },
            ),
        )
}

/// Bind a router on an ephemeral port; returns its base URL.
async fn serve(router: Router) -> String {
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        axum::serve(listener, router).await.expect("serve");
    });
    format!("http://{addr}")
}

// ── DB + state scaffolding ─────────────────────────────────────────────────

/// Production-shaped file pool (WAL, like `main.rs::build_pool`) with the
/// tables the share path touches: `sync_paths` (drive rows + member wire
/// identity), `hcfs_config` (server URL + encrypted drive password),
/// `objectstore_auth_scoped` (the bearer-token fallback `get_api_token`
/// reads with the keychain disabled), and the production `share_keystore`
/// DDL with its secret-kind/length CHECKs.
async fn make_pool(dir: &std::path::Path) -> sqlx::SqlitePool {
    use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
    use std::str::FromStr;

    let db = dir.join("hippius-test.db");
    let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db.display()))
        .expect("connect opts")
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .busy_timeout(std::time::Duration::from_secs(5));
    let pool = SqlitePoolOptions::new().max_connections(4).connect_with(opts).await.expect("pool");

    sqlx::query(
        "CREATE TABLE sync_paths (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            owner TEXT NOT NULL DEFAULT '',
            path TEXT NOT NULL,
            type TEXT NOT NULL,
            label TEXT NOT NULL DEFAULT 'default',
            timestamp INTEGER NOT NULL,
            is_paused INTEGER NOT NULL DEFAULT 0,
            owner_ss58 TEXT,
            wire_folder_hash TEXT,
            UNIQUE(owner, label)
        )",
    )
    .execute(&pool)
    .await
    .expect("sync_paths schema");

    sqlx::query(
        "CREATE TABLE hcfs_config (
            owner TEXT NOT NULL UNIQUE,
            server_url TEXT NOT NULL DEFAULT '',
            drive_password TEXT NOT NULL DEFAULT '',
            encryption_version INTEGER NOT NULL DEFAULT 0
        )",
    )
    .execute(&pool)
    .await
    .expect("hcfs_config schema");

    sqlx::query(
        "CREATE TABLE objectstore_auth_scoped (
            owner TEXT PRIMARY KEY,
            temp_auth_key TEXT,
            updated_at TEXT DEFAULT (datetime('now'))
        )",
    )
    .execute(&pool)
    .await
    .expect("objectstore_auth_scoped schema");

    // The production DDL itself, not a copy: a copy kept the pre-link-secret
    // CHECK and refused every `folder_link` row.
    sqlx::query(&tauri_project_lib::utils::schema::share_keystore_ddl("share_keystore"))
        .execute(&pool)
        .await
        .expect("share_keystore schema");
    // The keystore's put and forget also clear this table.
    sqlx::query(tauri_project_lib::utils::schema::share_file_link_key_ddl())
        .execute(&pool)
        .await
        .expect("share_file_link_key schema");

    // A capture link whose `complete` is still to be sent (production DDL).
    sqlx::query(tauri_project_lib::utils::schema::share_pending_complete_ddl())
        .execute(&pool)
        .await
        .expect("share_pending_complete schema");

    // The Finder folder badge's source; same shape as `utils/schema.rs`.
    sqlx::query(
        "CREATE TABLE folder_share_origin (
            share_token TEXT PRIMARY KEY,
            owner TEXT NOT NULL,
            folder_label TEXT NOT NULL,
            path_prefix TEXT NOT NULL,
            created_at INTEGER NOT NULL DEFAULT (unixepoch())
        )",
    )
    .execute(&pool)
    .await
    .expect("folder_share_origin schema");

    pool
}

/// Seed the account's server pointer, encrypted (v1) drive password, and
/// bearer token. The password row is stored ENCRYPTED under the session
/// mnemonic — the production steady state after
/// `crypto::store::migrate_if_needed` — so the mint exercises the same
/// master-decrypt path a real account is on.
async fn seed_account(pool: &sqlx::SqlitePool, account: &str, server_url: &str) {
    let key = tauri_project_lib::crypto::store::drive_password_key(MASTER, account).expect("key");
    let sealed_pw = tauri_project_lib::crypto::store::encrypt(&key, DRIVE_PW).expect("encrypt pw");
    sqlx::query("INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, ?, ?, 1)")
        .bind(account_key(account))
        .bind(server_url)
        .bind(&sealed_pw)
        .execute(pool)
        .await
        .expect("seed hcfs_config");

    // `get_api_token` binds the RAW account id here (not `account_key`).
    sqlx::query("INSERT INTO objectstore_auth_scoped (owner, temp_auth_key) VALUES (?, ?)")
        .bind(account)
        .bind(BEARER)
        .execute(pool)
        .await
        .expect("seed bearer token");
}

/// An OWN drive row: both wire-identity columns NULL, so
/// `resolve_drive_identity` derives `(account, folder_hash(label), owner)`.
async fn seed_own_drive(pool: &sqlx::SqlitePool, account: &str, label: &str) {
    sqlx::query("INSERT INTO sync_paths (owner, path, type, label, timestamp) VALUES (?, '/unused', 'private', ?, 0)")
        .bind(account_key(account))
        .bind(label)
        .execute(pool)
        .await
        .expect("seed own drive row");
}

/// A MEMBER drive row: the wire identity names the OWNER's drive, the same
/// row shape `install_member_drive` persists.
async fn seed_member_drive(pool: &sqlx::SqlitePool, account: &str, label: &str) {
    sqlx::query(
        "INSERT INTO sync_paths (owner, path, type, label, timestamp, owner_ss58, wire_folder_hash) VALUES (?, '/unused', 'private', ?, 0, ?, ?)",
    )
    .bind(account_key(account))
    .bind(label)
    .bind(OWNER_SS58)
    .bind(WIRE_HASH)
    .execute(pool)
    .await
    .expect("seed member drive row");
}

/// Write the account's master-mnemonic seal where
/// `encryption_key_for_label` expects it — the file the own-drive key
/// derivation decrypts with the drive password.
fn write_master_seal(account: &str) {
    let path = TEST_HOME
        .join(".hippius")
        .join("drives")
        .join(account_key(account))
        .join("master_enc_mnemonic.json");
    hcfs_client::auth::save_encrypted_mnemonic(&path, MASTER, DRIVE_PW).expect("write master seal");
}

/// Build an `AppState` with the pool, an active account, and the session
/// mnemonic seeded (the post-login state, minus the real login handshake) —
/// the same scaffolding `tests/sync_mnemonic_resolution.rs` uses.
fn make_state(pool: sqlx::SqlitePool, account: &str) -> AppState {
    let state = AppState::new();
    state.set_pool(pool);
    state
        .set_active_account(account, AuthCapabilities::default())
        .expect("set active account");
    let mut auth = state.auth.lock().expect("auth lock");
    auth.mnemonic = Some(Zeroizing::new(MASTER.to_string()));
    drop(auth);
    state
}

/// The drive file key the mint must embed in the URL fragment: the SAME
/// derivation `encryption_key_for_label` performs for an own drive
/// (master → derive_encryption_key(label)), computed independently here.
fn expected_file_key(label: &str) -> [u8; 32] {
    *hcfs_client::drive::remote::derive_encryption_key(MASTER, label)
        .expect("derive file key")
        .as_bytes()
}

// ── Mint (happy paths) ─────────────────────────────────────────────────────

/// The full public mint through the real funnel: the POST body is
/// `{folder_hash, path_prefix, display_name, ttl}` with the drive's real
/// `folder_hash`, plus the link envelope sealing the drive's independently
/// derived file key, the returned URL is `…/share/folder/{token}#s={secret}`,
/// and the SQLite keystore holds that secret as `FolderLink`. The bearer is
/// enforced by the mock — a wrong or missing Authorization would fail the
/// mint outright.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn public_mint_posts_exact_metadata_and_persists_the_key() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5PubMintAcct";
    let label = "photo-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            create: CreateReply::Created {
                share_token: "tok_pub",
                expires_at: Some("2026-08-30T00:00:00+00:00"),
            },
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let state = make_state(pool.clone(), account);

    let link = create_folder_share_inner(&state, account, label, "photos/2026", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect("mint");

    assert_eq!(link.share_token, "tok_pub");
    assert_eq!(link.expires_at.as_deref(), Some("2026-08-30T00:00:00+00:00"));
    assert_eq!(link.password, None, "a public mint returns no password");
    assert!(
        link.share_url.starts_with("http") && link.share_url.contains("/share/folder/tok_pub#s="),
        "the URL must be the #s= recipient link: {}",
        link.share_url
    );
    let link_secret = link_secret_of(&link.share_url);

    let body = recorded.create_bodies.lock().unwrap().last().cloned().expect("a mint landed");
    assert_body_seals(&body, &link_secret, &expected_file_key(label));
    assert_eq!(
        metadata_fields(&body),
        json!({
            "folder_hash": hcfs_client::drive::keys::folder_hash(label),
            "path_prefix": "photos/2026",
            "display_name": "2026",
            "ttl": "7d",
        }),
        "besides the envelope pair, the POST body is exactly the four metadata fields"
    );

    let keystore = SqliteShareKeystore::new(pool);
    assert_eq!(
        keystore.get("tok_pub").expect("keystore get"),
        Some(ShareSecret::FolderLink(link_secret)),
        "the keystore must hold the minted token's link secret"
    );
}

/// A whole-drive share (`relative_path` of bare separators) lands on the
/// wire with the empty `path_prefix` and the DRIVE LABEL as its display
/// name — the root half of the display-name rule (console parity).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn whole_drive_mint_uses_the_drive_label_and_empty_prefix() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5RootMintAcct";
    let label = "team-docs";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            create: CreateReply::Created {
                share_token: "tok_root",
                expires_at: None,
            },
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let state = make_state(pool.clone(), account);

    let link = create_folder_share_inner(&state, account, label, "/", ShareTtl::Never, ShareChoice::Public)
        .await
        .expect("mint");
    assert_eq!(link.expires_at, None, "a never-expiring share reports no expiry");

    let body = recorded.create_bodies.lock().unwrap().last().cloned().expect("a mint landed");
    assert_eq!(
        metadata_fields(&body),
        json!({
            "folder_hash": hcfs_client::drive::keys::folder_hash(label),
            "path_prefix": "",
            "display_name": label,
            "ttl": "never",
        }),
        "a whole-drive share is the empty prefix titled by the drive label"
    );
}

/// The password mint: the URL is a `#sp=` link carrying the wrapped link
/// secret the keystore persisted, the password opens that blob to the secret
/// the body's envelope is sealed under, the raw derived key appears NOWHERE
/// in the URL, and the caller gets the password back exactly once (on this
/// response).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn password_mint_yields_an_sp_url_and_a_private_secret() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5PrivMintAcct";
    let label = "secret-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            create: CreateReply::Created {
                share_token: "tok_priv",
                expires_at: None,
            },
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let state = make_state(pool.clone(), account);

    let link = create_folder_share_inner(
        &state,
        account,
        label,
        "secret-docs",
        ShareTtl::Days7,
        ShareChoice::Private {
            password: "hunter2-hunter2".to_string(),
        },
    )
    .await
    .expect("mint");

    assert_eq!(
        link.password.as_deref(),
        Some("hunter2-hunter2"),
        "the password surfaces on the create response only"
    );

    let raw_key_b64 = URL_SAFE_NO_PAD.encode(expected_file_key(label));
    assert!(
        !link.share_url.contains("#k="),
        "a password share must never yield a #k= link: {}",
        link.share_url
    );
    assert!(
        !link.share_url.contains(&raw_key_b64),
        "the raw file key must not appear anywhere in a password link: {}",
        link.share_url
    );

    let keystore = SqliteShareKeystore::new(pool);
    let Some(ShareSecret::FolderLinkPrivate(blob)) = keystore.get("tok_priv").expect("keystore get") else {
        panic!("the keystore must hold the password-wrapped link secret, never the raw key");
    };
    let expected_suffix = format!("/share/folder/tok_priv#sp={}", URL_SAFE_NO_PAD.encode(&blob));
    assert!(
        link.share_url.ends_with(&expected_suffix),
        "the #sp= fragment must carry exactly the stored blob: {}",
        link.share_url
    );
    let link_secret = hcfs_client::client::share::unwrap_share_key("hunter2-hunter2", &blob).expect("the password opens the blob");

    // Besides the envelope pair, the POST body is the same four metadata
    // fields: the password changes only the fragment and the stored secret.
    let body = recorded.create_bodies.lock().unwrap().last().cloned().expect("a mint landed");
    assert_body_seals(&body, &link_secret, &expected_file_key(label));
    assert_eq!(
        metadata_fields(&body),
        json!({
            "folder_hash": hcfs_client::drive::keys::folder_hash(label),
            "path_prefix": "secret-docs",
            "display_name": "secret-docs",
            "ttl": "7d",
        }),
    );
}

// ── Mint (refusals) ────────────────────────────────────────────────────────

/// The security gate the wiring pin could only string-match: minting on a
/// MEMBER drive on a server without `member_folder_shares` refuses with the
/// distinct "newer server" Validation and the mint route stays uncalled.
/// (The capability probe runs before identity resolution, so
/// `/v1/capabilities` may be hit — the pinned behavior is that no POST
/// fires and nothing lands in the keystore.)
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn member_drive_mint_refuses_before_any_mint_request() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5MemberMintAcct";
    let label = "joined-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(MockOptions::default(), recorded.clone())).await;

    seed_account(&pool, account, &base).await;
    seed_member_drive(&pool, account, label).await;
    let state = make_state(pool.clone(), account);

    let err = create_folder_share_inner(&state, account, label, "docs", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect_err("a member mint must refuse on a server without member_folder_shares");
    match err {
        AppError::Validation(msg) => assert!(msg.contains("newer server"), "the missing capability must be named: {msg}"),
        other => panic!("expected Validation, got {other:?}"),
    }

    assert!(recorded.create_bodies.lock().unwrap().is_empty(), "no mint request may reach the server");
    let keystore = SqliteShareKeystore::new(pool);
    assert!(keystore.all_entries().expect("scan").is_empty(), "nothing may be persisted on refusal");
}

/// The capability gate, behaviorally: a server advertising `{shares:true}`
/// without `folder_shares` (an old deployment) refuses the mint with the
/// distinct message and no POST fires. The `folder_shares: true` half —
/// the mint proceeding — is every happy-mint test above.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn missing_folder_shares_capability_refuses_the_mint() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5NoCapAcct";
    let label = "old-server-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: json!({ "shares": true }),
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    let state = make_state(pool, account);

    let err = create_folder_share_inner(&state, account, label, "docs", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect_err("an old server must refuse the mint");
    match err {
        AppError::Validation(msg) => assert!(msg.contains("not enabled"), "the capability refusal must be named: {msg}"),
        other => panic!("expected Validation, got {other:?}"),
    }
    assert_eq!(*recorded.capability_hits.lock().unwrap(), 1, "the gate consults the capability route");
    assert!(recorded.create_bodies.lock().unwrap().is_empty(), "no mint request may reach the server");
}

/// Path-prefix validation is the FIRST gate: an illegal component refuses
/// before ANY request — not even the capability probe fires.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn illegal_path_prefix_refuses_before_any_network() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5BadPathAcct";

    let recorded = Recorded::default();
    let base = serve(share_router(MockOptions::default(), recorded.clone())).await;
    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, "any-drive").await;
    let state = make_state(pool, account);

    for bad in ["..", "photos/../secret", "/../", "."] {
        let err = create_folder_share_inner(&state, account, "any-drive", bad, ShareTtl::Days7, ShareChoice::Public)
            .await
            .expect_err("an illegal component must refuse");
        match err {
            AppError::Validation(msg) => assert!(msg.contains("illegal component"), "{bad:?}: {msg}"),
            other => panic!("{bad:?}: expected Validation, got {other:?}"),
        }
    }

    assert_eq!(
        *recorded.capability_hits.lock().unwrap(),
        0,
        "path validation must precede the capability probe"
    );
    assert!(recorded.create_bodies.lock().unwrap().is_empty(), "no request of any kind may fire");
}

/// The server's `folder_not_found` envelope (an unregistered drive) maps
/// to the actionable Validation the share modal shows verbatim — not a
/// generic transport error — and nothing lands in the keystore.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn unregistered_drive_envelope_maps_to_a_shown_validation() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5UnregAcct";
    let label = "unregistered-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            create: CreateReply::FolderNotFound,
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let state = make_state(pool.clone(), account);

    let err = create_folder_share_inner(&state, account, label, "", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect_err("an unregistered drive must refuse");
    match err {
        AppError::Validation(msg) => assert!(msg.contains("isn't registered on the server"), "actionable message: {msg}"),
        other => panic!("expected Validation, got {other:?}"),
    }
    let keystore = SqliteShareKeystore::new(pool);
    assert!(
        keystore.all_entries().expect("scan").is_empty(),
        "no secret may be stored on a failed mint"
    );
}

// ── Owner ops ──────────────────────────────────────────────────────────────

/// The listing joins the server's `token_hash` rows to the local keystore:
/// a row whose hash matches a stored token (hash computed with
/// `folder_share_token_hash`, never hardcoded) resolves with the plaintext
/// token and the rebuilt URL — byte-identical to the one the mint handed
/// out — while a foreign hash row comes back view-only.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn list_resolves_local_rows_and_leaves_foreign_rows_view_only() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5ListAcct";
    let label = "listed-drive";
    let fh = hcfs_client::drive::keys::folder_hash(label);

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            create: CreateReply::Created {
                share_token: "tok_list",
                expires_at: None,
            },
            list: json!([
                {
                    "token_hash": folder_share_token_hash("tok_list"),
                    "folder_hash": fh,
                    "path_prefix": "reports",
                    "display_name": "reports",
                    "created_at": "2026-08-23T00:00:00+00:00",
                    "expires_at": null,
                    "revoked_at": null,
                },
                {
                    "token_hash": "ff".repeat(32),
                    "folder_hash": fh,
                    "path_prefix": "",
                    "display_name": label,
                    "created_at": "2026-08-22T00:00:00+00:00",
                    "expires_at": "2026-08-24T00:00:00+00:00",
                    "revoked_at": "2026-08-23T12:00:00+00:00",
                },
            ]),
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let state = make_state(pool, account);

    // Mint first so the keystore holds tok_list — the local half of the join.
    let link = create_folder_share_inner(&state, account, label, "reports", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect("mint");

    let rows = list_folder_shares_inner(&state, account).await.expect("list");
    assert_eq!(rows.len(), 2);

    let local = &rows[0];
    assert!(local.resolvable);
    assert_eq!(local.share_token.as_deref(), Some("tok_list"));
    assert_eq!(
        local.share_url.as_deref(),
        Some(link.share_url.as_str()),
        "the rebuilt URL must be byte-identical to the minted one"
    );
    assert_eq!(local.is_private, Some(false));
    assert_eq!(local.token_hash, folder_share_token_hash("tok_list"));
    assert_eq!(local.created_at, "2026-08-23T00:00:00+00:00");
    assert_eq!(local.expires_at, None);
    assert_eq!(local.revoked_at, None);

    let foreign = &rows[1];
    assert!(!foreign.resolvable, "a hash minted elsewhere must not resolve");
    assert_eq!(foreign.share_token, None);
    assert_eq!(foreign.share_url, None);
    assert_eq!(foreign.is_private, None, "protection is UNKNOWN for a foreign row, never false");
    assert_eq!(foreign.revoked_at.as_deref(), Some("2026-08-23T12:00:00+00:00"));
}

/// Revoke sends the PLAINTEXT token as the DELETE path segment (the token
/// is the capability) and forgets the keystore secret on the wire success.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn revoke_sends_the_plaintext_token_and_forgets_the_secret() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5RevokeAcct";
    let label = "revoked-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            create: CreateReply::Created {
                share_token: "tok_rev",
                expires_at: None,
            },
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let state = make_state(pool.clone(), account);

    create_folder_share_inner(&state, account, label, "", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect("mint");
    let keystore = SqliteShareKeystore::new(pool);
    assert!(keystore.get("tok_rev").expect("get").is_some(), "the mint persisted the secret");

    revoke_folder_share_inner(&state, account, "tok_rev").await.expect("revoke");

    let tokens = recorded.revoked_tokens.lock().unwrap().clone();
    assert_eq!(tokens, vec!["tok_rev".to_string()], "the DELETE must carry the plaintext token");
    assert_eq!(keystore.get("tok_rev").expect("get"), None, "the secret must be forgotten on success");
}

/// The 404-revoke idempotency, on a server that still speaks folder
/// shares: the capability probe confirms the 404 is authoritative, the
/// call succeeds, and the local secret is forgotten (a token revoked from
/// another device stops resolving here).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn revoke_404_with_capability_confirmed_forgets_the_local_secret() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5Revoke404Acct";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            missing_tokens: vec!["tok_gone".to_string()],
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    let state = make_state(pool.clone(), account);
    let keystore = SqliteShareKeystore::new(pool);
    keystore.put("tok_gone", &ShareSecret::Public([7u8; 32])).expect("seed secret");

    revoke_folder_share_inner(&state, account, "tok_gone")
        .await
        .expect("404 revoke is idempotent");

    assert_eq!(
        *recorded.capability_hits.lock().unwrap(),
        1,
        "the 404 must be confirmed by the capability probe"
    );
    assert_eq!(
        keystore.get("tok_gone").expect("get"),
        None,
        "the confirmed-dead token's secret must be forgotten"
    );
}

/// The rollback guard: when the 404 comes from a server that does NOT
/// advertise folder shares (a rollback answers every route with the same
/// bare 404), the probe fails the call and the keystore KEEPS the secret —
/// it may be the only plaintext copy of a token that still guards a live
/// share once the server rolls forward.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn revoke_404_without_the_capability_keeps_the_local_secret() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5RollbackAcct";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: json!({ "shares": true }),
            missing_tokens: vec!["tok_keep".to_string()],
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;

    seed_account(&pool, account, &base).await;
    let state = make_state(pool.clone(), account);
    let keystore = SqliteShareKeystore::new(pool);
    let secret = ShareSecret::Public([9u8; 32]);
    keystore.put("tok_keep", &secret).expect("seed secret");

    let err = revoke_folder_share_inner(&state, account, "tok_keep")
        .await
        .expect_err("an unconfirmed 404 must fail the call");
    assert!(matches!(err, AppError::Validation(_)), "the probe's refusal surfaces, got {err:?}");
    assert_eq!(
        keystore.get("tok_keep").expect("get"),
        Some(secret),
        "the secret must survive an unconfirmed 404"
    );
}

/// The expiry PATCH pins its `{ttl}` body exactly and consumes the
/// deliberately token-less `{expires_at}` response — both the dated and
/// the `null` (never-expiring) shapes; the server's bodiless 404 becomes
/// the actionable "no longer active" Validation.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn expiry_update_pins_the_patch_body_and_consumes_the_bare_response() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5ExpiryAcct";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            missing_tokens: vec!["tok_dead".to_string()],
            patch_expires_at: json!("2026-09-22T00:00:00+00:00"),
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    let state = make_state(pool.clone(), account);

    let expires = update_folder_share_expiry_inner(&state, account, "tok_ttl", ShareTtl::Days7)
        .await
        .expect("expiry update");
    assert_eq!(expires.as_deref(), Some("2026-09-22T00:00:00+00:00"));
    let body = recorded.patch_bodies.lock().unwrap().last().cloned().expect("a patch landed");
    assert_eq!(body, json!({ "ttl": "7d" }), "the PATCH body must be exactly the ttl");

    let err = update_folder_share_expiry_inner(&state, account, "tok_dead", ShareTtl::Never)
        .await
        .expect_err("a dead token must refuse");
    match err {
        AppError::Validation(msg) => assert!(msg.contains("no longer active"), "actionable message: {msg}"),
        other => panic!("expected Validation, got {other:?}"),
    }

    // The null shape: a share switched to Never reports no expiry.
    let never_base = serve(share_router(MockOptions::default(), Recorded::default())).await;
    let never_account = "5ExpiryNeverAcct";
    seed_account(state.pool().expect("pool"), never_account, &never_base).await;
    let never_state = make_state(pool, never_account);
    let expires = update_folder_share_expiry_inner(&never_state, never_account, "tok_never", ShareTtl::Never)
        .await
        .expect("never update");
    assert_eq!(expires, None, "a never-expiring share reports None");
}

// ── Mint inside somebody else's drive (hcfs #458) ─────────────────────────

/// The owner's folder phrase for the seeded member drive: a published BIP-39
/// vector standing in for the owner-derived folder mnemonic.
const MEMBER_FOLDER_PHRASE: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";

fn member_caps() -> serde_json::Value {
    json!({ "shares": true, "folder_shares": true, "member_folder_shares": true })
}

fn membership(role: &str, frozen: bool) -> serde_json::Value {
    json!({ "memberships": [{
        "owner_ss58": OWNER_SS58, "folder_hash": WIRE_HASH, "role": role,
        "grant_blob": "", "display_label": "joined-drive",
        "created_at": "2026-08-20T00:00:00Z", "frozen": frozen
    }]})
}

/// Write the owner-sealed folder key where a synced member drive keeps it.
fn write_member_seal(account: &str, label: &str) {
    let path = TEST_HOME
        .join(".hippius")
        .join("drives")
        .join(account_key(account))
        // Keyed by the LOCAL label's hash, like every config dir.
        .join(hcfs_client::drive::keys::folder_hash(label))
        .join("enc_mnemonic.json");
    std::fs::create_dir_all(path.parent().unwrap()).expect("config dir");
    hcfs_client::auth::save_encrypted_mnemonic(&path, MEMBER_FOLDER_PHRASE, DRIVE_PW).expect("write member seal");
}

/// A Viewer is refused locally with words, and no mint reaches the server.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_viewer_cannot_share_a_folder_in_someone_elses_drive() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5ViewerMintAcct";
    let label = "joined-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: member_caps(),
            memberships: membership("reader", false),
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_member_drive(&pool, account, label).await;
    let state = make_state(pool.clone(), account);

    let err = create_folder_share_inner(&state, account, label, "docs", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect_err("a Viewer must be refused");
    assert!(
        matches!(err, AppError::Validation(ref m) if m.contains("Editors and Managers")),
        "{err:?}"
    );
    assert!(recorded.create_bodies.lock().unwrap().is_empty());
}

/// A frozen drive is refused even for an Editor.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_frozen_drive_cannot_be_shared_from() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5FrozenMintAcct";
    let label = "joined-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: member_caps(),
            memberships: membership("writer", true),
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_member_drive(&pool, account, label).await;
    let state = make_state(pool.clone(), account);

    let err = create_folder_share_inner(&state, account, label, "docs", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect_err("frozen");
    assert!(matches!(err, AppError::Validation(ref m) if m.contains("frozen")), "{err:?}");
    assert!(recorded.create_bodies.lock().unwrap().is_empty());
}

/// An Editor's mint names the owner, carries the DRIVE's derived file key
/// (from the owner's seal, never this account's master) and is kept in the
/// keystore like any other folder share.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_editor_shares_a_folder_naming_the_owner() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5EditorMintAcct";
    let label = "joined-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: member_caps(),
            memberships: membership("writer", false),
            create: CreateReply::Created {
                share_token: "tok_member",
                expires_at: None,
            },
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_member_drive(&pool, account, label).await;
    write_member_seal(account, label);
    let state = make_state(pool.clone(), account);

    let link = create_folder_share_inner(&state, account, label, "docs/2026", ShareTtl::Days30, ShareChoice::Public)
        .await
        .expect("an Editor may share");

    let body = recorded.create_bodies.lock().unwrap().last().cloned().expect("a mint landed");
    assert_eq!(
        body,
        json!({
            "folder_hash": WIRE_HASH,
            "path_prefix": "docs/2026",
            "display_name": "2026",
            "ttl": "30d",
            "owner_ss58": OWNER_SS58,
        }),
    );

    let phrase: bip39::Mnemonic = MEMBER_FOLDER_PHRASE.parse().expect("phrase");
    let seed = phrase.to_seed("");
    let expected = URL_SAFE_NO_PAD.encode(&seed[..32]);
    assert!(
        link.share_url.ends_with(&format!("/share/folder/tok_member#k={expected}")),
        "{}",
        link.share_url
    );
    assert_ne!(
        URL_SAFE_NO_PAD.encode(expected_file_key(label)),
        expected,
        "never a key derived from this account's own master"
    );

    let keystore = SqliteShareKeystore::new(pool);
    assert!(matches!(keystore.get("tok_member").expect("get"), Some(ShareSecret::Public(_))));
}

// ── Uploaded-copy (outside-folder) shares ──────────────────────────────────

const CAPS_UPLOADS_ON: &str = r#"{"shares":true,"folder_shares":true,"upload_folder_shares":true}"#;

/// The token the mock server mints on open. The server, not the client,
/// mints an uploaded copy's token, so the mock has to hand one out.
const UPLOAD_TOKEN: &str = "UploadCopyToken_0123456789abcdefghijklmnopq";

/// What the upload routes saw, in arrival order.
#[derive(Clone, Default)]
struct UploadRecorded {
    opens: Arc<Mutex<Vec<serde_json::Value>>>,
    /// Every declared file: the body as sent plus the `file_id` the mock
    /// answered with, both written under one lock so a lookup by path
    /// finds the id that file's chunks were sent under.
    files: Arc<Mutex<Vec<serde_json::Value>>>,
    chunks: Arc<Mutex<Vec<ChunkPut>>>,
    file_completes: Arc<Mutex<Vec<i64>>>,
    seals: Arc<Mutex<u32>>,
    aborts: Arc<Mutex<Vec<String>>>,
    /// `size_bytes` of every `/can_upload` pre-flight.
    can_upload_sizes: Arc<Mutex<Vec<u64>>>,
    /// Every `{token_hash, wrap}` entry PUT to the folder owner-wrap route.
    folder_wraps: Arc<Mutex<Vec<serde_json::Value>>>,
    /// The `{token_hash}` of every `DELETE /v1/folder-shares/by-hash/..`.
    by_hash_revokes: Arc<Mutex<Vec<String>>>,
}

/// One chunk PUT as the server received it.
#[derive(Clone)]
struct ChunkPut {
    file_id: i64,
    index: u32,
    body: Vec<u8>,
}

/// Something the user, the filesystem or the server does while the first
/// chunk is in flight.
#[derive(Clone)]
enum OnFirstChunk {
    Nothing,
    /// The modal's Cancel.
    Cancel(CancellationToken),
    /// The link was reaped or revoked: the chunk answers 404.
    Gone,
}

#[derive(Clone)]
struct UploadMock {
    /// Body of `POST /can_upload` (hcfs-server's quota pre-flight).
    can_upload: serde_json::Value,
    seal_expires_at: Option<&'static str>,
    on_first_chunk: OnFirstChunk,
    /// A still-downloading file, grown while its OWN declare is answered:
    /// after the scan and after the client stamped it, before the client
    /// reads it. Keyed by the declared `relative_path`, so it does not
    /// depend on how many files the client uploads at once.
    grow_on_declare: Option<(&'static str, std::path::PathBuf)>,
    /// See [`MockOptions::cancel_on_capabilities`].
    cancel_on_capabilities: Option<CancellationToken>,
    /// A refused open: its status and JSON body. `None` mints the link.
    open_refusal: Option<(StatusCode, serde_json::Value)>,
    /// Fired while the seal is answered: the modal's Cancel landing after
    /// the seal was sent, so the link it ends up with is already sealed.
    cancel_on_seal: Option<CancellationToken>,
    /// Fired while the owner wrap is answered: the modal's Cancel landing
    /// after the client has handed back a finished link.
    cancel_on_wrap: Option<CancellationToken>,
    /// The finished link's revoke answers 500.
    revoke_fails: bool,
}

impl Default for UploadMock {
    fn default() -> Self {
        Self {
            can_upload: json!({ "result": true, "error": null }),
            seal_expires_at: Some("2026-10-09T00:00:00+00:00"),
            on_first_chunk: OnFirstChunk::Nothing,
            grow_on_declare: None,
            cancel_on_capabilities: None,
            open_refusal: None,
            cancel_on_seal: None,
            cancel_on_wrap: None,
            revoke_fails: false,
        }
    }
}

/// Open, seal, abort, keepalive and the quota pre-flight.
fn upload_lifecycle_routes(mock: &UploadMock, rec: &UploadRecorded) -> Router {
    let (opens, seals, aborts, sizes) = (rec.opens.clone(), rec.seals.clone(), rec.aborts.clone(), rec.can_upload_sizes.clone());
    let (verdict, expires, refusal) = (mock.can_upload.clone(), mock.seal_expires_at, mock.open_refusal.clone());
    let by_hash = rec.by_hash_revokes.clone();
    let seal_cancel = mock.cancel_on_seal.clone();
    let sealed = rec.seals.clone();
    Router::new()
        .route(
            "/can_upload",
            post(move |Json(body): Json<serde_json::Value>| async move {
                sizes.lock().unwrap().push(body["size_bytes"].as_u64().expect("size_bytes"));
                Json(verdict).into_response()
            }),
        )
        .route(
            "/v1/folder-shares/uploads",
            post(move |headers: HeaderMap, Json(body): Json<serde_json::Value>| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                opens.lock().unwrap().push(body);
                if let Some((status, body)) = refusal {
                    return (status, Json(body)).into_response();
                }
                let minted = json!({ "share_token": UPLOAD_TOKEN, "token_hash": folder_share_token_hash(UPLOAD_TOKEN) });
                (StatusCode::CREATED, Json(minted)).into_response()
            }),
        )
        .route(
            "/v1/folder-shares/uploads/{token_hash}/complete",
            post(move |Path(_): Path<String>| async move {
                *seals.lock().unwrap() += 1;
                if let Some(cancel) = &seal_cancel {
                    cancel.cancel();
                }
                Json(json!({ "expires_at": expires })).into_response()
            }),
        )
        .route(
            "/v1/folder-shares/uploads/{token_hash}/keepalive",
            post(|Path(_): Path<String>| async { StatusCode::NO_CONTENT.into_response() }),
        )
        .route(
            "/v1/folder-shares/uploads/{token_hash}",
            delete(move |Path(token_hash): Path<String>| async move {
                aborts.lock().unwrap().push(token_hash);
                // A sealed link can no longer be aborted, only revoked.
                if *sealed.lock().unwrap() > 0 {
                    return StatusCode::NOT_FOUND.into_response();
                }
                StatusCode::NO_CONTENT.into_response()
            }),
        )
        .route(
            "/v1/folder-shares/by-hash/{token_hash}",
            delete(move |headers: HeaderMap, Path(token_hash): Path<String>| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                by_hash.lock().unwrap().push(token_hash);
                StatusCode::NO_CONTENT.into_response()
            }),
        )
}

/// Per-file declare, chunk and complete, plus the folder owner-wrap PUT.
/// Each answers and refuses as `docs/public/api/folder-shares.md` in hcfs
/// says the server does, so a client that sends an out-of-range chunk or
/// completes a file early fails here as it would live.
fn upload_file_routes(mock: &UploadMock, rec: &UploadRecorded) -> Router {
    let (files, chunks, wraps) = (rec.files.clone(), rec.chunks.clone(), rec.folder_wraps.clone());
    let (chunk_files, complete_files, complete_chunks, completes) =
        (rec.files.clone(), rec.files.clone(), rec.chunks.clone(), rec.file_completes.clone());
    let grow_on_declare = mock.grow_on_declare.clone();
    let fired = Arc::new(AtomicBool::new(false));
    let hook = mock.on_first_chunk.clone();
    let wrap_cancel = mock.cancel_on_wrap.clone();
    Router::new()
        .route(
            "/v1/folder-shares/uploads/{token_hash}/files",
            post(move |Path(_): Path<String>, Json(body): Json<serde_json::Value>| async move {
                if let Some((relative_path, path)) = &grow_on_declare
                    && body["relative_path"] == *relative_path
                {
                    grow(path);
                }
                let file_id = declare_file(&files, body);
                (StatusCode::CREATED, Json(json!({ "file_id": file_id }))).into_response()
            }),
        )
        .route(
            "/v1/folder-shares/uploads/{token_hash}/files/{file_id}/chunks/{n}",
            put(
                move |Path((_, file_id, n)): Path<(String, i64, u32)>, body: axum::body::Bytes| async move {
                    let chunk = ChunkPut {
                        file_id,
                        index: n,
                        body: body.to_vec(),
                    };
                    if let Err(status) = store_chunk(&chunk_files, &chunks, chunk) {
                        return status.into_response();
                    }
                    if !fired.swap(true, Ordering::SeqCst) {
                        match &hook {
                            OnFirstChunk::Nothing => {}
                            OnFirstChunk::Cancel(token) => token.cancel(),
                            OnFirstChunk::Gone => return StatusCode::NOT_FOUND.into_response(),
                        }
                    }
                    StatusCode::NO_CONTENT.into_response()
                },
            )
            // A transport chunk is bigger than axum's 2 MiB default limit.
            .layer(axum::extract::DefaultBodyLimit::disable()),
        )
        .route(
            "/v1/folder-shares/uploads/{token_hash}/files/{file_id}/complete",
            post(move |Path((_, file_id)): Path<(String, i64)>| async move {
                let Some(declared) = declared_file(&complete_files, file_id) else {
                    return StatusCode::NOT_FOUND.into_response();
                };
                if !declared.is_complete(&complete_chunks.lock().unwrap()) {
                    return StatusCode::BAD_REQUEST.into_response();
                }
                completes.lock().unwrap().push(file_id);
                StatusCode::NO_CONTENT.into_response()
            }),
        )
        .route(
            "/v1/folder-shares/owner-wraps",
            put(move |headers: HeaderMap, Json(body): Json<serde_json::Value>| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                let entries = body["wraps"].as_array().cloned().expect("wraps array");
                wraps.lock().unwrap().extend(entries);
                if let Some(cancel) = &wrap_cancel {
                    cancel.cancel();
                }
                StatusCode::NO_CONTENT.into_response()
            }),
        )
}

/// The server's largest chunk body.
const MAX_CHUNK_BYTES: usize = 8 * 1024 * 1024;

/// What a declare fixed for one file.
struct DeclaredFile {
    file_id: i64,
    total_chunks: u32,
    ciphertext_size: u64,
}

impl DeclaredFile {
    /// Every chunk `0..total_chunks` stored, adding up to `ciphertext_size`.
    fn is_complete(&self, chunks: &[ChunkPut]) -> bool {
        let mine: Vec<&ChunkPut> = chunks.iter().filter(|c| c.file_id == self.file_id).collect();
        let indices: std::collections::BTreeSet<u32> = mine.iter().map(|c| c.index).collect();
        let bytes: u64 = mine.iter().map(|c| c.body.len() as u64).sum();
        indices.len() == self.total_chunks as usize && bytes == self.ciphertext_size
    }
}

/// Record a declare and return its id. A resend of a path with the same
/// sizes gets the first id back, as on the server.
fn declare_file(files: &Mutex<Vec<serde_json::Value>>, mut body: serde_json::Value) -> i64 {
    let mut files = files.lock().unwrap();
    let same = |f: &&serde_json::Value| {
        ["relative_path", "plaintext_size", "ciphertext_size", "total_chunks"]
            .iter()
            .all(|key| f[key] == body[key])
    };
    if let Some(earlier) = files.iter().find(same) {
        return earlier["file_id"].as_i64().expect("recorded id");
    }
    let file_id = i64::try_from(files.len()).expect("few files") + 1;
    body["file_id"] = json!(file_id);
    files.push(body);
    file_id
}

fn declared_file(files: &Mutex<Vec<serde_json::Value>>, file_id: i64) -> Option<DeclaredFile> {
    let files = files.lock().unwrap();
    let body = files.iter().find(|f| f["file_id"] == file_id)?;
    Some(DeclaredFile {
        file_id,
        total_chunks: u32::try_from(body["total_chunks"].as_u64().expect("total_chunks")).expect("u32"),
        ciphertext_size: body["ciphertext_size"].as_u64().expect("ciphertext_size"),
    })
}

/// Store one chunk, refusing it as the server would: an unknown file is
/// 404; an empty body, an index at or past `total_chunks`, or bytes past
/// `ciphertext_size` are 400; a body over 8 MiB is 413. A resend of an
/// index replaces it, so each index is stored once.
fn store_chunk(files: &Mutex<Vec<serde_json::Value>>, chunks: &Mutex<Vec<ChunkPut>>, chunk: ChunkPut) -> Result<(), StatusCode> {
    let declared = declared_file(files, chunk.file_id).ok_or(StatusCode::NOT_FOUND)?;
    if chunk.body.len() > MAX_CHUNK_BYTES {
        return Err(StatusCode::PAYLOAD_TOO_LARGE);
    }
    if chunk.body.is_empty() || chunk.index >= declared.total_chunks {
        return Err(StatusCode::BAD_REQUEST);
    }
    let mut chunks = chunks.lock().unwrap();
    let others: u64 = chunks
        .iter()
        .filter(|c| c.file_id == chunk.file_id && c.index != chunk.index)
        .map(|c| c.body.len() as u64)
        .sum();
    if others + chunk.body.len() as u64 > declared.ciphertext_size {
        return Err(StatusCode::BAD_REQUEST);
    }
    chunks.retain(|c| !(c.file_id == chunk.file_id && c.index == chunk.index));
    chunks.push(chunk);
    Ok(())
}

/// Append to `path` as a writer still busy with it would.
fn grow(path: &std::path::Path) {
    use std::io::Write;

    let mut file = std::fs::OpenOptions::new().append(true).open(path).expect("open the growing file");
    file.write_all(b"more bytes").expect("grow the file");
}

/// A served mock plus a state for `account`, with no drive rows: an outside
/// folder needs none. The legacy `share_router` routes ride along, so the
/// same server also mints drive folder links.
async fn upload_harness(account: &str, caps: &str, mock: UploadMock) -> (AppState, UploadRecorded, Recorded, tempfile::TempDir) {
    upload_harness_listing(account, caps, mock, json!([])).await
}

/// [`upload_harness`] whose `GET /v1/folder-shares` answers `list`.
async fn upload_harness_listing(
    account: &str,
    caps: &str,
    mock: UploadMock,
    list: serde_json::Value,
) -> (AppState, UploadRecorded, Recorded, tempfile::TempDir) {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let (recorded, uploads) = (Recorded::default(), UploadRecorded::default());
    let options = MockOptions {
        capabilities: serde_json::from_str(caps).expect("caps json"),
        list,
        cancel_on_capabilities: mock.cancel_on_capabilities.clone(),
        unrevokable_tokens: if mock.revoke_fails { vec![UPLOAD_TOKEN.to_string()] } else { Vec::new() },
        ..MockOptions::default()
    };
    let router = share_router(options, recorded.clone())
        .merge(upload_lifecycle_routes(&mock, &uploads))
        .merge(upload_file_routes(&mock, &uploads));
    let base = serve(router).await;
    seed_account(&pool, account, &base).await;
    (make_state(pool, account), uploads, recorded, dir)
}

/// `T2-KD/` as Finder would hand it over: two real files (one large enough
/// to span several transport chunks), an empty subfolder, and the things
/// the walk must skip.
fn outside_folder() -> (tempfile::TempDir, std::path::PathBuf) {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let root = dir.path().join("T2-KD");
    std::fs::create_dir_all(root.join("sub")).expect("sub");
    std::fs::create_dir_all(root.join("empty")).expect("empty");
    std::fs::write(root.join("a.txt"), b"hello").expect("a");
    std::fs::write(root.join("sub/b.bin"), big_file()).expect("b");
    std::fs::write(root.join(".DS_Store"), b"skip").expect("hidden");
    #[cfg(unix)]
    std::os::unix::fs::symlink(root.join("a.txt"), root.join("alias.txt")).expect("link");
    (dir, root)
}

fn big_file() -> Vec<u8> {
    (0..9 * 1024 * 1024).map(|i: u32| (i % 251) as u8).collect()
}

fn share_request(folder: &std::path::Path, cancel: CancellationToken) -> OutsideFolderShare<'_> {
    OutsideFolderShare {
        folder,
        ttl: ShareTtl::Days7,
        choice: ShareChoice::Public,
        progress: None,
        cancel,
    }
}

/// One uploaded file's ciphertext, reassembled from its chunk PUTs in index
/// order.
fn uploaded_ciphertext(rec: &UploadRecorded, file_id: i64) -> Vec<u8> {
    let mut parts: Vec<(u32, Vec<u8>)> = rec
        .chunks
        .lock()
        .unwrap()
        .iter()
        .filter(|chunk| chunk.file_id == file_id)
        .map(|chunk| (chunk.index, chunk.body.clone()))
        .collect();
    parts.sort_by_key(|(n, _)| *n);
    parts.into_iter().flat_map(|(_, body)| body).collect()
}

/// The whole upload through the real funnel: one open declaring exactly the
/// visible tree (empty folder kept, hidden file and symlink not), every file
/// initialised, chunked and completed, one seal, and a `#k=` link whose key
/// opens the uploaded ciphertext. The keystore holds that key, so the
/// shares page can rebuild the link.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn outside_folder_share_uploads_every_file_then_seals() {
    let account = "5UploadOkAcct";
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, UploadMock::default()).await;
    let (_tree, root) = outside_folder();
    let seen: Arc<Mutex<Vec<ShareProgress>>> = Arc::default();
    let sink = seen.clone();
    let mut request = share_request(&root, CancellationToken::new());
    request.progress = Some(Arc::new(move |p: ShareProgress| sink.lock().unwrap().push(p)));

    let link = share_outside_folder(&state, account, request).await.expect("share");

    assert_eq!(link.share_token, UPLOAD_TOKEN);
    let open = rec.opens.lock().unwrap().first().cloned().expect("one open");
    assert_eq!(open["display_name"], "T2-KD");
    assert_eq!(open["file_count"], 2);
    assert_eq!(open["total_bytes"], 5 + 9 * 1024 * 1024);
    assert_eq!(open["dirs"], json!(["empty"]));
    assert_eq!(open["ttl"], "7d");
    assert_eq!(
        *rec.can_upload_sizes.lock().unwrap(),
        vec![5 + 9 * 1024 * 1024],
        "gated on the copy's bytes"
    );

    let files = rec.files.lock().unwrap().clone();
    let mut declared: Vec<&str> = files.iter().map(|f| f["relative_path"].as_str().unwrap()).collect();
    declared.sort_unstable();
    assert_eq!(declared, vec!["a.txt", "sub/b.bin"], "hidden file and symlink are not uploaded");
    assert_eq!(rec.file_completes.lock().unwrap().len(), 2);
    assert_eq!(*rec.seals.lock().unwrap(), 1);
    assert!(rec.aborts.lock().unwrap().is_empty());

    // The fragment key opens the ciphertext the server was handed, chunk
    // by chunk, and each file declared exactly the chunks it sent.
    let (_, key) = link.share_url.split_once("#k=").expect("#k= link");
    let key: [u8; 32] = URL_SAFE_NO_PAD.decode(key).expect("b64").try_into().expect("32 bytes");
    for file in &files {
        let id = file["file_id"].as_i64().expect("declared id");
        assert!(rec.file_completes.lock().unwrap().contains(&id), "{file}");
        let sent = rec.chunks.lock().unwrap().iter().filter(|chunk| chunk.file_id == id).count() as u64;
        assert_eq!(sent, file["total_chunks"].as_u64().unwrap(), "{file}");
        let ciphertext = uploaded_ciphertext(&rec, id);
        let mut plaintext = Vec::new();
        hcfs_crypto::decrypt_stream(
            &mut std::io::Cursor::new(&ciphertext),
            &mut plaintext,
            &FileKey::from_bytes(key),
            None,
            None::<fn(u64, u64)>,
        )
        .expect("drive framing under the link key");
        let expected = if file["relative_path"] == "a.txt" {
            b"hello".to_vec()
        } else {
            big_file()
        };
        assert_eq!(plaintext, expected, "{file}");
    }

    assert_eq!(
        link.expires_at.as_deref(),
        Some("2026-10-09T00:00:00+00:00"),
        "expiry comes from the seal"
    );
    let keystore = SqliteShareKeystore::new(state.pool().unwrap().clone());
    assert_eq!(keystore.get(&link.share_token).unwrap(), Some(ShareSecret::Public(key)));

    let seen = seen.lock().unwrap();
    assert!(matches!(seen.last().map(|p| p.phase), Some(SharePhase::Finalizing)), "ends finalizing");
    assert!(
        seen.iter()
            .any(|p| p.phase == SharePhase::Uploading && p.bytes_done == p.bytes_total && p.bytes_total > 0),
        "uploading reaches its total, summed across files"
    );
}

/// Open a folder owner wrap the way the console does: with the account
/// mnemonic and the session (login) address, bound to the row's
/// `token_hash`. Uses hcfs-client's own opener, not the desktop sealer, so a
/// drift between the two fails here.
fn open_folder_wrap(entry: &serde_json::Value, owner_ss58: &str) -> Option<(String, ShareSecret)> {
    use base64::engine::general_purpose::STANDARD;
    use hcfs_client::client::share_wrap::{OwnerWrapContext, open_folder_owner_secret};

    let token_hash = entry["token_hash"].as_str().expect("token_hash");
    let wrap = STANDARD.decode(entry["wrap"].as_str().expect("wrap")).expect("b64 wrap");
    let ctx = OwnerWrapContext {
        master_mnemonic: MASTER,
        owner_ss58,
        row_key: token_hash,
    };
    open_folder_owner_secret(ctx, &wrap).ok()
}

/// An uploaded copy's owner wrap is sealed with exactly the inputs a drive
/// folder link's wrap is: the same mnemonic, the same owner address, the
/// row's `token_hash`. Both are minted on one account against one server;
/// both wraps open under one context, each carries its own link's token
/// (which hashes to the row it was PUT under) and the keystore's secret.
/// Without this wrap the console's Copy works on this device only.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_uploaded_copy_is_wrapped_exactly_like_a_drive_folder_link() {
    let account = "5UploadWrapAcct";
    let label = "photo-drive";
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, UploadMock::default()).await;
    seed_own_drive(state.pool().unwrap(), account, label).await;
    write_master_seal(account);
    let (_tree, root) = outside_folder();

    let drive_link = create_folder_share_inner(&state, account, label, "photos", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect("drive folder link");
    let copy_link = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect("uploaded copy");

    let wraps = rec.folder_wraps.lock().unwrap().clone();
    assert_eq!(wraps.len(), 2, "one wrap per link: {wraps:?}");
    let keystore = SqliteShareKeystore::new(state.pool().unwrap().clone());
    for link in [&drive_link, &copy_link] {
        let row_hash = folder_share_token_hash(&link.share_token);
        let entry = wraps
            .iter()
            .find(|w| w["token_hash"] == row_hash.as_str())
            .expect("a wrap under the row's token_hash");
        let (token, secret) = open_folder_wrap(entry, account).expect("opens with the account's mnemonic and address");
        assert_eq!(token, link.share_token);
        assert_eq!(folder_share_token_hash(&token), row_hash, "the wrapped token names its own row");
        assert_eq!(Some(secret), keystore.get(&link.share_token).unwrap());
        assert!(open_folder_wrap(entry, OWNER_SS58).is_none(), "bound to the owner address");
    }
}

/// The owner listing as the server sends an uploaded copy (`source:
/// "upload"`, `folder_hash` and `path_prefix` both `""`) next to a drive
/// link: the copy reaches the FE as `UploadedCopy` with no drive identity,
/// resolves to the very link the share returned (Copy), and Change expiry
/// and Revoke act on it by its token like on any folder link.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_uploaded_copy_lists_as_one_and_is_managed_like_a_drive_link() {
    let account = "5UploadListAcct";
    let list = json!([
        {
            "token_hash": folder_share_token_hash(UPLOAD_TOKEN),
            "folder_hash": "",
            "path_prefix": "",
            "display_name": "T2-KD",
            "source": "upload",
            "created_at": "2026-10-02T00:00:00+00:00",
            "expires_at": "2026-10-09T00:00:00+00:00",
            "revoked_at": null,
        },
        {
            "token_hash": "ee".repeat(32),
            "folder_hash": "abcdef0123456789",
            "path_prefix": "",
            "display_name": "drive",
            "source": "drive",
            "created_at": "2026-10-01T00:00:00+00:00",
            "expires_at": null,
            "revoked_at": null,
        },
    ]);
    let (state, _, recorded, _db) = upload_harness_listing(account, CAPS_UPLOADS_ON, UploadMock::default(), list).await;
    seed_own_drive(state.pool().unwrap(), account, "drive").await;
    write_master_seal(account);
    let (_tree, root) = outside_folder();
    let drive_link = create_folder_share_inner(&state, account, "drive", "", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect("drive folder link");
    let link = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect("uploaded copy");

    // The Finder folder badge reads `folder_share_origin`: the drive link
    // badges its folder, the copy has no drive folder and leaves no row.
    let owner = account_key(account);
    let pool = state.pool().unwrap();
    let drive_origin = folder_origin(pool, &owner, &drive_link.share_token).await.expect("origin read");
    assert_eq!(drive_origin, Some(("drive".to_string(), String::new())));
    let copy_origin = folder_origin(pool, &owner, UPLOAD_TOKEN).await.expect("origin read");
    assert_eq!(copy_origin, None, "an uploaded copy never badges a drive folder in Finder");
    let origin_rows: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM folder_share_origin WHERE owner = ?")
        .bind(&owner)
        .fetch_one(pool)
        .await
        .expect("count origin rows");
    assert_eq!(origin_rows, 1, "the drive link's row and nothing else, under any token");

    let rows = list_folder_shares_inner(&state, account).await.expect("list");
    let copy = &rows[0];
    assert_eq!(copy.source, FolderShareOrigin::UploadedCopy);
    assert_eq!((copy.folder_hash.as_str(), copy.path_prefix.as_str()), ("", ""), "no drive identity");
    assert_eq!(copy.share_url.as_deref(), Some(link.share_url.as_str()), "Copy hands out the minted link");
    assert_eq!(copy.share_token.as_deref(), Some(UPLOAD_TOKEN));
    assert_eq!(rows[1].source, FolderShareOrigin::Drive, "a whole-drive link stays a drive link");

    update_folder_share_expiry_inner(&state, account, UPLOAD_TOKEN, ShareTtl::Days30)
        .await
        .expect("expiry update");
    revoke_folder_share_inner(&state, account, UPLOAD_TOKEN).await.expect("revoke");
    assert_eq!(*recorded.revoked_tokens.lock().unwrap(), vec![UPLOAD_TOKEN.to_string()]);
    assert_eq!(recorded.patch_bodies.lock().unwrap().len(), 1);
    let keystore = SqliteShareKeystore::new(state.pool().unwrap().clone());
    assert_eq!(keystore.get(UPLOAD_TOKEN).unwrap(), None, "revoke forgets the copy's key");
}

/// The modal's Cancel during a Finder share of an outside folder, through
/// the real Finder mint path: the token reaches the upload, so the client
/// sends the abort for the half-built link before reporting the cancel. A
/// mint raced against the token instead would be dropped mid-request and
/// send no abort, leaving the link to the server's idle reaper.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_finder_cancel_mid_upload_aborts_the_half_built_link() {
    let account = "5UploadCancelAcct";
    let cancel = CancellationToken::new();
    let mock = UploadMock {
        on_first_chunk: OnFirstChunk::Cancel(cancel.clone()),
        ..UploadMock::default()
    };
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    let (_tree, root) = outside_folder();
    let mint = FinderMint {
        ttl: ShareTtl::Days7,
        choice: ShareChoice::Public,
        progress: None,
        cancel,
    };

    let err = mint_confirmed(&state, &root, mint).await.expect_err("cancelled");

    assert!(matches!(&err, AppError::Validation(m) if m == SHARE_CANCELLED), "{err:?}");
    assert_eq!(rec.opens.lock().unwrap().len(), 1, "the link was opened before the cancel");
    assert_eq!(
        *rec.aborts.lock().unwrap(),
        vec![folder_share_token_hash(UPLOAD_TOKEN)],
        "the open link is aborted on the server"
    );
    assert_eq!(*rec.seals.lock().unwrap(), 0, "a cancelled link is never sealed");
}

/// The modal's Cancel landing while the seal is in flight: the seal may
/// commit and cannot be called back, so the share must not end as a live
/// link the user believes they cancelled. hcfs-client tears this one down
/// itself (its abort meets a sealed link, so it revokes by hash); the
/// desktop reports the cancel, keeps no key and pushes no owner wrap.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cancel_during_the_seal_revokes_the_sealed_link() {
    let account = "5UploadSealCancelAcct";
    let cancel = CancellationToken::new();
    let mock = UploadMock {
        cancel_on_seal: Some(cancel.clone()),
        ..UploadMock::default()
    };
    let (state, rec, recorded, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    write_master_seal(account);
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, cancel))
        .await
        .expect_err("cancelled");

    assert!(matches!(&err, AppError::Validation(m) if m == SHARE_CANCELLED), "{err:?}");
    assert_eq!(*rec.seals.lock().unwrap(), 1, "the seal was sent");
    assert_eq!(
        *rec.by_hash_revokes.lock().unwrap(),
        vec![folder_share_token_hash(UPLOAD_TOKEN)],
        "the sealed link is revoked"
    );
    assert!(recorded.revoked_tokens.lock().unwrap().is_empty(), "revoked once, not twice");
    assert!(rec.folder_wraps.lock().unwrap().is_empty(), "no owner wrap for a cancelled link");
    let keystore = SqliteShareKeystore::new(state.pool().unwrap().clone());
    assert_eq!(keystore.get(UPLOAD_TOKEN).unwrap(), None, "the cancelled link's key is forgotten");
}

/// The modal's Cancel landing while the owner wrap is pushed, after the
/// client handed back a finished link: the share still reports the cancel
/// and revokes that link, rather than returning a link the modal no longer
/// shows to anyone.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cancel_during_the_owner_wrap_revokes_the_finished_link() {
    let account = "5UploadWrapCancelAcct";
    let cancel = CancellationToken::new();
    let mock = UploadMock {
        cancel_on_wrap: Some(cancel.clone()),
        ..UploadMock::default()
    };
    let (state, rec, recorded, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    write_master_seal(account);
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, cancel))
        .await
        .expect_err("cancelled");

    assert!(matches!(&err, AppError::Validation(m) if m == SHARE_CANCELLED), "{err:?}");
    assert_eq!(rec.folder_wraps.lock().unwrap().len(), 1, "the wrap was pushed before the cancel");
    assert_eq!(
        *recorded.revoked_tokens.lock().unwrap(),
        vec![UPLOAD_TOKEN.to_string()],
        "the finished link is revoked"
    );
    let keystore = SqliteShareKeystore::new(state.pool().unwrap().clone());
    assert_eq!(keystore.get(UPLOAD_TOKEN).unwrap(), None, "the cancelled link's key is forgotten");
}

/// A late cancel whose revoke fails must not read as a plain cancel: the
/// link is still live, and the user has to be told where to remove it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_late_cancel_whose_revoke_fails_says_the_link_is_still_live() {
    let account = "5UploadWrapCancelRevokeFailsAcct";
    let cancel = CancellationToken::new();
    let mock = UploadMock {
        cancel_on_wrap: Some(cancel.clone()),
        revoke_fails: true,
        ..UploadMock::default()
    };
    let (state, _rec, recorded, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    with_notification_tables(&state).await;
    write_master_seal(account);
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, cancel))
        .await
        .expect_err("cancelled");

    assert_eq!(
        *recorded.revoked_tokens.lock().unwrap(),
        vec![UPLOAD_TOKEN.to_string()],
        "the revoke was tried"
    );
    assert!(
        matches!(&err, AppError::Validation(m) if m == CANCELLED_BUT_LINK_LIVE),
        "a failed revoke is not reported as a plain cancel: {err:?}"
    );

    // The modal closed on Cancel, so the error above reaches no one. The
    // lasting copy is a notification, saved for the account that shared.
    let rows = notification_rows(&state).await;
    assert_eq!(rows.len(), 1, "one notification for the live link: {rows:?}");
    let (owner, link, description) = &rows[0];
    assert_eq!(owner, account);
    assert_eq!(link, "/shares");
    assert!(description.contains("T2-KD"), "names the shared folder: {description}");
}

/// A late cancel whose revoke succeeds leaves nothing live, so nothing is
/// saved: the notification exists only for a link the user must remove.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_late_cancel_that_revokes_its_link_saves_no_notification() {
    let account = "5UploadWrapCancelNoNoticeAcct";
    let cancel = CancellationToken::new();
    let mock = UploadMock {
        cancel_on_wrap: Some(cancel.clone()),
        ..UploadMock::default()
    };
    let (state, _rec, recorded, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    with_notification_tables(&state).await;
    write_master_seal(account);
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, cancel))
        .await
        .expect_err("cancelled");

    assert!(matches!(&err, AppError::Validation(m) if m == SHARE_CANCELLED), "{err:?}");
    assert_eq!(recorded.revoked_tokens.lock().unwrap().len(), 1);
    assert!(notification_rows(&state).await.is_empty());
}

/// The production schema on top of the harness's hand-made tables, for the
/// tests that read notifications. Every statement is `IF NOT EXISTS` or an
/// additive migration, so the harness's tables are left as they are.
async fn with_notification_tables(state: &AppState) {
    let pool = state.pool().expect("harness pool");
    tauri_project_lib::utils::schema::ensure_table_schema(pool)
        .await
        .expect("production schema over the harness tables");
}

/// `(user_address, link, description)` of every notification row.
async fn notification_rows(state: &AppState) -> Vec<(String, String, String)> {
    let pool = state.pool().expect("harness pool");
    sqlx::query_as("SELECT user_address, link, description FROM notifications ORDER BY id")
        .fetch_all(pool)
        .await
        .expect("notification rows")
}

/// The modal's Cancel while the share is still preparing (capability probe,
/// scan, quota pre-flight, client build): nothing exists on the server yet,
/// so the share stops at the next step with no quota request and no open,
/// instead of running on to upload a copy nobody is waiting for.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_cancel_before_the_upload_opens_stops_the_share() {
    let account = "5UploadEarlyCancelAcct";
    let cancel = CancellationToken::new();
    let mock = UploadMock {
        cancel_on_capabilities: Some(cancel.clone()),
        ..UploadMock::default()
    };
    let (state, rec, recorded, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, cancel))
        .await
        .expect_err("cancelled");

    assert!(matches!(&err, AppError::Validation(m) if m == SHARE_CANCELLED), "{err:?}");
    assert_eq!(*recorded.capability_hits.lock().unwrap(), 1);
    assert!(rec.can_upload_sizes.lock().unwrap().is_empty(), "no quota pre-flight");
    assert!(rec.opens.lock().unwrap().is_empty(), "no open");
    assert!(rec.aborts.lock().unwrap().is_empty(), "nothing to abort");
}

/// Over the plan: refused at the pre-flight with the copy's REAL size, and
/// nothing is opened, so no half-built link and no billing hold. The modal
/// opens the plans dialog on this kind.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_quota_refusal_stops_the_share_before_any_upload() {
    let account = "5UploadQuotaAcct";
    let mock = UploadMock {
        can_upload: json!({ "result": false, "error": "drive_quota_exceeded" }),
        ..UploadMock::default()
    };
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect_err("over quota");

    assert!(matches!(err, AppError::NotReady(NotReadyKind::StorageLimitReached)), "{err:?}");
    assert_eq!(
        *rec.can_upload_sizes.lock().unwrap(),
        vec![5 + 9 * 1024 * 1024],
        "gated on the copy's bytes"
    );
    assert!(rec.opens.lock().unwrap().is_empty(), "nothing opened");
    assert!(rec.files.lock().unwrap().is_empty(), "no file declared");
    assert!(rec.chunks.lock().unwrap().is_empty(), "no chunk sent");
}

/// A server that predates uploaded copies: refused with the "isn't
/// available yet" wording before the quota is asked or anything opened.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_without_uploaded_copies_refuses_before_any_work() {
    let account = "5UploadCapsAcct";
    let caps = r#"{"shares":true,"folder_shares":true}"#;
    let (state, rec, recorded, _db) = upload_harness(account, caps, UploadMock::default()).await;
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect_err("capability missing");

    assert!(
        matches!(&err, AppError::Validation(m) if m == UPLOAD_FOLDER_SHARES_UNAVAILABLE),
        "{err:?}"
    );
    assert_eq!(*recorded.capability_hits.lock().unwrap(), 1);
    assert!(rec.can_upload_sizes.lock().unwrap().is_empty(), "no quota pre-flight");
    assert!(rec.opens.lock().unwrap().is_empty(), "no open");
}

/// `Downloads-in-progress/` with four finished files and one still being
/// written (`movie.part`). The test grows `movie.part` while its own declare
/// is answered: hcfs-client stamps a file before declaring it and re-stamps
/// it after reading it, so a grow there lands strictly between the two, in
/// whatever order and with however many files at once the client uploads.
fn folder_with_a_growing_file() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
    let dir = tempfile::TempDir::new().expect("tempdir");
    let root = dir.path().join("Downloads-in-progress");
    std::fs::create_dir_all(&root).expect("root");
    for n in 1..=4 {
        std::fs::write(root.join(format!("a{n}.txt")), b"done").expect("finished file");
    }
    let growing = root.join("movie.part");
    std::fs::write(&growing, vec![1u8; 4096]).expect("seed");
    (dir, root, growing)
}

/// A file that grows after the scan fails the share naming it, and the
/// client aborts the half-built link instead of sealing a copy that holds a
/// silent prefix of the file.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_file_that_changes_mid_upload_fails_the_share_naming_it() {
    let account = "5UploadGrowAcct";
    let (_tree, root, growing) = folder_with_a_growing_file();
    let mock = UploadMock {
        grow_on_declare: Some(("movie.part", growing)),
        ..UploadMock::default()
    };
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;

    let err = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect_err("source changed");

    assert!(
        matches!(&err, AppError::Validation(m) if m.contains("\u{201c}movie.part\u{201d}") && m.contains("changed")),
        "{err:?}"
    );
    assert_eq!(
        *rec.aborts.lock().unwrap(),
        vec![folder_share_token_hash(UPLOAD_TOKEN)],
        "the open link is aborted"
    );
    assert_eq!(*rec.seals.lock().unwrap(), 0, "a copy with a changed file is never sealed");
    let changed_id = rec
        .files
        .lock()
        .unwrap()
        .iter()
        .find(|f| f["relative_path"] == "movie.part")
        .and_then(|f| f["file_id"].as_i64())
        .expect("movie.part was declared before it grew");
    assert!(
        !rec.chunks.lock().unwrap().iter().any(|chunk| chunk.file_id == changed_id),
        "not a byte of the changed file was sent"
    );
    assert!(
        !rec.file_completes.lock().unwrap().contains(&changed_id),
        "the changed file was never completed"
    );
}

/// The server's own quota gate refuses the open (402): our pre-flight said
/// yes, but the account filled up in between. Same plans dialog, and not a
/// byte of the folder is sent.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_server_402_at_open_opens_the_plans_dialog_and_sends_nothing() {
    let account = "5UploadOpen402Acct";
    let mock = UploadMock {
        open_refusal: Some((
            StatusCode::PAYMENT_REQUIRED,
            json!({ "error": "drive_quota_exceeded", "message": "over plan" }),
        )),
        ..UploadMock::default()
    };
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect_err("402");

    assert!(matches!(err, AppError::NotReady(NotReadyKind::StorageLimitReached)), "{err:?}");
    assert_eq!(rec.opens.lock().unwrap().len(), 1, "one open, not retried");
    assert!(rec.files.lock().unwrap().is_empty(), "no file declared");
    assert!(rec.chunks.lock().unwrap().is_empty(), "no chunk sent");
    assert!(rec.aborts.lock().unwrap().is_empty(), "no link exists to abort");
}

/// Eight links already uploading on this account: the open's 409 reads as
/// the user's way out, not as a raw conflict, and is not retried.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn too_many_uploading_links_say_how_to_get_unstuck() {
    let account = "5UploadBusyAcct";
    let mock = UploadMock {
        open_refusal: Some((
            StatusCode::CONFLICT,
            json!({ "error": "too_many_uploads_in_progress", "message": "busy" }),
        )),
        ..UploadMock::default()
    };
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect_err("busy");

    assert!(
        matches!(&err, AppError::Validation(m)
            if m.starts_with("8 folder shares are already uploading") && m.contains("Wait for one to finish or cancel it")),
        "{err:?}"
    );
    assert_eq!(rec.opens.lock().unwrap().len(), 1, "one open, not retried");
    assert!(rec.files.lock().unwrap().is_empty(), "no file declared");
}

/// The link vanished mid-upload (revoked from another device, or reaped):
/// the share says so and to share again, and the copy is never sealed.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_link_removed_mid_upload_says_to_share_again() {
    let account = "5UploadGoneAcct";
    let mock = UploadMock {
        on_first_chunk: OnFirstChunk::Gone,
        ..UploadMock::default()
    };
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, mock).await;
    let (_tree, root) = outside_folder();

    let err = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect_err("gone");

    assert!(
        matches!(&err, AppError::Validation(m) if m.contains("expired or was removed") && m.contains("Share the folder again")),
        "{err:?}"
    );
    assert_eq!(*rec.seals.lock().unwrap(), 0, "never sealed");
    let keystore = SqliteShareKeystore::new(state.pool().unwrap().clone());
    assert_eq!(keystore.get(UPLOAD_TOKEN).unwrap(), None, "no key kept for a link that never existed");
}

/// A folder with only hidden files has nothing to share: refused locally,
/// so no quota question and no open (an open would hold quota for nothing).
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_empty_outside_folder_is_refused_before_any_request() {
    let account = "5UploadEmptyAcct";
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, UploadMock::default()).await;
    let tree = tempfile::TempDir::new().expect("tempdir");
    let root = tree.path().join("Nothing-here");
    std::fs::create_dir_all(root.join("empty")).expect("root");
    std::fs::write(root.join(".DS_Store"), b"hidden").expect("hidden");

    let err = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect_err("empty");

    assert!(matches!(&err, AppError::Validation(m) if m.contains("no files")), "{err:?}");
    assert!(rec.can_upload_sizes.lock().unwrap().is_empty(), "no quota pre-flight");
    assert!(rec.opens.lock().unwrap().is_empty(), "no open");
}

/// A folder that holds one of the account's drives is refused before any
/// request: copying it would upload that drive's files a second time,
/// outside its exclude rules, into a link that outlives the drive.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_folder_holding_a_drive_is_refused_before_any_request() {
    let account = "5UploadHoldsDriveAcct";
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, UploadMock::default()).await;
    let tree = tempfile::TempDir::new().expect("tempdir");
    let root = tree.path().join("Documents");
    std::fs::create_dir_all(root.join("Hippius")).expect("drive root");
    std::fs::write(root.join("Hippius/synced.txt"), b"in the drive").expect("drive file");
    std::fs::write(root.join("notes.txt"), b"beside it").expect("outside file");
    sqlx::query("INSERT INTO sync_paths (owner, path, type, label, timestamp) VALUES (?, ?, 'private', 'docs', 0)")
        .bind(account_key(account))
        .bind(root.join("Hippius").to_string_lossy().into_owned())
        .execute(state.pool().expect("pool"))
        .await
        .expect("seed drive row");

    let err = share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect_err("holds a drive");

    assert!(
        matches!(&err, AppError::Validation(m) if m.contains("holds your Hippius drive folder \u{201c}Hippius\u{201d}")),
        "{err:?}"
    );
    assert!(rec.can_upload_sizes.lock().unwrap().is_empty(), "no quota pre-flight");
    assert!(rec.opens.lock().unwrap().is_empty(), "no open");
}

/// Empty folders are part of the copy: the recipient sees them. A chain of
/// empty folders is sent once, by its deepest folder (the server derives
/// the rest), and an empty folder beside a file is sent too; a folder that
/// holds a file is implied and not repeated.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn empty_folders_nested_or_not_reach_the_open() {
    let account = "5UploadDirsAcct";
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, UploadMock::default()).await;
    let tree = tempfile::TempDir::new().expect("tempdir");
    let root = tree.path().join("Project");
    std::fs::create_dir_all(root.join("a/b/c")).expect("empty chain");
    std::fs::create_dir_all(root.join("docs/inner")).expect("empty beside a file");
    std::fs::write(root.join("docs/readme.txt"), b"hi").expect("file");

    share_outside_folder(&state, account, share_request(&root, CancellationToken::new()))
        .await
        .expect("share");

    let open = rec.opens.lock().unwrap().first().cloned().expect("one open");
    let mut dirs: Vec<String> = serde_json::from_value(open["dirs"].clone()).expect("dirs array");
    dirs.sort_unstable();
    assert_eq!(dirs, vec!["a/b/c", "docs/inner"]);
    assert_eq!(open["file_count"], 1);
    assert_eq!(*rec.seals.lock().unwrap(), 1);
}

/// A password link for an uploaded copy: the `#p=` fragment is the stored
/// blob, the password unwraps it to the key the files were encrypted under,
/// the raw key appears nowhere in the link, and the owner wrap carries the
/// same blob so the console's Copy rebuilds the same link.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_password_upload_link_round_trips_through_its_blob_and_owner_wrap() {
    let account = "5UploadPwAcct";
    let password = "hunter2-hunter2";
    let (state, rec, _, _db) = upload_harness(account, CAPS_UPLOADS_ON, UploadMock::default()).await;
    write_master_seal(account);
    let (_tree, root) = outside_folder();
    let mut request = share_request(&root, CancellationToken::new());
    request.choice = ShareChoice::Private {
        password: password.to_string(),
    };

    let link = share_outside_folder(&state, account, request).await.expect("share");

    assert_eq!(link.password.as_deref(), Some(password), "shown once, on the create response");
    let keystore = SqliteShareKeystore::new(state.pool().unwrap().clone());
    let Some(ShareSecret::Private(blob)) = keystore.get(UPLOAD_TOKEN).expect("keystore get") else {
        panic!("the keystore must hold the password-wrapped blob");
    };
    assert!(
        link.share_url.ends_with(&format!("#p={}", URL_SAFE_NO_PAD.encode(&blob))),
        "{}",
        link.share_url
    );
    let key = hcfs_client::client::share::unwrap_share_key(password, &blob).expect("the password opens the blob");
    assert!(!link.share_url.contains(&URL_SAFE_NO_PAD.encode(key)), "no raw key in a password link");

    let a_id = rec
        .files
        .lock()
        .unwrap()
        .iter()
        .find(|f| f["relative_path"] == "a.txt")
        .and_then(|f| f["file_id"].as_i64())
        .expect("a.txt declared");
    let mut plaintext = Vec::new();
    hcfs_crypto::decrypt_stream(
        &mut std::io::Cursor::new(uploaded_ciphertext(&rec, a_id)),
        &mut plaintext,
        &FileKey::from_bytes(key),
        None,
        None::<fn(u64, u64)>,
    )
    .expect("the unwrapped key opens the upload");
    assert_eq!(plaintext, b"hello");

    let wraps = rec.folder_wraps.lock().unwrap().clone();
    assert_eq!(wraps.len(), 1, "{wraps:?}");
    let (token, secret) = open_folder_wrap(&wraps[0], account).expect("the owner wrap opens");
    assert_eq!(token, UPLOAD_TOKEN);
    assert_eq!(secret, ShareSecret::Private(blob), "the wrap carries the blob, never the bare key");
}

/// An uploaded copy minted on another device: this one holds no token for
/// it, so Revoke goes by the `token_hash` the listing returned, and the
/// request reaches the by-hash route under exactly that hash.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_uploaded_copy_from_another_device_is_revoked_by_its_hash() {
    let account = "5UploadByHashAcct";
    let hash = folder_share_token_hash(UPLOAD_TOKEN);
    let list = json!([{
        "token_hash": hash, "folder_hash": "", "path_prefix": "", "display_name": "T2-KD",
        "source": "upload", "created_at": "2026-10-02T00:00:00+00:00",
        "expires_at": null, "revoked_at": null,
    }]);
    let caps = r#"{"shares":true,"folder_shares":true,"upload_folder_shares":true,"folder_share_revoke_by_hash":true}"#;
    let (state, rec, recorded, _db) = upload_harness_listing(account, caps, UploadMock::default(), list).await;

    let rows = list_folder_shares_inner(&state, account).await.expect("list");
    assert_eq!(rows[0].source, FolderShareOrigin::UploadedCopy);
    assert_eq!(rows[0].share_token, None, "foreign: no token on this device");

    revoke_folder_share_by_hash_inner(&state, account, &rows[0].token_hash)
        .await
        .expect("revoke by hash");

    assert_eq!(*rec.by_hash_revokes.lock().unwrap(), vec![hash]);
    assert!(recorded.revoked_tokens.lock().unwrap().is_empty(), "never the token route");
}

/// The server must send `""` for an uploaded copy's drive identity, but a
/// server that sends `null` must not take the whole listing down with it:
/// the row still parses, reaches the FE as an uploaded copy with `""`, and a
/// drive row from a server that predates `source` stays a drive link. The
/// FE keys are pinned on the wire, since the FE matches on them.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_upload_row_with_null_drive_identity_still_parses() {
    let account = "5UploadNullRowAcct";
    let list = json!([
        {
            "token_hash": folder_share_token_hash(UPLOAD_TOKEN), "folder_hash": null, "path_prefix": null,
            "display_name": "T2-KD", "source": "upload", "created_at": "2026-10-02T00:00:00+00:00",
            "expires_at": null, "revoked_at": null,
        },
        {
            "token_hash": "ab".repeat(32), "folder_hash": WIRE_HASH, "path_prefix": "",
            "display_name": "drive", "created_at": "2026-10-01T00:00:00+00:00",
            "expires_at": null, "revoked_at": null,
        },
    ]);
    let (state, _, _, _db) = upload_harness_listing(account, CAPS_UPLOADS_ON, UploadMock::default(), list).await;

    let rows = list_folder_shares_inner(&state, account)
        .await
        .expect("a null row must not fail the listing");

    let wire = serde_json::to_value(&rows).expect("serialize");
    assert_eq!(wire[0]["source"], "uploadedCopy");
    assert_eq!((&wire[0]["folderHash"], &wire[0]["pathPrefix"]), (&json!(""), &json!("")));
    assert_eq!(wire[1]["source"], "drive", "a row without source is a drive link");
}

// ── Link-secret folder links (hcfs #665) ──────────────────────────────────

fn envelope_caps() -> serde_json::Value {
    json!({ "shares": true, "folder_shares": true, "member_folder_shares": true, "folder_share_link_envelopes": true })
}

/// The link secret a `#s=` URL carries.
fn link_secret_of(url: &str) -> [u8; 32] {
    let (_, encoded) = url.split_once("#s=").expect("a #s= link");
    URL_SAFE_NO_PAD
        .decode(encoded)
        .expect("base64url link secret")
        .try_into()
        .expect("a 32-byte link secret")
}

/// The pair a link-secret create body carries, decoded: the envelope is the
/// size the server's CHECK takes, and opens under `link_secret` to `file_key`.
fn assert_body_seals(body: &serde_json::Value, link_secret: &[u8; 32], file_key: &[u8; 32]) {
    let envelope = STANDARD
        .decode(body["link_envelope"].as_str().expect("link_envelope"))
        .expect("standard base64 envelope");
    let digest = STANDARD
        .decode(body["link_fetch_digest"].as_str().expect("link_fetch_digest"))
        .expect("standard base64 digest");
    assert_eq!(envelope.len(), hcfs_shared::shares::FOLDER_LINK_ENVELOPE_LEN);
    assert_eq!(digest.len(), hcfs_shared::shares::FOLDER_LINK_FETCH_DIGEST_LEN);
    let opened = hcfs_client::client::folder_link::open_folder_link_envelope(link_secret, &envelope).expect("the envelope opens");
    assert_eq!(opened.as_bytes(), file_key, "the envelope seals the drive key");
}

/// A create body without its link envelope pair (which [`assert_body_seals`]
/// checks): the folder metadata the server stores in plaintext.
fn metadata_fields(body: &serde_json::Value) -> serde_json::Value {
    let mut body = body.clone();
    let fields = body.as_object_mut().expect("the create body is a JSON object");
    fields.remove("link_envelope").expect("every mint carries a link envelope");
    fields.remove("link_fetch_digest").expect("every mint carries a fetch digest");
    body
}

/// Once the server serves link envelopes, the owner's mint keeps the drive
/// key off the URL: a `#s=` link secret, the drive key sealed in the body,
/// and the secret kept as `FolderLink`, never `Public`.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_link_secret_mint_keeps_the_drive_key_off_the_url() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5LinkSecretMintAcct";
    let label = "secret-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: envelope_caps(),
            create: CreateReply::Created {
                share_token: "tok_s",
                expires_at: None,
            },
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let state = make_state(pool.clone(), account);

    let link = create_folder_share_inner(&state, account, label, "photos", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect("mint");

    let key = expected_file_key(label);
    assert!(!link.share_url.contains("#k="), "{}", link.share_url);
    assert!(
        !link.share_url.contains(&URL_SAFE_NO_PAD.encode(key)),
        "the drive key must not be in the URL"
    );
    let link_secret = link_secret_of(&link.share_url);
    assert_ne!(link_secret, key);

    let body = recorded.create_bodies.lock().unwrap().last().cloned().expect("a mint landed");
    assert_body_seals(&body, &link_secret, &key);

    let keystore = SqliteShareKeystore::new(pool);
    assert_eq!(keystore.get("tok_s").expect("get"), Some(ShareSecret::FolderLink(link_secret)));
}

/// An Editor's mint in somebody else's drive builds the same kind of link:
/// the owner named, the drive's own key (from the owner's seal) sealed in
/// the body, and a `#s=` URL.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn an_editor_mints_a_link_secret_link_in_someone_elses_drive() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5EditorLinkSecretAcct";
    let label = "joined-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: envelope_caps(),
            memberships: membership("writer", false),
            create: CreateReply::Created {
                share_token: "tok_member_s",
                expires_at: None,
            },
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_member_drive(&pool, account, label).await;
    write_member_seal(account, label);
    let state = make_state(pool.clone(), account);

    let link = create_folder_share_inner(&state, account, label, "docs", ShareTtl::Days30, ShareChoice::Public)
        .await
        .expect("an Editor may share");

    let phrase: bip39::Mnemonic = MEMBER_FOLDER_PHRASE.parse().expect("phrase");
    let seed = phrase.to_seed("");
    let drive_key: [u8; 32] = seed[..32].try_into().expect("32 bytes");
    let link_secret = link_secret_of(&link.share_url);

    let body = recorded.create_bodies.lock().unwrap().last().cloned().expect("a mint landed");
    assert_eq!(body["owner_ss58"], OWNER_SS58);
    assert_eq!(body["folder_hash"], WIRE_HASH);
    assert_body_seals(&body, &link_secret, &drive_key);

    let keystore = SqliteShareKeystore::new(pool);
    assert_eq!(keystore.get("tok_member_s").expect("get"), Some(ShareSecret::FolderLink(link_secret)));
}

/// A server that drops the envelope would leave a `#s=` link that opens
/// nothing, whose only token is in the response: the member mint revokes it
/// and keeps nothing.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_member_mint_whose_envelope_was_dropped_is_revoked() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5DroppedEnvelopeAcct";
    let label = "joined-drive";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: envelope_caps(),
            memberships: membership("writer", false),
            create: CreateReply::Created {
                share_token: "tok_dropped",
                expires_at: None,
            },
            drop_envelope: true,
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_member_drive(&pool, account, label).await;
    write_member_seal(account, label);
    let state = make_state(pool.clone(), account);

    let err = create_folder_share_inner(&state, account, label, "docs", ShareTtl::Days7, ShareChoice::Public)
        .await
        .expect_err("a dropped envelope must fail the mint");
    assert!(matches!(err, AppError::Hcfs(ref m) if m.contains("turned off")), "{err:?}");
    assert_eq!(*recorded.revoked_tokens.lock().unwrap(), vec!["tok_dropped".to_string()]);
    let keystore = SqliteShareKeystore::new(pool);
    assert_eq!(keystore.get("tok_dropped").expect("get"), None);
}

/// A listing row the shares page can reshare: legacy, live, on a drive, and
/// minted here. A legacy row from another device and a link-secret row are
/// not offered, and each row says what its fragment carries.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn the_listing_offers_a_reshare_only_for_a_legacy_link_minted_here() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5ReshareListAcct";
    let label = "reshare-drive";
    let fh = hcfs_client::drive::keys::folder_hash(label);

    let row = |token_hash: String, format: &str| {
        json!({
            "token_hash": token_hash, "folder_hash": fh, "path_prefix": "photos", "display_name": "photos",
            "created_at": "2026-10-01T00:00:00+00:00", "expires_at": null, "revoked_at": null,
            "source": "drive", "link_format": format,
        })
    };
    let base = serve(share_router(
        MockOptions {
            capabilities: envelope_caps(),
            list: json!([
                row(folder_share_token_hash("tok_legacy"), "legacy"),
                row("ee".repeat(32), "legacy"),
                row(folder_share_token_hash("tok_new"), "envelope"),
            ]),
            ..MockOptions::default()
        },
        Recorded::default(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    let keystore = SqliteShareKeystore::new(pool.clone());
    keystore.put("tok_legacy", &ShareSecret::Public([1u8; 32])).expect("put");
    keystore.put("tok_new", &ShareSecret::FolderLink([2u8; 32])).expect("put");
    record_folder(&pool, "tok_legacy", &account_key(account), label, "photos")
        .await
        .expect("origin");
    record_folder(&pool, "tok_new", &account_key(account), label, "photos")
        .await
        .expect("origin");
    let state = make_state(pool, account);

    let rows = list_folder_shares_inner(&state, account).await.expect("list");
    let offers: Vec<(FolderLinkKind, bool)> = rows.iter().map(|r| (r.link_format, r.reshare_offered)).collect();
    assert_eq!(
        offers,
        vec![
            (FolderLinkKind::Legacy, true),
            (FolderLinkKind::Legacy, false),
            (FolderLinkKind::LinkSecret, false),
        ]
    );
    assert!(rows[2].share_url.as_deref().is_some_and(|u| u.contains("#s=")), "{:?}", rows[2].share_url);
}

/// Reshare replaces a legacy link with a link-secret one for the same folder,
/// lasting as long, and revokes the old link.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_legacy_link_reshares_as_a_link_secret_link_and_the_old_one_is_revoked() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5ReshareAcct";
    let label = "reshare-drive";
    let fh = hcfs_client::drive::keys::folder_hash(label);

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: envelope_caps(),
            create: CreateReply::Created {
                share_token: "tok_reshared",
                expires_at: None,
            },
            list: json!([{
                "token_hash": folder_share_token_hash("tok_old"), "folder_hash": fh, "path_prefix": "photos/2026",
                "display_name": "2026", "created_at": "2026-10-01T00:00:00+00:00", "expires_at": null,
                "revoked_at": null, "source": "drive", "link_format": "legacy",
            }]),
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let keystore = SqliteShareKeystore::new(pool.clone());
    keystore.put("tok_old", &ShareSecret::Public(expected_file_key(label))).expect("put");
    record_folder(&pool, "tok_old", &account_key(account), label, "photos/2026")
        .await
        .expect("origin");
    let state = make_state(pool.clone(), account);

    let outcome = reshare_folder_link_inner(&state, account, "tok_old").await.expect("reshare");

    assert!(outcome.old_link_revoked);
    assert_eq!(*recorded.revoked_tokens.lock().unwrap(), vec!["tok_old".to_string()]);
    assert_eq!(outcome.link.share_token, "tok_reshared");
    assert_eq!(outcome.link.password, None, "a public link reshares public");
    let link_secret = link_secret_of(&outcome.link.share_url);

    let body = recorded.create_bodies.lock().unwrap().last().cloned().expect("a mint landed");
    assert_eq!(body["path_prefix"], "photos/2026", "the same folder");
    assert_eq!(body["ttl"], "never", "a link that never expired keeps never expiring");
    assert_body_seals(&body, &link_secret, &expected_file_key(label));
    assert_eq!(keystore.get("tok_old").expect("get"), None, "the old secret is forgotten with the revoke");
}

/// A password link reshares with a new password (none is ever stored), which
/// the outcome carries: the one time the app can show it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_password_link_reshares_with_a_new_password() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5ResharePrivateAcct";
    let label = "reshare-drive";
    let fh = hcfs_client::drive::keys::folder_hash(label);

    let base = serve(share_router(
        MockOptions {
            capabilities: envelope_caps(),
            create: CreateReply::Created {
                share_token: "tok_reshared_p",
                expires_at: None,
            },
            list: json!([{
                "token_hash": folder_share_token_hash("tok_old_p"), "folder_hash": fh, "path_prefix": "",
                "display_name": label, "created_at": "2026-10-01T00:00:00+00:00", "expires_at": null,
                "revoked_at": null, "source": "drive", "link_format": "legacy",
            }]),
            ..MockOptions::default()
        },
        Recorded::default(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    seed_own_drive(&pool, account, label).await;
    write_master_seal(account);
    let blob = hcfs_client::client::share::wrap_share_key("old password!", &expected_file_key(label)).expect("wrap");
    SqliteShareKeystore::new(pool.clone())
        .put("tok_old_p", &ShareSecret::Private(blob))
        .expect("put");
    record_folder(&pool, "tok_old_p", &account_key(account), label, "").await.expect("origin");
    let state = make_state(pool, account);

    let outcome = reshare_folder_link_inner(&state, account, "tok_old_p").await.expect("reshare");
    let password = outcome.link.password.as_deref().expect("a new password");
    let (_, encoded) = outcome.link.share_url.split_once("#sp=").expect("a #sp= link");
    let blob = URL_SAFE_NO_PAD.decode(encoded).expect("base64url");
    let link_secret = hcfs_client::client::share::unwrap_share_key(password, &blob).expect("the new password opens it");
    assert_ne!(
        link_secret,
        expected_file_key(label),
        "the password guards the link secret, not the drive key"
    );
}

/// A link this device did not mint names no folder here: the reshare is
/// refused in words, before any mint.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_link_minted_elsewhere_is_not_reshared() {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let account = "5ReshareElsewhereAcct";

    let recorded = Recorded::default();
    let base = serve(share_router(
        MockOptions {
            capabilities: envelope_caps(),
            ..MockOptions::default()
        },
        recorded.clone(),
    ))
    .await;
    seed_account(&pool, account, &base).await;
    let state = make_state(pool, account);

    let err = reshare_folder_link_inner(&state, account, "tok_foreign")
        .await
        .expect_err("no origin row");
    assert!(matches!(err, AppError::Validation(ref m) if m == RESHARE_ELSEWHERE), "{err:?}");
    assert!(recorded.create_bodies.lock().unwrap().is_empty());
    assert!(recorded.revoked_tokens.lock().unwrap().is_empty());
}

// ── A capture's link handed out while it uploads ───────────────────────────

/// The token the mock's chunked `init` mints for a capture's file link.
const CAPTURE_TOKEN: &str = "CaptureLinkToken_0123456789abcdefghijklmn";

/// What the file-share upload routes saw.
#[derive(Clone, Default)]
struct FileShareRecorded {
    inits: Arc<Mutex<u32>>,
    chunks: Arc<Mutex<u32>>,
    completes: Arc<Mutex<u32>>,
    revokes: Arc<Mutex<Vec<String>>>,
    /// What `complete` answers, in turn; the last one is repeated. Empty
    /// answers 200.
    complete_answers: Arc<Mutex<Vec<u16>>>,
}

impl FileShareRecorded {
    fn answer_complete_with(&self, answers: &[u16]) {
        *self.complete_answers.lock().unwrap() = answers.to_vec();
    }
}

/// A chunked file share as hcfs-server takes it: `init` opens the share and
/// mints its token (so the link exists from here on), then the chunks, then
/// `complete`. `chunk_fails` answers every chunk 404, a final refusal the
/// client does not retry, as for a share reaped mid-upload.
fn file_share_routes(chunk_fails: bool, rec: &FileShareRecorded) -> Router {
    let (inits, chunks, completes, revokes) = (rec.inits.clone(), rec.chunks.clone(), rec.completes.clone(), rec.revokes.clone());
    let answers = rec.complete_answers.clone();
    Router::new()
        .route(
            "/can_upload",
            post(|| async { Json(json!({ "result": true, "error": null })).into_response() }),
        )
        .route(
            "/v1/shares/init",
            post(move |headers: HeaderMap, Json(body): Json<serde_json::Value>| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                assert!(body["total_chunks"].as_u64().expect("total_chunks") > 1, "a chunked share");
                *inits.lock().unwrap() += 1;
                let stored = body.get("link_envelope").is_some();
                (
                    StatusCode::CREATED,
                    Json(json!({ "share_token": CAPTURE_TOKEN, "expires_at": null, "link_envelope": stored })),
                )
                    .into_response()
            }),
        )
        .route(
            "/v1/shares/{token}/chunks/{n}",
            // The body is taken in full before answering, as hcfs-server
            // does. A handler that answers without reading it closes the
            // connection under a client still writing several MiB, which
            // the client sees as a reset (a retried network error, not this
            // answer): under load, the uploading twin failed that way.
            put(move |Path((_, _)): Path<(String, u32)>, _body: axum::body::Bytes| async move {
                *chunks.lock().unwrap() += 1;
                if chunk_fails {
                    return StatusCode::NOT_FOUND.into_response();
                }
                StatusCode::OK.into_response()
            })
            // A transport chunk is bigger than axum's 2 MiB default limit.
            .layer(axum::extract::DefaultBodyLimit::disable()),
        )
        .route(
            "/v1/shares/{token}/complete",
            post(move |headers: HeaderMap, Path(_): Path<String>| async move {
                if let Some(resp) = bearer_rejection(&headers) {
                    return resp;
                }
                // The server's ingress refuses a bodiless POST without a
                // length before the server sees it.
                if headers.get("content-length").is_none() {
                    return StatusCode::LENGTH_REQUIRED.into_response();
                }
                *completes.lock().unwrap() += 1;
                let status = {
                    let mut answers = answers.lock().unwrap();
                    match answers.len() {
                        0 => 200,
                        1 => answers[0],
                        _ => answers.remove(0),
                    }
                };
                StatusCode::from_u16(status).expect("status").into_response()
            }),
        )
        .route(
            "/v1/shares/{token}",
            delete(move |Path(token): Path<String>| async move {
                revokes.lock().unwrap().push(token);
                StatusCode::NO_CONTENT.into_response()
            }),
        )
}

/// A served file-share mock, a state for `account` and a capture large
/// enough to go up in chunks.
async fn capture_link_harness(account: &str, chunk_fails: bool) -> (AppState, FileShareRecorded, tempfile::TempDir, std::path::PathBuf) {
    let _home = &*TEST_HOME;
    let dir = tempfile::TempDir::new().expect("tempdir");
    let pool = make_pool(dir.path()).await;
    let rec = FileShareRecorded::default();
    let options = MockOptions {
        capabilities: json!({ "shares": true, "share_open_while_uploading": true }),
        ..MockOptions::default()
    };
    let base = serve(share_router(options, Recorded::default()).merge(file_share_routes(chunk_fails, &rec))).await;
    seed_account(&pool, account, &base).await;
    let capture = dir.path().join("Recording 2026-11-25 at 10.00.00.mp4");
    std::fs::write(&capture, big_file()).expect("capture");
    (make_state(pool, account), rec, dir, capture)
}

/// An `on_link` that counts its calls and answers `hands_out`.
fn counting_on_link(hands_out: bool) -> (tauri_project_lib::capture::deliver::OnLink, Arc<Mutex<Vec<String>>>) {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let log = seen.clone();
    let on_link: tauri_project_lib::capture::deliver::OnLink = Arc::new(move |link| {
        log.lock().unwrap().push(link.share_token);
        hands_out
    });
    (on_link, seen)
}

/// A capture's link handed out right after `init`, whose upload then
/// fails, is never made again: one init, one hand-out, the share revoked,
/// and the sentence that says the copied link won't open. A retry that
/// minted a second link would put a link in chat nobody was given.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_capture_link_handed_out_then_failed_is_not_made_again() {
    use tauri_project_lib::capture::deliver::{LINK_BROKEN, LinkSource, mint_reporting_link};
    let account = "5CaptureLinkBrokenAccount";
    let (state, rec, _dir, capture) = capture_link_harness(account, true).await;
    let (on_link, seen) = counting_on_link(true);

    let err = mint_reporting_link(&state, account, &LinkSource::External(capture), None, Some(on_link))
        .await
        .expect_err("the upload failed");

    assert_eq!(err, LINK_BROKEN);
    assert_eq!(*rec.inits.lock().unwrap(), 1, "one link, never a second");
    assert_eq!(
        *seen.lock().unwrap(),
        vec![CAPTURE_TOKEN.to_string()],
        "handed out once, before the chunks"
    );
    assert!(*rec.chunks.lock().unwrap() >= 1);
    assert_eq!(*rec.completes.lock().unwrap(), 0);
    assert_eq!(*rec.revokes.lock().unwrap(), vec![CAPTURE_TOKEN.to_string()], "the link out is revoked");
}

/// The twin that uploads: the link handed out at `init` is the one the
/// mint returns, with the file completed and nothing revoked.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_capture_link_handed_out_while_it_uploads_is_the_link_returned() {
    use tauri_project_lib::capture::deliver::{LinkSource, mint_reporting_link};
    let account = "5CaptureLinkUploadedAccount";
    let (state, rec, _dir, capture) = capture_link_harness(account, false).await;
    let (on_link, seen) = counting_on_link(true);

    let link = mint_reporting_link(&state, account, &LinkSource::External(capture), None, Some(on_link))
        .await
        .expect("the link is made");

    assert_eq!(link.share_token, CAPTURE_TOKEN);
    assert_eq!(*rec.inits.lock().unwrap(), 1);
    assert_eq!(*seen.lock().unwrap(), vec![CAPTURE_TOKEN.to_string()]);
    // The app sends `complete` itself once the chunks are up; hcfs-client's
    // own may have gone out first. A repeat is answered alike.
    assert!((1..=2).contains(&*rec.completes.lock().unwrap()));
    assert!(rec.revokes.lock().unwrap().is_empty());
    assert!(pending_row(&state).await.is_none(), "nothing left to finish");
}

/// A link offered but not handed out (a server that has not said it shows
/// "still uploading", or did not answer in time) reached nobody, so a
/// failed upload is tried again like any other, and never reads as a
/// copied link that broke.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_capture_link_not_handed_out_is_tried_again_on_failure() {
    use tauri_project_lib::capture::deliver::{LINK_BROKEN, LinkSource, mint_reporting_link};
    let account = "5CaptureLinkDeclinedAccount";
    let (state, rec, _dir, capture) = capture_link_harness(account, true).await;
    let (on_link, seen) = counting_on_link(false);

    let err = mint_reporting_link(&state, account, &LinkSource::External(capture), None, Some(on_link))
        .await
        .expect_err("every try failed");

    assert_ne!(err, LINK_BROKEN);
    assert_eq!(*rec.inits.lock().unwrap(), 3, "three tries in all");
    assert_eq!(seen.lock().unwrap().len(), 3, "each new link offered once");
    assert_eq!(rec.revokes.lock().unwrap().len(), 3, "each failed link revoked");
}

// ── A capture link whose `complete` the server does not take ──────────────

/// The pending row for the capture's link, if any.
async fn pending_row(state: &AppState) -> Option<tauri_project_lib::shares::pending_complete::Pending> {
    tauri_project_lib::shares::pending_complete::get(state.pool().expect("pool"), CAPTURE_TOKEN)
        .await
        .expect("read pending")
}

fn secret_kept(state: &AppState) -> bool {
    SqliteShareKeystore::new(state.pool().expect("pool").clone())
        .get(CAPTURE_TOKEN)
        .expect("keystore")
        .is_some()
}

/// Every chunk is stored, but the server answers `complete` with a 500 every
/// time. The link already handed out is kept: never revoked, its secret
/// kept, and the share recorded to be finished in the background. Once the
/// server takes `complete`, a background try finishes it.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_handed_out_link_survives_a_failing_complete_and_is_finished_later() {
    use tauri_project_lib::capture::deliver::{LinkSource, mint_reporting_link};
    use tauri_project_lib::shares::pending_complete::{Step, try_once};
    let account = "5CaptureCompleteFailsAccount";
    let (state, rec, _dir, capture) = capture_link_harness(account, false).await;
    rec.answer_complete_with(&[500]);
    let (on_link, seen) = counting_on_link(true);

    let link = mint_reporting_link(&state, account, &LinkSource::External(capture), None, Some(on_link))
        .await
        .expect("the link handed out is the link returned");

    assert_eq!(link.share_token, CAPTURE_TOKEN);
    assert_eq!(*seen.lock().unwrap(), vec![CAPTURE_TOKEN.to_string()]);
    assert_eq!(*rec.inits.lock().unwrap(), 1, "never a second link");
    assert!(
        rec.revokes.lock().unwrap().is_empty(),
        "a server fault on complete never revokes the link"
    );
    assert!(*rec.completes.lock().unwrap() >= 3, "tried a few times before going to the background");
    assert!(secret_kept(&state), "its secret stays, so the link can be rebuilt");
    let mut row = pending_row(&state).await.expect("left to finish in the background");
    assert_eq!(row.account_id, account);
    assert_eq!(row.attempts, 0);

    // Still failing: tried again later, nothing given up.
    assert_eq!(try_once(&state, &mut row).await.expect("try"), Step::Later);
    let again = pending_row(&state).await.expect("still pending");
    assert_eq!(again.attempts, 1);
    assert!(again.next_at > again.started_at, "pushed back");

    // The server takes it now.
    rec.answer_complete_with(&[200]);
    assert_eq!(try_once(&state, &mut row).await.expect("try"), Step::Completed);
    assert!(pending_row(&state).await.is_none());
    assert!(rec.revokes.lock().unwrap().is_empty());
    assert!(secret_kept(&state));
}

/// A `complete` that fails once and then works is finished during the
/// delivery: nothing is left pending and nothing revoked.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_complete_that_fails_once_is_finished_at_once() {
    use tauri_project_lib::capture::deliver::{LinkSource, mint_reporting_link};
    let account = "5CaptureCompleteOnceAccount";
    let (state, rec, _dir, capture) = capture_link_harness(account, false).await;
    // hcfs-client's own `complete` may take the first answer; two 500s make
    // sure the app's first try fails too.
    rec.answer_complete_with(&[500, 500, 200]);
    let (on_link, _) = counting_on_link(true);

    let link = mint_reporting_link(&state, account, &LinkSource::External(capture), None, Some(on_link))
        .await
        .expect("the link is made");

    assert_eq!(link.share_token, CAPTURE_TOKEN);
    assert!(rec.revokes.lock().unwrap().is_empty());
    assert!(pending_row(&state).await.is_none(), "finished, nothing pending");
}

/// A `complete` the server refuses for good (a chunk missing) is a failed
/// upload: the link is revoked and the card says the copied link won't open.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_complete_refused_for_good_revokes_the_link() {
    use tauri_project_lib::capture::deliver::{LINK_BROKEN, LinkSource, mint_reporting_link};
    let account = "5CaptureCompleteRefusedAccount";
    let (state, rec, _dir, capture) = capture_link_harness(account, false).await;
    rec.answer_complete_with(&[400]);
    let (on_link, _) = counting_on_link(true);

    let err = mint_reporting_link(&state, account, &LinkSource::External(capture), None, Some(on_link))
        .await
        .expect_err("refused");

    assert_eq!(err, LINK_BROKEN);
    assert_eq!(*rec.inits.lock().unwrap(), 1, "never made again");
    assert!(rec.revokes.lock().unwrap().contains(&CAPTURE_TOKEN.to_string()), "revoked");
    assert!(pending_row(&state).await.is_none());
    assert!(!secret_kept(&state));
}

/// A link offered but not handed out reached nobody: a failing `complete`
/// is left to hcfs-client, which revokes it, and the capture's link is made
/// again as for any failure.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_link_not_handed_out_is_not_kept_over_a_failing_complete() {
    use tauri_project_lib::capture::deliver::{LINK_BROKEN, LinkSource, mint_reporting_link};
    let account = "5CaptureCompleteDeclinedAccount";
    let (state, rec, _dir, capture) = capture_link_harness(account, false).await;
    rec.answer_complete_with(&[500, 500, 500, 200]);
    let (on_link, _) = counting_on_link(false);

    let link = mint_reporting_link(&state, account, &LinkSource::External(capture), None, Some(on_link)).await;

    assert_ne!(link.as_ref().err().map(String::as_str), Some(LINK_BROKEN));
    assert_eq!(rec.revokes.lock().unwrap().len(), 1, "the first link, nobody had, is revoked");
    assert_eq!(*rec.inits.lock().unwrap(), 2, "and a new one is made");
    assert!(pending_row(&state).await.is_none());
}

/// In the background, a `404` means the share is gone. If this app still
/// holds its secret, the server dropped it (its upload deadline passed):
/// the link is lost, revoked and its secret forgotten. If the owner revoked
/// it meanwhile (the secret is gone), nothing is said.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_gone_share_is_lost_unless_its_owner_revoked_it() {
    use tauri_project_lib::capture::deliver::{LinkSource, mint_reporting_link};
    use tauri_project_lib::shares::pending_complete::{Step, record, try_once};
    let account = "5CaptureCompleteGoneAccount";
    let (state, rec, _dir, capture) = capture_link_harness(account, false).await;
    rec.answer_complete_with(&[503]);
    let (on_link, _) = counting_on_link(true);
    mint_reporting_link(&state, account, &LinkSource::External(capture), None, Some(on_link))
        .await
        .expect("kept");

    rec.answer_complete_with(&[404]);
    let mut row = pending_row(&state).await.expect("pending");
    assert_eq!(try_once(&state, &mut row).await.expect("try"), Step::Lost);
    assert!(pending_row(&state).await.is_none());
    assert!(!secret_kept(&state), "a lost link's secret is forgotten");
    assert_eq!(*rec.revokes.lock().unwrap(), vec![CAPTURE_TOKEN.to_string()]);

    // Recorded again, but the secret is gone, as after a revoke from the app.
    let pool = state.pool().expect("pool");
    record(pool, account, CAPTURE_TOKEN, "Recording.mp4").await.expect("record");
    let mut row = pending_row(&state).await.expect("pending");
    assert_eq!(try_once(&state, &mut row).await.expect("try"), Step::Revoked);
    assert!(pending_row(&state).await.is_none());
    assert_eq!(rec.revokes.lock().unwrap().len(), 1, "nothing more sent");
}
