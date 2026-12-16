//! HCFS configuration CRUD operations.
//!
//! Contains commands and helpers for reading and writing HCFS server
//! configuration (server URL, drive password, bearer token) in the database.
//! Drive passwords are encrypted at rest using ChaCha20-Poly1305 with an
//! HKDF-derived key from the user's BIP-39 mnemonic.

use tracing::debug;

use crate::auth::account_key::account_key;
use crate::crypto::store;
use crate::error::Result;
use hcfs_client::client::HcfsClientConfig;
use sqlx::sqlite::SqlitePool;
use zeroize::Zeroizing;

/// Whether HCFS clients should accept invalid TLS certificates.
///
/// `true` only in debug builds so local development against a self-signed
/// HCFS server works without manual trust store setup. Release builds verify
/// certificates the same way every other `reqwest::Client` in the codebase
/// does, protecting bearer tokens and sync metadata from MITM tampering on
/// the path to the regional `*-arion.hippius.com` endpoints.
pub(crate) const ACCEPT_INVALID_CERTS: bool = cfg!(debug_assertions);

/// The legacy single-region production URL that older builds wrote into
/// `hcfs_config.server_url` (and that the FE used to seed in the setup
/// dialog). hcfs-client's region-probe behavior triggers when `base_url`
/// is empty — a non-empty URL is treated as an explicit override and skips
/// the probe. To opt every existing user into the EU/US race without a DB
/// migration, we treat this exact legacy value as the auto-detect sentinel
/// and rewrite it to an empty string before handing the config to
/// hcfs-client. Users who explicitly chose a different URL keep that
/// override; users who never customised stop hitting the single legacy
/// region.
const LEGACY_SINGLE_REGION_URL: &str = "https://arion.hippius.com";

/// Normalise a server URL read from the DB or supplied by the FE so that
/// hcfs-client's region probe fires when the user is on the legacy default.
///
/// Returns `""` for the empty input AND for [`LEGACY_SINGLE_REGION_URL`];
/// any other value is passed through untouched. The empty string is the
/// signal hcfs-client uses to enable [`hcfs_client::client::region::pick_fastest`]
/// — see `client/mod.rs::resolve_base_url` upstream.
pub(crate) fn normalize_for_region_probe(server_url: &str) -> String {
    if server_url.is_empty() || server_url == LEGACY_SINGLE_REGION_URL {
        String::new()
    } else {
        server_url.to_string()
    }
}

/// Reject a `server_url` that isn't a plausible HCFS endpoint before it is
/// persisted (audit H-5). The stored value becomes the client `base_url` and
/// the account's API bearer token is sent to it as a header on every request,
/// so an unvalidated URL is an SSRF + token-exfiltration vector. Rules:
/// - empty string is allowed — it is the region auto-detect sentinel (hcfs-client
///   races the regional endpoints itself; there is no single URL to hit);
/// - otherwise the URL must parse and use `https`;
/// - plain `http` is permitted ONLY for loopback hosts in debug builds (local dev).
///
/// # Errors
/// Returns [`crate::error::AppError::Validation`] for an unparseable URL or a
/// non-`https` scheme (outside the debug-loopback exception).
fn validate_server_url(server_url: &str) -> Result<()> {
    if server_url.is_empty() {
        return Ok(());
    }
    let parsed = reqwest::Url::parse(server_url).map_err(|e| crate::error::AppError::Validation(format!("Invalid HCFS server URL: {e}")))?;
    let is_loopback = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "::1"));
    match parsed.scheme() {
        "https" => Ok(()),
        "http" if cfg!(debug_assertions) && is_loopback => Ok(()),
        _ => Err(crate::error::AppError::Validation(
            "HCFS server URL must use https (http is allowed only for localhost in debug builds)".into(),
        )),
    }
}

/// Resolve the `/health` URL for the init-time connectivity diagnostic, or
/// `None` when the drive is in region auto-detect mode.
///
/// The probe is a best-effort log line (see `check_init_server_health`). In
/// auto-detect mode there is no single endpoint to hit — hcfs-client races the
/// regional `/health` endpoints itself — so a blank base would only build the
/// relative URL `"/health"`, which `reqwest` rejects with "relative URL
/// without a base", logging a spurious failure every launch. Deciding via
/// [`normalize_for_region_probe`] keeps this identical to the engine's own
/// auto-detect rule, so a legacy-single-region user is treated as auto-detect
/// here too rather than probing an endpoint that may no longer exist.
pub(crate) fn health_probe_url(server_url: &str) -> Option<String> {
    let base = normalize_for_region_probe(server_url);
    if base.is_empty() { None } else { Some(format!("{base}/health")) }
}

/// HCFS server configuration returned by `get_hcfs_config`.
#[derive(serde::Serialize, Clone)]
pub struct HcfsConfigResult {
    pub server_url: String,
    pub has_password: bool,
}

/// Loaded sync configuration from the database for a single label.
pub(crate) struct SyncConfig {
    pub sync_path: String,
    /// Plaintext drive password (the user's unified recovery password). Held in
    /// `Zeroizing` so it is scrubbed from the heap on drop rather than lingering
    /// for the lifetime of the config across the whole sync-init call graph.
    pub drive_password: Zeroizing<String>,
    pub server_url: String,
}

/// Save the drive password (and server URL) the user just chose.
///
/// The password is never written unencrypted: see [`store_drive_password`].
#[tauri::command]
pub async fn save_hcfs_config(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: String,
    server_url: String,
    drive_password: String,
) -> Result<()> {
    let account_id = state.require_session_account(&account_id)?;
    store_drive_password(&state, &account_id, &server_url, Zeroizing::new(drive_password), None).await
}

/// A save refused because this computer's saved key does not open with the
/// password typed.
pub(crate) const DRIVE_PASSWORD_MUST_OPEN_SAVED_KEY: &str =
    "Enter the password you already use to unlock Hippius on this computer. Nothing was changed.";

/// Store a drive password the user chose, encrypted under the account's
/// master. It is never written unencrypted:
///
/// - With a master (`supplied_master`, else whatever this session can
///   resolve): written encrypted, once this computer's saved key opens with
///   the password (saved under it when there is none; refused otherwise).
/// - The account has a master on this computer that this session cannot
///   open (the saved key or an encrypted row exists): the saved key is tried
///   with the typed password. When that opens it, the seed is proven and
///   installed exactly as `unlock_with_local_password` does
///   ([`crate::recovery::adopt_local_master`]) and the password written
///   encrypted. When the key does not open, or its seed does not prove, it
///   is refused with
///   `NotReady(MasterMnemonicUnrecoverable)`, which the frontend answers by
///   offering to unlock; nothing is written.
/// - No master exists yet (first drive setup on an OAuth account, before
///   `ensure_sync_mnemonic` mints or recovers one): held in memory only
///   ([`crate::auth::state::AuthInfo::pending_drive_password`]) and written
///   encrypted by `sync::mnemonic::flush_pending_drive_password` once the
///   master exists. Nothing reaches disk before then, so a quit first leaves
///   no trace and the next setup asks again.
pub(crate) async fn store_drive_password(
    state: &crate::app_state::AppState,
    account_id: &str,
    server_url: &str,
    password: Zeroizing<String>,
    supplied_master: Option<&str>,
) -> Result<()> {
    validate_server_url(server_url)?;
    let pool = state.pool()?;
    let master = match supplied_master {
        Some(m) => Some(Zeroizing::new(m.to_string())),
        None => master_for_sealing(state, account_id).await,
    };
    let master = match master {
        Some(m) => m,
        None if crate::sync::mnemonic::has_existing_mnemonic_state(pool, account_id).await? => {
            // Serialized with the recovery commands: this is an unlock.
            let _recovery_guard = state.recovery_lock.lock().await;
            let Some(m) = crate::sync::mnemonic::open_saved_master_with(account_id, &password).await else {
                return Err(crate::error::AppError::NotReady(crate::error::NotReadyKind::MasterMnemonicUnrecoverable));
            };
            // The password typed opens this computer's saved key, so this is
            // the same unlock `unlock_with_local_password` performs, and it
            // runs the same code: the seed must be proven this account's
            // before it is cached or anything is written under it, and a
            // proven one resolves the recovery gate and is kept in the OS
            // keychain for the next launch. Nothing is written on a refusal.
            // A seed the proof refuses is answered like a locked key: the
            // banner's Unlock dialog is where that refusal is worded for the
            // user, with its way forward. A failed check (no connection)
            // keeps its own error so the save can be retried.
            match crate::recovery::adopt_local_master(state, account_id, &m, &password).await {
                Ok(()) => {}
                Err(crate::error::AppError::Validation(reason)) => {
                    tracing::warn!(%reason, "drive password not saved: the saved key on this computer did not pass the account check");
                    return Err(crate::error::AppError::NotReady(crate::error::NotReadyKind::MasterMnemonicUnrecoverable));
                }
                Err(e) => return Err(e),
            }
            m
        }
        None => {
            if !state.auth.lock()?.hold_pending_drive_password(account_id, server_url, password) {
                return Err(crate::error::AppError::Auth("Requested account is not the active session account".into()));
            }
            return Ok(());
        }
    };
    // The saved key on this computer must open with the password the row
    // will hold, or the next sign-in (which leaves only the row and the file)
    // could not open it with that password. Writes the file when there is
    // none; refuses a password the existing file does not open to this
    // master. A caller-supplied master is exempt: `setup_and_init_sync`
    // writes the file under the new password itself. A master the login
    // proves (it derives the account) re-saves the file under the new
    // password instead: refusing would leave a user who forgot the old one
    // unable to set up sync at all.
    if supplied_master.is_none()
        && !crate::sync::mnemonic::master_file_holds_master(account_id, &password, &master).await?
        && !crate::sync::mnemonic::reseal_master_file_if_proven(account_id, &password, &master).await?
    {
        return Err(crate::error::AppError::Validation(DRIVE_PASSWORD_MUST_OPEN_SAVED_KEY.into()));
    }
    save_hcfs_config_internal(pool, account_id, server_url, &password, &master).await?;
    // The row now holds the password; a copy held from an earlier save
    // before the master existed is superseded.
    state.auth.lock()?.forget_pending_drive_password(account_id, None);
    Ok(())
}

/// Internal helper that accepts a pool reference directly.
/// Used by both the Tauri command and other internal callers.
pub(crate) async fn get_hcfs_config_internal(pool: &SqlitePool, account_id: &str) -> Result<HcfsConfigResult> {
    let db = pool;
    let owner = account_key(account_id);

    let result: Option<(String, String, i32)> = sqlx::query_as(
        r"
        SELECT server_url, drive_password, COALESCE(encryption_version, 0)
        FROM hcfs_config WHERE owner = ?
        ",
    )
    .bind(&owner)
    .fetch_optional(db)
    .await?;

    match result {
        Some((server_url, password, enc_ver)) => Ok(HcfsConfigResult {
            server_url,
            has_password: enc_ver > 0 || !password.is_empty(),
        }),
        None => Ok(HcfsConfigResult {
            server_url: String::new(),
            has_password: false,
        }),
    }
}

#[tauri::command]
pub async fn get_hcfs_config(state: tauri::State<'_, crate::app_state::AppState>, account_id: String) -> Result<HcfsConfigResult> {
    let account_id = state.require_session_account(&account_id)?;
    session_hcfs_config(&state, &account_id).await
}

/// [`get_hcfs_config_internal`] as this session sees it: a drive password
/// held in memory until the master exists counts as set. Every "has the user
/// chosen a drive password?" question goes through here (the IPC, capture
/// setup, the migration flow), so none of them asks again for one just given.
pub(crate) async fn session_hcfs_config(state: &crate::app_state::AppState, account_id: &str) -> Result<HcfsConfigResult> {
    let stored = get_hcfs_config_internal(state.pool()?, account_id).await?;
    let pending = state.auth.lock()?.pending_drive_password_for(account_id);
    Ok(with_pending(stored, pending.as_ref()))
}

/// A password held in memory until the master exists counts as set: the
/// setup dialogs that ask for it must not ask again in the same session.
fn with_pending(stored: HcfsConfigResult, pending: Option<&crate::auth::state::PendingDrivePassword>) -> HcfsConfigResult {
    match pending {
        Some(p) if !stored.has_password => HcfsConfigResult {
            server_url: p.server_url.clone(),
            has_password: true,
        },
        _ => stored,
    }
}

/// Reads the drive password from `hcfs_config`, decrypting if necessary.
///
/// When `mnemonic` is `Some`, encrypted passwords (encryption_version=1) are
/// decrypted. When `None`, only plaintext passwords (encryption_version=0) are
/// returned — encrypted rows produce an error. This allows mnemonic-recovery
/// code paths (which don't yet have the mnemonic) to still read pre-migration
/// plaintext passwords.
///
/// Returns the plaintext in `Zeroizing` so callers hold the secret in
/// scrubbed-on-drop memory; the decrypt path forwards `store::decrypt`'s own
/// `Zeroizing` directly instead of cloning it into a bare `String`.
pub(crate) async fn get_drive_password(pool: &SqlitePool, account_id: &str, mnemonic: Option<&str>) -> Result<Zeroizing<String>> {
    let db = pool;
    let owner = account_key(account_id);

    let result: Option<(String, i32)> = sqlx::query_as(
        r"
        SELECT drive_password, COALESCE(encryption_version, 0)
        FROM hcfs_config WHERE owner = ?
        ",
    )
    .bind(&owner)
    .fetch_optional(db)
    .await?;

    // A missing `hcfs_config` row is a NotFound (the entity doesn't exist),
    // not the FE-silenced NotReady(ConfigMissing): most callers probe this with
    // `if let Ok(..)`, but the few that propagate it must keep it surfaced and
    // with its verbatim message — NotReady would both reword it and risk the
    // FE's `isExpectedNoSessionError` swallowing it.
    let (raw_password, enc_ver) = result.ok_or_else(|| crate::error::AppError::NotFound("HCFS config not found".into()))?;

    match (enc_ver, mnemonic) {
        (0, _) => Ok(Zeroizing::new(raw_password)),
        (1, Some(m)) => {
            let key = store::drive_password_key(m, account_id)?;
            Ok(store::decrypt(&key, &raw_password)?)
        }
        // v2 (audit R-33): same key, with the account id bound as AAD.
        (2, Some(m)) => {
            let key = store::drive_password_key(m, account_id)?;
            Ok(store::decrypt_with_aad(&key, &raw_password, account_id.as_bytes())?)
        }
        (1 | 2, None) => Err(crate::error::AppError::Crypto(
            "Drive password is encrypted but no mnemonic available for decryption".into(),
        )),
        (v, _) => Err(crate::error::AppError::Crypto(format!("unknown drive password encryption_version: {v}"))),
    }
}

/// The account's master, if this session can produce it, for sealing a
/// drive password about to be saved.
///
/// Resolved through [`crate::sync::mnemonic::get_mnemonic_for_account`] (the
/// session cache first, then the on-disk fallbacks, which seal a plaintext
/// row they open and cache the master). `None` when there is no master yet
/// (first drive setup on an OAuth account before `ensure_sync_mnemonic` has
/// minted or recovered one) or this device cannot open it without the unlock
/// password; [`store_drive_password`] tells the two apart.
pub(crate) async fn master_for_sealing(state: &crate::app_state::AppState, account_id: &str) -> Option<Zeroizing<String>> {
    crate::sync::mnemonic::get_mnemonic_for_account(state, account_id)
        .await
        .ok()
        .filter(|m| !m.is_empty())
}

/// Encrypt `drive_password` for the `hcfs_config` row (`encryption_version`
/// 2: AEAD under the master-derived key with the account id bound as AAD,
/// audit R-33).
///
/// There is no plaintext branch: the drive password opens
/// `master_enc_mnemonic.json`, so a plaintext row would rebuild the master
/// with nobody signed in. Before a master exists the password is held in
/// memory instead ([`store_drive_password`]). Plaintext (version 0) rows
/// from older builds are still read and are encrypted by
/// `sync::mnemonic::seal_plaintext_drive_password`.
fn seal_for_storage(account_id: &str, drive_password: &str, master: &str) -> Result<String> {
    let key = store::drive_password_key(master, account_id)?;
    store::encrypt_with_aad(&key, drive_password, account_id.as_bytes())
}

/// Read the sync path for a specific label from the database.
pub(crate) async fn get_sync_path_for_label(pool: &SqlitePool, account_id: &str, label: &str) -> Result<String> {
    let db = pool;
    let owner = account_key(account_id);

    let result: Option<(String,)> = sqlx::query_as("SELECT path FROM sync_paths WHERE owner = ? AND label = ?")
        .bind(&owner)
        .bind(label)
        .fetch_optional(db)
        .await?;

    result
        .map(|(path,)| path)
        .ok_or_else(|| crate::error::AppError::NotReady(crate::error::NotReadyKind::SyncSetup))
}

/// Construct an `HcfsClientConfig` from the common connection parameters.
///
/// `identity` is the drive's WIRE identity: for an own drive it carries the
/// session account + `folder_hash(label)` (today's values), for a member
/// drive the OWNER's ss58 + the owner's folder hash plus the
/// `shared_drive_member` flag hcfs-client uses to sign/route member requests.
/// Per-label callers must obtain it from
/// [`crate::sync::identity::resolve_drive_identity`] (resolved ONCE per
/// operation); structurally own-drive callers construct it via
/// [`DriveIdentity::own`] with a comment saying why the resolver is not
/// needed there.
pub(crate) fn build_hcfs_config(server_url: &str, bearer_token: &str, identity: &crate::sync::identity::DriveIdentity) -> HcfsClientConfig {
    HcfsClientConfig {
        base_url: server_url.to_string(),
        bearer_token: bearer_token.to_string(),
        accept_invalid_certs: ACCEPT_INVALID_CERTS,
        billing_bypass_token: None,
        // Internal to hcfs's own e2e-live CI lane; never set by an app.
        edge_ci_secret: None,
        ss58_address: identity.wire_ss58.clone(),
        folder_hash: identity.wire_folder_hash.clone(),
        // `None` selects hcfs-client's `DEFAULT_READ_TIMEOUT_SECS` (60s).
        // The desktop has no reason to override yet — set explicitly only
        // if a deployment profile needs a different per-read deadline.
        read_timeout_ms: None,
        shared_drive_member: identity.is_member,
    }
}

/// Read the sync path, drive password, and server URL from the DB.
pub(crate) async fn load_sync_config(pool: &SqlitePool, account_id: &str, label: &str, mnemonic: &str) -> Result<SyncConfig> {
    let sync_path = get_sync_path_for_label(pool, account_id, label).await?;
    debug!("Sync path: {}, label: {}", sync_path, label);

    let drive_password = get_drive_password(pool, account_id, Some(mnemonic)).await?;
    let config = get_hcfs_config_internal(pool, account_id).await?;

    // Empty string is hcfs-client's "race the regional endpoints and pick
    // the faster one" sentinel. We rewrite the legacy single-region URL
    // to empty too — see normalize_for_region_probe.
    let server_url = normalize_for_region_probe(&config.server_url);
    debug!(
        "Server URL: {}",
        if server_url.is_empty() { "<auto-detect>" } else { server_url.as_str() }
    );

    Ok(SyncConfig {
        sync_path,
        drive_password,
        server_url,
    })
}

/// Write the drive password, encrypted under `master`, replacing whatever the
/// row held. The `encryption_version` is the literal 2 in the SQL, so no
/// caller can write a plaintext row (pinned by `tests/auth_wiring_pins.rs`).
pub(crate) async fn save_hcfs_config_internal(
    pool: &sqlx::SqlitePool,
    account_id: &str,
    server_url: &str,
    drive_password: &str,
    master: &str,
) -> Result<()> {
    // Same SSRF/token-exfil gate as the `save_hcfs_config` command (audit H-5).
    validate_server_url(server_url)?;
    let owner = account_key(account_id);
    let stored_password = seal_for_storage(account_id, drive_password, master)?;

    sqlx::query(
        r"
        INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, ?, ?, 2)
        ON CONFLICT(owner) DO UPDATE SET
            server_url = excluded.server_url,
            drive_password = excluded.drive_password,
            encryption_version = 2
        ",
    )
    .bind(&owner)
    .bind(server_url)
    .bind(&stored_password)
    .execute(pool)
    .await?;
    Ok(())
}

/// Like [`save_hcfs_config_internal`], but only fills a row that holds no
/// encrypted password (absent, empty, or a plaintext one from an older
/// build). Returns whether it wrote. Used for a password held in memory
/// until the master existed: an encrypted row written since (the recovery
/// password from signup, unlock or rotation) is the canonical one and wins,
/// decided inside the one statement so a concurrent write cannot be lost.
pub(crate) async fn save_hcfs_config_if_unset(
    pool: &sqlx::SqlitePool,
    account_id: &str,
    server_url: &str,
    drive_password: &str,
    master: &str,
) -> Result<bool> {
    validate_server_url(server_url)?;
    let owner = account_key(account_id);
    let stored_password = seal_for_storage(account_id, drive_password, master)?;

    let done = sqlx::query(
        r"
        INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, ?, ?, 2)
        ON CONFLICT(owner) DO UPDATE SET
            server_url = excluded.server_url,
            drive_password = excluded.drive_password,
            encryption_version = 2
        WHERE COALESCE(hcfs_config.encryption_version, 0) = 0
        ",
    )
    .bind(&owner)
    .bind(server_url)
    .bind(&stored_password)
    .execute(pool)
    .await?;
    Ok(done.rows_affected() > 0)
}

#[cfg(test)]
mod tests {
    use super::*;

    // ── get_drive_password ──────────────────────────────────────────

    /// Pin the taxonomy: a missing `hcfs_config` row surfaces as `NotFound`
    /// (typed + surfaced, verbatim message), not the old catch-all `Other` and
    /// not the FE-silenced `NotReady(ConfigMissing)`.
    #[tokio::test]
    async fn get_drive_password_missing_config_is_not_found() {
        use sqlx::sqlite::SqlitePool;
        let pool = SqlitePool::connect("sqlite::memory:").await.expect("open in-memory db");
        sqlx::query(
            "CREATE TABLE hcfs_config (
                owner TEXT NOT NULL UNIQUE,
                drive_password TEXT NOT NULL DEFAULT '',
                encryption_version INTEGER NOT NULL DEFAULT 0
            )",
        )
        .execute(&pool)
        .await
        .unwrap();

        // No row for this account → the missing-config branch.
        let Err(err) = get_drive_password(&pool, "5SomeAccountWithNoConfigRow000000000000000", None).await else {
            panic!("a missing hcfs_config row must error");
        };
        assert!(
            matches!(err, crate::error::AppError::NotFound(_)),
            "missing hcfs_config must surface as NotFound, got {err:?}"
        );
    }

    // ── build_hcfs_config ───────────────────────────────────────────

    #[test]
    fn build_hcfs_config_sets_all_fields() {
        let cfg = build_hcfs_config(
            "https://example.com",
            "tok123",
            &crate::sync::identity::DriveIdentity::own("5GrwvaEF", "abcd1234"),
        );
        assert_eq!(cfg.base_url, "https://example.com");
        assert_eq!(cfg.bearer_token, "tok123");
        assert_eq!(cfg.ss58_address, "5GrwvaEF");
        assert_eq!(cfg.folder_hash, "abcd1234");
        assert_eq!(cfg.accept_invalid_certs, ACCEPT_INVALID_CERTS);
        assert!(cfg.billing_bypass_token.is_none());
        assert!(!cfg.shared_drive_member, "an own-drive identity must not set the member flag");
    }

    /// A member identity carries the OWNER's wire pair verbatim and flips
    /// `shared_drive_member` — the field hcfs-client keys member request
    /// signing/routing on. This is the one place the flag is set; every
    /// construction site now flows through this helper.
    #[test]
    fn build_hcfs_config_threads_member_identity() {
        let identity = crate::sync::identity::DriveIdentity {
            wire_ss58: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty".to_string(),
            wire_folder_hash: "0123456789abcdef".to_string(),
            is_member: true,
        };
        let cfg = build_hcfs_config("https://example.com", "member-token", &identity);
        assert_eq!(cfg.ss58_address, identity.wire_ss58, "member config must carry the OWNER's ss58");
        assert_eq!(
            cfg.folder_hash, identity.wire_folder_hash,
            "member config must carry the OWNER's folder hash"
        );
        assert!(cfg.shared_drive_member, "member identity must set the member flag");
    }

    #[test]
    fn build_hcfs_config_preserves_empty_strings() {
        let cfg = build_hcfs_config("", "", &crate::sync::identity::DriveIdentity::own("", ""));
        assert_eq!(cfg.base_url, "");
        assert_eq!(cfg.bearer_token, "");
        assert_eq!(cfg.ss58_address, "");
        assert_eq!(cfg.folder_hash, "");
    }

    // ── normalize_for_region_probe ──────────────────────────────────

    /// Empty input is the canonical auto-detect sentinel: hcfs-client
    /// reads `base_url=""` as "race the regional endpoints."
    #[test]
    fn normalize_passes_empty_through() {
        assert_eq!(normalize_for_region_probe(""), "");
    }

    /// The legacy single-region URL gets rewritten to empty so existing
    /// users transparently opt into auto-detect. Without this, every
    /// upgrading user stays pinned to the legacy region forever.
    #[test]
    fn normalize_rewrites_legacy_single_region_to_empty() {
        assert_eq!(normalize_for_region_probe(LEGACY_SINGLE_REGION_URL), "");
        assert_eq!(normalize_for_region_probe("https://arion.hippius.com"), "");
    }

    /// Any other value (regional URL the probe might have written back, a
    /// self-hosted server, an internal staging endpoint) is an explicit
    /// user override — pass through verbatim.
    #[test]
    fn normalize_passes_explicit_overrides_through() {
        assert_eq!(
            normalize_for_region_probe("https://eu-central-1-arion.hippius.com"),
            "https://eu-central-1-arion.hippius.com"
        );
        assert_eq!(
            normalize_for_region_probe("https://us-east-1-arion.hippius.com"),
            "https://us-east-1-arion.hippius.com"
        );
        assert_eq!(
            normalize_for_region_probe("https://my-self-hosted.example"),
            "https://my-self-hosted.example"
        );
        assert_eq!(normalize_for_region_probe("http://localhost:8080"), "http://localhost:8080");
    }

    /// Trailing slash variant of the legacy URL is NOT rewritten — the
    /// rewrite is exact-match by design. Trailing-slash mismatches in
    /// stored URLs would have been user-typed customisations, and the
    /// safest assumption is "respect what the user typed."
    #[test]
    fn normalize_is_exact_match_for_legacy() {
        assert_eq!(normalize_for_region_probe("https://arion.hippius.com/"), "https://arion.hippius.com/");
    }

    // ── health_probe_url ────────────────────────────────────────────

    /// Auto-detect mode (empty base) yields no probe URL — the caller skips
    /// the probe instead of asking reqwest to GET the relative URL "/health".
    #[test]
    fn health_probe_url_is_none_for_empty() {
        assert_eq!(health_probe_url(""), None);
    }

    /// The legacy single-region URL is auto-detect too (mirrors
    /// `normalize_for_region_probe`), so it must not probe a possibly-dead
    /// endpoint — this is the case that produced the spurious launch warning.
    #[test]
    fn health_probe_url_is_none_for_legacy_single_region() {
        assert_eq!(health_probe_url(LEGACY_SINGLE_REGION_URL), None);
        assert_eq!(health_probe_url("https://arion.hippius.com"), None);
    }

    /// An explicit override resolves to that endpoint's `/health` path.
    #[test]
    fn health_probe_url_appends_health_to_explicit_override() {
        assert_eq!(
            health_probe_url("https://eu-central-1-arion.hippius.com"),
            Some("https://eu-central-1-arion.hippius.com/health".to_string())
        );
        assert_eq!(
            health_probe_url("http://localhost:8080"),
            Some("http://localhost:8080/health".to_string())
        );
    }

    /// The trailing-slash legacy variant is an explicit override (exact-match
    /// rewrite, per `normalize_is_exact_match_for_legacy`), so it DOES probe —
    /// pinning that `health_probe_url` defers its auto-detect decision wholly
    /// to `normalize_for_region_probe` rather than re-implementing it.
    #[test]
    fn health_probe_url_follows_normalize_exact_match() {
        assert_eq!(
            health_probe_url("https://arion.hippius.com/"),
            Some("https://arion.hippius.com//health".to_string())
        );
    }

    // ── saving the drive password seals it whenever a master exists ──

    const SAVE_ACCOUNT: &str = "5SaveHcfsConfigSealsTheDrivePassword00000000000";
    const SAVE_MASTER: &str = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

    /// Production schema, an active session for `SAVE_ACCOUNT`, managed by a
    /// mock app so the IPC commands can be called as Tauri calls them.
    async fn save_app() -> (tauri::App<tauri::test::MockRuntime>, SqlitePool) {
        use tauri::Manager;
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        crate::utils::schema::ensure_table_schema(&pool).await.unwrap();
        let state = crate::app_state::AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(SAVE_ACCOUNT, crate::auth::state::AuthCapabilities::OAuthOnly)
            .unwrap();
        let app = tauri::test::mock_app();
        app.manage(state);
        (app, pool)
    }

    async fn saved_row(pool: &SqlitePool) -> (String, i32) {
        sqlx::query_as("SELECT drive_password, encryption_version FROM hcfs_config WHERE owner = ?")
            .bind(account_key(SAVE_ACCOUNT))
            .fetch_one(pool)
            .await
            .unwrap()
    }

    #[test]
    fn seal_for_storage_always_encrypts() {
        let sealed = seal_for_storage(SAVE_ACCOUNT, "pw", SAVE_MASTER).unwrap();
        assert_ne!(sealed, "pw");
        let key = store::drive_password_key(SAVE_MASTER, SAVE_ACCOUNT).unwrap();
        assert_eq!(&*store::decrypt_with_aad(&key, &sealed, SAVE_ACCOUNT.as_bytes()).unwrap(), "pw");
    }

    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn save_hcfs_config_seals_with_the_session_master() {
        use tauri::Manager;
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (app, pool) = save_app().await;
        app.state::<crate::app_state::AppState>()
            .auth
            .lock()
            .unwrap()
            .cache_session_mnemonic(SAVE_ACCOUNT, SAVE_MASTER.to_string());

        save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "drive pw".into())
            .await
            .unwrap();

        let (stored, version) = saved_row(&pool).await;
        assert_eq!(version, 2);
        assert_ne!(stored, "drive pw");
        assert_eq!(
            get_drive_password(&pool, SAVE_ACCOUNT, Some(SAVE_MASTER)).await.unwrap().as_str(),
            "drive pw"
        );
        // With no saved key on this computer it is saved under the password
        // first, so the row never depends on a master kept only in memory.
        let path = crate::sync::mnemonic::master_mnemonic_path(SAVE_ACCOUNT).unwrap();
        assert_eq!(hcfs_client::auth::recover_mnemonic(&path, "drive pw").unwrap().to_string(), SAVE_MASTER);
    }

    /// A mnemonic-login master proves itself (it derives the account), so a
    /// saved key under a password the user no longer has is re-saved under
    /// the new one instead of refusing every save: otherwise sync could never
    /// be set up on this computer again.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_login_proven_master_reseals_a_saved_key_under_a_forgotten_password() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (_pair, account, _eth, _eth_addr) = crate::auth::service::derive_keys(SAVE_MASTER).unwrap();
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        crate::utils::schema::ensure_table_schema(&pool).await.unwrap();
        let state = crate::app_state::AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(&account, crate::auth::state::AuthCapabilities::OAuthOnly)
            .unwrap();
        state.auth.lock().unwrap().cache_session_mnemonic(&account, SAVE_MASTER.into());
        let path = crate::sync::mnemonic::master_mnemonic_path(&account).unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        hcfs_client::auth::save_encrypted_mnemonic(&path, SAVE_MASTER, "forgotten pw").unwrap();

        store_drive_password(&state, &account, "", Zeroizing::new("new pw".into()), None)
            .await
            .expect("a proven master is never refused");

        assert_eq!(
            hcfs_client::auth::recover_mnemonic(&path, "new pw").unwrap().to_string(),
            SAVE_MASTER,
            "the saved key now opens with the new password"
        );
        assert_eq!(get_drive_password(&pool, &account, Some(SAVE_MASTER)).await.unwrap().as_str(), "new pw");
    }

    /// The master is in hand but this computer's saved key opens with a
    /// different password: writing the new one to the row would leave the
    /// next sign-in (row encrypted, key cached nowhere) unable to open the
    /// key with the password just chosen. Refused, nothing written.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_password_the_saved_key_does_not_open_with_is_refused() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (app, pool) = save_app().await;
        save_master_file("unlock pw", SAVE_MASTER);
        app_state(&app)
            .auth
            .lock()
            .unwrap()
            .cache_session_mnemonic(SAVE_ACCOUNT, SAVE_MASTER.into());

        let err = save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "new pw".into())
            .await
            .unwrap_err();
        assert!(
            matches!(&err, crate::error::AppError::Validation(m) if m == DRIVE_PASSWORD_MUST_OPEN_SAVED_KEY),
            "got {err:?}"
        );
        assert_eq!(row(&pool).await, None);

        // The password the saved key opens with is accepted.
        save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "unlock pw".into())
            .await
            .unwrap();
        assert_eq!(
            get_drive_password(&pool, SAVE_ACCOUNT, Some(SAVE_MASTER)).await.unwrap().as_str(),
            "unlock pw"
        );
    }

    /// A password held in memory is newer than a plaintext row from an older
    /// build: minting the master writes the held one, and the old one does
    /// not win by being encrypted first.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_held_password_wins_over_an_older_plaintext_row_at_the_mint() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (app, pool) = save_app().await;
        sqlx::query("INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, '', 'old pw', 0)")
            .bind(account_key(SAVE_ACCOUNT))
            .execute(&pool)
            .await
            .unwrap();
        save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "new pw".into())
            .await
            .unwrap();
        assert_eq!(held(&app).as_deref(), Some("new pw"));

        crate::sync::mnemonic::ensure_sync_mnemonic(app.state(), SAVE_ACCOUNT.into())
            .await
            .expect("mints the first master");
        let master = app_state(&app).auth.lock().unwrap().mnemonic.clone().unwrap();

        assert_eq!(get_drive_password(&pool, SAVE_ACCOUNT, Some(&master)).await.unwrap().as_str(), "new pw");
        let path = crate::sync::mnemonic::master_mnemonic_path(SAVE_ACCOUNT).unwrap();
        assert_eq!(hcfs_client::auth::recover_mnemonic(&path, "new pw").unwrap().to_string(), *master);
        assert_eq!(held(&app), None);
    }

    /// A held password counts as chosen for every "has the user set a drive
    /// password?" question, not only the setup dialogs' IPC.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_held_password_counts_as_set_for_the_migration_flow() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (app, _pool) = save_app().await;
        let before = crate::sync::migration::start_migration_flow(app.state(), SAVE_ACCOUNT.into())
            .await
            .unwrap();
        assert_eq!(before.next_step, "setup");

        save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "drive pw".into())
            .await
            .unwrap();
        let after = crate::sync::migration::start_migration_flow(app.state(), SAVE_ACCOUNT.into())
            .await
            .unwrap();
        assert_eq!(
            after.next_step, "progress",
            "the setup dialog must not come back for a password just chosen"
        );
    }

    fn app_state(app: &tauri::App<tauri::test::MockRuntime>) -> tauri::State<'_, crate::app_state::AppState> {
        use tauri::Manager;
        app.state::<crate::app_state::AppState>()
    }

    fn held(app: &tauri::App<tauri::test::MockRuntime>) -> Option<String> {
        app_state(app)
            .auth
            .lock()
            .unwrap()
            .pending_drive_password
            .as_ref()
            .map(|p| p.password.to_string())
    }

    async fn row(pool: &SqlitePool) -> Option<(String, i32)> {
        sqlx::query_as("SELECT drive_password, encryption_version FROM hcfs_config WHERE owner = ?")
            .bind(account_key(SAVE_ACCOUNT))
            .fetch_optional(pool)
            .await
            .unwrap()
    }

    fn save_master_file(password: &str, master: &str) {
        let path = crate::sync::mnemonic::master_mnemonic_path(SAVE_ACCOUNT).unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        hcfs_client::auth::save_encrypted_mnemonic(&path, master, password).unwrap();
    }

    use tauri::Manager as _;

    const OTHER_MASTER: &str = "legal winner thank year wave sausage worth useful legal winner thank yellow";

    /// First drive setup before the account has any master: nothing is
    /// written until the master is minted; then the row is encrypted under
    /// it, the saved key opens with the password, and the in-memory copy is
    /// gone.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn first_setup_keeps_the_password_in_memory_until_the_master_exists() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (app, pool) = save_app().await;

        save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "drive pw".into())
            .await
            .unwrap();
        assert_eq!(row(&pool).await, None, "no master yet: nothing written");
        assert_eq!(held(&app).as_deref(), Some("drive pw"));
        assert!(
            get_hcfs_config(app.state(), SAVE_ACCOUNT.into()).await.unwrap().has_password,
            "the setup dialog must not ask again in this session"
        );

        crate::sync::mnemonic::ensure_sync_mnemonic(app.state(), SAVE_ACCOUNT.into())
            .await
            .expect("mints the first master");

        let master = app_state(&app)
            .auth
            .lock()
            .unwrap()
            .mnemonic
            .clone()
            .expect("the minted master is cached");
        assert_eq!(saved_row(&pool).await.1, 2, "written encrypted once the master exists");
        assert_eq!(get_drive_password(&pool, SAVE_ACCOUNT, Some(&master)).await.unwrap().as_str(), "drive pw");
        assert_eq!(held(&app), None, "the in-memory copy is gone once written");
        // The new master is on disk before the row depends on it.
        let master_path = crate::sync::mnemonic::master_mnemonic_path(SAVE_ACCOUNT).unwrap();
        let saved = hcfs_client::auth::recover_mnemonic(&master_path, "drive pw")
            .expect("the minted master is saved under the drive password")
            .to_string();
        assert_eq!(saved, *master);
    }

    /// A quit (or sign-out) before the master exists leaves nothing behind,
    /// and the setup dialog asks again.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn nothing_outlives_a_quit_or_sign_out_before_the_master_exists() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        // SAFETY: test-only process-global flags set to a constant value, the
        // same pattern as `auth::logout::tests`.
        unsafe {
            std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
            std::env::set_var("HIPPIUS_DISABLE_MNEMONIC_KEYCHAIN", "1");
        }
        let (app, pool) = save_app().await;
        save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "drive pw".into())
            .await
            .unwrap();
        assert_eq!(row(&pool).await, None);

        // A restart: a fresh process over the same database.
        let restarted = crate::app_state::AppState::new();
        restarted.set_pool(pool.clone());
        restarted
            .set_active_account(SAVE_ACCOUNT, crate::auth::state::AuthCapabilities::OAuthOnly)
            .unwrap();
        assert!(!get_hcfs_config_internal(&pool, SAVE_ACCOUNT).await.unwrap().has_password);

        crate::auth::logout::auth_logout_internal(&app_state(&app), SAVE_ACCOUNT).await.unwrap();
        assert_eq!(held(&app), None, "sign-out drops the in-memory copy");
        assert_eq!(row(&pool).await, None);
    }

    /// The master exists on this computer but this session cannot open it:
    /// the save is refused with the kind the frontend answers with Unlock,
    /// and nothing is written or changed.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_save_while_the_key_is_locked_is_refused_and_writes_nothing() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (app, pool) = save_app().await;
        save_hcfs_config_internal(&pool, SAVE_ACCOUNT, "", "real pw", SAVE_MASTER).await.unwrap();
        let before = row(&pool).await;

        let err = save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "typed pw".into())
            .await
            .unwrap_err();
        assert!(
            matches!(
                err,
                crate::error::AppError::NotReady(crate::error::NotReadyKind::MasterMnemonicUnrecoverable)
            ),
            "got {err:?}"
        );
        assert_eq!(row(&pool).await, before, "the existing row is unchanged");
        assert_eq!(held(&app), None, "and nothing is held either");

        // Only the saved key on this computer, under another password.
        sqlx::query("DELETE FROM hcfs_config").execute(&pool).await.unwrap();
        save_master_file("real pw", SAVE_MASTER);
        let err = save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "typed pw".into())
            .await
            .unwrap_err();
        assert!(matches!(
            err,
            crate::error::AppError::NotReady(crate::error::NotReadyKind::MasterMnemonicUnrecoverable)
        ));
        assert_eq!(row(&pool).await, None);
    }

    /// The saved key on this computer opens with the typed password (a
    /// device whose database lost the row) and its seed proves to be this
    /// account's: it is installed as an unlock would install it (gate
    /// resolved, kept in the OS keychain), and the password written
    /// encrypted under it.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_password_that_opens_a_proven_saved_key_is_written_encrypted() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        disable_keychains();
        let (_pair, account, _eth, _eth_addr) = crate::auth::service::derive_keys(SAVE_MASTER).unwrap();
        let (state, pool) = locked_state(&account).await;
        let path = crate::sync::mnemonic::master_mnemonic_path(&account).unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        hcfs_client::auth::save_encrypted_mnemonic(&path, SAVE_MASTER, "real pw").unwrap();
        crate::recovery::keychain_mirror::forget(&account);

        store_drive_password(&state, &account, "", Zeroizing::new("real pw".into()), None)
            .await
            .expect("a proven saved key is adopted");

        assert_eq!(get_drive_password(&pool, &account, Some(SAVE_MASTER)).await.unwrap().as_str(), "real pw");
        assert_eq!(state.auth.lock().unwrap().mnemonic.as_deref().map(String::as_str), Some(SAVE_MASTER));
        assert_eq!(
            state.recovery_state(),
            crate::recovery::RecoveryGateState::Resolved,
            "the unlock resolves the gate"
        );
        assert_eq!(
            crate::recovery::keychain_mirror::last(&account).as_deref().map(String::as_str),
            Some(SAVE_MASTER),
            "kept for the next launch"
        );
    }

    /// The saved key opens with the typed password, but nothing on this
    /// computer or the server can show its seed is this account's (no row,
    /// no folder seals, and the seed does not derive the account). The
    /// unlock refuses that, so the save does too: nothing cached, written or
    /// resolved.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_saved_key_the_unlock_would_refuse_is_not_adopted_by_a_save() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        disable_keychains();
        let (state, pool) = locked_state(SAVE_ACCOUNT).await;
        save_master_file("real pw", SAVE_MASTER);

        let unlock = crate::recovery::unlock_with_local_password_inner(&state, SAVE_ACCOUNT, "real pw").await;
        assert!(unlock.is_err(), "the unlock refuses an unproven saved key");

        let save = store_drive_password(&state, SAVE_ACCOUNT, "", Zeroizing::new("real pw".into()), None).await;
        assert!(save.is_err(), "so the save refuses it too");
        assert_eq!(row(&pool).await, None, "nothing written");
        assert!(state.auth.lock().unwrap().mnemonic.is_none(), "nothing cached");
        assert_eq!(
            state.recovery_state(),
            crate::recovery::RecoveryGateState::Pending,
            "the gate stays parked"
        );
    }

    fn disable_keychains() {
        // SAFETY: test-only process-global flags set to a constant value, the
        // same pattern as `auth::logout::tests`.
        unsafe {
            std::env::set_var("HIPPIUS_DISABLE_TOKEN_KEYCHAIN", "1");
            std::env::set_var("HIPPIUS_DISABLE_MNEMONIC_KEYCHAIN", "1");
        }
    }

    /// `account` signed in with nothing cached and the recovery gate parked,
    /// as boot leaves a locked computer.
    async fn locked_state(account: &str) -> (crate::app_state::AppState, SqlitePool) {
        let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
        crate::utils::schema::ensure_table_schema(&pool).await.unwrap();
        let state = crate::app_state::AppState::new();
        state.set_pool(pool.clone());
        state
            .set_active_account(account, crate::auth::state::AuthCapabilities::OAuthOnly)
            .unwrap();
        state.set_recovery_state(crate::recovery::RecoveryGateState::Pending);
        (state, pool)
    }

    /// The saved key opens with the typed password but holds a different
    /// seed from the one the encrypted row was written under (a stale file):
    /// that seed is not this account's master, so it is neither cached nor
    /// used to rewrite the row, and the save is refused toward Unlock.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_saved_key_that_disagrees_with_the_encrypted_row_is_not_adopted() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (app, pool) = save_app().await;
        save_hcfs_config_internal(&pool, SAVE_ACCOUNT, "", "real pw", SAVE_MASTER).await.unwrap();
        save_master_file("typed pw", OTHER_MASTER);
        let before = row(&pool).await;

        let err = save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "typed pw".into())
            .await
            .unwrap_err();
        assert!(
            matches!(
                err,
                crate::error::AppError::NotReady(crate::error::NotReadyKind::MasterMnemonicUnrecoverable)
            ),
            "got {err:?}"
        );
        assert_eq!(row(&pool).await, before, "the row under the real master is untouched");
        assert_eq!(
            get_drive_password(&pool, SAVE_ACCOUNT, Some(SAVE_MASTER)).await.unwrap().as_str(),
            "real pw"
        );
        assert!(app_state(&app).auth.lock().unwrap().mnemonic.is_none(), "the stale seed is not cached");
    }

    /// An encrypted row written after the in-memory save (the recovery
    /// password from signup or unlock) is the canonical one: the held copy
    /// is dropped, not written over it.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn a_held_password_never_replaces_an_encrypted_row_written_since() {
        let tmp = tempfile::TempDir::new().unwrap();
        let _home = crate::test_helpers::set_test_home(tmp.path());
        let (app, pool) = save_app().await;
        save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "held pw".into())
            .await
            .unwrap();
        save_hcfs_config_internal(&pool, SAVE_ACCOUNT, "", "recovery pw", SAVE_MASTER)
            .await
            .unwrap();
        app_state(&app)
            .auth
            .lock()
            .unwrap()
            .cache_session_mnemonic(SAVE_ACCOUNT, SAVE_MASTER.into());

        crate::sync::mnemonic::get_mnemonic_for_account(&app_state(&app), SAVE_ACCOUNT)
            .await
            .unwrap();

        assert_eq!(
            get_drive_password(&pool, SAVE_ACCOUNT, Some(SAVE_MASTER)).await.unwrap().as_str(),
            "recovery pw"
        );
        assert_eq!(held(&app), None);
    }

    /// No input combination makes a save write a plaintext row: whatever a
    /// save changes, it changes to version 2.
    #[tokio::test]
    #[expect(clippy::await_holding_lock, reason = "HOME_LOCK on a current-thread runtime; see test_helpers.rs")]
    async fn no_save_writes_a_plaintext_row() {
        #[derive(Debug, Clone, Copy)]
        enum Row {
            Absent,
            Seeded,
            Legacy,
            Encrypted,
        }
        #[derive(Debug, Clone, Copy)]
        enum File {
            Absent,
            OpensWithTyped,
            OtherPassword,
        }
        for cached in [false, true] {
            for start in [Row::Absent, Row::Seeded, Row::Legacy, Row::Encrypted] {
                for file in [File::Absent, File::OpensWithTyped, File::OtherPassword] {
                    for via_setup in [false, true] {
                        let tmp = tempfile::TempDir::new().unwrap();
                        let _home = crate::test_helpers::set_test_home(tmp.path());
                        let (app, pool) = save_app().await;
                        let owner = account_key(SAVE_ACCOUNT);
                        match start {
                            Row::Absent => {}
                            Row::Seeded => crate::recovery::seed_hcfs_server_url_if_missing(&pool, SAVE_ACCOUNT).await.unwrap(),
                            Row::Legacy => {
                                sqlx::query(
                                    "INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, '', 'old pw', 0)",
                                )
                                .bind(&owner)
                                .execute(&pool)
                                .await
                                .unwrap();
                            }
                            Row::Encrypted => save_hcfs_config_internal(&pool, SAVE_ACCOUNT, "", "old pw", SAVE_MASTER).await.unwrap(),
                        }
                        match file {
                            File::Absent => {}
                            File::OpensWithTyped => save_master_file("typed pw", SAVE_MASTER),
                            File::OtherPassword => save_master_file("other pw", OTHER_MASTER),
                        }
                        if cached {
                            app_state(&app)
                                .auth
                                .lock()
                                .unwrap()
                                .cache_session_mnemonic(SAVE_ACCOUNT, SAVE_MASTER.into());
                        }
                        let before = row(&pool).await;
                        let _ = if via_setup {
                            store_drive_password(&app_state(&app), SAVE_ACCOUNT, "", Zeroizing::new("typed pw".into()), None).await
                        } else {
                            save_hcfs_config(app.state(), SAVE_ACCOUNT.into(), String::new(), "typed pw".into()).await
                        };
                        // Whatever resolves the master next (sync init) flushes a held copy.
                        let _ = crate::sync::mnemonic::get_mnemonic_for_account(&app_state(&app), SAVE_ACCOUNT).await;
                        let after = row(&pool).await;
                        if after != before {
                            let (stored, version) = after.clone().unwrap();
                            assert_eq!(
                                version, 2,
                                "cached={cached} start={start:?} file={file:?} setup={via_setup}: wrote {after:?}"
                            );
                            assert_ne!(stored, "typed pw");
                        }
                        assert_ne!(
                            after.as_ref().map(|r| r.0.as_str()),
                            Some("typed pw"),
                            "cached={cached} start={start:?} file={file:?}: the typed password reached disk in plaintext"
                        );
                    }
                }
            }
        }
    }
}
