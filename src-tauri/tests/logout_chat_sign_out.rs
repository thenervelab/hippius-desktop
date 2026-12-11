//! Signing out of Hippius signs out of chat too (F-49): `logout_full` removes
//! the account's Matrix session from the keyring and revokes its tokens on the
//! homeserver, through `auth::logout::{remove_chat_session, revoke_chat_session}`.
//!
//! The keyring is the in-memory store (`HIPPIUS_DISABLE_CHAT_KEYCHAIN=1`); the
//! homeserver is a local axum mock.

use axum::Router;
use axum::extract::{Form, State};
use axum::routing::{get, post};
use serde_json::json;
use std::collections::HashMap;
use std::sync::{Arc, Mutex, Once};
use std::time::{Duration, Instant};
use tokio::net::TcpListener;

use tauri_project_lib::auth::logout::{remove_chat_session, revoke_chat_session};
use tauri_project_lib::chat::session::{ChatSession, ChatStoreLayout, load_session, save_session};

static MEMORY_KEYRING: Once = Once::new();

/// Swap the OS keyring for the in-memory store, once, before any test reads it.
fn memory_keyring() {
    MEMORY_KEYRING.call_once(|| {
        // SAFETY: set once, before any test in this binary touches the store.
        unsafe { std::env::set_var("HIPPIUS_DISABLE_CHAT_KEYCHAIN", "1") };
    });
}

fn session(base_url: &str, user: &str) -> ChatSession {
    ChatSession {
        base_url: base_url.into(),
        issuer: format!("{base_url}/"),
        client_id: "client-1".into(),
        user_id: format!("@{user}:hippius.com"),
        device_id: "DEVICE".into(),
        access_token: format!("access-{user}"),
        refresh_token: Some(format!("refresh-{user}")),
        expires_at: None,
        store_layout: ChatStoreLayout::UserDevice,
    }
}

/// Sign-out removes this account's chat session from the keyring and only
/// this account's: another account signed in on the machine keeps its own.
#[tokio::test]
async fn logout_removes_only_this_accounts_chat_session() {
    memory_keyring();
    let alice = "5ChatLogoutAlice";
    let bob = "5ChatLogoutBob";
    save_session(alice, &session("https://chat.example", "alice")).expect("save alice");
    save_session(bob, &session("https://chat.example", "bob")).expect("save bob");

    let removed = remove_chat_session(alice).await.expect("alice had a session to revoke");
    assert_eq!(removed.user_id, "@alice:hippius.com");
    assert!(
        load_session(alice).expect("load").is_none(),
        "no chat session left for the signed-out account"
    );
    assert_eq!(load_session(bob).expect("load").expect("bob's session").user_id, "@bob:hippius.com");

    assert!(
        remove_chat_session(alice).await.is_none(),
        "a second sign-out finds nothing and does not fail"
    );
}

#[derive(Default)]
struct Revoked(Mutex<Vec<(String, String)>>);

/// The removed session's refresh and access tokens are both revoked at the
/// endpoint the homeserver advertises.
#[tokio::test]
async fn logout_revokes_both_tokens_on_the_homeserver() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    let revoked = Arc::new(Revoked::default());
    let metadata = json!({
        "issuer": format!("{base}/"),
        "authorization_endpoint": format!("{base}/authorize"),
        "token_endpoint": format!("{base}/token"),
        "revocation_endpoint": format!("{base}/revoke"),
    });
    let app = Router::new()
        .route("/_matrix/client/v1/auth_metadata", get(move || async move { axum::Json(metadata) }))
        .route(
            "/revoke",
            post(|State(r): State<Arc<Revoked>>, Form(form): Form<HashMap<String, String>>| async move {
                r.0.lock().unwrap().push((form["token_type_hint"].clone(), form["token"].clone()));
            }),
        )
        .with_state(revoked.clone());
    tokio::spawn(async move { axum::serve(listener, app).await });

    revoke_chat_session(&reqwest::Client::new(), &session(&base, "carol"), Duration::from_secs(10)).await;

    let got = revoked.0.lock().unwrap().clone();
    assert_eq!(
        got,
        vec![
            ("refresh_token".to_string(), "refresh-carol".to_string()),
            ("access_token".to_string(), "access-carol".to_string()),
        ]
    );
}

/// A homeserver that never answers cannot hold sign-out up: revocation gives
/// up at its timeout.
#[tokio::test]
async fn revocation_gives_up_on_a_homeserver_that_never_answers() {
    let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind");
    let base = format!("http://{}", listener.local_addr().expect("addr"));
    // Accept connections and never write a byte back.
    tokio::spawn(async move {
        let mut held = Vec::new();
        while let Ok((sock, _)) = listener.accept().await {
            held.push(sock);
        }
    });

    let started = Instant::now();
    revoke_chat_session(&reqwest::Client::new(), &session(&base, "dave"), Duration::from_millis(300)).await;
    assert!(started.elapsed() < Duration::from_secs(5), "took {:?}", started.elapsed());
}
