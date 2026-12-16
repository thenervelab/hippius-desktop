//! Pins the chat unread-badge wiring: the badge/title reset on logout and
//! the IPC registration. Both are single call sites nothing else exercises
//! — a lost logout call leaves the previous account's `(3) Hippius` title
//! and dock badge on the login screen, and a dropped `generate_handler!`
//! entry only fails at runtime in the webview.

const MAIN_RS: &str = include_str!("../src/main.rs");
const LOGOUT_RS: &str = include_str!("../src/auth/logout.rs");

/// `logout_full` must reset the unread surfaces AFTER the session is
/// genuinely cleared (a failed `auth_logout_internal` leaves the user
/// signed in, so the badge must stay too).
#[test]
fn logout_full_clears_the_chat_unread_badge_after_auth_clear() {
    let body_start = LOGOUT_RS.find("pub async fn logout_full").expect("logout_full exists");
    let body = &LOGOUT_RS[body_start..];
    let auth_clear = body
        .find("auth_logout_internal(&state, &account_id).await?;")
        .expect("logout_full clears auth");
    let badge = body
        .find("crate::chat::notify::clear_unread_badge(&app);")
        .expect("logout_full must reset the chat unread badge + window title");
    assert!(badge > auth_clear, "the badge reset must run after the session is cleared");
}

/// `logout_full` signs out of chat and locks the account's share keys (drops
/// its cached sealing key), both AFTER the session is cleared (a failed clear
/// leaves the user signed in) and for the account being signed out, not the
/// (already cleared) active one.
#[test]
fn logout_full_signs_out_of_chat_and_locks_share_keys_after_auth_clear() {
    let start = LOGOUT_RS.find("pub async fn logout_full").expect("logout_full exists");
    let end = start + LOGOUT_RS[start..].find("\n}\n").expect("logout_full ends");
    let body = &LOGOUT_RS[start..end];
    let auth_clear = body
        .find("auth_logout_internal(&state, &account_id).await?;")
        .expect("logout_full clears auth");
    for call in [
        "remove_chat_session(&account_id).await",
        "revoke_chat_session(&http, &session, CHAT_REVOKE_TIMEOUT)",
        "crate::shares::keystore::forget_seal_key(&state, &account_id)",
    ] {
        let at = body.find(call).unwrap_or_else(|| panic!("logout_full must call {call}"));
        assert!(at > auth_clear, "{call} must run after the session is cleared");
    }
    // The key is dropped before anything that can wait on the keyring or the
    // network, so a stalled chat sign-out never leaves the keys unlocked.
    let forget = body
        .find("crate::shares::keystore::forget_seal_key(&state, &account_id)")
        .expect("forgets");
    let chat = body.find("remove_chat_session(&account_id).await").expect("chat");
    assert!(forget < chat, "the share keys are locked before the chat sign-out");
}

/// `logout_full` seals the account's plaintext share keys BEFORE the session
/// is cleared: the phrase that seals them is gone afterwards, so a later call
/// would leave them readable after sign-out.
#[test]
fn logout_full_seals_plaintext_share_keys_before_auth_clear() {
    let start = LOGOUT_RS.find("pub async fn logout_full").expect("logout_full exists");
    let end = start + LOGOUT_RS[start..].find("\n}\n").expect("logout_full ends");
    let body = &LOGOUT_RS[start..end];
    let auth_clear = body
        .find("auth_logout_internal(&state, &account_id).await?;")
        .expect("logout_full clears auth");
    let seal = body
        .find("crate::shares::keystore::seal_plaintext_rows_before_sign_out(&state, &account_id).await")
        .expect("logout_full must seal plaintext share keys");
    assert!(seal < auth_clear, "the share keys must be sealed while the phrase is still in memory");
}

/// `logout_full` finishes a pending move of share keys to the current
/// recovery phrase before the session is cleared and before the cached key is
/// dropped: that key may be the only one that opens rows not yet moved, and
/// after sign-out nothing could move them.
#[test]
fn logout_full_finishes_a_pending_share_key_move_before_dropping_the_key() {
    let start = LOGOUT_RS.find("pub async fn logout_full").expect("logout_full exists");
    let end = start + LOGOUT_RS[start..].find("\n}\n").expect("logout_full ends");
    let body = &LOGOUT_RS[start..end];
    let finish = body
        .find("crate::shares::keystore::finish_share_key_move_before_sign_out(&state, &account_id).await")
        .expect("logout_full must finish a pending share key move");
    let auth_clear = body
        .find("auth_logout_internal(&state, &account_id).await?;")
        .expect("logout_full clears auth");
    let forget = body
        .find("crate::shares::keystore::forget_seal_key(&state, &account_id)")
        .expect("logout_full drops the cached key");
    assert!(finish < auth_clear, "the move needs the session phrase, which the clear removes");
    assert!(finish < forget, "the move must run before the cached key is dropped");
}

/// Signing out never deletes share keys: several accounts may take turns on
/// one computer and each keeps its own (sealed, so locked once signed out).
/// Removing them is the separate, explicit
/// `remove_account_share_keys_and_sign_out`.
#[test]
fn logout_full_never_deletes_share_keys() {
    let start = LOGOUT_RS.find("pub async fn logout_full").expect("logout_full exists");
    let end = start + LOGOUT_RS[start..].find("\n}\n").expect("logout_full ends");
    let body = &LOGOUT_RS[start..end];
    for forbidden in [
        "forget_account",
        "remove_account_share_keys(",
        "DELETE FROM share_keystore",
        "DELETE FROM share_file_link_key",
    ] {
        assert!(!body.contains(forbidden), "logout_full must not delete share keys ({forbidden})");
    }
}

/// The explicit removal signs out first, so a sign-out that fails deletes
/// nothing, and it is registered and main-window only.
#[test]
fn the_explicit_removal_signs_out_before_it_deletes() {
    let start = LOGOUT_RS
        .find("pub async fn remove_share_keys_after_sign_out")
        .expect("the removal's order lives in one function");
    let body = &LOGOUT_RS[start..];
    let sign_out = body.find("sign_out.await?;").expect("signs out");
    let delete = body.find("remove_account_share_keys(pool, account_id, &listed.hashes)").expect("deletes");
    assert!(sign_out < delete, "the sign-out must succeed before anything is deleted");
    let command = &LOGOUT_RS[LOGOUT_RS
        .find("pub async fn remove_account_share_keys_and_sign_out")
        .expect("the command exists")..];
    assert!(command.contains("logout_full(app, account_id.clone())"));
    // The server is asked which older keys are this account's while the
    // session (and its token) still exists, i.e. before signing out.
    let listing = command.find("own_shares_for_removal(&pool, &account_id)").expect("lists before removing");
    let logout = command.find("logout_full(app, account_id.clone())").expect("signs out");
    assert!(listing < logout, "the listing needs the session, so it runs before the sign-out");
    assert!(MAIN_RS.contains("remove_account_share_keys_and_sign_out,"), "registered in main.rs");
    assert!(
        include_str!("../src/ipc_guard.rs").contains("\"remove_account_share_keys_and_sign_out\""),
        "main window only"
    );
}

#[test]
fn unread_badge_commands_are_registered() {
    for cmd in [
        "chat::notify::chat_notify_message",
        "chat::notify::chat_set_unread_badge",
        "chat::notify::chat_get_unread_count",
        "chat::notify::chat_get_notifications_enabled",
        "chat::notify::chat_set_notifications_enabled",
    ] {
        assert!(MAIN_RS.contains(cmd), "{cmd} must be in generate_handler!");
    }
}
