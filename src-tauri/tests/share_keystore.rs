//! Integration coverage for the share keystore at the public-API
//! boundary (`crate::shares::SqliteShareKeystore`), exercised through
//! the `tauri_project_lib` library rather than from inside the source
//! tree.
//!
//! The lib-level unit tests in `src/shares/keystore.rs` cover the same
//! shape; this file exists so a refactor that accidentally narrows the
//! `pub use` re-exports gets a loud failure here instead of silently
//! breaking external test code.
//!
//! The network-bound roundtrip (Tauri command → real hcfs-server →
//! anonymous reqwest fetch → AEAD-decrypted plaintext compare) is
//! intentionally NOT in this file — it requires a running hcfs-server
//! and the protocol layer is already covered by hcfs-server's own
//! `tests/shares_routes.rs`. When we add a fake-axum harness or wire
//! a CI-side server, the right home for that test is a new
//! `tests/share_roundtrip.rs` with `#[ignore]` until the harness
//! exists.

use hcfs_client::client::share::{ShareKeystore, ShareSecret};
use sqlx::sqlite::{SqliteConnectOptions, SqlitePool, SqlitePoolOptions};
use std::str::FromStr;
use tauri_project_lib::shares::SqliteShareKeystore;
use tauri_project_lib::shares::keystore::ShareSealKey;
use tauri_project_lib::utils::schema::ensure_table_schema;
use tempfile::TempDir;

const MNEMONIC: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

async fn fresh_pool() -> (TempDir, sqlx::SqlitePool) {
    let dir = TempDir::new().expect("tempdir");
    let db_path = dir.path().join("integration.db");
    let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.display()))
        .expect("opts")
        .create_if_missing(true);
    let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");
    ensure_table_schema(&pool).await.expect("schema");
    (dir, pool)
}

/// End-to-end: a key written through the public `ShareKeystore` trait
/// is recoverable via the same trait, and `forget` actually removes
/// the row. The lib-level tests exercise the same path; this one
/// guards the `pub use` boundary so a future `pub(crate)` slip caught
/// at compile time here rather than at downstream-consumer time.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn share_keystore_round_trip_via_public_api() {
    let (_dir, pool) = fresh_pool().await;
    let account = "5KeystoreTestAcct";
    let seal = ShareSealKey::derive(MNEMONIC, account).expect("seal key");
    let ks = SqliteShareKeystore::for_account(pool, account, seal);

    let token = "tok-integration";
    let secret = ShareSecret::Public([9u8; 32]);

    ks.put(token, &secret).expect("put");
    assert_eq!(ks.get(token).expect("get"), Some(secret));

    ks.forget(token).expect("forget");
    assert_eq!(ks.get(token).expect("after-forget"), None);

    // Idempotent on a missing token — exercise the path the
    // hcfs-client `revoke_share` retry would hit if it tried to
    // forget a token we already cleaned up.
    ks.forget(token).expect("forget-twice");
}

async fn tokens(pool: &sqlx::SqlitePool) -> Vec<String> {
    let mut all: Vec<String> = sqlx::query_scalar("SELECT share_token FROM share_keystore")
        .fetch_all(pool)
        .await
        .expect("tokens");
    all.sort();
    all
}

/// A listing the server answered in full, naming no share.
fn complete_listing() -> tauri_project_lib::auth::logout::ListedShares {
    tauri_project_lib::auth::logout::ListedShares {
        hashes: std::collections::HashSet::default(),
        complete: true,
    }
}

/// An unowned row (saved before keys had an owner), as an older build left it.
async fn insert_unowned(pool: &SqlitePool, token: &str) {
    sqlx::query("INSERT INTO share_keystore (share_token, owner, secret_kind, share_key) VALUES (?, '', 'public', ?)")
        .bind(token)
        .bind(vec![9u8; 32])
        .execute(pool)
        .await
        .expect("unowned row");
}

/// "Log out and remove share keys" also removes older unowned keys the
/// server lists as this account's; when the server could not be asked, the
/// result says some may remain, and only then.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn removal_takes_listed_older_keys_and_flags_the_ones_it_could_not_check() {
    use tauri_project_lib::auth::logout::{ListedShares, remove_share_keys_after_sign_out};
    use tauri_project_lib::shares::keystore::hashes_of;

    let (_dir, pool) = fresh_pool().await;
    let alice = "5AliceRemovesHerKeys";
    insert_unowned(&pool, "older-alice").await;
    insert_unowned(&pool, "older-unknown").await;

    // Listed in full: Alice's older key goes; the one the server does not
    // list is not hers, so nothing of hers may remain.
    let listed = ListedShares {
        hashes: hashes_of(["older-alice"]),
        complete: true,
    };
    let outcome = remove_share_keys_after_sign_out(&pool, alice, listed, async { Ok(()) })
        .await
        .expect("removed");
    assert!(outcome.keys_removed);
    assert!(!outcome.older_keys_may_remain);
    assert_eq!(tokens(&pool).await, vec!["older-unknown"]);

    // Server unreachable: nothing unowned is deleted, and the result says so.
    let outcome = remove_share_keys_after_sign_out(&pool, alice, ListedShares::default(), async { Ok(()) })
        .await
        .expect("removed");
    assert!(outcome.keys_removed);
    assert!(outcome.older_keys_may_remain, "an unchecked older key is reported");
    assert_eq!(tokens(&pool).await, vec!["older-unknown"]);

    // Unreachable again, but nothing unowned is left to doubt.
    sqlx::query("DELETE FROM share_keystore").execute(&pool).await.expect("clear");
    let outcome = remove_share_keys_after_sign_out(&pool, alice, ListedShares::default(), async { Ok(()) })
        .await
        .expect("removed");
    assert!(!outcome.older_keys_may_remain);
}

/// "Log out and remove share keys": a sign-out that fails deletes nothing;
/// one that succeeds is followed by deleting this account's keys only.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn removing_share_keys_signs_out_first_and_removes_only_that_account() {
    use tauri_project_lib::auth::logout::remove_share_keys_after_sign_out;
    use tauri_project_lib::error::AppError;

    let (_dir, pool) = fresh_pool().await;
    let (alice, bob) = ("5AliceRemovesHerKeys", "5BobKeepsHisKeys");
    let seal = |account: &str| ShareSealKey::derive(MNEMONIC, account).expect("seal key");
    SqliteShareKeystore::for_account(pool.clone(), alice, seal(alice))
        .put("alice-tok", &ShareSecret::Public([1u8; 32]))
        .expect("put");
    SqliteShareKeystore::for_account(pool.clone(), bob, seal(bob))
        .put("bob-tok", &ShareSecret::Public([2u8; 32]))
        .expect("put");

    let failed = remove_share_keys_after_sign_out(&pool, alice, complete_listing(), async {
        Err(AppError::Auth("could not clear the session".into()))
    })
    .await;
    assert!(matches!(failed, Err(AppError::Auth(_))), "the sign-out's error comes back");
    assert_eq!(tokens(&pool).await, vec!["alice-tok", "bob-tok"], "a failed sign-out deletes nothing");

    let mut signed_out = false;
    let outcome = remove_share_keys_after_sign_out(&pool, alice, complete_listing(), async {
        signed_out = true;
        Ok(())
    })
    .await
    .expect("removed");
    assert!(signed_out);
    assert!(outcome.keys_removed);
    assert_eq!(tokens(&pool).await, vec!["bob-tok"], "only this account's keys go");
}

/// Once the sign-out has gone through, a failure deleting the keys is not an
/// error: the account is signed out, so the webview must finish its sign-out
/// too, and is told the keys stayed.
#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn a_failed_delete_after_signing_out_still_reports_the_sign_out() {
    use tauri_project_lib::auth::logout::remove_share_keys_after_sign_out;

    let (_dir, pool) = fresh_pool().await;
    let alice = "5AliceRemovesHerKeys";
    SqliteShareKeystore::for_account(pool.clone(), alice, ShareSealKey::derive(MNEMONIC, alice).expect("seal key"))
        .put("alice-tok", &ShareSecret::Public([1u8; 32]))
        .expect("put");
    // Make the delete fail: the kept-key table is the first one it touches.
    sqlx::query("DROP TABLE share_file_link_key").execute(&pool).await.expect("drop");

    let outcome = remove_share_keys_after_sign_out(&pool, alice, complete_listing(), async { Ok(()) })
        .await
        .expect("the sign-out succeeded, so this is not an error");
    assert!(!outcome.keys_removed, "says the keys were not removed");
    assert_eq!(tokens(&pool).await, vec!["alice-tok"], "a failed delete removes nothing");
}
