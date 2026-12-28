//! Picked links on every add and upload path, end to end (F-24).
//!
//! Drives the REAL IPC commands — `add_file`, `add_files`, `add_folder` into
//! a drive synced here, and `upload_files_to_remote_folder` /
//! `upload_folder_to_remote_folder` into a drive that is not — under tauri's
//! mock runtime, with real files and symlinks under a temp dir, a real drive
//! root on disk, a real SQLite file, and a stand-in hcfs-server that answers
//! the storage pre-flight (`POST /can_upload`) and the single-shot upload
//! (`POST /upload`). The stand-in records every request, so each journey
//! asserts what the person sees (the result or the refusal, in Rust's own
//! words), what landed in the drive, what reached the server, and the size
//! the pre-flight was asked about, which must never include a link's target.
//!
//! Unix only: the fixtures are real symlinks. A Windows junction is the
//! manual step in the PR (`a_picked_junction_is_refused` unit-tests it).
#![cfg(unix)]

use axum::Router;
use axum::body::Bytes;
use axum::extract::State;
use axum::http::Uri;
use axum::routing::post;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::Manager;
use tauri::test::MockRuntime;
use tauri_project_lib::app_state::AppState;
use tauri_project_lib::auth::account_key::account_key;
use tauri_project_lib::auth::state::AuthCapabilities;
use tauri_project_lib::error::AppError;
use tauri_project_lib::sync::drive_move::local::{FileStamp, LocalFile, place_after_commit};
use tauri_project_lib::sync::files::{add_file, add_files, add_folder};
use tauri_project_lib::sync::remote_upload::{upload_files_to_remote_folder, upload_folder_to_remote_folder};
use tauri_project_lib::utils::schema::ensure_table_schema;

const ACCOUNT: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
/// Published BIP-39 vector — never a real wallet.
const MASTER: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
const DRIVE_PW: &str = "drive-pw";
/// The drive synced here, and the one only browsed.
const SYNCED: &str = "Mine";
const REMOTE: &str = "Remote";

/// Sizes no real picked file has, so a pre-flight that saw a link's target
/// is told apart from one that saw the real files.
const FOLDER_TARGET_BYTES: usize = 7_777;
const FILE_TARGET_BYTES: usize = 5_555;

/// `$HOME` for the master seal; the keychain is never touched.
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
    let seal = path.join(".hippius/drives").join(account_key(ACCOUNT)).join("master_enc_mnemonic.json");
    hcfs_client::auth::save_encrypted_mnemonic(&seal, MASTER, DRIVE_PW).expect("write master seal");
    path
});

/// What the stand-in hcfs-server saw.
#[derive(Clone, Default)]
struct Server {
    /// `size_bytes` of every `/can_upload`, in order.
    preflights: Arc<Mutex<Vec<u64>>>,
    /// `path_hash` of every manifest posted to `/upload`.
    uploads: Arc<Mutex<Vec<[u8; 32]>>>,
    /// Any other route asked for.
    other: Arc<Mutex<Vec<String>>>,
}

impl Server {
    fn preflights(&self) -> Vec<u64> {
        self.preflights.lock().unwrap().clone()
    }
    fn uploads(&self) -> Vec<[u8; 32]> {
        self.uploads.lock().unwrap().clone()
    }
}

async fn can_upload(State(s): State<Server>, axum::Json(req): axum::Json<Value>) -> axum::Json<Value> {
    s.preflights.lock().unwrap().push(req["size_bytes"].as_u64().expect("size_bytes"));
    axum::Json(json!({ "result": true, "error": null }))
}

/// `POST /upload`: a multipart form whose `manifest` part is the JSON
/// manifest. Only its `path_hash` is kept; that names where the file lands.
async fn upload(State(s): State<Server>, body: Bytes) -> axum::Json<Value> {
    let at = find(&body, b"name=\"manifest\"").expect("manifest part");
    let start = at + find(&body[at..], b"\r\n\r\n").expect("part headers end") + 4;
    let end = start + find(&body[start..], b"\r\n--").expect("part end");
    let manifest: Value = serde_json::from_slice(&body[start..end]).expect("manifest json");
    let hash: [u8; 32] = serde_json::from_value(manifest["path_hash"].clone()).expect("path_hash");
    s.uploads.lock().unwrap().push(hash);
    axum::Json(json!({ "Success": {
        "upload_id": "u", "timestamp": 1, "revision_id": vec![9u8; 32], "created_at": 1, "updated_at": 1
    }}))
}

async fn other(State(s): State<Server>, uri: Uri) -> axum::http::StatusCode {
    s.other.lock().unwrap().push(uri.path().to_string());
    axum::http::StatusCode::NOT_FOUND
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

async fn spawn_server() -> (String, Server) {
    let server = Server::default();
    let app = Router::new()
        .route("/can_upload", post(can_upload))
        .route("/upload", post(upload))
        .fallback(other)
        .with_state(server.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let url = format!("http://{}", listener.local_addr().expect("addr"));
    tokio::spawn(async move { axum::serve(listener, app).await.expect("serve") });
    (url, server)
}

/// The files on disk: what the person may pick, and what lies elsewhere.
struct Disk {
    tmp: tempfile::TempDir,
    /// The synced drive's root, registered in `sync_paths`.
    drive: PathBuf,
    /// A folder link to `outside/` and a file link to `outside.txt`.
    folder_link: PathBuf,
    file_link: PathBuf,
    /// Real picked files: `a.txt` (3 bytes), `b.txt` (4 bytes).
    a: PathBuf,
    b: PathBuf,
    /// A real folder holding `day1/a.jpg` (3 bytes) and two links inside it.
    trip: PathBuf,
    outside: PathBuf,
}

fn disk() -> Disk {
    let tmp = tempfile::TempDir::new().expect("tmp");
    let root = tmp.path().to_path_buf();
    let drive = root.join("drive");
    let picked = root.join("picked");
    let outside = root.join("outside");
    for dir in [&drive, &picked, &outside.join("nested")] {
        std::fs::create_dir_all(dir).unwrap();
    }
    std::fs::write(outside.join("big.bin"), vec![1u8; FOLDER_TARGET_BYTES]).unwrap();
    std::fs::write(outside.join("nested/deep.txt"), b"deep").unwrap();
    let outside_file = root.join("outside.txt");
    std::fs::write(&outside_file, vec![2u8; FILE_TARGET_BYTES]).unwrap();

    let folder_link = picked.join("Photos");
    std::os::unix::fs::symlink(&outside, &folder_link).unwrap();
    let file_link = picked.join("notes-link.txt");
    std::os::unix::fs::symlink(&outside_file, &file_link).unwrap();
    let a = picked.join("a.txt");
    std::fs::write(&a, b"aaa").unwrap();
    let b = picked.join("b.txt");
    std::fs::write(&b, b"bbbb").unwrap();

    let trip = picked.join("Trip");
    std::fs::create_dir_all(trip.join("day1")).unwrap();
    std::fs::write(trip.join("day1/a.jpg"), b"jpg").unwrap();
    std::os::unix::fs::symlink(&outside, trip.join("linked-dir")).unwrap();
    std::os::unix::fs::symlink(&outside_file, trip.join("day1/linked.txt")).unwrap();

    Disk {
        tmp,
        drive,
        folder_link,
        file_link,
        a,
        b,
        trip,
        outside,
    }
}

/// A signed-in app: the production schema in a real SQLite file, the
/// account's server, bearer and sealed drive password, one drive synced at
/// `disk.drive` and one known only by its label.
async fn signed_in(disk: &Disk, server_url: &str) -> tauri::App<MockRuntime> {
    let _ = &*TEST_HOME;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    use std::str::FromStr;
    let db = disk.tmp.path().join("hippius.db");
    let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db.display()))
        .unwrap()
        .create_if_missing(true);
    let pool = SqlitePoolOptions::new().max_connections(4).connect_with(opts).await.expect("pool");
    ensure_table_schema(&pool).await.expect("schema");

    let key = tauri_project_lib::crypto::store::drive_password_key(MASTER, ACCOUNT).expect("key");
    let sealed_pw = tauri_project_lib::crypto::store::encrypt(&key, DRIVE_PW).expect("seal pw");
    sqlx::query("INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, ?, ?, 1)")
        .bind(account_key(ACCOUNT))
        .bind(server_url)
        .bind(&sealed_pw)
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query("INSERT INTO objectstore_auth_scoped (owner, temp_auth_key, updated_at) VALUES (?, 'hcfs-bearer', CURRENT_TIMESTAMP)")
        .bind(ACCOUNT)
        .execute(&pool)
        .await
        .unwrap();
    for (path, label) in [(drive_path(disk), SYNCED), ("/nonexistent-remote-only".to_string(), REMOTE)] {
        sqlx::query("INSERT INTO sync_paths (owner, path, type, label, timestamp) VALUES (?, ?, 'private', ?, 0)")
            .bind(account_key(ACCOUNT))
            .bind(path)
            .bind(label)
            .execute(&pool)
            .await
            .unwrap();
    }

    let state = AppState::new();
    state.set_pool(pool);
    state.set_active_account(ACCOUNT, AuthCapabilities::default()).unwrap();
    state.auth.lock().unwrap().mnemonic = Some(zeroize::Zeroizing::new(MASTER.to_string()));
    let app = tauri::test::mock_app();
    app.manage(state);
    app
}

fn drive_path(disk: &Disk) -> String {
    disk.drive.display().to_string()
}

fn s(p: &Path) -> String {
    p.display().to_string()
}

/// The three ways a picked folder link can be spelled.
fn spellings(link: &Path) -> [String; 3] {
    [s(link), format!("{}/", link.display()), format!("{}/.", link.display())]
}

fn folder_refusal(name: &str) -> String {
    format!("\"{name}\" is a shortcut to another folder, so it wasn't added. Add the folder it points to instead.")
}

fn file_refusal(name: &str) -> String {
    format!("\"{name}\" is a shortcut to another file, so it wasn't added. Add the file it points to instead.")
}

/// The refusal as the frontend receives it: `{ kind, message }`.
fn assert_refused(err: &AppError, message: &str, case: &str) {
    let wire = serde_json::to_value(err).expect("AppError serializes");
    assert_eq!(wire["kind"], "Validation", "{case}: {err:?}");
    assert_eq!(wire["message"], message, "{case}");
}

/// Every path under `root`, relative, links included, sorted.
fn tree(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).unwrap() {
            let path = entry.unwrap().path();
            out.push(path.strip_prefix(root).unwrap().display().to_string());
            if path.symlink_metadata().unwrap().is_dir() {
                stack.push(path);
            }
        }
    }
    out.sort();
    out
}

fn hash(rel: &str) -> [u8; 32] {
    hcfs_crypto::compute_path_hash(rel)
}

async fn remote_files(app: &tauri::App<MockRuntime>, paths: Vec<String>) -> Result<Vec<(String, String)>, AppError> {
    upload_files_to_remote_folder(
        app.state::<AppState>(),
        app.handle().clone(),
        ACCOUNT.into(),
        REMOTE.into(),
        None,
        paths,
        None,
        None,
        None,
    )
    .await
    .map(|failures| {
        failures
            .into_iter()
            .map(|f| {
                let wire = serde_json::to_value(&f).unwrap();
                (wire["name"].as_str().unwrap().to_string(), wire["error"].as_str().unwrap().to_string())
            })
            .collect()
    })
}

async fn remote_folder(app: &tauri::App<MockRuntime>, folder: String) -> Result<usize, AppError> {
    upload_folder_to_remote_folder(
        app.state::<AppState>(),
        app.handle().clone(),
        ACCOUNT.into(),
        REMOTE.into(),
        None,
        folder,
        None,
        None,
        None,
    )
    .await
    .map(|failures| failures.len())
}

/// A picked folder link (in all three spellings) and a picked file link are
/// refused by `add_file`, `add_folder` and `add_files` with the shortcut
/// wording. Nothing lands in the drive, and the pre-flight is either never
/// asked or asked about zero bytes, never the target's size.
#[tokio::test]
async fn a_picked_link_is_refused_on_every_local_add_path() {
    let (url, server) = spawn_server().await;
    let disk = disk();
    let app = signed_in(&disk, &url).await;
    let drive = drive_path(&disk);

    let mut cases: Vec<(String, String)> = spellings(&disk.folder_link).into_iter().map(|p| (p, folder_refusal("Photos"))).collect();
    cases.push((s(&disk.file_link), file_refusal("notes-link.txt")));

    for (picked, refusal) in &cases {
        let asked = server.preflights().len();
        let err = add_file(app.state::<AppState>(), app.handle().clone(), drive.clone(), picked.clone(), None)
            .await
            .expect_err("add_file refuses a link");
        assert_refused(&err, refusal, &format!("add_file {picked}"));

        let Err(err) = add_folder(app.handle().clone(), app.state::<AppState>(), drive.clone(), picked.clone(), None, None).await else {
            panic!("add_folder refuses a link: {picked}");
        };
        assert_refused(&err, refusal, &format!("add_folder {picked}"));

        assert_eq!(
            server.preflights().len(),
            asked,
            "{picked}: a refused single add never reaches the pre-flight"
        );

        for for_folder in [false, true] {
            let result = add_files(
                app.handle().clone(),
                app.state::<AppState>(),
                drive.clone(),
                vec![picked.clone()],
                None,
                for_folder,
                None,
                None,
            )
            .await
            .expect("a batch reports per-item failures");
            assert!(result.added.is_empty(), "{picked}: nothing added");
            assert_eq!(result.failed.len(), 1, "{picked}");
            assert_eq!(result.failed[0].error, *refusal, "{picked}: the toast reads Rust's sentence");
        }
    }

    assert!(tree(&disk.drive).is_empty(), "nothing lands in the drive: {:?}", tree(&disk.drive));
    assert!(
        server.preflights().iter().all(|&size| size == 0),
        "the pre-flight never sees a link's target: {:?}",
        server.preflights()
    );
    assert!(server.uploads().is_empty());
}

/// The same links picked for a drive that is not synced here: a folder link
/// is refused before anything is listed or sized; a file link (or a folder
/// link picked as a file) is that item's failure. Nothing reaches `/upload`.
#[tokio::test]
async fn a_picked_link_is_refused_for_a_drive_not_synced_here() {
    let (url, server) = spawn_server().await;
    let disk = disk();
    let app = signed_in(&disk, &url).await;

    for picked in spellings(&disk.folder_link) {
        let err = remote_folder(&app, picked.clone()).await.expect_err("a folder link is refused");
        assert_refused(&err, &folder_refusal("Photos"), &format!("folder upload {picked}"));
    }
    assert!(server.preflights().is_empty(), "a refused folder upload never reaches the pre-flight");

    let failures = remote_files(&app, vec![s(&disk.file_link)]).await.expect("per-file failures");
    assert_eq!(failures, vec![("notes-link.txt".to_string(), file_refusal("notes-link.txt"))]);
    let failures = remote_files(&app, vec![s(&disk.folder_link)]).await.expect("per-file failures");
    assert_eq!(failures, vec![("Photos".to_string(), folder_refusal("Photos"))]);

    assert!(server.uploads().is_empty(), "nothing reaches the server");
    assert!(
        server.preflights().iter().all(|&size| size == 0),
        "the pre-flight never sees a link's target: {:?}",
        server.preflights()
    );
}

/// A pick mixing real files and links: the real files are added (or
/// uploaded) and the links are each reported, on both kinds of drive. The
/// pre-flight is asked about the real files' bytes alone.
#[tokio::test]
async fn a_mixed_batch_adds_the_real_files_and_reports_the_links() {
    let (url, server) = spawn_server().await;
    let disk = disk();
    let app = signed_in(&disk, &url).await;

    let picked = vec![s(&disk.a), s(&disk.file_link), s(&disk.folder_link), s(&disk.b)];
    let result = add_files(
        app.handle().clone(),
        app.state::<AppState>(),
        drive_path(&disk),
        picked.clone(),
        None,
        false,
        None,
        None,
    )
    .await
    .expect("batch");
    assert_eq!(result.added, vec!["a.txt", "b.txt"]);
    let failed: Vec<(&str, &str)> = result.failed.iter().map(|f| (f.name.as_str(), f.error.as_str())).collect();
    let (file_msg, folder_msg) = (file_refusal("notes-link.txt"), folder_refusal("Photos"));
    assert_eq!(failed, vec![("notes-link.txt", file_msg.as_str()), ("Photos", folder_msg.as_str())]);
    assert_eq!(tree(&disk.drive), vec!["a.txt", "b.txt"]);
    assert_eq!(std::fs::read(disk.drive.join("b.txt")).unwrap(), b"bbbb");
    assert_eq!(server.preflights(), vec![7], "the gate prices the real files only");

    let failures = remote_files(&app, picked).await.expect("remote batch");
    assert_eq!(
        failures,
        vec![
            ("notes-link.txt".to_string(), file_refusal("notes-link.txt")),
            ("Photos".to_string(), folder_refusal("Photos")),
        ]
    );
    assert_eq!(
        server.uploads(),
        vec![hash("a.txt"), hash("b.txt")],
        "only the real files reach the server"
    );
    assert_eq!(server.preflights(), vec![7, 7]);
    assert!(server.other.lock().unwrap().is_empty(), "{:?}", server.other.lock().unwrap());
}

/// An ordinary folder holding links inside it: every real file goes, no
/// link is followed, and the pre-flight is asked about the real bytes only.
#[tokio::test]
async fn an_ordinary_folder_with_inner_links_uploads_everything_else() {
    let (url, server) = spawn_server().await;
    let disk = disk();
    let app = signed_in(&disk, &url).await;
    let drive = drive_path(&disk);

    let added = add_folder(app.handle().clone(), app.state::<AppState>(), drive.clone(), s(&disk.trip), None, None)
        .await
        .expect("a real folder is added");
    let added = serde_json::to_value(&added).unwrap();
    assert_eq!(added["name"], "Trip");
    assert_eq!(tree(&disk.drive), vec!["Trip", "Trip/day1", "Trip/day1/a.jpg"]);

    let batch = add_files(
        app.handle().clone(),
        app.state::<AppState>(),
        drive,
        vec![s(&disk.trip)],
        Some("Batch".into()),
        true,
        None,
        None,
    )
    .await
    .expect("batch folder");
    assert_eq!(batch.added, vec!["Trip"]);
    assert!(batch.failed.is_empty());
    assert_eq!(tree(&disk.drive.join("Batch")), vec!["Trip", "Trip/day1", "Trip/day1/a.jpg"]);
    assert_eq!(server.preflights(), vec![3, 3]);

    assert_eq!(remote_folder(&app, s(&disk.trip)).await.expect("remote folder"), 0, "no failures");
    assert_eq!(server.uploads(), vec![hash("Trip/day1/a.jpg")], "no link is followed");
    assert_eq!(server.preflights(), vec![3, 3, 3]);
    assert_eq!(
        tree(&disk.outside),
        vec!["big.bin", "nested", "nested/deep.txt"],
        "the link targets are untouched"
    );
}

/// Neighbour: plain picks still go through, end to end — a single file and
/// a folder added to the synced drive, files and a folder uploaded to the
/// drive not synced here.
#[tokio::test]
async fn plain_adds_and_uploads_still_work() {
    let (url, server) = spawn_server().await;
    let disk = disk();
    let app = signed_in(&disk, &url).await;
    let drive = drive_path(&disk);

    let name = add_file(app.state::<AppState>(), app.handle().clone(), drive.clone(), s(&disk.a), None)
        .await
        .expect("a plain file is added");
    assert_eq!(name, "a.txt");
    assert_eq!(std::fs::read(disk.drive.join("a.txt")).unwrap(), b"aaa");
    assert_eq!(server.preflights(), vec![3]);

    let day1 = disk.trip.join("day1");
    std::fs::remove_file(day1.join("linked.txt")).unwrap();
    add_folder(app.handle().clone(), app.state::<AppState>(), drive, s(&day1), None, None)
        .await
        .expect("a plain folder is added");
    assert_eq!(tree(&disk.drive), vec!["a.txt", "day1", "day1/a.jpg"]);

    let failures = remote_files(&app, vec![s(&disk.a), s(&disk.b)]).await.expect("remote files");
    assert!(failures.is_empty(), "{failures:?}");
    assert_eq!(remote_folder(&app, s(&day1)).await.expect("remote folder"), 0);
    assert_eq!(server.uploads(), vec![hash("a.txt"), hash("b.txt"), hash("day1/a.jpg")]);
    assert_eq!(server.preflights(), vec![3, 3, 7, 3]);
}

/// Neighbour (#903): a move between drives synced here still never places,
/// reads or removes anything through a linked folder inside either drive.
#[test]
fn drive_moves_still_refuse_a_linked_folder_inside_a_drive() {
    let disk = disk();
    let src = disk.drive.clone();
    let dst = disk.tmp.path().join("dest-drive");
    std::fs::create_dir_all(&dst).unwrap();
    std::os::unix::fs::symlink(&disk.outside, dst.join("Albums")).unwrap();
    std::os::unix::fs::symlink(&disk.outside, src.join("Linked")).unwrap();
    std::fs::write(src.join("b.txt"), b"b").unwrap();
    let in_drive = FileStamp::of(&src.join("b.txt")).unwrap();
    let outside = FileStamp::of(&disk.outside.join("big.bin")).unwrap();

    let files = [
        LocalFile {
            source: Some(("b.txt".into(), in_drive)),
            downloaded: None,
            dest_rel: "Albums/b.txt".into(),
        },
        LocalFile {
            source: Some(("Linked/big.bin".into(), outside)),
            downloaded: None,
            dest_rel: "big.bin".into(),
        },
    ];
    let report = place_after_commit(Some(&src), Some(&dst), &files, &[]);

    assert_eq!((report.placed, report.removed), (0, 0));
    assert!(report.refused > 0);
    assert!(src.join("b.txt").exists(), "the source is kept");
    assert!(!disk.outside.join("b.txt").exists(), "nothing written through the link");
    assert_eq!(std::fs::read(disk.outside.join("big.bin")).unwrap().len(), FOLDER_TARGET_BYTES);
    assert!(!dst.join("big.bin").exists());
}
