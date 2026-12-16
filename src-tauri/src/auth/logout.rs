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
    #[cfg(test)]
    crate::recovery::keychain_mirror::keychain_delete(account_id);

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
pub async fn seal_drive_password_before_sign_out(state: &crate::app_state::AppState, account_id: &str) {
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

/// Heading of the warning shown before signing out an account whose master
/// exists only on this computer.
pub(crate) const SIGN_OUT_BACKUP_TITLE: &str = "Before you log out, back up your recovery phrase";
/// Body of that warning.
pub(crate) const SIGN_OUT_BACKUP_MESSAGE: &str = "The key that opens your files is saved only on this computer. After you log out, you'll need your \
                                                  drive password or your recovery phrase to open them again. Back up your recovery phrase now so \
                                                  you always have a way back in.";

/// How long [`sign_out_check`] waits for the server before treating its
/// answer as unknown (which warns). Sign-out must never hang on it.
const SIGN_OUT_PROBE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// What the frontend shows before signing out: a warning (with Rust's
/// words) or nothing.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignOutCheck {
    /// Offer a recovery-phrase backup before signing out.
    pub backup_recommended: bool,
    pub title: Option<String>,
    pub message: Option<String>,
}

impl SignOutCheck {
    fn from_decision(warn: bool) -> Self {
        if warn {
            Self {
                backup_recommended: true,
                title: Some(SIGN_OUT_BACKUP_TITLE.into()),
                message: Some(SIGN_OUT_BACKUP_MESSAGE.into()),
            }
        } else {
            Self {
                backup_recommended: false,
                title: None,
                message: None,
            }
        }
    }
}

/// Should sign-out warn first?
///
/// Only an account signed in without its phrase (OAuth) can be locked out by
/// signing out: a phrase login already holds the way back. It needs a master
/// on this computer (cached, saved, or still openable through a plaintext
/// drive password) for there to be anything to lose, and the server must not
/// hold a sealed copy, which would be the way back. An unknown server answer
/// warns: a needless warning costs a click, a missing one can cost the files.
fn decide_sign_out_warning(is_oauth: bool, has_local_master: bool, server_blob: Option<bool>) -> bool {
    is_oauth && has_local_master && server_blob != Some(true)
}

/// The two local inputs of [`decide_sign_out_warning`] for `account_id`.
async fn sign_out_local_facts(state: &crate::app_state::AppState, account_id: &str) -> (bool, bool) {
    let (is_oauth, cached) = match state.auth.lock() {
        Ok(auth) => {
            let active = auth.substrate_address.as_deref() == Some(account_id);
            (
                active && auth.capabilities == crate::auth::state::AuthCapabilities::OAuthOnly,
                active && auth.mnemonic.is_some(),
            )
        }
        Err(_) => (false, false),
    };
    if !is_oauth {
        return (false, cached);
    }
    let saved = crate::sync::mnemonic::master_mnemonic_path(account_id).is_ok_and(|p| p.exists());
    let plaintext_row = match state.pool() {
        Ok(pool) => crate::crypto::store::has_plaintext_drive_password(pool, account_id)
            .await
            .unwrap_or(false),
        Err(_) => false,
    };
    (is_oauth, cached || saved || plaintext_row)
}

/// Before signing out: does this account need a recovery-phrase backup
/// first? Decided here, worded here; the frontend only shows the dialog
/// ("Back up recovery phrase" / "Log out anyway") and never blocks sign-out.
/// The server is asked (bounded) only when the local facts already call for
/// a warning.
#[tauri::command]
pub async fn sign_out_check(state: tauri::State<'_, crate::app_state::AppState>, account_id: String) -> Result<SignOutCheck, AppError> {
    let account_id = state.require_session_account(&account_id)?;
    let (is_oauth, has_local_master) = sign_out_local_facts(&state, &account_id).await;
    if !decide_sign_out_warning(is_oauth, has_local_master, None) {
        return Ok(SignOutCheck::from_decision(false));
    }
    let server_blob = tokio::time::timeout(SIGN_OUT_PROBE_TIMEOUT, crate::recovery::server_blob_presence(&state))
        .await
        .unwrap_or_else(|_| {
            warn!("sign-out check: the server did not answer in time; warning to be safe");
            None
        });
    Ok(SignOutCheck::from_decision(decide_sign_out_warning(
        is_oauth,
        has_local_master,
        server_blob,
    )))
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

    // ── the warning before sign-out ──

    #[test]
    fn sign_out_warns_only_when_the_way_back_is_at_risk() {
        // (oauth, local master, server blob) -> warn
        let table = [
            ((true, true, Some(false)), true),
            ((true, true, None), true),
            ((true, true, Some(true)), false),
            ((true, false, Some(false)), false),
            ((true, false, None), false),
            ((false, true, Some(false)), false),
            ((false, true, None), false),
            ((false, false, None), false),
        ];
        for ((oauth, local, blob), want) in table {
            assert_eq!(
                decide_sign_out_warning(oauth, local, blob),
                want,
                "oauth={oauth} local={local} blob={blob:?}"
            );
        }
    }

    #[test]
    fn the_warning_carries_rusts_words_and_nothing_else_does() {
        let warn = SignOutCheck::from_decision(true);
        assert!(warn.backup_recommended);
        assert_eq!(warn.title.as_deref(), Some(SIGN_OUT_BACKUP_TITLE));
        assert_eq!(warn.message.as_deref(), Some(SIGN_OUT_BACKUP_MESSAGE));
        assert_eq!(
            SignOutCheck::from_decision(false),
            SignOutCheck {
                backup_recommended: false,
                title: None,
                message: None
            }
        );
        let wire = serde_json::to_value(&warn).unwrap();
        assert_eq!(wire["backupRecommended"], true, "camelCase on the wire");
        assert!(wire.get("title").is_some() && wire.get("message").is_some());
    }

    /// An OAuth account whose master is on this computer (here a plaintext
    /// drive password and the saved key, an older install) has something to
    /// lose; a phrase login does not; an OAuth account with no master yet
    /// has nothing to lose.
    #[tokio::test]
    async fn sign_out_local_facts_find_a_master_only_this_computer_holds() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (state, pool) = legacy_signed_in_device(tmp.path()).await;
        assert_eq!(sign_out_local_facts(&state, ACCOUNT).await, (true, true));

        // A phrase login holds its own way back.
        state.auth.lock().unwrap().capabilities = crate::auth::state::AuthCapabilities::Full;
        assert!(!sign_out_local_facts(&state, ACCOUNT).await.0);

        // OAuth with no master anywhere: nothing to lose.
        let other = "5SignOutCheckAccountWithNoMasterYet000000000000";
        let fresh = AppState::new();
        fresh.set_pool(pool.clone());
        fresh.set_active_account(other, crate::auth::state::AuthCapabilities::OAuthOnly).unwrap();
        assert_eq!(sign_out_local_facts(&fresh, other).await, (true, false));

        // Only a master cached for the session still counts.
        fresh.auth.lock().unwrap().cache_session_mnemonic(other, MASTER.into());
        assert_eq!(sign_out_local_facts(&fresh, other).await, (true, true));
    }
}
