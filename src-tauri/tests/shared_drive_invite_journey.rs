//! Emailed drive invitations end to end (K-1, signed invite keys), through
//! the real command bodies and the real background delivery pass, against a
//! mock hcfs-server.
//!
//! Each journey is what a person does, step by step: the owner invites
//! someone by email, the recipient opens the invitation and their app
//! publishes a signed key, and this computer either delivers the drive key on
//! its own or leaves the invitation for Approve. What is real:
//!
//! - the commands (`email_drive_invite_inner`, `list_drive_invites_inner`,
//!   `approve_email_invite_inner`, `revoke_drive_invite_inner`,
//!   `list_drive_members_inner`, `list_my_drive_memberships_inner`) and the
//!   delivery task's own passes (`auto_seal::DeliveryPasses`), on an
//!   `AppState` with a signed-in session;
//! - the production SQLite schema in a file, the account's sealed master
//!   mnemonic under a temp `$HOME`, the drive key resolved through the same
//!   funnel the app uses;
//! - two accounts with real keys: the recipient's invite key is derived from
//!   their mnemonic and signed with `sign_invite_key_binding`, and every
//!   sealed key the server receives is opened here, with the recipient's
//!   secret, back to the drive key.
//!
//! Only the outer edge is mocked: the hcfs-server routes, and the billing API
//! (pointed at a closed port, so the plan read falls open as it does when the
//! billing service is down).

use axum::{
    Json, Router,
    extract::{Path, RawQuery},
    http::StatusCode,
    response::IntoResponse,
    routing::{delete, get, post, put},
};
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use std::collections::HashSet;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::net::TcpListener;
use zeroize::Zeroizing;

use hcfs_client::client::invite_key::{InviteAccountKey, sign_invite_key_binding};
use tauri_project_lib::app_state::AppState;
use tauri_project_lib::auth::account_key::account_key;
use tauri_project_lib::auth::state::AuthCapabilities;
use tauri_project_lib::error::AppError;
use tauri_project_lib::shared_drives::auto_seal::{ACTIVE_INTERVAL, DeliveryPasses, QUIET_INTERVAL};
use tauri_project_lib::shared_drives::commands::{
    approve_email_invite_inner, email_drive_invite_inner, list_drive_invites_inner, list_drive_members_inner, list_my_drive_memberships_inner,
    revoke_drive_invite_inner,
};
use tauri_project_lib::shared_drives::grant;

/// One `$HOME` for the binary (the master-mnemonic seal lives under it), the
/// token keychain off (the bearer is read from SQLite), and the billing API
/// on a closed port. Set once, before any test reads them.
static TEST_HOME: std::sync::LazyLock<std::path::PathBuf> = std::sync::LazyLock::new(|| {
    let dir = tempfile::TempDir::new().expect("home tempdir");
    let path = dir.path().to_path_buf();
    std::mem::forget(dir);
    // SAFETY: test-only, set once under the LazyLock before any test in this
    // binary reads these variables (every test forces TEST_HOME first). A
    // parallel test's C code calling `getenv` during the write is not ruled
    // out, as in the other mock suites.
    unsafe {
        std::env::set_var("HOME", &path);
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_DISABLE_MNEMONIC_KEYCHAIN", "1");
        std::env::set_var("HIPPIUS_API_BASE_URL", "http://127.0.0.1:9");
    }
    // The owner's master seal, written once so no test reads it half-written.
    let seal = path
        .join(".hippius")
        .join("drives")
        .join(account_key(&OWNER.ss58()))
        .join("master_enc_mnemonic.json");
    hcfs_client::auth::save_encrypted_mnemonic(&seal, OWNER.mnemonic, DRIVE_PW).expect("write master seal");
    path
});

// ── People (published BIP-39 test vectors, never real wallets) ────────────

const DRIVE_PW: &str = "drive-pw";
const BEARER: &str = "test-bearer-token";
const LABEL: &str = "team-docs";

/// An account: its mnemonic, the SS58 address its sr25519 key makes (so a
/// key it signs is self-signed), and its invite key.
struct Person {
    mnemonic: &'static str,
}

impl Person {
    fn account(&self) -> [u8; 32] {
        hcfs_client::client::invite_key::key_binding_signer(self.mnemonic).expect("signer")
    }
    fn ss58(&self) -> String {
        subxt::utils::AccountId32(self.account()).to_string()
    }
    fn invite_key(&self) -> InviteAccountKey {
        InviteAccountKey::derive(self.mnemonic).expect("invite key")
    }
    fn invite_pubkey(&self) -> String {
        STANDARD.encode(self.invite_key().public_key())
    }
    /// This person's own app's publish: their key, signed by their account.
    fn signed_key(&self) -> PublishedKey {
        let binding = sign_invite_key_binding(self.mnemonic, &self.account()).expect("sign");
        PublishedKey {
            pubkey: self.invite_pubkey(),
            signature: Some((STANDARD.encode(binding.signature), subxt::utils::AccountId32(binding.signer).to_string())),
        }
    }
}

/// The owner of the drive, signed in on this computer.
const OWNER: Person = Person {
    mnemonic: "legal winner thank year wave sausage worth useful legal winner thank yellow",
};
/// The person invited by email.
const RECIPIENT: Person = Person {
    mnemonic: "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about",
};
/// Someone else: another drive's owner, or a key the server swaps in.
const OTHER: Person = Person {
    mnemonic: "letter advice cage absurd amount doctor acoustic avoid letter advice cage above",
};
/// A third mnemonic, for a second signer.
const STRANGER: Person = Person {
    mnemonic: "zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo zoo wrong",
};

/// A key as an invitation's row lists it.
#[derive(Clone)]
struct PublishedKey {
    pubkey: String,
    /// `(key_signature, key_signer)`, absent for an unsigned key.
    signature: Option<(String, String)>,
}

/// `key` (another person's X25519 key) signed by `signer` for `account`.
fn key_signed_by(key: &Person, signer: &Person, account: &Person) -> PublishedKey {
    let x25519 = key.invite_key().public_key();
    let binding = hcfs_crypto::invite_key_binding::sign_key_binding(signer.mnemonic, &account.account(), &x25519).expect("sign");
    PublishedKey {
        pubkey: STANDARD.encode(x25519),
        signature: Some((STANDARD.encode(binding.signature), subxt::utils::AccountId32(binding.signer).to_string())),
    }
}

// ── Mock hcfs-server ──────────────────────────────────────────────────────

/// One listed invitation, under the drive the server lists it for.
struct Row {
    owner: String,
    folder_hash: String,
    json: serde_json::Value,
}

/// One sealed-key PUT, with what this computer had recorded when it arrived.
#[derive(Clone, Debug)]
struct SealPut {
    invite_id: String,
    query: Option<String>,
    sealed_key: String,
    sealed_for: String,
    /// `invite_minted.bound_pubkey` at the moment of the PUT.
    bound_pubkey_then: Option<String>,
    /// The requester's pinned signer at the moment of the PUT.
    pin_then: Option<String>,
}

#[derive(Default)]
struct Server {
    /// The signed-in account the bearer stands for.
    caller: String,
    rows: Vec<Row>,
    next_id: u32,
    mints: Vec<serde_json::Value>,
    seals: Vec<SealPut>,
    publishes: Vec<serde_json::Value>,
    /// The caller's own drives: `(label, folder_hash)`.
    own_drives: Vec<(String, String)>,
    memberships: Vec<serde_json::Value>,
    members: Vec<serde_json::Value>,
    /// Invitations whose sealed-key PUT answers 404 (the key changed).
    stale: HashSet<String>,
    revoked: Vec<(String, Option<String>)>,
    /// This computer's database, read when a PUT arrives.
    db: Option<sqlx::SqlitePool>,
}

type Mock = Arc<Mutex<Server>>;

fn owner_of(server: &Server, query: Option<&str>) -> String {
    query
        .and_then(|q| q.strip_prefix("owner="))
        .map_or_else(|| server.caller.clone(), str::to_string)
}

#[allow(clippy::too_many_lines)] // one route per server endpoint the journeys reach
fn router(mock: Mock) -> Router {
    let mint = mock.clone();
    let list = mock.clone();
    let seal = mock.clone();
    let revoke = mock.clone();
    let publish = mock.clone();
    let folders = mock.clone();
    let memberships = mock.clone();
    let members = mock;
    Router::new()
        .route(
            "/v1/drive-invites/email",
            post(move |Json(body): Json<serde_json::Value>| async move {
                let mut s = mint.lock().unwrap();
                s.next_id += 1;
                let invite_id = format!("inv{}", s.next_id);
                let owner = body["owner_ss58"].as_str().map_or_else(|| s.caller.clone(), str::to_string);
                let mut json = serde_json::json!({
                    "invite_id": invite_id,
                    "role": body["role"],
                    "minted_by": s.caller,
                    "expires_at": "2126-01-01T00:00:00Z",
                    "max_uses": 1,
                    "use_count": 0,
                    "revoked": false,
                    "valid": true,
                    "created_at": "2026-12-01T00:00:00Z",
                    "recipient_email": body["email"],
                    "email_status": "sent",
                });
                if let Some(prefix) = body.get("path_prefix") {
                    json["path_prefix"] = prefix.clone();
                }
                s.rows.push(Row {
                    owner,
                    folder_hash: body["folder_hash"].as_str().unwrap_or_default().to_string(),
                    json,
                });
                s.mints.push(body);
                // A current server names the recipient's published key at
                // mint. It carries no signature, so it is never sealed to.
                Json(serde_json::json!({ "invite_id": invite_id, "recipient_key": RECIPIENT.invite_pubkey() }))
            }),
        )
        .route(
            "/v1/drives/{fh}/invites",
            get(move |Path(fh): Path<String>, RawQuery(q): RawQuery| async move {
                let s = list.lock().unwrap();
                let owner = owner_of(&s, q.as_deref());
                let invites: Vec<_> = s
                    .rows
                    .iter()
                    .filter(|r| r.owner == owner && r.folder_hash == fh)
                    .map(|r| r.json.clone())
                    .collect();
                Json(serde_json::json!({ "invites": invites }))
            }),
        )
        .route(
            "/v1/drives/{fh}/invites/{id}/sealed-key",
            put(
                move |Path((_fh, id)): Path<(String, String)>, RawQuery(q): RawQuery, Json(body): Json<serde_json::Value>| async move {
                    let db = seal.lock().unwrap().db.clone();
                    let (bound_pubkey_then, pin_then) = match db {
                        Some(db) => recorded_at_put(&db, &id).await,
                        None => (None, None),
                    };
                    let mut s = seal.lock().unwrap();
                    s.seals.push(SealPut {
                        invite_id: id.clone(),
                        query: q,
                        sealed_key: body["sealed_key"].as_str().unwrap_or_default().to_string(),
                        sealed_for: body["sealed_for"].as_str().unwrap_or_default().to_string(),
                        bound_pubkey_then,
                        pin_then,
                    });
                    if s.stale.contains(&id) {
                        return (
                            StatusCode::NOT_FOUND,
                            Json(serde_json::json!({"error": "not_found", "message": "The requester key changed"})),
                        )
                            .into_response();
                    }
                    if let Some(row) = s.rows.iter_mut().find(|r| r.json["invite_id"] == id.as_str()) {
                        row.json["email_status"] = "sealed".into();
                    }
                    StatusCode::NO_CONTENT.into_response()
                },
            ),
        )
        .route(
            "/v1/drives/{fh}/invites/{id}",
            delete(move |Path((_fh, id)): Path<(String, String)>, RawQuery(q): RawQuery| async move {
                let mut s = revoke.lock().unwrap();
                if let Some(row) = s.rows.iter_mut().find(|r| r.json["invite_id"] == id.as_str()) {
                    row.json["revoked"] = true.into();
                    row.json["valid"] = false.into();
                }
                s.revoked.push((id, q));
                Json(serde_json::json!({ "status": "ok" }))
            }),
        )
        .route(
            "/v1/account/invite-key",
            put(move |Json(body): Json<serde_json::Value>| async move {
                publish.lock().unwrap().publishes.push(body);
                Json(serde_json::json!({ "status": "ok" }))
            }),
        )
        .route(
            "/list_folders/{owner}",
            get(move |Path(owner): Path<String>| async move {
                let s = folders.lock().unwrap();
                let listed: Vec<_> = s
                    .own_drives
                    .iter()
                    .map(|(label, fh)| {
                        serde_json::json!({"label": label, "folder_hash": fh, "file_count": 1, "total_bytes": 1, "created_at": 1, "updated_at": 2})
                    })
                    .collect();
                Json(serde_json::json!({ "Success": { "base_address": owner, "folders": listed } }))
            }),
        )
        .route(
            "/v1/drive-memberships",
            get(move || async move { Json(serde_json::json!({ "memberships": memberships.lock().unwrap().memberships.clone() })) }),
        )
        .route(
            "/v1/drives/{fh}/members",
            get(move || async move { Json(serde_json::json!({ "members": members.lock().unwrap().members.clone() })) }),
        )
}

/// What this computer had recorded for `invite_id` when its PUT arrived.
async fn recorded_at_put(db: &sqlx::SqlitePool, invite_id: &str) -> (Option<String>, Option<String>) {
    let bound: Option<Option<String>> = sqlx::query_scalar("SELECT bound_pubkey FROM invite_minted WHERE invite_id = ?")
        .bind(invite_id)
        .fetch_optional(db)
        .await
        .expect("read binding");
    let pin: Option<String> = sqlx::query_scalar("SELECT signer FROM invite_signer_pins LIMIT 1")
        .fetch_optional(db)
        .await
        .expect("read pin");
    (bound.flatten(), pin)
}

async fn serve(router: Router) -> String {
    let listener = TcpListener::bind(SocketAddr::from(([127, 0, 0, 1], 0))).await.expect("bind");
    let addr = listener.local_addr().expect("addr");
    tokio::spawn(async move {
        axum::serve(listener, router).await.expect("serve");
    });
    format!("http://{addr}")
}

// ── This computer ─────────────────────────────────────────────────────────

/// A signed-in app: the production schema in a file, the session, and the
/// mock server it talks to.
struct App {
    state: AppState,
    mock: Mock,
    account: String,
    _dir: tempfile::TempDir,
}

/// Sign `person` in on a fresh computer whose server is the mock.
async fn sign_in(person: &Person) -> App {
    let _ = &*TEST_HOME;
    let account = person.ss58();
    let dir = tempfile::TempDir::new().expect("db dir");
    let pool = {
        use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions};
        use std::str::FromStr;
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", dir.path().join("hippius.db").display()))
            .expect("opts")
            .create_if_missing(true)
            .journal_mode(SqliteJournalMode::Wal)
            .busy_timeout(Duration::from_secs(5));
        SqlitePoolOptions::new().max_connections(4).connect_with(opts).await.expect("pool")
    };
    tauri_project_lib::utils::schema::ensure_table_schema(&pool).await.expect("schema");

    let mock: Mock = Arc::new(Mutex::new(Server {
        caller: account.clone(),
        db: Some(pool.clone()),
        ..Server::default()
    }));
    let base = serve(router(mock.clone())).await;

    let key = tauri_project_lib::crypto::store::drive_password_key(person.mnemonic, &account).expect("pw key");
    let sealed_pw = tauri_project_lib::crypto::store::encrypt(&key, DRIVE_PW).expect("encrypt pw");
    sqlx::query("INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, ?, ?, 1)")
        .bind(account_key(&account))
        .bind(&base)
        .bind(&sealed_pw)
        .execute(&pool)
        .await
        .expect("seed hcfs_config");
    sqlx::query("INSERT INTO objectstore_auth_scoped (owner, temp_auth_key) VALUES (?, ?)")
        .bind(&account)
        .bind(BEARER)
        .execute(&pool)
        .await
        .expect("seed bearer");

    let state = AppState::new();
    state.set_pool(pool);
    state.set_active_account(&account, AuthCapabilities::default()).expect("active account");
    state.auth.lock().expect("auth").mnemonic = Some(Zeroizing::new(person.mnemonic.to_string()));
    App {
        state,
        mock,
        account,
        _dir: dir,
    }
}

/// The owner signed in, with `labels` as their own drives (synced here and
/// listed by the server).
async fn owner_with_drives(labels: &[&str]) -> App {
    let app = sign_in(&OWNER).await;
    for label in labels {
        sqlx::query("INSERT INTO sync_paths (owner, path, type, label, timestamp) VALUES (?, ?, 'private', ?, 0)")
            .bind(account_key(&app.account))
            .bind(format!("/tmp/unused/{label}"))
            .bind(*label)
            .execute(app.state.pool().expect("pool"))
            .await
            .expect("seed drive");
        app.mock
            .lock()
            .unwrap()
            .own_drives
            .push((label.to_string(), hcfs_client::drive::keys::folder_hash(label)));
    }
    app
}

impl App {
    fn pool(&self) -> &sqlx::SqlitePool {
        self.state.pool().expect("pool")
    }

    /// Invite `email` to the drive by email, from this computer.
    async fn invite(&self, label: &str, email: &str) -> String {
        email_drive_invite_inner(&self.state, label.into(), email.into(), Some("writer".into()), None, None, None, None)
            .await
            .expect("email invite")
            .invite_id
    }

    /// The recipient opened `invite_id` and their app published `key`.
    fn opened(&self, invite_id: &str, requester: &Person, key: &PublishedKey) {
        let mut s = self.mock.lock().unwrap();
        let row = s.rows.iter_mut().find(|r| r.json["invite_id"] == invite_id).expect("row");
        row.json["email_status"] = "awaiting_seal".into();
        row.json["requester_ss58"] = requester.ss58().into();
        row.json["requester_pubkey"] = key.pubkey.clone().into();
        if let Some((sig, signer)) = &key.signature {
            row.json["key_signature"] = sig.clone().into();
            row.json["key_signer"] = signer.clone().into();
        } else {
            row.json.as_object_mut().unwrap().remove("key_signature");
            row.json.as_object_mut().unwrap().remove("key_signer");
        }
    }

    /// An invitation this computer never minted (the web console, another
    /// device), already opened by `requester`.
    fn minted_elsewhere(&self, label: &str, invite_id: &str, requester: &Person, key: &PublishedKey) {
        {
            let mut s = self.mock.lock().unwrap();
            let caller = s.caller.clone();
            s.rows.push(Row {
                owner: caller,
                folder_hash: hcfs_client::drive::keys::folder_hash(label),
                json: serde_json::json!({
                    "invite_id": invite_id, "role": "writer", "minted_by": "5WebConsole",
                    "expires_at": "2126-01-01T00:00:00Z", "max_uses": 1, "use_count": 0,
                    "revoked": false, "valid": true, "created_at": "2026-12-01T00:00:00Z",
                    "recipient_email": "ada@example.com", "email_status": "sent",
                }),
            });
        }
        self.opened(invite_id, requester, key);
    }

    /// The listing the share dialog renders, as it crosses IPC.
    async fn listed(&self, label: &str) -> Vec<serde_json::Value> {
        let rows = list_drive_invites_inner(&self.state, label.into(), None, None)
            .await
            .expect("list invites");
        rows.iter().map(|r| serde_json::to_value(r).expect("wire")).collect()
    }

    async fn listed_row(&self, label: &str, invite_id: &str) -> serde_json::Value {
        self.listed(label)
            .await
            .into_iter()
            .find(|r| r["inviteId"] == invite_id)
            .expect("row listed")
    }

    fn seals(&self) -> Vec<SealPut> {
        self.mock.lock().unwrap().seals.clone()
    }

    async fn approve(&self, label: &str, invite_id: &str, shown: &serde_json::Value, anyway: bool) -> Result<String, AppError> {
        approve_email_invite_inner(
            &self.state,
            label.into(),
            invite_id.into(),
            None,
            None,
            shown["requesterSs58"].as_str().map(str::to_string),
            shown["requesterKeyFingerprint"].as_str().map(str::to_string),
            Some(anyway),
        )
        .await
        .map(|r| r.status)
    }

    async fn binding(&self, invite_id: &str) -> Option<String> {
        sqlx::query_scalar::<_, Option<String>>("SELECT bound_pubkey FROM invite_minted WHERE invite_id = ?")
            .bind(invite_id)
            .fetch_optional(self.pool())
            .await
            .expect("read binding")
            .flatten()
    }
}

/// The drive key a whole-drive invitation to `label` carries: the owner's
/// folder-mnemonic entropy, derived here independently of the app.
fn drive_entropy(owner: &Person, label: &str) -> [u8; 32] {
    let phrase = hcfs_client::drive::keys::derive_folder_mnemonic(owner.mnemonic, label).expect("folder mnemonic");
    let entropy = phrase.parse::<bip39::Mnemonic>().expect("phrase").to_entropy();
    entropy.try_into().expect("32 bytes")
}

/// Open a sealed key as the recipient's app does: X25519 with their invite
/// secret, HKDF-SHA256 (salt = invite id, info
/// `hippius-drive-invite-key-v1`), XChaCha20-Poly1305 with the invite id as
/// AAD. Written from the published contract, not from the app's code, so a
/// seal the recipient cannot open fails here.
fn open_as(recipient: &Person, sealed_key: &str, invite_id: &str) -> [u8; 32] {
    use chacha20poly1305::aead::{Aead, KeyInit, Payload};
    let envelope: serde_json::Value = serde_json::from_slice(&STANDARD.decode(sealed_key).expect("base64")).expect("envelope json");
    assert_eq!(envelope["v"], 1);
    let b64 = |field: &str| STANDARD.decode(envelope[field].as_str().expect(field)).expect(field);
    let epk: [u8; 32] = b64("epk").try_into().expect("epk");
    let secret = x25519_dalek::StaticSecret::from(*recipient.invite_key().secret_key());
    let shared = secret.diffie_hellman(&x25519_dalek::PublicKey::from(epk));
    let mut key = [0u8; 32];
    hkdf::Hkdf::<sha2::Sha256>::new(Some(invite_id.as_bytes()), shared.as_bytes())
        .expand(b"hippius-drive-invite-key-v1", &mut key)
        .expect("hkdf");
    let plain = chacha20poly1305::XChaCha20Poly1305::new((&key).into())
        .decrypt(
            chacha20poly1305::XNonce::from_slice(&b64("nonce")),
            Payload {
                msg: &b64("ciphertext"),
                aad: invite_id.as_bytes(),
            },
        )
        .expect("the recipient opens the sealed key");
    plain.try_into().expect("32-byte drive key")
}

const STAGE_JOINS: &str = "Opened · they join while the app is open";
const STAGE_NEEDS_APPROVAL: &str = "Opened · needs your approval";
const STAGE_CANNOT: &str = "Opened · can't be approved";
const NOTE_KEY_CHANGED: &str = "Key changed: this isn't the account or key this invitation was delivered to or trusted for before.";
const NOTE_WAITING: &str = "Key not confirmed: their app hasn't signed this key.";
const NOTE_SCOPE: &str = "Listed for a different drive or folder than it was sent for. Cancel it and invite them again.";
const KEY_CHANGED_ERROR: &str =
    "This person's key changed since you last looked. Refresh the list, check their address and key with them, and approve again.";

/// The row's `approval`, as `PeopleWithAccessSection` draws it.
fn approval(row: &serde_json::Value) -> (bool, bool, String, Option<String>) {
    let a = &row["approval"];
    assert!(a.is_object(), "every opened row carries what it offers: {row}");
    (
        a["approvable"].as_bool().expect("approvable"),
        a["needsAcknowledgement"].as_bool().expect("needsAcknowledgement"),
        a["stage"].as_str().expect("stage").to_string(),
        a["note"].as_str().map(str::to_string),
    )
}

fn validation(err: AppError) -> String {
    match err {
        AppError::Validation(msg) => msg,
        other => panic!("expected a worded refusal, got {other:?}"),
    }
}

// ── Invite by email from this computer ────────────────────────────────────

/// The whole journey: mint, open, deliver, settle.
///
/// 1. The owner invites by email: the mint is recorded on this computer and
///    nothing is sealed, though the server names the recipient's key.
/// 2. The recipient's app publishes a signed key; the row reads
///    "they join while the app is open".
/// 3. The next delivery pass seals the drive key to that key, after
///    recording the binding and the pin; the recipient opens it to the drive
///    key.
/// 4. With nothing left to deliver, passes slow to the waiting cadence.
#[tokio::test]
async fn an_email_invite_from_this_computer_is_delivered_without_a_click() {
    let app = owner_with_drives(&[LABEL]).await;
    let mut passes = DeliveryPasses::default();

    // 1. Mint: recorded, not pre-sealed.
    let id = app.invite(LABEL, "ada@example.com").await;
    let minted: (String, String, Option<String>) = sqlx::query_as("SELECT owner, folder_hash, path_prefix FROM invite_minted WHERE invite_id = ?")
        .bind(&id)
        .fetch_one(app.pool())
        .await
        .expect("the mint is recorded");
    assert_eq!(minted.0, hex::encode(OWNER.account()), "recorded for this owner, decoded");
    assert_eq!(minted.1, hcfs_client::drive::keys::folder_hash(LABEL));
    assert_eq!(minted.2, None, "a whole-drive invitation");
    assert!(app.seals().is_empty(), "nothing is sealed to the mint's unsigned key");
    assert_eq!(app.mock.lock().unwrap().mints[0]["email"], "ada@example.com");

    // Not opened yet: the pass delivers nothing and keeps watching closely.
    assert_eq!(passes.run_once(&app.state, &app.account, false).await, ACTIVE_INTERVAL);
    assert!(app.seals().is_empty());

    // 2. Opened, signed key published.
    app.opened(&id, &RECIPIENT, &RECIPIENT.signed_key());
    let row = app.listed_row(LABEL, &id).await;
    assert_eq!(row["emailStatus"], "awaiting_seal");
    assert_eq!(row["requesterSs58"], RECIPIENT.ss58());
    assert!(row["requesterKeyFingerprint"].is_string(), "the key's fingerprint is shown");
    assert_eq!(approval(&row), (true, false, STAGE_JOINS.into(), None));
    assert!(
        row.get("requesterPubkey").is_none() && row.get("keySignature").is_none(),
        "keys stay in Rust"
    );

    // 3. Delivered.
    assert_eq!(passes.run_once(&app.state, &app.account, false).await, ACTIVE_INTERVAL);
    let seals = app.seals();
    assert_eq!(seals.len(), 1, "one delivery");
    let put = &seals[0];
    assert_eq!(put.invite_id, id);
    assert_eq!(put.query, None, "an own drive names no owner");
    assert_eq!(put.sealed_for, RECIPIENT.invite_pubkey(), "sealed for the signed key");
    assert_eq!(
        open_as(&RECIPIENT, &put.sealed_key, &id),
        drive_entropy(&OWNER, LABEL),
        "the recipient opens it to the drive key"
    );
    assert_eq!(
        put.bound_pubkey_then.as_deref(),
        Some(RECIPIENT.invite_pubkey().as_str()),
        "bound before the PUT"
    );
    assert_eq!(
        put.pin_then.as_deref(),
        Some(hex::encode(RECIPIENT.account()).as_str()),
        "the signer is pinned before the PUT"
    );

    // 4. Settled: the waiting cadence, and no second delivery.
    assert_eq!(passes.run_once(&app.state, &app.account, false).await, QUIET_INTERVAL);
    assert_eq!(passes.run_once(&app.state, &app.account, false).await, QUIET_INTERVAL);
    assert_eq!(app.seals().len(), 1);
}

// ── Refusals: each a full pass that seals nothing ─────────────────────────

/// Run a pass, then check nothing was sealed, the task waits at the slow
/// cadence, and the row offers what `expected` says.
async fn refused_pass(app: &App, label: &str, id: &str, expected: (bool, bool, &str, Option<&str>)) {
    let before = app.seals().len();
    let mut passes = DeliveryPasses::default();
    assert_eq!(
        passes.run_once(&app.state, &app.account, false).await,
        QUIET_INTERVAL,
        "a row waiting for a person keeps the slow cadence"
    );
    assert_eq!(app.seals().len(), before, "nothing is sealed");
    let row = app.listed_row(label, id).await;
    let (approvable, ack, stage, note) = approval(&row);
    assert_eq!(
        (approvable, ack, stage.as_str(), note.as_deref()),
        expected,
        "what the row offers for {id}"
    );
}

/// Sent from the web console: a signed key, but only Approve delivers it.
#[tokio::test]
async fn an_invite_minted_elsewhere_waits_for_approve() {
    let app = owner_with_drives(&[LABEL]).await;
    app.minted_elsewhere(LABEL, "web1", &RECIPIENT, &RECIPIENT.signed_key());
    refused_pass(&app, LABEL, "web1", (true, false, STAGE_NEEDS_APPROVAL, None)).await;
    // And it stays that way on every later pass.
    refused_pass(&app, LABEL, "web1", (true, false, STAGE_NEEDS_APPROVAL, None)).await;
}

/// An unsigned key on an invitation sent from here.
#[tokio::test]
async fn an_unsigned_key_is_not_delivered() {
    let app = owner_with_drives(&[LABEL]).await;
    let id = app.invite(LABEL, "ada@example.com").await;
    app.opened(
        &id,
        &RECIPIENT,
        &PublishedKey {
            pubkey: RECIPIENT.invite_pubkey(),
            signature: None,
        },
    );
    refused_pass(&app, LABEL, &id, (true, true, STAGE_NEEDS_APPROVAL, Some(NOTE_WAITING))).await;
}

/// A signature that does not verify is no signature.
#[tokio::test]
async fn a_signature_that_does_not_verify_is_not_delivered() {
    let app = owner_with_drives(&[LABEL]).await;
    let id = app.invite(LABEL, "ada@example.com").await;
    // The recipient's signature, over the recipient's key, listed for
    // another key.
    let mut key = RECIPIENT.signed_key();
    key.pubkey = OTHER.invite_pubkey();
    app.opened(&id, &RECIPIENT, &key);
    refused_pass(&app, LABEL, &id, (true, true, STAGE_NEEDS_APPROVAL, Some(NOTE_WAITING))).await;
}

/// The recipient's account is pinned to their own key from a first
/// delivery; a second invitation lists a key signed by someone else for
/// that account.
#[tokio::test]
async fn a_signer_other_than_the_pinned_one_is_not_delivered() {
    let app = owner_with_drives(&[LABEL]).await;
    let first = app.invite(LABEL, "ada@example.com").await;
    app.opened(&first, &RECIPIENT, &RECIPIENT.signed_key());
    DeliveryPasses::default().run_once(&app.state, &app.account, false).await;
    assert_eq!(app.seals().len(), 1, "the first invitation is delivered and pins the signer");

    let second = app.invite(LABEL, "ada@example.com").await;
    app.opened(&second, &RECIPIENT, &key_signed_by(&STRANGER, &STRANGER, &RECIPIENT));
    refused_pass(&app, LABEL, &second, (true, true, STAGE_NEEDS_APPROVAL, Some(NOTE_KEY_CHANGED))).await;
}

/// The invitation shows up under another owner's drive with the same name
/// (the same folder hash), which this account manages.
#[tokio::test]
async fn an_invite_listed_under_another_owner_is_not_delivered() {
    let app = owner_with_drives(&[LABEL]).await;
    let id = app.invite(LABEL, "ada@example.com").await;
    app.opened(&id, &RECIPIENT, &RECIPIENT.signed_key());
    let fh = hcfs_client::drive::keys::folder_hash(LABEL);
    // A real grant to the other owner's drive, so Approve gets as far as
    // the scope check.
    let grant_blob = grant::seal_grant(OWNER.mnemonic, &app.account, &drive_entropy(&OTHER, LABEL)).expect("grant");
    {
        let mut s = app.mock.lock().unwrap();
        s.memberships.push(serde_json::json!({
            "owner_ss58": OTHER.ss58(), "folder_hash": fh, "role": "manager",
            "grant_blob": STANDARD.encode(&grant_blob), "display_label": LABEL, "created_at": "2026-12-01T00:00:00Z",
        }));
        let row = s.rows.iter_mut().find(|r| r.json["invite_id"] == id.as_str()).unwrap();
        row.owner = OTHER.ss58();
    }
    let before = app.seals().len();
    assert_eq!(DeliveryPasses::default().run_once(&app.state, &app.account, false).await, QUIET_INTERVAL);
    assert_eq!(app.seals().len(), before, "nothing is sealed");
    let rows = list_drive_invites_inner(&app.state, LABEL.into(), Some(OTHER.ss58()), Some(fh))
        .await
        .expect("list the other drive");
    let row = serde_json::to_value(rows.iter().find(|r| r.invite_id == id).expect("listed")).unwrap();
    let (approvable, ack, stage, note) = approval(&row);
    assert_eq!(
        (approvable, ack, stage.as_str(), note.as_deref()),
        (false, false, STAGE_CANNOT, Some(NOTE_SCOPE))
    );
    // Approve refuses it too.
    let err = approve_email_invite_inner(
        &app.state,
        LABEL.into(),
        id.clone(),
        Some(OTHER.ss58()),
        Some(hcfs_client::drive::keys::folder_hash(LABEL)),
        row["requesterSs58"].as_str().map(str::to_string),
        row["requesterKeyFingerprint"].as_str().map(str::to_string),
        Some(true),
    )
    .await
    .expect_err("never approved");
    assert!(validation(err).contains("different drive or folder"));
    assert_eq!(app.seals().len(), before);
}

/// The invitation shows up under another of the owner's own drives.
#[tokio::test]
async fn an_invite_listed_under_another_drive_is_not_delivered() {
    let app = owner_with_drives(&[LABEL, "photos"]).await;
    let id = app.invite(LABEL, "ada@example.com").await;
    app.opened(&id, &RECIPIENT, &RECIPIENT.signed_key());
    app.mock
        .lock()
        .unwrap()
        .rows
        .iter_mut()
        .find(|r| r.json["invite_id"] == id.as_str())
        .unwrap()
        .folder_hash = hcfs_client::drive::keys::folder_hash("photos");
    refused_pass(&app, "photos", &id, (false, false, STAGE_CANNOT, Some(NOTE_SCOPE))).await;
}

/// A whole-drive invitation listed as a folder one.
#[tokio::test]
async fn an_invite_listed_for_another_folder_is_not_delivered() {
    let app = owner_with_drives(&[LABEL]).await;
    let id = app.invite(LABEL, "ada@example.com").await;
    app.opened(&id, &RECIPIENT, &RECIPIENT.signed_key());
    app.mock
        .lock()
        .unwrap()
        .rows
        .iter_mut()
        .find(|r| r.json["invite_id"] == id.as_str())
        .unwrap()
        .json["path_prefix"] = "Clients".into();
    let mut passes = DeliveryPasses::default();
    // Folder invitations are delivered when folder roles are on, so the pass
    // looks at this row and must refuse it on scope.
    assert_eq!(passes.run_once(&app.state, &app.account, true).await, QUIET_INTERVAL);
    assert!(app.seals().is_empty(), "nothing is sealed");
    let row = app.listed_row(LABEL, &id).await;
    let (approvable, ack, stage, note) = approval(&row);
    assert_eq!(
        (approvable, ack, stage.as_str(), note.as_deref()),
        (false, false, STAGE_CANNOT, Some(NOTE_SCOPE))
    );
}

/// After the drive was delivered, the server lists the same invitation for
/// the same account with another key, properly signed. Nothing is sealed
/// on its own; "Approve anyway" with the fingerprint now shown seals it.
#[tokio::test]
async fn a_key_changed_after_delivery_needs_approve_anyway() {
    let app = owner_with_drives(&[LABEL]).await;
    let id = app.invite(LABEL, "ada@example.com").await;
    app.opened(&id, &RECIPIENT, &RECIPIENT.signed_key());
    DeliveryPasses::default().run_once(&app.state, &app.account, false).await;
    assert_eq!(app.seals().len(), 1);
    assert_eq!(app.binding(&id).await, Some(RECIPIENT.invite_pubkey()));

    // The row is reset to another key, signed by the recipient's account.
    let changed = key_signed_by(&OTHER, &RECIPIENT, &RECIPIENT);
    app.opened(&id, &RECIPIENT, &changed);
    refused_pass(&app, LABEL, &id, (true, true, STAGE_NEEDS_APPROVAL, Some(NOTE_KEY_CHANGED))).await;
    let shown = app.listed_row(LABEL, &id).await;
    assert!(
        shown["approval"]["acknowledgeDetail"]
            .as_str()
            .is_some_and(|d| d.contains(&RECIPIENT.ss58()) && d.contains(shown["requesterKeyFingerprint"].as_str().unwrap())),
        "Approve anyway names the address and key to check: {shown}"
    );

    // A plain Approve is refused.
    let err = app.approve(LABEL, &id, &shown, false).await.expect_err("needs approve anyway");
    assert!(validation(err).contains("Approve anyway"));
    // Approve anyway with a fingerprint that is not this row's is refused.
    let mut stale = shown.clone();
    stale["requesterKeyFingerprint"] = "0000 0000 0000 0000".into();
    assert_eq!(
        validation(app.approve(LABEL, &id, &stale, true).await.expect_err("wrong key")),
        KEY_CHANGED_ERROR
    );
    assert_eq!(app.seals().len(), 1, "nothing sealed by either refusal");

    // Approve anyway with what is shown seals to the new key and moves the
    // binding.
    assert_eq!(app.approve(LABEL, &id, &shown, true).await.expect("approve anyway"), "sealed");
    let seals = app.seals();
    assert_eq!(seals.len(), 2);
    assert_eq!(seals[1].sealed_for, changed.pubkey);
    assert_eq!(
        seals[1].bound_pubkey_then.as_deref(),
        Some(changed.pubkey.as_str()),
        "rebound before the PUT"
    );
    assert_eq!(open_as(&OTHER, &seals[1].sealed_key, &id), drive_entropy(&OWNER, LABEL));
}

// ── Approve ───────────────────────────────────────────────────────────────

/// An invitation sent elsewhere, approved with the address and fingerprint
/// the row showed.
#[tokio::test]
async fn approve_with_the_shown_fingerprint_seals() {
    let app = owner_with_drives(&[LABEL]).await;
    app.minted_elsewhere(LABEL, "web1", &RECIPIENT, &RECIPIENT.signed_key());
    let shown = app.listed_row(LABEL, "web1").await;
    assert_eq!(app.approve(LABEL, "web1", &shown, false).await.expect("approve"), "sealed");
    let seals = app.seals();
    assert_eq!(seals.len(), 1);
    assert_eq!(seals[0].sealed_for, RECIPIENT.invite_pubkey());
    assert_eq!(open_as(&RECIPIENT, &seals[0].sealed_key, "web1"), drive_entropy(&OWNER, LABEL));
    assert_eq!(
        seals[0].pin_then.as_deref(),
        Some(hex::encode(RECIPIENT.account()).as_str()),
        "the signer is pinned before the PUT"
    );
    // The row now reads delivered, and offers nothing more.
    let row = app.listed_row(LABEL, "web1").await;
    assert_eq!(row["emailStatus"], "sealed");
    assert!(row.get("approval").is_none());
}

/// The key changes between the row being shown and the click.
#[tokio::test]
async fn approve_refuses_a_key_swapped_after_it_was_shown() {
    let app = owner_with_drives(&[LABEL]).await;
    app.minted_elsewhere(LABEL, "web1", &RECIPIENT, &RECIPIENT.signed_key());
    let shown = app.listed_row(LABEL, "web1").await;
    app.opened("web1", &RECIPIENT, &key_signed_by(&OTHER, &RECIPIENT, &RECIPIENT));
    assert_eq!(
        validation(app.approve(LABEL, "web1", &shown, false).await.expect_err("swapped")),
        KEY_CHANGED_ERROR
    );
    assert_eq!(
        validation(app.approve(LABEL, "web1", &shown, true).await.expect_err("swapped, anyway")),
        KEY_CHANGED_ERROR,
        "approve anyway does not get past a key the user never saw"
    );
    assert!(app.seals().is_empty(), "nothing is sealed");
}

/// The server answers the PUT with 404 (the key changed as it landed): the
/// user is asked to refresh, and nothing is re-read and sealed.
#[tokio::test]
async fn approve_asks_for_a_refresh_when_the_put_finds_the_key_changed() {
    let app = owner_with_drives(&[LABEL]).await;
    app.minted_elsewhere(LABEL, "web1", &RECIPIENT, &RECIPIENT.signed_key());
    app.mock.lock().unwrap().stale.insert("web1".into());
    let shown = app.listed_row(LABEL, "web1").await;
    let msg = validation(app.approve(LABEL, "web1", &shown, false).await.expect_err("stale"));
    assert_eq!(msg, KEY_CHANGED_ERROR);
    assert!(msg.contains("Refresh the list"));
    assert_eq!(app.seals().len(), 1, "one PUT, no second attempt at a key nobody saw");
}

// ── Self-publish ──────────────────────────────────────────────────────────

/// The delivery task publishes this account's invite key once per sign-in,
/// signed so another app can check it is this account's.
#[tokio::test]
async fn the_app_publishes_its_own_invite_key_signed() {
    let app = owner_with_drives(&[LABEL]).await;
    let mut passes = DeliveryPasses::default();
    passes.run_once(&app.state, &app.account, false).await;
    passes.run_once(&app.state, &app.account, false).await;
    let publishes = app.mock.lock().unwrap().publishes.clone();
    assert_eq!(publishes.len(), 1, "once per sign-in");
    let body = &publishes[0];
    assert_eq!(body["pubkey"], OWNER.invite_pubkey());

    let key: [u8; 32] = STANDARD.decode(body["pubkey"].as_str().unwrap()).unwrap().try_into().unwrap();
    let signature = STANDARD.decode(body["key_signature"].as_str().expect("signed")).unwrap();
    let signer: subxt::utils::AccountId32 = body["key_signer"].as_str().expect("signer").parse().expect("ss58");
    hcfs_crypto::invite_key_binding::verify_key_binding(&OWNER.account(), &key, &signer.0, &signature)
        .expect("the published key verifies for this account");
    assert_eq!(signer.0, OWNER.account(), "signed by the account itself");
}

// ── Neighbours that must keep working ─────────────────────────────────────

/// Listing members and cancelling an invitation: a cancelled invitation is
/// listed as revoked and never delivered.
#[tokio::test]
async fn members_list_and_a_cancelled_invite_is_never_delivered() {
    let app = owner_with_drives(&[LABEL]).await;
    app.mock.lock().unwrap().members.push(serde_json::json!({
        "member_ss58": RECIPIENT.ss58(), "role": "writer", "created_at": "2026-12-01T00:00:00Z",
        "member_email": "ada@example.com",
    }));
    let members = list_drive_members_inner(&app.state, LABEL.into(), None, None).await.expect("members");
    assert_eq!(members.len(), 1);
    assert_eq!(members[0].member_ss58, RECIPIENT.ss58());
    assert_eq!(members[0].role, "writer");

    let id = app.invite(LABEL, "bob@example.com").await;
    revoke_drive_invite_inner(&app.state, LABEL.into(), id.clone(), None, None)
        .await
        .expect("cancel");
    assert_eq!(app.mock.lock().unwrap().revoked, vec![(id.clone(), None)]);
    let row = app.listed_row(LABEL, &id).await;
    assert_eq!(row["revoked"], true);

    // Opened after it was cancelled: still never delivered.
    app.opened(&id, &RECIPIENT, &RECIPIENT.signed_key());
    app.mock.lock().unwrap().rows[0].json["valid"] = false.into();
    assert_eq!(DeliveryPasses::default().run_once(&app.state, &app.account, false).await, QUIET_INTERVAL);
    assert!(app.seals().is_empty());
}

/// A Manager of someone else's drive, not synced on this computer: the
/// drive is listed as shared with them, its key opens from their grant, and
/// an invitation they email from here is delivered through the owner's
/// drive (`?owner=`) with the OWNER's drive key.
#[tokio::test]
async fn a_manager_delivers_from_a_shared_drive_opened_through_its_grant() {
    let manager = sign_in(&RECIPIENT).await;
    let fh = hcfs_client::drive::keys::folder_hash(LABEL);
    let owner_key = drive_entropy(&OWNER, LABEL);
    let grant_blob = grant::seal_grant(RECIPIENT.mnemonic, &manager.account, &owner_key).expect("grant");
    manager.mock.lock().unwrap().memberships.push(serde_json::json!({
        "owner_ss58": OWNER.ss58(), "folder_hash": fh, "role": "manager",
        "grant_blob": STANDARD.encode(&grant_blob), "display_label": LABEL,
        "created_at": "2026-12-01T00:00:00Z",
    }));

    let shared = list_my_drive_memberships_inner(&manager.state).await.expect("shared with me");
    assert_eq!(shared.len(), 1);
    assert_eq!(shared[0].owner_ss58, OWNER.ss58());
    assert_eq!(shared[0].role, "manager");
    assert!(!shared[0].synced_locally, "not synced on this computer");

    let id = email_drive_invite_inner(
        &manager.state,
        LABEL.into(),
        "eve@example.com".into(),
        Some("writer".into()),
        None,
        Some(OWNER.ss58()),
        Some(fh.clone()),
        None,
    )
    .await
    .expect("a Manager invites")
    .invite_id;
    assert_eq!(
        manager.mock.lock().unwrap().mints[0]["owner_ss58"],
        OWNER.ss58(),
        "the mint names the owner"
    );

    manager.opened(&id, &OTHER, &OTHER.signed_key());
    let rows = list_drive_invites_inner(&manager.state, LABEL.into(), Some(OWNER.ss58()), Some(fh))
        .await
        .expect("list");
    let row = serde_json::to_value(rows.iter().find(|r| r.invite_id == id).unwrap()).unwrap();
    assert_eq!(approval(&row), (true, false, STAGE_JOINS.into(), None));

    DeliveryPasses::default().run_once(&manager.state, &manager.account, false).await;
    let seals = manager.seals();
    assert_eq!(seals.len(), 1, "delivered");
    assert_eq!(seals[0].query.as_deref(), Some(format!("owner={}", OWNER.ss58()).as_str()));
    assert_eq!(seals[0].sealed_for, OTHER.invite_pubkey());
    assert_eq!(
        open_as(&OTHER, &seals[0].sealed_key, &id),
        owner_key,
        "the owner's drive key, opened from the Manager's grant"
    );
}
