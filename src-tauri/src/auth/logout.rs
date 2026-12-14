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
        // A drive password held until the master existed goes with the
        // session: nothing was written, and the next setup asks again.
        auth.pending_drive_password = None;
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

/// Encrypt this account's drive-password row if it is still plaintext
/// (`encryption_version = 0`), using the master this session can still
/// resolve.
///
/// Sign-out deletes the session's copy of the master (`AuthInfo` and the OS
/// keychain), but a plaintext drive password next to `master_enc_mnemonic.json`
/// would still open it from disk with nobody signed in. So this runs BEFORE
/// [`auth_logout_internal`]: afterwards the master is no longer reachable to
/// seal with. Resolution goes through `get_mnemonic_for_account`, whose disk
/// fallbacks seal the row themselves; the explicit seal after it covers the
/// session-cache hit.
///
/// Best-effort: every failure is a `warn!` and sign-out continues. When no
/// master can be resolved at all, the row stays as it was.
pub(crate) async fn seal_drive_password_before_sign_out(state: &crate::app_state::AppState, account_id: &str) {
    let pool = match state.pool() {
        Ok(pool) => pool,
        Err(e) => {
            warn!("pool unavailable; drive password not checked before sign-out: {e}");
            return;
        }
    };
    // A drive password held in memory until the master existed is written
    // (encrypted) by the resolution below when the master is reachable;
    // otherwise `auth_logout_internal` drops it unwritten.
    let held = state.auth.lock().is_ok_and(|a| a.pending_drive_password_for(account_id).is_some());
    let plaintext_on_disk = match crate::crypto::store::has_plaintext_drive_password(pool, account_id).await {
        Ok(false) if !held => return,
        Ok(on_disk) => on_disk,
        Err(e) => {
            warn!("could not check the drive password before sign-out: {e}");
            return;
        }
    };
    match crate::sync::mnemonic::get_mnemonic_for_account(state, account_id).await {
        Ok(master) => crate::sync::mnemonic::seal_plaintext_drive_password(pool, account_id, &master).await,
        // Only a row from an older build is ever on disk unencrypted; a held
        // password was never written and goes with the session.
        Err(e) if plaintext_on_disk => warn!("drive password left unencrypted at sign-out: the master is not available ({e})"),
        Err(e) => info!("drive password chosen this session not saved: the master is not available ({e})"),
    }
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

    // 2. Clear auth state. PROPAGATE a failure here instead of swallowing it:
    //    `auth_logout_internal` clears the persisted `auth_session` row BEFORE
    //    wiping in-memory `AuthInfo`, so on failure it returns Err with the
    //    session left intact and consistent ("still logged in"). Reporting
    //    Ok(()) would make the frontend clear its local state and show the login
    //    screen while the live on-disk token silently rehydrates the session on
    //    the next boot. A `warn!`-and-continue here would defeat that guarantee.
    //    The post-logout cleanups below are best-effort and only run once the
    //    session is genuinely cleared.
    let state = app.state::<crate::app_state::AppState>();
    // 1d. Seal a plaintext drive password while the master is still in hand —
    //     MUST precede step 2, which drops it. Best-effort, never blocks.
    seal_drive_password_before_sign_out(&state, &account_id).await;
    auth_logout_internal(&state, &account_id).await?;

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

    Ok(())
}

#[cfg(test)]
#[expect(
    clippy::await_holding_lock,
    reason = "Tests hold HOME_LOCK across awaits to serialise $HOME overrides. #[tokio::test] runs on a current-thread runtime so awaits don't contend on this lock — see test_helpers.rs."
)]
mod tests {
    use super::*;
    use crate::app_state::AppState;
    use crate::auth::account_key::account_key;
    use crate::error::NotReadyKind;
    use sqlx::SqlitePool;

    const ACCOUNT: &str = "5SignOutSealsThePlaintextDrivePassword000000000";
    const MASTER: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
    const LEGACY_PW: &str = "legacy plaintext drive password";

    /// A signed-in device from an older build: production schema, a plaintext
    /// drive-password row, and the master sealed under that password on disk.
    /// Keychains are disabled so sign-out never touches the developer's own.
    async fn legacy_signed_in_device(home: &std::path::Path) -> (AppState, SqlitePool) {
        // SAFETY: test-only, process-global flags set to a constant value —
        // the same pattern as `auth_session_repo::tests::setup_db`.
        unsafe {
            std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
            std::env::set_var("HIPPIUS_DISABLE_MNEMONIC_KEYCHAIN", "1");
        }
        let master_path = crate::sync::mnemonic::master_mnemonic_path(ACCOUNT).unwrap();
        assert!(master_path.starts_with(home));
        std::fs::create_dir_all(master_path.parent().unwrap()).unwrap();
        hcfs_client::auth::save_encrypted_mnemonic(&master_path, MASTER, LEGACY_PW).unwrap();

        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        crate::utils::schema::ensure_table_schema(&pool).await.unwrap();
        sqlx::query("INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, '', ?, 0)")
            .bind(account_key(ACCOUNT))
            .bind(LEGACY_PW)
            .execute(&pool)
            .await
            .unwrap();

        let state = AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(ACCOUNT, crate::auth::state::AuthCapabilities::OAuthOnly)
            .unwrap();
        (state, pool)
    }

    async fn version_of(pool: &SqlitePool) -> i32 {
        sqlx::query_as::<_, (i32,)>("SELECT encryption_version FROM hcfs_config WHERE owner = ?")
            .bind(account_key(ACCOUNT))
            .fetch_one(pool)
            .await
            .unwrap()
            .0
    }

    async fn assert_master_not_rebuildable(state: &AppState) {
        let after = crate::sync::mnemonic::get_mnemonic_for_account(state, ACCOUNT).await;
        assert!(
            matches!(after, Err(AppError::NotReady(NotReadyKind::MasterMnemonicUnrecoverable))),
            "after sign-out the master must not open from disk alone"
        );
    }

    /// The session holds the master (Stage 1): sign-out seals the row before
    /// it drops the master, and afterwards nothing on disk opens it.
    #[tokio::test]
    async fn sign_out_seals_a_plaintext_row_with_the_session_master() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (state, pool) = legacy_signed_in_device(tmp.path()).await;
        state.auth.lock().unwrap().cache_session_mnemonic(ACCOUNT, MASTER.to_string());

        seal_drive_password_before_sign_out(&state, ACCOUNT).await;
        auth_logout_internal(&state, ACCOUNT).await.unwrap();

        assert_ne!(version_of(&pool).await, 0, "the row must be encrypted");
        assert_master_not_rebuildable(&state).await;
        // Signing back in with the master still reads the same password.
        let pw = crate::sync::config::get_drive_password(&pool, ACCOUNT, Some(MASTER)).await.unwrap();
        assert_eq!(pw.as_str(), LEGACY_PW);
    }

    /// No master cached (a keychain-less OAuth restore): sign-out opens it
    /// from the plaintext row one last time and seals the row.
    #[tokio::test]
    async fn sign_out_seals_a_plaintext_row_with_nothing_cached() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (state, pool) = legacy_signed_in_device(tmp.path()).await;

        seal_drive_password_before_sign_out(&state, ACCOUNT).await;
        auth_logout_internal(&state, ACCOUNT).await.unwrap();

        assert_ne!(version_of(&pool).await, 0, "the row must be encrypted");
        assert_master_not_rebuildable(&state).await;
    }

    /// Nothing to seal with (the master file is gone): sign-out still
    /// completes and the row is left as it was.
    #[tokio::test]
    async fn sign_out_is_not_blocked_when_no_master_is_available() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (state, pool) = legacy_signed_in_device(tmp.path()).await;
        std::fs::remove_file(crate::sync::mnemonic::master_mnemonic_path(ACCOUNT).unwrap()).unwrap();

        seal_drive_password_before_sign_out(&state, ACCOUNT).await;
        auth_logout_internal(&state, ACCOUNT).await.unwrap();

        assert_eq!(version_of(&pool).await, 0);
    }

    /// The session holds the master but this computer has no master file
    /// (a device from before it existed): sign-out saves the master under
    /// the drive password before sealing, so signing back in can open it.
    #[tokio::test]
    async fn sign_out_without_a_master_file_keeps_the_master_openable() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (state, pool) = legacy_signed_in_device(tmp.path()).await;
        let master_path = crate::sync::mnemonic::master_mnemonic_path(ACCOUNT).unwrap();
        std::fs::remove_file(&master_path).unwrap();
        state.auth.lock().unwrap().cache_session_mnemonic(ACCOUNT, MASTER.to_string());

        seal_drive_password_before_sign_out(&state, ACCOUNT).await;
        auth_logout_internal(&state, ACCOUNT).await.unwrap();

        assert_ne!(version_of(&pool).await, 0, "the row must be encrypted");
        let saved = hcfs_client::auth::recover_mnemonic(&master_path, LEGACY_PW)
            .expect("the master is saved under the drive password")
            .to_string();
        assert_eq!(saved, MASTER);
    }
}
