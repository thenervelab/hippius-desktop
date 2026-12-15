//! Logout flow.
//!
//! Three layers, in order of completeness:
//! - [`auth_logout_internal`] — pure Rust helper that clears `AuthInfo`
//!   and the `auth_session` row. Callable from other Rust commands.
//! - [`auth_logout`] — Tauri command wrapper around `_internal`.
//! - [`logout_full`] — orchestration: stops sync, then calls
//!   `auth_logout_internal`, then clears in-memory sync progress.
//!
//! `logout_full` is what the frontend calls; the other two exist for
//! programmatic use from internal Rust commands and for tests.

use crate::error::AppError;
use tracing::{info, warn};

/// Internal logout — clears `AuthInfo`, the `auth_session` row, and
/// the OS keychain entry for this account.
///
/// Preserves the user's `logout_time_minutes` preference (the repo's
/// `clear` only nulls the credential fields). Keychain deletion is
/// best-effort — failures log a warning but don't propagate.
pub async fn auth_logout_internal(state: &crate::app_state::AppState, account_id: &str) -> Result<(), AppError> {
    info!(account_id = %account_id, "Logout initiated");

    // Clear the PERSISTED session first. If this fails we return Err with the
    // in-memory AuthInfo still intact, leaving the app in a consistent
    // "still logged in" state. Wiping memory first would let a failed DB clear
    // leave a live on-disk token that silently rehydrates the session on the
    // next restore while the UI believes it has logged out.
    crate::auth::auth_session_repo::clear(state.pool()?, account_id).await?;

    // Clear the plaintext token fallbacks (`objectstore_auth_scoped` +
    // legacy `objectstore_auth`) that `auth_session_repo::clear` leaves
    // behind. Without this, on a keychain-less host `get_api_token` resolves
    // the still-present plaintext token after logout and the session is
    // silently resurrected (audit R-05).
    crate::auth::tokens::clear_api_token(state.pool()?, account_id).await?;

    {
        let mut auth = state.auth.lock()?;
        auth.capabilities = crate::auth::state::AuthCapabilities::None;
        auth.sr25519_pair = None;
        auth.substrate_address = None;
        auth.eth_address = None;
        auth.mnemonic = None;
    }

    // Reset the recovery gate so an OAuth account's `Pending` gate can't leak
    // into a subsequent mnemonic login and hang its `ensure_sync_mnemonic`
    // (audit R-30). Default-after-logout is `Skipped`, the non-blocking state.
    state.set_recovery_state(crate::recovery::RecoveryGateState::Skipped);

    // Best-effort OS keychain cleanup so the next user on this machine
    // doesn't inherit credentials. Non-fatal — the user is already
    // logged out from a token-validity perspective at this point.
    if let Err(e) = crate::auth::keychain::delete_mnemonic(account_id) {
        warn!(error = %e, "Failed to delete OS keychain mnemonic on logout");
    }

    info!("Logout complete");
    Ok(())
}

/// Full logout: stops sync, clears auth state, clears sync progress.
///
/// Bundles sync teardown, auth-state clearing, and progress cleanup into one
/// command. The frontend still needs to clear localStorage and React state.
#[tauri::command]
pub async fn logout_full(app: tauri::AppHandle, account_id: String) -> Result<(), AppError> {
    use tauri::Manager;
    info!(account_id = %account_id, "Full logout initiated");

    // 0. Screen capture: cancel a capture still choosing or recording (nobody
    //    would own its pill, and its upload would fail with no account),
    //    forget the capture cards, and unregister the shortcut until the
    //    next sign-in registers it again.
    crate::capture::commands::end_for_logout(&app).await;

    // 1. Stop sync engine
    if let Err(e) = crate::sync::lifecycle::stop_sync(app.clone()).await {
        warn!("stop_sync during logout failed: {e}");
    }

    // 1b. Stop the block subscription so its background task doesn't outlive the
    //     session — otherwise it keeps reconnecting and emitting
    //     `block_number_updated` against the logged-out account, and its still-set
    //     `running` flag would make the next login's `start_block_subscription`
    //     CAS refuse to start a fresh subscription.
    crate::blockchain::subscription::stop_block_subscription_inner(&app).await;

    // 1b'. Stop delivering emailed invitation keys: the task seals with this
    //      session's key, which is about to go.
    app.state::<crate::app_state::AppState>().invite_auto_seal.stop().await;

    // 1c. Tear down the VM-connection VPN: leave the NetBird overlay and close
    //     every localhost forward, so the next signed-in account can't inherit
    //     the previous tenant's live `127.0.0.1:<port>` forwards. No-op on
    //     default builds (the disabled engine's `disconnect` is `Ok`).
    //     Best-effort — a failure must not block logout.
    if let Err(e) = app.state::<crate::app_state::AppState>().vpn.disconnect().await {
        warn!("vpn disconnect during logout failed: {e}");
    }

    // 1d. Seal this account's share keys still stored in plaintext (from an
    //     older install) while its phrase is in memory: step 2 removes it,
    //     and nothing could seal them after. Best effort (F-32).
    //     First finish a move of share keys to the current recovery phrase
    //     that failed earlier in the session: the cached key step 2a drops
    //     may be the only one that opens those rows. Bounded and best
    //     effort; sign-out goes on either way.
    let state = app.state::<crate::app_state::AppState>();
    crate::shares::keystore::finish_share_key_move_before_sign_out(&state, &account_id).await;
    crate::shares::keystore::seal_plaintext_rows_before_sign_out(&state, &account_id).await;

    // 2. Clear auth state. PROPAGATE a failure here instead of swallowing it:
    //    `auth_logout_internal` clears the persisted `auth_session` row BEFORE
    //    wiping in-memory `AuthInfo`, so on failure it returns Err with the
    //    session left intact and consistent ("still logged in"). Reporting
    //    Ok(()) would make the frontend clear its local state and show the login
    //    screen while the live on-disk token silently rehydrates the session on
    //    the next boot. A `warn!`-and-continue here would defeat that guarantee.
    //    The post-logout cleanups below are best-effort and only run once the
    //    session is genuinely cleared.
    auth_logout_internal(&state, &account_id).await?;

    // 2a. Lock this account's share keys: drop its cached sealing key, at
    //     once, before any step below that can wait on the keyring or the
    //     network. The rows stay on this computer (several accounts may take
    //     turns here, and each keeps its keys), sealed under a key derived
    //     from the recovery phrase step 2 removed, so they open again only
    //     when this account signs back in (F-32). Removing them is a
    //     separate, explicit action: `remove_account_share_keys_and_sign_out`.
    crate::shares::keystore::forget_seal_key(&state, &account_id);

    // 2b. Stop the viewer's video stream and forget its tokens, so no URL
    //     minted for this account plays after it signed out.
    state.video_stream.stop().await;
    //     The same for converted previews: stop their engines, delete copies.
    state.video_engine.close_all();

    // 3. Clear sync progress data
    if let Err(e) = crate::sync::progress::clear_all_data(&state.sync) {
        warn!("sp_clear_all_data during logout failed: {e}");
    }

    // 4. Clear intent manifest rows for this account. Intent represents
    //    in-flight upload intent; logging out should not leak it into the
    //    next session if a different user logs in. Best-effort: a stale
    //    row would only show wrong totals in the widget, not affect sync
    //    correctness. Symmetric with how the auth_session row is cleared
    //    in step 2. Account-scoped (NOT unconditional) so a different
    //    account sharing the SQLite file is unaffected — the invariant
    //    lives at the SQL layer in `IntentRepo::clear_account`.
    match state.pool() {
        Ok(pool) => {
            let repo = crate::sync::intent::IntentRepo::new(pool.clone());
            if let Err(e) = repo.clear_account(&account_id).await {
                warn!("clear_account during logout failed: {e}");
            }
        }
        Err(e) => warn!("pool unavailable during logout clear_account: {e}"),
    }

    // 5. Drop this account's cached share list so another user's share
    //    metadata (filenames, mime types, timestamps) does not linger in
    //    memory after logout. Account-scoped, mirroring step 4 — a second
    //    account sharing the process keeps its own entry.
    if let Ok(mut cache) = state.share_active_list_cache.lock() {
        cache.remove(&account_id);
    }

    // 6. Reset the chat unread surfaces (dock badge, `(N) Hippius` window
    //    title, tray mirror). The Matrix client stops when the webview's
    //    chat provider unmounts, but the badge and title are OS state that
    //    would otherwise keep the previous account's count on the login screen.
    crate::chat::notify::clear_unread_badge(&app);

    // 6b. Sign out of chat: drop this account's Matrix session from the OS
    //     keyring now, and revoke its tokens on the server in the background
    //     so an offline homeserver never holds the sign-out up. Calls the Rust
    //     functions, not the `chat_sign_out` command, which needs an active
    //     account that step 2 just cleared.
    //     Its own client: `ChatState`'s is private to `chat::sign_in`.
    if let Some(session) = remove_chat_session(&account_id).await {
        match reqwest::Client::builder().timeout(CHAT_REVOKE_TIMEOUT).build() {
            Ok(http) => {
                tauri::async_runtime::spawn(async move {
                    revoke_chat_session(&http, &session, CHAT_REVOKE_TIMEOUT).await;
                });
            }
            Err(e) => warn!(error = %e, "chat: no HTTP client to revoke tokens on logout"),
        }
    }

    Ok(())
}

/// Sign out, then delete this account's saved share keys from this computer:
/// the explicit "remove" a person chooses, never something sign-out does on
/// its own. Runs [`logout_full`] first, so a failed sign-out (the session is
/// still live) deletes nothing; then deletes this account's rows in both
/// share-key tables, plus the unowned rows (saved before keys had owners)
/// whose share the server listed as this account's, asked before signing
/// out. Never another account's row, and never an unowned row the server did
/// not list. Main window only.
///
/// The links themselves keep working for whoever has them; this computer
/// just can no longer show their full addresses unless the server can
/// rebuild them (an owner wrap).
#[tauri::command]
pub async fn remove_account_share_keys_and_sign_out(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: String,
) -> Result<RemovedShareKeys, AppError> {
    // Unlike `logout_full`, this deletes data, so only the signed-in account
    // may name itself: a stale or forged id deletes nothing.
    let account_id = state.require_session_account(&account_id)?;
    let pool = state.pool()?.clone();
    // Asked before signing out: the listing needs this session's token.
    let listed = own_shares_for_removal(&pool, &account_id).await;
    remove_share_keys_after_sign_out(&pool, &account_id, listed, logout_full(app, account_id.clone())).await
}

/// How long the removal waits for the server to list the account's shares.
pub const REMOVAL_LISTING_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// The shares the server lists as this account's own, by token hash: the
/// evidence that an unowned key (saved before keys had an owner) is this
/// account's. `complete` is false when either listing could not be read.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ListedShares {
    pub hashes: std::collections::HashSet<String>,
    pub complete: bool,
}

/// Ask the server for this account's file and folder shares, only when an
/// unowned key is here to match against; bounded, never an error.
pub async fn own_shares_for_removal(pool: &sqlx::SqlitePool, account_id: &str) -> ListedShares {
    match crate::shares::keystore::has_unowned_share_keys(pool).await {
        Ok(false) => {
            return ListedShares {
                hashes: std::collections::HashSet::default(),
                complete: true,
            };
        }
        Ok(true) => {}
        Err(e) => warn!(error = %e, "could not check for older share keys; asking the server anyway"),
    }
    let listing = async {
        let client = crate::shares::client::build_account_client(pool, account_id).await?;
        let (files, folders) = tokio::join!(client.list_shares(), client.list_folder_shares());
        let mut listed = ListedShares {
            hashes: std::collections::HashSet::default(),
            complete: true,
        };
        match files {
            Ok(rows) => listed
                .hashes
                .extend(crate::shares::keystore::hashes_of(rows.iter().map(|r| r.share_token.as_str()))),
            Err(e) => {
                warn!(error = %e, "removing share keys: file shares could not be listed");
                listed.complete = false;
            }
        }
        match folders {
            Ok(rows) => listed.hashes.extend(rows.into_iter().map(|r| r.token_hash)),
            Err(e) => {
                warn!(error = %e, "removing share keys: folder shares could not be listed");
                listed.complete = false;
            }
        }
        Ok::<_, AppError>(listed)
    };
    match tokio::time::timeout(REMOVAL_LISTING_TIMEOUT, listing).await {
        Ok(Ok(listed)) => listed,
        Ok(Err(e)) => {
            warn!(error = %e, "removing share keys: the server could not be asked which older keys are this account's");
            ListedShares::default()
        }
        Err(_) => {
            warn!("removing share keys: listing this account's shares timed out");
            ListedShares::default()
        }
    }
}

/// What [`remove_account_share_keys_and_sign_out`] did once the sign-out
/// succeeded. The account is signed out either way, so the webview always
/// finishes its sign-out; `keys_removed: false` means the keys are still on
/// this computer (still sealed, and the removal can be run again after the
/// next sign-in).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemovedShareKeys {
    pub keys_removed: bool,
    /// Keys saved before keys had an owner are still here and the server
    /// could not be asked whether they are this account's, so some of this
    /// account's older keys may remain. Signing in online and removing again
    /// finishes the job.
    pub older_keys_may_remain: bool,
}

/// The order [`remove_account_share_keys_and_sign_out`] holds: `sign_out`
/// first, and the account's share keys deleted only once it succeeded.
///
/// A failure deleting the keys is not an error: the account is already
/// signed out by then, and reporting it as one would leave the webview
/// showing a session Rust has ended.
///
/// # Errors
///
/// Only the sign-out's error (nothing deleted, the session still live).
pub async fn remove_share_keys_after_sign_out(
    pool: &sqlx::SqlitePool,
    account_id: &str,
    listed: ListedShares,
    sign_out: impl std::future::Future<Output = Result<(), AppError>>,
) -> Result<RemovedShareKeys, AppError> {
    if account_id.is_empty() {
        return Err(AppError::Validation("No account is signed in.".into()));
    }
    sign_out.await?;
    match crate::shares::keystore::remove_account_share_keys(pool, account_id, &listed.hashes).await {
        Ok(removed) => {
            info!(rows = removed, "removed this account's share keys from this computer");
            // Only an incomplete listing leaves doubt: a complete one means
            // any unowned key left is not a share this account has listed.
            let older_keys_may_remain = !listed.complete && crate::shares::keystore::has_unowned_share_keys(pool).await.unwrap_or(true);
            Ok(RemovedShareKeys {
                keys_removed: true,
                older_keys_may_remain,
            })
        }
        Err(e) => {
            warn!(error = %e, "signed out, but this account's share keys could not be removed");
            Ok(RemovedShareKeys {
                keys_removed: false,
                older_keys_may_remain: false,
            })
        }
    }
}

/// How long the background chat token revocation may take after sign-out.
pub const CHAT_REVOKE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(10);

/// Remove `account_id`'s chat session from the OS keyring, returning it so its
/// tokens can still be revoked. Best effort: a keyring failure is logged and
/// never fails sign-out. A corrupt record is deleted too (nothing to revoke).
pub async fn remove_chat_session(account_id: &str) -> Option<crate::chat::session::ChatSession> {
    let id = account_id.to_owned();
    let result = tokio::task::spawn_blocking(move || {
        let loaded = crate::chat::session::load_session(&id);
        if let Err(e) = crate::chat::session::delete_session(&id) {
            warn!(error = %e, "Failed to remove the chat session from the keyring on logout");
        }
        loaded
    })
    .await;
    match result {
        Ok(Ok(session)) => session,
        Ok(Err(e)) => {
            warn!(error = %e, "Could not read the chat session on logout; nothing to revoke");
            None
        }
        Err(e) => {
            warn!(error = %e, "chat keyring task failed on logout");
            None
        }
    }
}

/// Revoke a removed chat session's refresh and access tokens on its server
/// (RFC 7009), giving up after `timeout`. Never fails: the session is already
/// gone from this device, and an unrevoked token expires on its own.
pub async fn revoke_chat_session(http: &reqwest::Client, session: &crate::chat::session::ChatSession, timeout: std::time::Duration) {
    use crate::chat::sign_in::{fetch_auth_metadata, revoke_token};
    let revoke = async {
        let metadata = match fetch_auth_metadata(http, &session.base_url).await {
            Ok(m) => m,
            Err(e) => {
                warn!(error = %e, "chat: no auth metadata on logout; tokens not revoked");
                return;
            }
        };
        let Some(endpoint) = metadata.revocation_endpoint.as_deref() else {
            return;
        };
        if let Some(rt) = session.refresh_token.as_deref() {
            revoke_token(http, endpoint, &session.client_id, rt, "refresh_token").await;
        }
        revoke_token(http, endpoint, &session.client_id, &session.access_token, "access_token").await;
    };
    if tokio::time::timeout(timeout, revoke).await.is_err() {
        warn!("chat: token revocation on logout timed out");
    }
}
