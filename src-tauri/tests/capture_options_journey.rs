//! Capture options saved from Settings and from the capture bar, end to end.
//!
//! Drives the real save behind `capture_set_options`
//! (`commands::save_options_patch`: the patch merged into what is stored
//! under one lock, numbered, and announced as `capture_options_changed`)
//! under tauri's mock runtime, over a real SQLite file. A restart is a fresh
//! `AppState` and pool over the same file. The last journey makes a capture's
//! link through the real `deliver::mint_reporting_link` against a stand-in
//! hcfs-server and reads the lifetime it asked for.
//!
//! The bar and Settings each send only what their control changed (the
//! frontend half, `changedOptions` and `useCaptureChoices`, is pinned in
//! vitest: `app/capture-overlay/__tests__/captureOptionsJourney.test.tsx`).

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::routing::{get, post};
use hcfs_shared::shares::ShareTtl;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::test::MockRuntime;
use tauri::{Listener, Manager};
use tauri_project_lib::app_state::AppState;
use tauri_project_lib::auth::account_key::account_key;
use tauri_project_lib::auth::state::AuthCapabilities;
use tauri_project_lib::capture::bar::{self, CaptureOptions, CaptureOptionsPatch};
use tauri_project_lib::capture::commands::{OPTIONS_EVENT, SavedOptions, save_options_patch};
use tauri_project_lib::capture::session::{CaptureKind, CaptureMode};
use tauri_project_lib::utils::schema::ensure_table_schema;

const ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";

/// `$HOME` off the developer's real one; the keychain is never touched.
static TEST_HOME: std::sync::LazyLock<PathBuf> = std::sync::LazyLock::new(|| {
    let dir = tempfile::TempDir::new().expect("home tempdir");
    let path = dir.path().to_path_buf();
    std::mem::forget(dir);
    // SAFETY: test-only. LazyLock runs this once, before any test reads
    // these, and std serializes its own env access.
    unsafe {
        std::env::set_var("HOME", &path);
        std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
    }
    path
});

async fn open_pool(db: &Path) -> sqlx::SqlitePool {
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    let opts = SqliteConnectOptions::new().filename(db).create_if_missing(true);
    let pool = SqlitePoolOptions::new().max_connections(4).connect_with(opts).await.expect("pool");
    ensure_table_schema(&pool).await.expect("schema");
    pool
}

/// The app over `db`, with every `capture_options_changed` it sends
/// collected in the order it was sent.
struct App {
    app: tauri::App<MockRuntime>,
    events: Arc<Mutex<Vec<Value>>>,
}

impl App {
    async fn open(db: &Path) -> Self {
        let _ = &*TEST_HOME;
        let state = AppState::new();
        state.set_pool(open_pool(db).await);
        state.set_active_account(ACCOUNT, AuthCapabilities::default()).unwrap();
        let app = tauri::test::mock_app();
        app.manage(state);
        let events = Arc::new(Mutex::new(Vec::new()));
        let sink = events.clone();
        app.listen_any(OPTIONS_EVENT, move |e| {
            sink.lock().unwrap().push(serde_json::from_str(e.payload()).expect("event json"));
        });
        Self { app, events }
    }

    fn state(&self) -> tauri::State<'_, AppState> {
        self.app.state::<AppState>()
    }

    fn pool(&self) -> sqlx::SqlitePool {
        self.state().pool().unwrap().clone()
    }

    /// A save from a page: `capture_set_options` with `patch` as the page sends it.
    async fn save(&self, patch: Value) -> SavedOptions {
        let patch: CaptureOptionsPatch = serde_json::from_value(patch).expect("patch json");
        save_options_patch(self.app.handle(), self.state().inner(), patch).await.expect("save")
    }

    async fn stored(&self) -> CaptureOptions {
        bar::load_options(&self.pool()).await.unwrap()
    }

    fn events(&self) -> Vec<Value> {
        self.events.lock().unwrap().clone()
    }
}

fn seq(event: &Value) -> u64 {
    event["seq"].as_u64().expect("seq")
}

/// Settings sets the link lifetime and the countdown while the bar is open;
/// the bar, from the copy it opened with, toggles chat preview and then Copy
/// link; a capture starts and the mode changes in between. Every choice is
/// kept, each save is announced with what was stored, and a restart reads
/// the same options back.
#[tokio::test]
async fn settings_choices_survive_the_bars_saves_and_a_restart() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("hippius.db");
    let app = App::open(&db).await;

    // The bar opens on what is stored.
    let bar_copy = app.stored().await;
    assert_eq!(bar_copy.link_expiry, None);
    assert!(bar_copy.chat_preview && bar_copy.copy_link);

    // Settings: "Links expire after" 24 hours, then the countdown.
    let lifetime = app.save(json!({ "linkExpiry": "24h" })).await;
    assert_eq!(lifetime.options.link_expiry, Some(ShareTtl::Hours24));
    let countdown = app.save(json!({ "recordCountdownSecs": 5 })).await;
    assert_eq!(countdown.options.record_countdown_secs, 5);
    assert_eq!(countdown.options.link_expiry, Some(ShareTtl::Hours24));

    // The bar toggles from its stale copy: it sends only what it changed.
    let preview = app.save(json!({ "chatPreview": !bar_copy.chat_preview })).await;
    assert!(!preview.options.chat_preview);
    assert_eq!(preview.options.link_expiry, Some(ShareTtl::Hours24), "the bar keeps Settings' lifetime");
    assert_eq!(preview.options.record_countdown_secs, 5, "the bar keeps Settings' countdown");

    // `capture_start` / `capture_set_mode` remember the kind and mode only.
    let moded = bar::remember_mode(&app.pool(), CaptureKind::Recording, CaptureMode::Screen)
        .await
        .unwrap();
    assert_eq!((moded.last_kind, moded.last_mode), (CaptureKind::Recording, CaptureMode::Screen));
    assert_eq!(
        CaptureOptions {
            last_kind: preview.options.last_kind,
            last_mode: preview.options.last_mode,
            ..moded
        },
        preview.options
    );

    let copy = app.save(json!({ "copyLink": !bar_copy.copy_link })).await;
    let expected = CaptureOptions {
        link_expiry: Some(ShareTtl::Hours24),
        record_countdown_secs: 5,
        chat_preview: false,
        copy_link: false,
        last_kind: CaptureKind::Recording,
        last_mode: CaptureMode::Screen,
        ..bar_copy.clone()
    };
    assert_eq!(copy.options, expected, "every field kept, the mode included");
    assert_eq!(app.stored().await, expected);

    // Each save was announced once, with what it stored, in order.
    let events = app.events();
    assert_eq!(events.len(), 4, "one announcement per page save");
    for (event, reply) in events.iter().zip([&lifetime, &countdown, &preview, &copy]) {
        assert_eq!(seq(event), reply.seq);
        assert_eq!(event["options"], serde_json::to_value(&reply.options).unwrap());
    }
    assert!(events.windows(2).all(|w| seq(&w[0]) < seq(&w[1])));

    // Restart: a fresh app over the same database.
    drop(app);
    let restarted = App::open(&db).await;
    assert_eq!(restarted.stored().await, expected);
    assert_eq!(
        tauri_project_lib::shares::quick_link::chosen_link_ttl(restarted.state().inner()).await,
        ShareTtl::Hours24,
        "a capture link made after the restart lasts what Settings chose"
    );
}

/// Saves from both pages at the same moment keep each other's change, and
/// the announcements go out in the order the saves were stored.
#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn concurrent_saves_from_both_pages_keep_each_others_change() {
    let dir = tempfile::tempdir().unwrap();
    let app = App::open(&dir.path().join("hippius.db")).await;

    let from_settings = [
        json!({ "linkExpiry": "7d" }),
        json!({ "recordCountdownSecs": 5 }),
        json!({ "desktopCopy": true }),
        json!({ "linkInsights": false }),
        json!({ "openLink": false }),
    ];
    let from_bar = [
        json!({ "timerSecs": 5 }),
        json!({ "chatPreview": false }),
        json!({ "copyLink": false }),
        json!({ "showClicks": true }),
        json!({ "systemAudio": true }),
    ];
    let mut saves = Vec::new();
    for patch in from_settings.into_iter().chain(from_bar) {
        // `tauri::App` is not `Send`; its handle is, and holds the same state.
        let handle = app.app.handle().clone();
        saves.push(tokio::spawn(async move {
            let patch: CaptureOptionsPatch = serde_json::from_value(patch).expect("patch json");
            save_options_patch(&handle, handle.state::<AppState>().inner(), patch)
                .await
                .expect("save")
        }));
    }
    let mut replies = Vec::new();
    for save in saves {
        replies.push(save.await.unwrap());
    }

    let stored = app.stored().await;
    assert_eq!(stored.link_expiry, Some(ShareTtl::Days7));
    assert_eq!(stored.record_countdown_secs, 5);
    assert!(stored.desktop_copy && !stored.link_insights && !stored.open_link);
    assert_eq!(stored.timer_secs, 5);
    assert!(!stored.chat_preview && !stored.copy_link && stored.show_clicks && stored.system_audio);

    let events = app.events();
    assert_eq!(events.len(), 10);
    assert!(events.windows(2).all(|w| seq(&w[0]) < seq(&w[1])), "events arrive in seq order");
    let last = events.last().unwrap();
    assert_eq!(
        last["options"],
        serde_json::to_value(&stored).unwrap(),
        "the newest announcement is what is stored"
    );
    // Each reply is its own save's announcement.
    for reply in &replies {
        let event = events.iter().find(|e| seq(e) == reply.seq).expect("reply announced");
        assert_eq!(event["options"], serde_json::to_value(&reply.options).unwrap());
    }
}

/// `capture_start` and `capture_set_mode` write the kind and mode through
/// `remember_mode`, never a whole copy read before the plan wait.
#[test]
fn the_mode_writers_change_only_the_mode() {
    let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/capture/commands.rs")).unwrap();
    for sig in ["pub async fn capture_start(", "pub async fn capture_set_mode("] {
        let from = src.find(sig).expect(sig);
        let body = &src[from..from + src[from..].find("\n}\n").unwrap()];
        assert!(body.contains("bar::remember_mode("), "{sig} remembers the mode only");
    }
    assert!(!src.contains("bar::save_options("), "every options write goes through the lock");
}

/// What the stand-in hcfs-server saw of a capture link's mint.
#[derive(Clone, Default)]
struct ShareServer {
    /// The `ttl` of every `POST /v1/shares` metadata part.
    ttls: Arc<Mutex<Vec<String>>>,
}

async fn create_share(State(s): State<ShareServer>, body: Bytes) -> (axum::http::StatusCode, axum::Json<Value>) {
    let find = |hay: &[u8], needle: &[u8]| hay.windows(needle.len()).position(|w| w == needle);
    let at = find(&body, b"name=\"metadata\"").expect("metadata part");
    let start = at + find(&body[at..], b"\r\n\r\n").expect("headers end") + 4;
    let end = start + find(&body[start..], b"\r\n--").expect("part end");
    let metadata: Value = serde_json::from_slice(&body[start..end]).expect("metadata json");
    s.ttls.lock().unwrap().push(metadata["ttl"].as_str().expect("ttl").to_string());
    (
        axum::http::StatusCode::CREATED,
        axum::Json(json!({ "share_token": "tok_capture", "expires_at": null, "link_envelope": false })),
    )
}

async fn spawn_share_server() -> (String, ShareServer) {
    let server = ShareServer::default();
    let app = Router::new()
        .route("/v1/capabilities", get(|| async { axum::Json(json!({ "shares": true })) }))
        .route("/can_upload", post(|| async { axum::Json(json!({ "result": true, "error": null })) }))
        .route("/v1/shares", post(create_share))
        .with_state(server.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, server)
}

/// Neighbour (#897): a capture's link never expires when nothing is chosen,
/// and lasts what Settings chose once it is, a bar save in between included. The
/// link is made through the real capture-link path.
// Multi-threaded: the share keystore blocks in place, as it does in the app.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_capture_link_lasts_what_settings_chose() {
    use tauri_project_lib::capture::deliver::{LinkSource, mint_reporting_link};

    let (url, server) = spawn_share_server().await;
    let dir = tempfile::tempdir().unwrap();
    let app = App::open(&dir.path().join("hippius.db")).await;
    let pool = app.pool();
    sqlx::query("INSERT INTO hcfs_config (owner, server_url) VALUES (?, ?)")
        .bind(account_key(ACCOUNT))
        .bind(&url)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO objectstore_auth_scoped (owner, temp_auth_key) VALUES (?, 'hcfs-bearer')")
        .bind(ACCOUNT)
        .execute(&pool)
        .await
        .unwrap();
    // An unlocked session, as in the app: the account's share keys are
    // sealed under its recovery phrase, so a locked session cannot mint.
    app.state().auth.lock().unwrap().mnemonic = Some(zeroize::Zeroizing::new(
        "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about".to_string(),
    ));
    let shot = dir.path().join("Screenshot 2026-12-15.png");
    std::fs::write(&shot, b"not really a png").unwrap();
    let mint = || async {
        mint_reporting_link(app.state().inner(), ACCOUNT, &LinkSource::External(shot.clone()), None, None)
            .await
            .expect("capture link")
    };

    let link = mint().await;
    assert_eq!(link.share_token, "tok_capture");
    assert_eq!(*server.ttls.lock().unwrap(), vec!["never"], "no choice: the default never expires");

    app.save(json!({ "linkExpiry": "7d" })).await;
    app.save(json!({ "chatPreview": false })).await;
    mint().await;
    app.save(json!({ "linkExpiry": "30d" })).await;
    app.save(json!({ "timerSecs": 5 })).await;
    mint().await;
    assert_eq!(
        *server.ttls.lock().unwrap(),
        vec!["never", "7d", "30d"],
        "each link lasts what Settings chose"
    );
}
