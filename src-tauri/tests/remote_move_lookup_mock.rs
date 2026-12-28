//! Moving a file in a drive browsed from the server finds it on Hippius by
//! id, against a stand-in for `/search_files` and `/get_state`:
//! - each file is one `/search_files` lookup in the usual case, and a file
//!   uploaded from a Mac with an accented name (its id hashed over the NFD
//!   path) is found by its own id, never by reading the drive's state;
//! - when the lookup fails, the drive's state is read instead, matching
//!   every form an id can take;
//! - a file that is not there is reported missing, not an error.

use axum::Router;
use axum::extract::{Path as AxPath, Query, State};
use axum::http::StatusCode;
use axum::routing::get;
use hcfs_client::client::{HcfsClient, HcfsClientConfig};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri_project_lib::sync::remote_move::locate_files;
use unicode_normalization::UnicodeNormalization;

const OWNER: &str = "5Owner";
const HASH: &str = "0123456789abcdef";
type Answer = (StatusCode, axum::Json<serde_json::Value>);
/// One file on the drive: (stored path, id, revision byte).
type DriveFile = (String, [u8; 32], u8);

#[derive(Clone, Default)]
struct Mock {
    files: Arc<Mutex<Vec<DriveFile>>>,
    search_calls: Arc<Mutex<u32>>,
    state_calls: Arc<Mutex<u32>>,
    search_fails: Arc<Mutex<bool>>,
}

fn ok(value: serde_json::Value) -> Answer {
    (StatusCode::OK, axum::Json(serde_json::json!({ "Success": value })))
}

fn row(path: &str, hash: &[u8; 32], revision: u8) -> serde_json::Value {
    serde_json::json!({ "path_hash": hash, "salted_hash": ([0u8; 32]), "size_bytes": 3, "revision_seq": 1,
        "revision_id": ([revision; 32]), "encrypted_path": [], "relative_path": path })
}

async fn search_route(State(m): State<Mock>, AxPath(ss58): AxPath<String>, Query(q): Query<HashMap<String, String>>) -> Answer {
    assert_eq!(ss58, OWNER);
    *m.search_calls.lock().unwrap() += 1;
    if *m.search_fails.lock().unwrap() {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            axum::Json(serde_json::json!({ "Error": { "error": "internal", "message": "x" } })),
        );
    }
    let wanted = q.get("file_id").cloned().unwrap_or_default();
    let hits: Vec<serde_json::Value> = m
        .files
        .lock()
        .unwrap()
        .iter()
        .filter(|(_, hash, _)| hex::encode(hash) == wanted)
        .map(|(path, hash, revision)| {
            let mut hit = row(path, hash, *revision);
            hit["folder_hash"] = HASH.into();
            hit["folder_label"] = "docs".into();
            hit
        })
        .collect();
    let count = hits.len();
    ok(serde_json::json!({ "ss58_address": ss58, "files": hits, "total_count": count, "has_more": false, "offset": 0, "limit": 25 }))
}

async fn state_route(State(m): State<Mock>, AxPath((ss58, hash)): AxPath<(String, String)>) -> Answer {
    assert_eq!((ss58.as_str(), hash.as_str()), (OWNER, HASH));
    *m.state_calls.lock().unwrap() += 1;
    let rows: Vec<serde_json::Value> = m.files.lock().unwrap().iter().map(|(p, h, r)| row(p, h, *r)).collect();
    ok(serde_json::json!({ "ss58_address": OWNER, "folder_hash": HASH, "files": rows, "has_more": false, "offset": 0, "limit": 500 }))
}

async fn start(mock: Mock) -> HcfsClient {
    let app = Router::new()
        .route("/search_files/{ss58}", get(search_route))
        .route("/get_state/{ss58}/{hash}", get(state_route))
        .with_state(mock);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    HcfsClient::new(HcfsClientConfig {
        base_url: format!("http://{addr}"),
        bearer_token: "token".into(),
        accept_invalid_certs: true,
        billing_bypass_token: None,
        edge_ci_secret: None,
        ss58_address: OWNER.into(),
        folder_hash: HASH.into(),
        shared_drive_member: false,
        read_timeout_ms: None,
    })
    .unwrap()
}

/// `Work/plain.txt` uploaded with the plain id, and `Work/Café.txt` from a
/// Mac, its id hashed over the NFD path.
fn drive() -> (Mock, [u8; 32], [u8; 32]) {
    let plain = hcfs_crypto::compute_path_hash("Work/plain.txt");
    let nfd: String = "Work/Caf\u{e9}.txt".nfd().collect();
    let accented = hcfs_crypto::compute_path_hash(&nfd);
    let mock = Mock::default();
    *mock.files.lock().unwrap() = vec![("Work/plain.txt".into(), plain, 1), ("Work/Caf\u{e9}.txt".into(), accented, 2)];
    (mock, plain, accented)
}

#[tokio::test]
async fn each_file_is_found_by_its_own_id_without_reading_the_drive() {
    let (mock, plain, accented) = drive();
    let client = start(mock.clone()).await;
    let wires = vec!["Work/plain.txt".to_string(), "Work/Caf\u{e9}.txt".to_string()];

    let found = locate_files(&client, OWNER, HASH, &wires).await.unwrap();

    let first = found[0].expect("the plain file is found");
    assert_eq!(first.path_hash, plain);
    assert_eq!(first.revision_id.as_bytes(), &[1u8; 32]);
    let second = found[1].expect("the Mac upload is found by its NFD id");
    assert_eq!(second.path_hash, accented);
    assert_eq!(second.revision_id.as_bytes(), &[2u8; 32]);
    assert_eq!(*mock.state_calls.lock().unwrap(), 0, "the drive's state is never read");
}

#[tokio::test]
async fn a_failed_lookup_reads_the_state_and_matches_every_form() {
    let (mock, _, accented) = drive();
    *mock.search_fails.lock().unwrap() = true;
    let client = start(mock.clone()).await;
    let wires = vec!["Work/Caf\u{e9}.txt".to_string()];

    let found = locate_files(&client, OWNER, HASH, &wires).await.unwrap();

    assert_eq!(found[0].map(|f| f.path_hash), Some(accented));
    assert_eq!(*mock.state_calls.lock().unwrap(), 1);
}

#[tokio::test]
async fn a_file_that_is_not_there_is_missing_not_an_error() {
    let (mock, _, _) = drive();
    let client = start(mock.clone()).await;
    let wires = vec!["Work/gone.txt".to_string()];

    let found = locate_files(&client, OWNER, HASH, &wires).await.unwrap();

    assert_eq!(found, vec![None]);
}
