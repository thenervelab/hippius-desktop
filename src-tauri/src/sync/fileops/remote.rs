//! Tauri IPC commands for browsing remote folder contents and downloading
//! individual files without starting a full sync.
//!
//! Delegates to `hcfs_client::drive::remote` for the core logic.
//! This module handles DB lookups and Tauri event emission.

use crate::app_state::AppState;
use crate::auth::account_key::account_key;
use crate::auth::tokens::get_api_token;
use crate::error::{AppError, Result};
use crate::sync::identity::{DriveIdentity, resolve_drive_identity_or_own};
use hcfs_client::drive::remote::RemoteFileInfo;
use hcfs_crypto::FileKey;
use sqlx::sqlite::SqlitePool;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime};
use tracing::{error, info, warn};
use zeroize::Zeroize;

// ─── DB Helpers (desktop-specific) ─────────────────────────────────────────

fn master_mnemonic_path(account_id: &str) -> Result<PathBuf> {
    // `home_dir()==None` is an environment fault, not user input — no typed
    // variant fits, so it stays the catch-all `Other` (the FE displays it
    // generically). Kept identical to the two other home_dir sites below.
    let home = dirs::home_dir().ok_or_else(|| AppError::Other("Could not determine home directory".into()))?;
    let key = account_key(account_id);
    Ok(home.join(".hippius").join("drives").join(key).join("master_enc_mnemonic.json"))
}

/// Read `hcfs_config.server_url` for this account, normalised for
/// hcfs-client's region probe.
///
/// Returns an empty string when the DB row is missing, holds an empty
/// string, or holds the legacy or a regional URL — those cases all
/// signal hcfs-client to race the regional endpoints and pick the
/// faster one. Any explicitly chosen URL is passed through verbatim.
///
/// This is the canonical "where does this account's HCFS server live?"
/// lookup; other modules (one-shot backfills, search) delegate here so
/// the empty-vs-explicit decision lives in exactly one place.
pub(crate) async fn get_server_url(pool: &SqlitePool, account_id: &str) -> Result<String> {
    let owner = account_key(account_id);
    let result: Option<(String,)> = sqlx::query_as("SELECT server_url FROM hcfs_config WHERE owner = ?")
        .bind(&owner)
        .fetch_optional(pool)
        .await?;
    let raw = match result {
        Some((url,)) => url,
        None => String::new(),
    };
    Ok(crate::sync::config::normalize_for_region_probe(&raw))
}

/// Derive the per-folder encryption key from the master mnemonic.
///
/// `mnemonic` is the user's session BIP-39 mnemonic, needed by
/// `get_drive_password` to decrypt the `hcfs_config.drive_password` row
/// when its `encryption_version` is 1 or 2 (v2 adds the account-id AAD,
/// audit R-33). Without this, the raw base64
/// ciphertext from the column would be passed to `recover_mnemonic`
/// as if it were the plaintext password — which fails with
/// "Decryption failed - wrong password?" and surfaces as "Failed to load
/// remote files" in the browse-folder dialog (and the matching failure in
/// `download_remote_file`).
/// Which drive an upload writes into.
///
/// Same rule as browsing: a drive shared with this account that is not synced
/// here has no local row, and the lenient resolver answers with THIS
/// account's namespace — writing into the wrong drive rather than failing. So
/// the caller may name the wire identity, and half an identity is refused.
pub(crate) async fn upload_target_identity(
    pool: &SqlitePool,
    account_id: &str,
    label: &str,
    owner_ss58: Option<String>,
    folder_hash: Option<String>,
) -> Result<DriveIdentity> {
    match (owner_ss58, folder_hash) {
        (Some(owner), Some(hash)) => shared_drive_identity(&owner, &hash),
        (None, Some(_)) | (Some(_), None) => Err(AppError::Validation(
            "Uploading to a shared drive needs both its owner and its folder hash.".into(),
        )),
        (None, None) => resolve_drive_identity_or_own(pool, account_id, label).await,
    }
}

/// What this account holds of a drive's key.
///
/// A drive's keys all descend from its folder mnemonic, and anyone with
/// access to the WHOLE drive holds that phrase. A folder grant holder holds
/// less: only the folder's DERIVED file key (folder roles, following HCFS
/// #475; see `shared_drives::folder_roles`, assumption 7). The
/// derived key is `seed(phrase)[..32]`, which is both the file-encryption key
/// and the manifest signing secret, so a holder can read and write inside the
/// folder but can never produce the drive's entropy for a whole-drive invite.
pub(crate) enum DriveKeyMaterial {
    /// The drive's folder mnemonic: an own drive or a whole-drive membership.
    Phrase(zeroize::Zeroizing<String>),
    /// Only the derived file key: a folder grant.
    FileKey(zeroize::Zeroizing<[u8; 32]>),
}

impl DriveKeyMaterial {
    /// The 32-byte file-encryption key.
    pub(crate) fn encryption_key(&self) -> Result<FileKey> {
        match self {
            Self::Phrase(phrase) => encryption_key_from_phrase(phrase).map(FileKey::from_bytes),
            Self::FileKey(key) => Ok(FileKey::from_bytes(**key)),
        }
    }

    /// The manifest signing key. The SAME secret bytes as the encryption key
    /// (both are `seed[..32]`), taken from one source so they cannot drift.
    pub(crate) fn signing_key(&self) -> Result<ed25519_dalek::SigningKey> {
        match self {
            Self::Phrase(phrase) => crate::sync::fileops::remote_upload::signing_key_for_folder(phrase),
            Self::FileKey(key) => Ok(ed25519_dalek::SigningKey::from_bytes(key)),
        }
    }

    /// The folder phrase, which only whole-drive access has. A folder grant
    /// holder asking for it (to invite someone to the whole drive) is refused
    /// by name rather than handed a wrong key.
    pub(crate) fn into_phrase(self) -> Result<zeroize::Zeroizing<String>> {
        match self {
            Self::Phrase(phrase) => Ok(phrase),
            Self::FileKey(_) => Err(AppError::Validation("Only someone with access to the whole drive can do this.".into())),
        }
    }
}

/// Where this account's key for a drive lives, as [`DriveKeyMaterial`].
///
/// ONE source for both the encryption key and the manifest signing key. They
/// were derived separately, and only the encryption path had a member branch:
/// on a drive shared with this account, a remote upload encrypted with the
/// OWNER's folder key and signed with one derived from this account's master.
/// Two different keys for one file, and nothing local fails when they
/// disagree.
///
/// Four sources, in order of what the drive actually is:
///   - an OWN drive derives from this account's master;
///   - a member drive synced here reads the owner-sealed `enc_mnemonic.json`;
///   - a member drive never synced here opens this account's own grant, which
///     carries the same key sealed to them;
///   - a drive this account holds only a FOLDER GRANT on opens that grant,
///     which carries the derived file key alone.
pub(crate) async fn drive_key_material_for_label(
    state: &AppState,
    account_id: &str,
    label: &str,
    mnemonic: &str,
    identity: &DriveIdentity,
) -> Result<DriveKeyMaterial> {
    let pool = state.pool()?;
    let password = crate::sync::config::get_drive_password(pool, account_id, Some(mnemonic)).await?;

    if identity.is_member {
        let folder_enc = crate::sync::mnemonic::config_dir_for_folder(account_id, label)?.join("enc_mnemonic.json");
        if folder_enc.exists() {
            let folder = hcfs_client::auth::recover_mnemonic(&folder_enc, &password)
                .map_err(|e| AppError::Hcfs(format!("Failed to recover shared-drive folder mnemonic: {e}")))?;
            return Ok(DriveKeyMaterial::Phrase(zeroize::Zeroizing::new(folder.to_string())));
        }

        // Never synced here: the grant holds the key, sealed to this account.
        // Argon2id is offloaded inside `open_member_key_inner`.
        let ctx = crate::shared_drives::commands::api_ctx_for(state).await?;
        return match crate::shared_drives::commands::open_member_key_inner(state, &ctx, identity).await? {
            crate::shared_drives::commands::MemberKey::DriveEntropy(entropy) => {
                let folder = bip39::Mnemonic::from_entropy(entropy.as_ref())
                    .map_err(|e| AppError::Crypto(format!("grant entropy is not a folder key: {e}")))?;
                Ok(DriveKeyMaterial::Phrase(zeroize::Zeroizing::new(folder.to_string())))
            }
            crate::shared_drives::commands::MemberKey::FolderFileKey(key) => Ok(DriveKeyMaterial::FileKey(key)),
        };
    }

    let master_path = master_mnemonic_path(account_id)?;
    let mut master_mnemonic = hcfs_client::auth::recover_mnemonic(&master_path, &password)
        .map_err(|e| AppError::Hcfs(format!("Failed to recover master mnemonic: {e}")))?
        .to_string();
    let phrase = hcfs_client::drive::keys::derive_folder_mnemonic(&master_mnemonic, label)
        .map_err(|e| AppError::Crypto(format!("Failed to derive folder mnemonic: {e}")));
    master_mnemonic.zeroize();
    Ok(DriveKeyMaterial::Phrase(zeroize::Zeroizing::new(phrase?)))
}

/// The 32-byte file-encryption key: the folder mnemonic's seed, first 32
/// bytes — the tail of hcfs-client's `derive_encryption_key` chain, and what
/// `Drive::unlock` derives from the same phrase.
pub(crate) fn encryption_key_from_phrase(phrase: &str) -> Result<[u8; 32]> {
    use std::str::FromStr;
    let folder = bip39::Mnemonic::from_str(phrase).map_err(|e| AppError::Crypto(format!("Invalid folder mnemonic: {e}")))?;
    let mut seed = folder.to_seed("");
    let mut key = [0u8; 32];
    key.copy_from_slice(&seed[..32]);
    seed.zeroize();
    Ok(key)
}

/// The 32-byte file-encryption key for a drive.
///
/// Delegates to [`drive_key_material_for_label`] rather than deriving anything
/// itself: it held a SECOND copy of the member branch, and that copy knew
/// only about the sealed `enc_mnemonic.json`. A drive shared with this
/// account and merely BROWSED has no local row and so no seal, which the
/// copy reported as "has no local key material on this device" — so a Viewer
/// could list a shared drive but neither download from it nor mint a share
/// link, while an upload into the same drive worked, because the upload path
/// had already moved onto the funnel and its grant fallback.
///
/// One derivation for both key uses is also what keeps a remote upload's
/// encryption key and its manifest signing key in step; see the funnel's
/// own docs.
pub(crate) async fn encryption_key_for_label(
    state: &AppState,
    account_id: &str,
    label: &str,
    mnemonic: &str,
    identity: &DriveIdentity,
) -> Result<FileKey> {
    drive_key_material_for_label(state, account_id, label, mnemonic, identity)
        .await?
        .encryption_key()
}

/// The OWN-drive half of that derivation, straight from hcfs-client's
/// `derive_encryption_key`.
///
/// Exists for [`encryption_key_for_tests`] only: the live lane holds a pool
/// and an own drive, not an `AppState`, and a member key genuinely needs one
/// (the grant is fetched with the session's bearer). `the_two_own_drive_key_chains_agree`
/// pins it against the funnel so the two cannot drift.
async fn own_drive_encryption_key(pool: &SqlitePool, account_id: &str, label: &str, mnemonic: &str) -> Result<FileKey> {
    let password = crate::sync::config::get_drive_password(pool, account_id, Some(mnemonic)).await?;
    let master_path = master_mnemonic_path(account_id)?;
    let mut master_mnemonic = hcfs_client::auth::recover_mnemonic(&master_path, &password)
        .map_err(|e| AppError::Hcfs(format!("Failed to recover master mnemonic: {e}")))?
        .to_string();
    let key = hcfs_client::drive::remote::derive_encryption_key(&master_mnemonic, label).map_err(|e| AppError::Crypto(e.to_string()));
    master_mnemonic.zeroize();
    key
}

/// Pull the active session mnemonic out of `AppState.auth`. Returns
/// `NoEncryptionKey` if no mnemonic is loaded (e.g. session restored
/// from disk without keychain rehydration — see the cold-start
/// "Mnemonic required" issue).
///
/// Returns a `Zeroizing<String>` so the heap copy is wiped when the caller
/// drops it (the callers hold it across async download/decrypt work); the
/// previous bare `String` left a plaintext master-mnemonic copy in freed heap
/// after every preview/download (audit R-20). Callers pass `&mnemonic` to
/// `&str` params, which deref-coerces unchanged.
pub(crate) fn session_mnemonic(state: &AppState) -> Result<zeroize::Zeroizing<String>> {
    // A poisoned mutex flows through `?` to `AppError::Lock` via the blanket
    // `From<PoisonError>` impl (matching every other `state.auth.lock()?` call
    // site), instead of a hand-rolled `Other`. The guard never crosses an await
    // (this fn is sync), so holding it here is fine.
    let auth = state.auth.lock()?;
    auth.mnemonic
        .as_ref()
        .map(|z| zeroize::Zeroizing::new(z.as_str().to_string()))
        .ok_or(AppError::NotReady(crate::error::NotReadyKind::NoEncryptionKey))
}

pub(crate) async fn build_client(pool: &SqlitePool, account_id: &str, identity: &DriveIdentity) -> Result<hcfs_client::client::HcfsClient> {
    let server_url = get_server_url(pool, account_id).await?;
    let bearer_token = get_api_token(pool, account_id)
        .await?
        .ok_or(AppError::Auth("No authentication token found. Please log in again.".into()))?;
    let config = crate::sync::config::build_hcfs_config(&server_url, &bearer_token, identity);
    hcfs_client::client::HcfsClient::new(config).map_err(|e| AppError::Hcfs(format!("Failed to create HCFS client: {e}")))
}

/// Build a per-attempt-unique temp path for a preview download.
///
/// The final cache entry is the deterministic `cache_name`, but the in-flight
/// download MUST land on a unique sibling. Two preview surfaces opening the same
/// uncached file near-simultaneously (e.g. the search palette and the files
/// table both resolving the same cloud-only hit) would otherwise share one
/// `{cache_name}.part` and either interleave their writes into one file (a
/// corrupt cache entry served stale forever, since the cache-hit check only
/// asserts non-zero length) or race the rename (the second loser hits ENOENT
/// because the first already moved the shared part away). The process id plus a
/// monotonic counter make every attempt's
/// temp path distinct within this process and across processes; the rename into
/// `cache_name` stays atomic and idempotent (a racing winner's copy has the
/// same content hash, so replacing it is harmless).
pub(crate) fn unique_part_path(cache_root: &std::path::Path, cache_name: &str) -> PathBuf {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    cache_root.join(format!("{cache_name}.{}.{n}.part", std::process::id()))
}

/// Root of the decrypted-preview cache (`$HOME/.hippius/preview-cache`).
/// Shared with the remote-share staging path so its transient plaintext
/// copies live somewhere the eviction sweep can reclaim (a crash-orphaned
/// copy in the OS temp dir would sit there forever, world-readable on
/// shared /tmp systems).
pub(crate) fn preview_cache_root_dir() -> Result<PathBuf> {
    Ok(dirs::home_dir()
        .ok_or_else(|| AppError::Other("could not determine home directory".into()))?
        .join(".hippius")
        .join("preview-cache"))
}

/// Per-attempt-unique transient path under the preview cache for full-file
/// staging (remote-share downloads). pid + a process-wide counter make two
/// concurrent stagings of the SAME file collide-proof — pid alone does not,
/// since the desktop is single-instance. Deliberately NOT `.part`-suffixed:
/// the eviction sweep skips `.part` temps forever, and a crash-orphaned
/// staging copy must eventually be reclaimable; the sweep's
/// "never the file just written" guard keeps an in-flight one safe.
pub(crate) fn unique_transient_path(cache_root: &std::path::Path, stem: &str) -> PathBuf {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    let n = SEQ.fetch_add(1, Ordering::Relaxed);
    cache_root.join(format!("{stem}.{}.{n}.tmp", std::process::id()))
}

// ─── Tauri Commands ────────────────────────────────────────────────────────

#[tauri::command]
pub async fn list_remote_folder_files(state: tauri::State<'_, AppState>, account_id: String, label: String) -> Result<Vec<RemoteFileInfo>> {
    // Lists another account's remote files under its token; authorize against
    // the session (sibling download/cache commands are already guarded).
    let account_id = state.require_session_account(&account_id)?;
    list_remote_folder_files_inner(state.inner(), &account_id, &label).await
}

/// Inner of [`list_remote_folder_files`], taking `&AppState` so live e2e tests
/// can drive it without a `tauri::State`. The command wrapper performs the
/// session-authority check before delegating here (mirrors the `*_inner` split
/// used by `list_sync_folder_grouped_inner` and friends).
/// `build_client` for the live lane, which has no `tauri::State`.
///
/// A named alias rather than widening `build_client` itself: the wider
/// visibility exists for one caller, and saying so here keeps the reason
/// attached to it.
pub async fn build_client_for_tests(pool: &SqlitePool, account_id: &str, identity: &DriveIdentity) -> Result<hcfs_client::client::HcfsClient> {
    build_client(pool, account_id, identity).await
}

/// `encryption_key_for_label` for the live lane — see above.
pub async fn encryption_key_for_tests(pool: &SqlitePool, account_id: &str, label: &str, mnemonic: &str, identity: &DriveIdentity) -> Result<FileKey> {
    debug_assert!(!identity.is_member, "the live lane derives own-drive keys only");
    own_drive_encryption_key(pool, account_id, label, mnemonic).await
}

pub async fn list_remote_folder_files_inner(state: &AppState, account_id: &str, label: &str) -> Result<Vec<RemoteFileInfo>> {
    info!(account_id = %account_id, label = %label, "Listing remote folder files");
    let pool = state.pool()?;
    let mnemonic = session_mnemonic(state)?;
    // Resolved ONCE per IPC and threaded down (resolver call discipline). The
    // lenient variant because `label` may name a server-only folder with no
    // local row (the remote-folder browser) — that case keeps today's
    // own-drive derivation, while a member row yields the OWNER's wire pair.
    let identity = resolve_drive_identity_or_own(pool, account_id, label).await?;
    let encryption_key = encryption_key_for_label(state, account_id, label, &mnemonic, &identity).await?;
    let client = build_client(pool, account_id, &identity).await?;

    let access = hcfs_client::drive::remote::RemoteFileAccess {
        client: &client,
        ss58_address: &identity.wire_ss58,
        folder_hash: &identity.wire_folder_hash,
        encryption_key: &encryption_key,
    };
    hcfs_client::drive::remote::list_remote_files(&access).await.map_err(|e| {
        error!(label = %label, "Failed to list remote files: {e}");
        AppError::Hcfs(e.to_string())
    })
}

#[tauri::command]
pub async fn download_remote_file(
    state: tauri::State<'_, AppState>,
    app: tauri::AppHandle,
    account_id: String,
    label: String,
    file_id: String,
    output_path: String,
) -> Result<()> {
    use tauri::Emitter;
    info!(label = %label, file_id = %file_id, "Downloading remote file");

    // The account is the authority for the bearer token and encryption key
    // used below; trust the session, not the webview-supplied argument.
    let account_id = state.require_session_account(&account_id)?;
    let pool = state.pool()?;
    let mnemonic = session_mnemonic(&state)?;
    // Lenient resolve, once per IPC — see list_remote_folder_files_inner.
    let identity = resolve_drive_identity_or_own(pool, &account_id, &label).await?;
    let encryption_key = encryption_key_for_label(&state, &account_id, &label, &mnemonic, &identity).await?;
    let client = build_client(pool, &account_id, &identity).await?;

    let progress_file_id = file_id.clone();
    let progress_app = app.clone();

    let access = hcfs_client::drive::remote::RemoteFileAccess {
        client: &client,
        ss58_address: &identity.wire_ss58,
        folder_hash: &identity.wire_folder_hash,
        encryption_key: &encryption_key,
    };
    download_with_cached_listing(
        &state,
        &label,
        &access,
        &file_id,
        &PathBuf::from(&output_path),
        Some(move |bytes: u64, total: u64| {
            let _ = progress_app.emit(
                "oneoff_download_progress",
                serde_json::json!({
                    "file_id": progress_file_id,
                    "bytes_downloaded": bytes,
                    "total_bytes": total,
                }),
            );
        }),
    )
    .await?;

    info!(file_id = %file_id, "File downloaded and decrypted successfully");
    Ok(())
}

/// Download + decrypt a single remote file into a local preview cache and
/// return its absolute path, so the preview dialogs (image / video / PDF) can
/// display a file that isn't synced to this device — exactly like a synced
/// file resolved through the frontend's `convertFileSrc`.
///
/// The decrypted copy is cached under the OS cache dir
/// (`{cache}/hippius/preview/`). The cache key is the file's content hash
/// (`arion_hash`) when present — so an edit (new content) produces a new entry
/// and a re-open never serves a stale copy — falling back to `file_id` (the
/// path hash) otherwise. The download lands on a per-attempt-unique `.part`
/// sibling first (see [`unique_part_path`]) and is renamed into place
/// atomically, so an interrupted transfer never leaves a half-written file the
/// webview would render as broken, a failed transfer cleans up its partial, and
/// two concurrent previews of the same file can't collide on one temp path.
///
/// Decryption uses the same `hcfs_config.drive_password` → master-mnemonic →
/// folder-key path as [`download_remote_file`]; no password prompt is needed
/// because the drive password lives in the DB and the mnemonic in the session.
///
/// # Errors
///
/// - [`AppError::NotReady`] when no session mnemonic is loaded (re-auth needed).
/// - [`AppError::Hcfs`] / [`AppError::Crypto`] on download or decrypt failure.
/// - [`AppError::Io`] when the cache directory or file cannot be created.
#[tauri::command]
pub async fn cache_remote_file(
    state: tauri::State<'_, AppState>,
    account_id: String,
    label: String,
    file_id: String,
    file_name: String,
    arion_hash: String,
) -> Result<String> {
    info!(label = %label, file_id = %file_id, "Caching remote file for preview");

    // Decrypts another-account's file under the session's token/key path, so
    // the requested account must be the active session account.
    let account_id = state.require_session_account(&account_id)?;

    // Must live under the asset-protocol scope, which is deliberately ONLY
    // `$HOME/.hippius/preview-cache/**` (tauri.conf.json) — scoping all of
    // `~/.hippius` let a compromised renderer fetch `master_enc_mnemonic.json`
    // and the SQLite DB through `http://asset.localhost` (R-03). The OS cache
    // dir is OUTSIDE the scope, so a preview pointed there is blocked by the
    // asset protocol even though the download + decrypt succeeded — which is
    // why download worked but preview didn't.
    // home_dir None → documented Other (environment fault, no typed variant
    // fits); same rationale as master_mnemonic_path.
    let cache_root = dirs::home_dir()
        .ok_or_else(|| AppError::Other("could not determine home directory".into()))?
        .join(".hippius")
        .join("preview-cache");
    tokio::fs::create_dir_all(&cache_root).await?;

    // Content-addressed when we have it (never stale across edits); else keyed
    // by the path hash. Validate both the key and the extension so the target
    // path stays a single filename directly under `cache_root`.
    let raw_key = if arion_hash.is_empty() { &file_id } else { &arion_hash };
    let key = validate_cache_key(raw_key)?;
    let ext = sanitize_cache_extension(&file_name);
    let cache_name = if ext.is_empty() { key.to_string() } else { format!("{key}.{ext}") };
    let target = cache_root.join(&cache_name);
    if target.parent() != Some(cache_root.as_path()) {
        return Err(AppError::Validation("Invalid cache file name".into()));
    }

    // Cache hit: reuse the already-decrypted copy. Touch mtime so an
    // in-use preview is not the first eviction candidate.
    if matches!(tokio::fs::metadata(&target).await, Ok(meta) if meta.len() > 0) {
        let touch = target.clone();
        let _ = tokio::task::spawn_blocking(move || touch_mtime(&touch)).await;
        // A non-UTF-8 cache path we can't hand to the webview: no typed variant
        // fits a `to_str()` None, so it stays the documented catch-all `Other`.
        return target
            .to_str()
            .map(str::to_string)
            .ok_or_else(|| AppError::Other("preview cache path is not valid UTF-8".into()));
    }

    // Same backend-wide download bound as `download_cloud_file_to` — this
    // path downloads the FULL file too (it is the HEIC thumbnail/preview
    // route), and it must queue behind the same permits or a HEIC camera
    // roll recreates the ungated per-row download burst. Acquired AFTER the
    // cache-hit fast path above so already-cached previews never wait.
    let _permit = state
        .remote_media_semaphore
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| AppError::Other("download semaphore closed".into()))?;
    let pool = state.pool()?;
    let mnemonic = session_mnemonic(&state)?;
    // Lenient resolve, once per IPC — see list_remote_folder_files_inner.
    let identity = resolve_drive_identity_or_own(pool, &account_id, &label).await?;
    let encryption_key = encryption_key_for_label(&state, &account_id, &label, &mnemonic, &identity).await?;
    let client = build_client(pool, &account_id, &identity).await?;

    let part = unique_part_path(&cache_root, &cache_name);
    let access = hcfs_client::drive::remote::RemoteFileAccess {
        client: &client,
        ss58_address: &identity.wire_ss58,
        folder_hash: &identity.wire_folder_hash,
        encryption_key: &encryption_key,
    };
    if let Err(e) = download_with_cached_listing(
        &state,
        &label,
        &access,
        &file_id,
        &part,
        // No progress events: preview is a one-shot interactive fetch.
        Some(|_: u64, _: u64| {}),
    )
    .await
    {
        // Best-effort cleanup of the partially-written download so a failed or
        // interrupted transfer doesn't leak a `.part` file into the cache dir
        // (the doc comment's "never leaves a half-written file" invariant). The
        // unlink result is intentionally discarded — a missing/already-gone
        // partial must not mask the real download error.
        let _ = tokio::fs::remove_file(&part).await;
        return Err(e);
    }

    // A rename failure is an I/O fault → `AppError::Io` (typed `#[from]`), which
    // can't carry the path pair, so log it first (the migration-slice pattern:
    // Io for the kind, a tracing line for the context the variant can't hold).
    if let Err(e) = tokio::fs::rename(&part, &target).await {
        error!(part = %part.display(), target = %target.display(), "failed to promote preview cache: {e}");
        return Err(AppError::Io(e));
    }

    info!(file_id = %file_id, "Remote file cached for preview");

    let evict_root = cache_root.clone();
    let evict_keep = target.clone();
    let _ = tokio::task::spawn_blocking(move || evict_preview_cache_dir(&evict_root, PREVIEW_CACHE_CAP_BYTES, &evict_keep)).await;

    // Same non-UTF-8 path case as the cache-hit return above → documented Other.
    target
        .to_str()
        .map(str::to_string)
        .ok_or_else(|| AppError::Other("preview cache path is not valid UTF-8".into()))
}

const PREVIEW_CACHE_CAP_BYTES: u64 = 1024 * 1024 * 1024;
const PREVIEW_CACHE_MIN_AGE: Duration = Duration::from_hours(7 * 24);

fn touch_mtime(path: &Path) {
    if let Ok(file) = std::fs::File::open(path) {
        let _ = file.set_modified(SystemTime::now());
    }
}

fn is_part_file(path: &Path) -> bool {
    path.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("part"))
}

/// Pure eviction planner. Returns paths to delete so tests can pin
/// the rules without writing a 1 GiB cache.
///
/// Evicts only files older than `min_age` when total (non-`.part`)
/// size exceeds `cap`. Oldest first. Never the just-written `keep`
/// path, never an in-flight `.part`.
fn evict_preview_cache(entries: Vec<(PathBuf, u64, SystemTime)>, cap: u64, keep: &Path, now: SystemTime, min_age: Duration) -> Vec<PathBuf> {
    let total: u64 = entries.iter().filter(|(p, _, _)| !is_part_file(p)).map(|(_, size, _)| *size).sum();
    if total <= cap {
        return Vec::new();
    }

    let mut candidates: Vec<(PathBuf, u64, SystemTime)> = entries
        .into_iter()
        .filter(|(path, _, mtime)| path != keep && !is_part_file(path) && now.duration_since(*mtime).is_ok_and(|age| age >= min_age))
        .collect();
    candidates.sort_by_key(|(_, _, mtime)| *mtime);

    let mut remaining = total;
    let mut to_delete = Vec::new();
    for (path, size, _) in candidates {
        if remaining <= cap {
            break;
        }
        to_delete.push(path);
        remaining = remaining.saturating_sub(size);
    }
    to_delete
}

fn evict_preview_cache_dir(root: &Path, cap: u64, keep: &Path) -> usize {
    let Ok(rd) = std::fs::read_dir(root) else {
        return 0;
    };
    let mut entries = Vec::new();
    for entry in rd.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if !meta.is_file() {
            continue;
        }
        let mtime = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
        entries.push((path, meta.len(), mtime));
    }
    let to_delete = evict_preview_cache(entries, cap, keep, SystemTime::now(), PREVIEW_CACHE_MIN_AGE);
    let mut n = 0;
    for path in to_delete {
        if std::fs::remove_file(&path).is_ok() {
            n += 1;
        }
    }
    n
}

// ─── Thumbnails ────────────────────────────────────────────────────────────

/// Root dir for cached thumbnails. The webview loads these via
/// `convertFileSrc`, which requires this exact directory to be allowlisted in
/// `tauri.conf.json`'s `assetProtocol.scope` — being under `~/.hippius` is
/// NOT sufficient (the static scope names `preview-cache` and
/// `thumbnail-cache` individually, deliberately never all of `~/.hippius`,
/// which would expose the mnemonic and DB to the renderer). Pinned by
/// `thumbnail_cache_is_inside_the_asset_protocol_scope`; moving this
/// directory means updating the scope in the same commit.
pub(crate) fn thumbnail_cache_root() -> Result<PathBuf> {
    // home_dir None → documented Other (environment fault); see master_mnemonic_path.
    Ok(dirs::home_dir()
        .ok_or_else(|| AppError::Other("could not determine home directory".into()))?
        .join(".hippius")
        .join("thumbnail-cache"))
}

/// Deterministic, content-addressed cache filename for a thumbnail. `key` is the
/// file's content hash (`arion_hash`) when known, else its path hash
/// (`file_id`); `max_dim` is folded in so a later request for a different size
/// can't collide with (or serve a stale) entry. Always `.jpg` — the thumbnail
/// encoder's output format regardless of the source type.
/// Bumped whenever the thumbnail PIXELS change for the same source file.
///
/// The cache is addressed by content hash and size, so a thumbnail already
/// on disk is served forever — correct while the only thing that decides
/// its pixels is the file itself, and wrong the moment the pipeline
/// changes. `v2` is EXIF orientation being applied: every thumbnail
/// generated before it is baked sideways for a rotated photo, and without
/// this bump those files would keep their wrong thumbnail for good while
/// only newly-seen images looked right.
const THUMBNAIL_PIPELINE_VERSION: u32 = 2;

/// Validate a cache key (`arion_hash` or `file_id`) before embedding it into a
/// cache filename under `preview-cache` or `thumbnail-cache`.
pub(crate) fn validate_cache_key(key: &str) -> Result<&str> {
    if crate::utils::url_segment::is_segment(key) {
        Ok(key)
    } else {
        Err(AppError::Validation("Invalid cache key".into()))
    }
}

/// Extract a filename-safe ASCII alphanumeric extension (at most 16 chars), or
/// `""` if missing or containing non-alphanumeric characters.
pub(crate) fn sanitize_cache_extension(file_name: &str) -> &str {
    std::path::Path::new(file_name)
        .extension()
        .and_then(|e| e.to_str())
        .filter(|ext| !ext.is_empty() && ext.len() <= 16 && ext.bytes().all(|b| b.is_ascii_alphanumeric()))
        .unwrap_or("")
}

fn thumbnail_cache_name(key: &str, max_dim: u32) -> String {
    format!("{key}_{max_dim}_v{THUMBNAIL_PIPELINE_VERSION}.jpg")
}

/// Resolve a usable on-disk source path, or `None` when the file isn't present
/// locally (cloud-only). A blank `source`, a missing path, or a non-file all
/// fall through to `None` so the caller takes the download path. This is the
/// same "is it really on disk" gate `useViewableFileUrl` applies on the FE.
pub(crate) async fn local_source_path(source: Option<&str>) -> Option<PathBuf> {
    let s = source?.trim();
    if s.is_empty() {
        return None;
    }
    let p = PathBuf::from(s.replace('\\', "/"));
    match tokio::fs::metadata(&p).await {
        Ok(meta) if meta.is_file() => Some(p),
        _ => None,
    }
}

/// Resolve a local thumbnail source only when it sits inside this account's
/// registered sync drives or the app's preview cache.
pub(crate) async fn validated_local_source_path(state: &AppState, source: Option<&str>) -> Option<PathBuf> {
    let local = local_source_path(source).await?;
    crate::media_preview::validate_preview_source(state, &local).await.ok()
}

/// Download + decrypt one cloud file to `dest`. The shared cloud-fetch core so
/// the preview cache and the thumbnailer use one key-derivation → client-build →
/// download path. `account_id` MUST already be the validated session account.
///
/// # Errors
/// [`AppError::NotReady`] (no session mnemonic), [`AppError::Crypto`] (key
/// derivation), or [`AppError::Hcfs`] (download/decrypt).
pub async fn download_cloud_file_to(state: &AppState, account_id: &str, label: &str, file_id: &str, dest: &Path) -> Result<()> {
    // Backend-wide bound on concurrent full-file download+decrypt pipelines —
    // the single choke point every cloud-media caller (thumbnails, HEIC
    // preview caching, remote-share staging, one-off downloads) flows
    // through, so no caller can recreate the ungated 30-50-download burst a
    // remote camera roll produced. RAII permit: held for the whole pipeline.
    let _permit = state
        .remote_media_semaphore
        .clone()
        .acquire_owned()
        .await
        .map_err(|_| AppError::Other("download semaphore closed".into()))?;
    let pool = state.pool()?;
    let mnemonic = session_mnemonic(state)?;
    // Lenient resolve, once per IPC — see list_remote_folder_files_inner.
    let identity = resolve_drive_identity_or_own(pool, account_id, label).await?;
    let encryption_key = encryption_key_for_label(state, account_id, label, &mnemonic, &identity).await?;
    let client = build_client(pool, account_id, &identity).await?;
    let access = hcfs_client::drive::remote::RemoteFileAccess {
        client: &client,
        ss58_address: &identity.wire_ss58,
        folder_hash: &identity.wire_folder_hash,
        encryption_key: &encryption_key,
    };
    download_with_cached_listing(
        state,
        label,
        &access,
        file_id,
        dest,
        // No progress events: a thumbnail fetch is a small one-shot.
        Some(|_: u64, _: u64| {}),
    )
    .await
    // Discard the downloaded byte count — callers only need success/failure.
    .map(|_bytes| ())
}

/// Download, decrypt and verify one remote file against its row in the
/// drive's cached listing ([`crate::sync::listing_cache`]).
///
/// hcfs's plain `download_remote_file` pages the drive's whole listing to
/// find that row, once per download, so a screen of thumbnails was one full
/// listing per thumbnail. Every one-off download goes through here instead.
///
/// # Errors
///
/// [`AppError::Validation`] for a malformed file id, [`AppError::Hcfs`] when
/// the listing cannot be fetched, the file is not in it, or the download or
/// its verification fails.
async fn download_with_cached_listing<F>(
    state: &AppState,
    label: &str,
    access: &hcfs_client::drive::remote::RemoteFileAccess<'_>,
    file_id: &str,
    dest: &Path,
    progress: Option<F>,
) -> Result<u64>
where
    F: Fn(u64, u64) + Send + Sync + Clone + 'static,
{
    let path_hash = <[u8; 32]>::try_from(hex::decode(file_id).unwrap_or_default())
        .map_err(|_| AppError::Validation(format!("{file_id} is not a file id (64 hex characters)")))?;

    let expected = state
        .remote_listing_cache
        .expected(label, access.ss58_address, access.folder_hash, path_hash, || {
            access.client.get_all_files(access.ss58_address, access.folder_hash, None::<fn(u64, u64)>)
        })
        .await
        .map_err(|e| AppError::Hcfs(format!("Failed to fetch remote files: {e}")))?
        .ok_or_else(|| AppError::Hcfs(format!("file {file_id} is not in the remote folder")))?;

    hcfs_client::drive::remote::download_remote_file_expecting(access, file_id, expected, dest, progress)
        .await
        .map_err(|e| AppError::Hcfs(e.to_string()))
}

/// Decode `src`, scale it to fit within `max_dim` (aspect preserved, never
/// upscaled), and write a JPEG to `target` via a unique temp + atomic rename.
/// Format is sniffed from the bytes (`with_guessed_format`), not the path, so a
/// `.part` download temp or a mis-extensioned file still decodes.
///
/// CPU-bound and blocking — callers MUST run it on a blocking thread.
///
/// # Errors
/// [`AppError::Other`] when the source can't be decoded or the JPEG can't be
/// written; [`AppError::Io`] when the atomic rename into place fails.
fn generate_thumbnail_file(src: &Path, cache_root: &Path, cache_name: &str, target: &Path, max_dim: u32) -> Result<()> {
    // The whole decode pipeline reports the documented `Other` (see the fn doc):
    // `image`'s `ImageError` has no `AppError` variant, and the io-typed
    // open/guess steps are grouped with it so a thumbnail failure is ONE kind
    // rather than a confusing Io-vs-Other split mid-pipeline.
    // `orientation()` is on the `ImageDecoder` trait; scoped to this
    // function so the trait's other methods do not leak into the module.
    use image::ImageDecoder as _;

    let mut decoder = image::ImageReader::open(src)
        .map_err(|e| AppError::Other(format!("open image for thumbnail: {e}")))?
        .with_guessed_format()
        .map_err(|e| AppError::Other(format!("guess image format: {e}")))?
        .into_decoder()
        .map_err(|e| AppError::Other(format!("decode image for thumbnail: {e}")))?;

    // EXIF orientation, read BEFORE the pixels and applied to them.
    //
    // A camera writes the sensor's pixels unrotated and records how to turn
    // them in an EXIF tag. Decoding gives the unrotated buffer, and the JPEG
    // written below carries no EXIF at all — so a thumbnail that skips this
    // step is stored sideways and there is nothing left to say otherwise.
    //
    // The full-size viewer does not skip it: an `<img>` honours the tag by
    // itself (`image-orientation: from-image` is the CSS default). That is
    // the whole bug — a portrait photo sat rotated in the grid and snapped
    // upright the moment it was opened, from one file, because only one of
    // the two paths was reading the tag.
    //
    // A missing or unreadable tag is `NoTransforms`, not an error: most
    // images have none, and refusing to thumbnail those would be far worse
    // than the rotation this fixes.
    let orientation = decoder.orientation().unwrap_or(image::metadata::Orientation::NoTransforms);
    let mut img = image::DynamicImage::from_decoder(decoder).map_err(|e| AppError::Other(format!("decode image for thumbnail: {e}")))?;
    img.apply_orientation(orientation);

    // `thumbnail` is a fast averaging downscale that preserves aspect ratio and
    // never upscales past the source. `to_rgb8` drops any alpha so the JPEG
    // encoder (which has no alpha channel) accepts the buffer.
    let thumb = img.thumbnail(max_dim, max_dim).to_rgb8();

    // Write to a per-attempt-unique sibling then rename, mirroring the preview
    // cache's atomic-promote invariant: a crash mid-encode never leaves a
    // half-written JPEG that the cache-hit check (non-zero length) would serve.
    let part = unique_part_path(cache_root, cache_name);
    if let Err(e) = thumb.save_with_format(&part, image::ImageFormat::Jpeg) {
        let _ = std::fs::remove_file(&part);
        return Err(AppError::Other(format!("encode thumbnail: {e}")));
    }
    std::fs::rename(&part, target).map_err(AppError::Io)?;
    Ok(())
}

fn thumbnail_path_to_string(p: &Path) -> Result<String> {
    // Non-UTF-8 path → documented Other (no typed variant fits `to_str()` None);
    // same rationale as the preview-cache paths.
    p.to_str()
        .map(str::to_string)
        .ok_or_else(|| AppError::Other("thumbnail cache path is not valid UTF-8".into()))
}

/// Return a cached thumbnail path for an image, generating it on first request.
///
/// Unlike the FE's `getFileUrl` (which only resolves files already on disk),
/// this works for files NOT present on this device — uploads from other devices
/// or folders not synced here: with no local copy it downloads + decrypts the
/// file (the same path as [`cache_remote_file`]), thumbnails it, and **discards
/// the full decrypted copy** so only the small JPEG persists. Local synced files
/// are thumbnailed straight from disk with no network.
///
/// The result lives under `$HOME/.hippius/thumbnail-cache/` and is
/// content-addressed (`arion_hash`, else `file_id`, plus `max_dim`), so
/// re-browsing the same grid is a metadata-only cache hit.
///
/// # Errors
/// - [`AppError::Validation`] when neither a content hash nor a file id is given.
/// - [`AppError::NotReady`] when no session mnemonic is loaded (re-auth needed).
/// - [`AppError::Hcfs`]/[`AppError::Crypto`] on download/decrypt failure.
/// - [`AppError::Other`] when the image can't be decoded or encoded.
#[tauri::command]
pub async fn get_thumbnail(
    state: tauri::State<'_, AppState>,
    account_id: String,
    label: String,
    file_id: String,
    arion_hash: String,
    source: Option<String>,
    max_dim: Option<u32>,
) -> Result<String> {
    // Decrypts another account's file under the session's token/key path when
    // the file is cloud-only, so the requested account must be the session one.
    let account_id = state.require_session_account(&account_id)?;
    let target = image_thumbnail_path(state.inner(), &account_id, &label, &file_id, &arion_hash, source.as_deref(), max_dim).await?;
    thumbnail_path_to_string(&target)
}

/// The thumbnail JPEG for one image, generated on first request and cached.
/// Backs [`get_thumbnail`] and the tray popover's rows (`tray::thumbnail`).
/// `account_id` MUST already be the validated session account.
///
/// # Errors
/// As [`get_thumbnail`].
pub(crate) async fn image_thumbnail_path(
    state: &AppState,
    account_id: &str,
    label: &str,
    file_id: &str,
    arion_hash: &str,
    source: Option<&str>,
    max_dim: Option<u32>,
) -> Result<PathBuf> {
    // Clamp to a sane thumbnail range so a webview can't request a 100k-px decode.
    let max_dim = max_dim.unwrap_or(256).clamp(32, 1024);

    let raw_key = if arion_hash.is_empty() { file_id } else { arion_hash };
    if raw_key.is_empty() {
        return Err(AppError::Validation("thumbnail requires a content hash or file id".into()));
    }
    let key = validate_cache_key(raw_key)?;

    let cache_root = thumbnail_cache_root()?;
    tokio::fs::create_dir_all(&cache_root).await?;
    let cache_name = thumbnail_cache_name(key, max_dim);
    let target = cache_root.join(&cache_name);
    if target.parent() != Some(cache_root.as_path()) {
        return Err(AppError::Validation("Invalid thumbnail cache path".into()));
    }

    // Cache hit: reuse the already-generated thumbnail.
    if matches!(tokio::fs::metadata(&target).await, Ok(meta) if meta.len() > 0) {
        return Ok(target);
    }

    // Source bytes: the local synced copy when present, else a throwaway
    // download of the cloud file (deleted after thumbnailing below).
    let (src_path, cloud_temp) = if let Some(local) = validated_local_source_path(state, source).await {
        (local, None)
    } else {
        let tmp = unique_part_path(&cache_root, &cache_name);
        if let Err(e) = download_cloud_file_to(state, account_id, label, file_id, &tmp).await {
            let _ = tokio::fs::remove_file(&tmp).await;
            return Err(e);
        }
        (tmp.clone(), Some(tmp))
    };

    // Decode + resize + encode off the async runtime (CPU-bound).
    let encode = {
        let src = src_path.clone();
        let cache_root = cache_root.clone();
        let cache_name = cache_name.clone();
        let target = target.clone();
        // A tokio `JoinError` (the blocking task panicked) has no typed variant
        // → documented Other.
        tokio::task::spawn_blocking(move || generate_thumbnail_file(&src, &cache_root, &cache_name, &target, max_dim))
            .await
            .map_err(|e| AppError::Other(format!("thumbnail task panicked: {e}")))?
    };

    // Always reclaim the throwaway cloud download, success or not: only the
    // small JPEG should persist on disk.
    if let Some(tmp) = cloud_temp {
        let _ = tokio::fs::remove_file(&tmp).await;
    }
    encode?;

    info!(label = %label, key = %key, "Generated thumbnail");
    Ok(target)
}

// ─── Browsable remote folders (grouped listing) ─────────────────────────────

/// The most rows the server returns for one `/browse` request.
///
/// The server does not reject a larger `limit`, it coerces it down to this and
/// echoes the effective value. Stating the real number here keeps the page the
/// frontend asked for and the page it receives the same size, which paged mode
/// depends on: it derives a page's offset from the size it requested.
pub(crate) const BROWSE_PAGE_LIMIT: u32 = 200;

/// The `limit` to put on the wire for a caller-chosen page size.
fn effective_browse_limit(requested: Option<u32>) -> u32 {
    requested.unwrap_or(BROWSE_PAGE_LIMIT).clamp(1, BROWSE_PAGE_LIMIT)
}

/// Map one `/browse` page onto the shared listing row shape.
///
/// Folder rows carry the SERVER-computed recursive `total_bytes`/`file_count`
/// (the desktop shows real subtree sizes where the console shows "Unknown").
/// File rows: `arion_hash` carries the hex **path_hash** — the id
/// `download_remote_file` / `cache_remote_file` take — matching what the
/// local listing stores there; `arion_cid` carries the content hash. Rows are
/// `synced`: a server-only file is a stable cloud object, not "waiting in the
/// queue" (the same semantics as the search mapper).
/// A subfolder row in a `/browse` page, read with its date.
///
/// `hcfs_shared::network::BrowseFolderEntry` at the pinned revision carries
/// `name`, `file_count` and `total_bytes` and nothing else. The server grew a
/// `created_at` after that pin and is sending it on production today, but a
/// `Deserialize` into the pinned struct drops the field silently, which is
/// why remote folders rendered a dash in Date uploaded while the files beside
/// them showed a date. Parsing into our own row picks the field up without a
/// pin bump. Same fix the console shipped; the server half is hcfs #427/#428.
#[derive(Debug, serde::Deserialize)]
pub(crate) struct BrowseFolderRow {
    pub name: String,
    pub file_count: u64,
    pub total_bytes: u64,
    /// When the folder first appeared: its oldest descendant file, or its own
    /// registration if it was created empty. Absent from a server older than
    /// the field, which is what `Option` is for.
    #[serde(default)]
    pub created_at: Option<i64>,
    /// Whether the signed-in account starred this folder. Absent (unknown)
    /// from a server that could not look it up, and for the admin bearer.
    #[serde(default)]
    pub favorite: Option<bool>,
}

/// The half of `/browse`'s result this module reads.
///
/// Mirrors `hcfs_shared::network::BrowseResult` field for field except for the
/// folder rows, which are ours for the reason above. The file half keeps the
/// shared type, so a change to it still reaches us through the pin.
#[derive(Debug, serde::Deserialize)]
pub(crate) struct BrowsePage {
    pub folders: Vec<BrowseFolderRow>,
    pub files: Vec<hcfs_shared::network::RemoteFileEntry>,
    pub total_count: u64,
    pub has_more: bool,
}

/// An attribution email as the UI may show it: trimmed, and absent rather
/// than blank or a system placeholder (`crate::utils::display_email`), so a
/// tooltip never shows an empty line or a fake address. Shared by the browse
/// and search mappers.
pub(crate) fn present_email(value: Option<&str>) -> Option<String> {
    crate::utils::display_email::display_email(value)
}

pub(crate) fn append_browse_page(
    folders: &mut Vec<super::files::FileEntry>,
    files: &mut Vec<super::files::FileEntry>,
    page_folders: Vec<BrowseFolderRow>,
    page_files: Vec<hcfs_shared::network::RemoteFileEntry>,
) {
    for f in page_folders {
        // Two sentinel cases, deliberately different. An ABSENT field means a
        // server that predates it, and maps to 0 because 0 is what the date
        // cell renders as a dash. A 0 FROM the server is kept as 0: it is its
        // own "no date for this folder" answer, never a real timestamp, and
        // it belongs on screen as a dash rather than as 1970.
        let created_at = f.created_at.unwrap_or(0);
        folders.push(super::files::FileEntry {
            name: f.name,
            is_folder: true,
            size: f.total_bytes,
            modified: u64::try_from(created_at).ok().filter(|t| *t > 0),
            sync_status: "synced".to_string(),
            arion_hash: String::new(),
            arion_cid: String::new(),
            file_count: f.file_count,
            uploaded_at: created_at,
            updated_at: created_at,
            // A folder is not uploaded by anyone; its contents are.
            uploaded_by: None,
            uploaded_by_name: None,
            uploaded_by_email: None,
            favorite: f.favorite,
        });
    }
    for f in page_files {
        let path_hash_hex = hex::encode(f.path_hash);
        // Prefer the server's plaintext file_name; fall back to the rel-path
        // basename; a row with neither renders its path hash rather than
        // vanishing (mirrors `SyncState::display_path`'s last rung).
        let name = f
            .file_name
            .clone()
            .filter(|n| !n.is_empty())
            .or_else(|| {
                f.relative_path
                    .as_deref()
                    .and_then(|p| p.trim_matches('/').rsplit('/').next().map(str::to_string))
                    .filter(|n| !n.is_empty())
            })
            .unwrap_or_else(|| path_hash_hex.clone());
        files.push(super::files::FileEntry {
            name,
            is_folder: false,
            size: f.size_bytes,
            modified: u64::try_from(f.updated_at.max(f.created_at)).ok().filter(|t| *t > 0),
            sync_status: "synced".to_string(),
            arion_hash: path_hash_hex,
            arion_cid: f.arion_hash.unwrap_or_default(),
            file_count: 0,
            uploaded_at: f.created_at,
            updated_at: f.updated_at,
            // The server has attributed uploads since the shared-drive work;
            // an empty string is the same as absent and must not reach the UI
            // as a blank "uploaded by".
            uploaded_by: f.uploaded_by.clone().filter(|s| !s.is_empty()),
            uploaded_by_name: f.uploaded_by_name.clone().map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            uploaded_by_email: present_email(f.uploaded_by_email.as_deref()),
            favorite: f.favorite,
        });
    }
}

/// One PAGE of one navigation level of a REMOTE (server-only) drive.
/// Row shape matches `list_sync_folder_grouped`'s `FileEntry`, plus the
/// pagination facts the frontend's progressive loader walks with.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteGroupedPage {
    pub folders: Vec<super::files::FileEntry>,
    pub files: Vec<super::files::FileEntry>,
    /// More entries exist at this level beyond `offset + returned`.
    pub has_more: bool,
    /// Total entries (folders + files) at this level, from the server.
    pub total_count: u64,
}

/// One page of a REMOTE drive level, for the files page's browse-in view.
///
/// Backed by the server's directory-scoped `/browse` endpoint — O(level), not
/// O(drive): the flat `get_all_files` walk this replaced paged the ENTIRE
/// drive before returning anything, which on a 280k-file camera roll meant
/// minutes of skeleton for the first level. `/browse` also computes recursive
/// folder sizes server-side and needs no per-path decrypt.
///
/// Deliberately a SINGLE page per IPC: the frontend appends pages
/// progressively, so the first rows paint after one round-trip and a flat
/// 8k-entry level never rides one multi-megabyte payload into the webview
/// (the same payload discipline as `MAX_EVENT_FILES`).
///
/// NOTE: `/browse` hides files whose server-side plaintext `relative_path`
/// was never populated (uploads from very old clients, pre-backfill). Such
/// files appear once any device syncing that drive runs the relative-path
/// backfill.
/// The URL for one browse request.
///
/// Split out so the sort mapping can be checked without a network round trip,
/// which matters more than it looks: an unrecognised `sort_by` is not an error
/// the server reports. It soft-falls back to its alphabetical listing, so a
/// wrong field name here surfaces as "sorting does nothing" rather than as a
/// failure anybody can see. The console splits its own query builder out for
/// exactly this reason.
#[allow(clippy::too_many_arguments)]
pub(crate) fn build_browse_url(
    base: &str,
    ss58: &str,
    folder_hash: &str,
    path: &str,
    offset: u32,
    limit: u32,
    sort_by: Option<&str>,
    sort_order: Option<&str>,
) -> Result<reqwest::Url> {
    let ss58 = crate::utils::url_segment::segment(ss58)?;
    let folder_hash = crate::utils::url_segment::segment(folder_hash)?;
    let mut url = reqwest::Url::parse(&format!("{base}/browse/{ss58}/{folder_hash}", base = base.trim_end_matches('/')))
        .map_err(|e| AppError::Hcfs(format!("invalid browse URL: {e}")))?;
    {
        let mut q = url.query_pairs_mut();
        q.append_pair("path", path);
        q.append_pair("offset", &offset.to_string());
        q.append_pair("limit", &limit.to_string());
        // Only when asked. Absent keeps the server's historical alphabetical
        // listing, which is what every caller got before this existed.
        if let Some(field) = sort_by {
            q.append_pair("sort_by", field);
            // The server defaults an explicit `sort_by` to `desc`, so the
            // direction is always stated rather than inferred.
            q.append_pair("sort_order", sort_order.unwrap_or("asc"));
        }
    }
    Ok(url)
}

/// `GET /browse`, issued directly rather than through `hcfs_client::browse`.
///
/// Two things this buys, both of which the console already has:
///
/// 1. **A sort the server applies before paging.** `hcfs_client::browse`
///    builds `?path=&offset=&limit=` and nothing else, so a sort could only
///    ever reorder the page already in hand — which reads as "sorting is
///    broken" on any folder bigger than one page. `BrowseQuery` has taken
///    `sort_by`/`sort_order` since the pinned revision and applies them to
///    the whole folder first; the console passes them today.
/// 2. **A connection pool that survives the call.** `build_client` mints a
///    fresh `HcfsClient`, and therefore a fresh `reqwest::Client` with an
///    empty pool, per invocation — so every page turn paid a new TCP and TLS
///    handshake to a host that is often slow. `state.api_client` is the
///    shared client `/search_files` and the drive summaries already use.
///
/// `browse` does no client-side crypto (it is a GET and a JSON parse), which
/// is what makes bypassing the client crate safe here rather than a
/// shortcut. Same reasoning as `drive_summaries.rs`.
/// The wire identity of a shared drive named by the caller.
///
/// `is_member` is TRUE by construction: this path exists for a drive owned by
/// somebody else, and the flag is what keeps every downstream site from
/// treating the pair as this account's own namespace.
fn shared_drive_identity(owner_ss58: &str, folder_hash: &str) -> Result<DriveIdentity> {
    let owner = owner_ss58.trim();
    let hash = folder_hash.trim();
    if owner.is_empty() || hash.is_empty() {
        return Err(AppError::Validation(
            "Browsing a shared drive needs both its owner and its folder hash.".into(),
        ));
    }
    let owner = crate::utils::url_segment::segment(owner)?;
    let hash = crate::utils::url_segment::segment(hash)?;
    Ok(DriveIdentity {
        wire_ss58: owner.to_string(),
        wire_folder_hash: hash.to_string(),
        is_member: true,
    })
}

/// How long a `/browse` request waits before each new try after the
/// connection failed or the server's gateway did not answer. A level is one
/// small read, so a short wait covers a dropped connection or a server
/// restart without holding the page for long; every other hcfs call the app
/// makes retries the same way inside hcfs-client.
const BROWSE_RETRY_DELAYS: [Duration; 2] = [Duration::from_millis(400), Duration::from_millis(1200)];

/// A gateway that did not reach the server: worth asking again.
fn is_retryable_browse_status(status: reqwest::StatusCode) -> bool {
    matches!(status.as_u16(), 502..=504)
}

/// What the page says when the server could not be reached at all.
pub(crate) const UNREACHABLE_COPY: &str = "Hippius can't be reached right now. Check your internet connection and try again.";

/// What the page says when the server was reached but did not answer.
pub(crate) const SERVER_TROUBLE_COPY: &str = "Hippius isn't answering right now. Try again in a moment.";

/// Send one `/browse` GET, trying again after each of `retry_delays` when the
/// connection fails or a gateway answers 502 to 504. Answers the status and
/// body of the response, whatever its status otherwise.
///
/// # Errors
///
/// [`AppError::ServiceUnavailable`] with the sentence for the page when every
/// try failed to connect, or the gateway still had no answer. The cause is
/// logged here, without the URL (it names the drive).
async fn get_browse_page(
    client: &reqwest::Client,
    url: &reqwest::Url,
    token: &str,
    retry_delays: &[Duration],
) -> Result<(reqwest::StatusCode, String)> {
    let mut attempt = 0;
    loop {
        let sent = client
            .get(url.clone())
            .header("Authorization", format!("Bearer {token}"))
            .header("Accept", "application/json")
            .send()
            .await;
        let delay = retry_delays.get(attempt).copied();
        attempt += 1;
        match sent {
            Ok(resp) if is_retryable_browse_status(resp.status()) => {
                let status = resp.status();
                let Some(delay) = delay else {
                    warn!(%status, attempts = attempt, "browse: the server did not answer");
                    return Err(AppError::ServiceUnavailable(SERVER_TROUBLE_COPY.into()));
                };
                warn!(%status, attempt, "browse: no answer from the server, trying again");
                tokio::time::sleep(delay).await;
            }
            Ok(resp) => {
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                return Ok((status, body));
            }
            // A request that could not be built never will be.
            Err(e) if e.is_builder() => return Err(AppError::Hcfs(format!("browse request failed: {}", e.without_url()))),
            Err(e) => {
                let e = e.without_url();
                let Some(delay) = delay else {
                    warn!(attempts = attempt, "browse: the server could not be reached: {e}");
                    return Err(AppError::ServiceUnavailable(UNREACHABLE_COPY.into()));
                };
                warn!(attempt, "browse: the request failed, trying again: {e}");
                tokio::time::sleep(delay).await;
            }
        }
    }
}

#[allow(clippy::too_many_arguments)] // mirrors BrowseQuery's own surface
async fn browse_remote_page(
    state: &AppState,
    account_id: &str,
    identity: &DriveIdentity,
    path: &str,
    offset: u32,
    limit: u32,
    sort_by: Option<&str>,
    sort_order: Option<&str>,
) -> Result<BrowsePage> {
    let pool = state.pool()?;
    let server_url = get_server_url(pool, account_id).await?;
    let base = state.hcfs_region.base_url(&state.api_client, &server_url).await;
    let token = get_api_token(pool, account_id)
        .await?
        .ok_or_else(|| AppError::Auth("No authentication token found. Please log in again.".into()))?;

    let url = build_browse_url(
        &base,
        &identity.wire_ss58,
        &identity.wire_folder_hash,
        path,
        offset,
        limit,
        sort_by,
        sort_order,
    )?;

    let (status, body) = get_browse_page(&state.api_client, &url, &token, &BROWSE_RETRY_DELAYS).await?;
    let parsed: hcfs_shared::network::NetworkResponse<BrowsePage> = serde_json::from_str(&body).map_err(|e| {
        error!(status = %status, "browse response did not parse: {e}");
        AppError::Hcfs(format!("browse failed (status {status}): {body}"))
    })?;

    match parsed {
        hcfs_shared::network::NetworkResponse::Success(result) => Ok(result),
        hcfs_shared::network::NetworkResponse::Conflict(_) => Err(AppError::Hcfs("Unexpected conflict response from browse endpoint".into())),
        hcfs_shared::network::NetworkResponse::Error(err) => Err(AppError::Hcfs(format!("browse failed (status {status}): {}", err.message))),
    }
}

/// The drive and the path a remote level is browsed at: shared by the
/// listing and by [`locate_remote_folder_entry`], so the two always ask the
/// server about the same folder.
async fn resolve_browse_target(
    state: &AppState,
    account_id: &str,
    label: &str,
    subfolder: &str,
    owner_ss58: Option<String>,
    folder_hash: Option<String>,
) -> Result<(DriveIdentity, String)> {
    let pool = state.pool()?;
    // A drive shared with this account that is NOT synced here has no local
    // row to resolve, so the caller names its wire identity directly. The
    // server authorises `/browse` for a member of the named drive, and
    // listing needs no folder key at all -- names and paths come back in
    // plaintext, and the key is only wanted to open a file's contents.
    let identity = match (owner_ss58, folder_hash) {
        (Some(owner), Some(hash)) => shared_drive_identity(&owner, &hash)?,
        // Exactly one half is a caller bug, and the lenient fallback below
        // would resolve to THIS account's namespace -- browsing the wrong
        // drive rather than failing. Fail closed, like `DriveIdentity` does.
        (None, Some(_)) | (Some(_), None) => {
            return Err(AppError::Validation(
                "Browsing a shared drive needs both its owner and its folder hash.".into(),
            ));
        }
        // Lenient resolver: the label usually names a server-only drive with
        // no local row (that is the whole point of browsable remote folders).
        (None, None) => resolve_drive_identity_or_own(pool, account_id, label).await?,
    };
    // A folder grant is browsed rooted at its folder: the view's path is
    // relative to it, and nothing above it can be asked for.
    let rooted = crate::sync::identity::rooted_path(label, subfolder);
    Ok((identity, rooted))
}

#[tauri::command]
// The IPC surface stays flat: the FE sends the sort as two scalars, the same
// shape the console puts on the query string.
#[allow(clippy::too_many_arguments)]
pub async fn list_remote_folder_grouped(
    state: tauri::State<'_, AppState>,
    account_id: String,
    label: String,
    subfolder: String,
    offset: u32,
    limit: Option<u32>,
    sort_by: Option<String>,
    sort_order: Option<String>,
    owner_ss58: Option<String>,
    folder_hash: Option<String>,
) -> Result<RemoteGroupedPage> {
    let account_id = state.require_session_account(&account_id)?;
    let (identity, rooted) = resolve_browse_target(state.inner(), &account_id, &label, &subfolder, owner_ss58, folder_hash).await?;
    let path = rooted.as_str();

    // The FE picks the page size (scroll-driven lazy loading wants small
    // pages); clamp to the server's per-request ceiling either way.
    let limit = effective_browse_limit(limit);
    let page = browse_remote_page(
        state.inner(),
        &account_id,
        &identity,
        path,
        offset,
        limit,
        sort_by.as_deref(),
        sort_order.as_deref(),
    )
    .await
    .inspect_err(|e| {
        error!(label = %label, path = %path, offset, "Failed to browse remote folder: {e}");
    })?;

    let mut folders: Vec<super::files::FileEntry> = Vec::new();
    let mut files: Vec<super::files::FileEntry> = Vec::new();
    let has_more = page.has_more;
    let total_count = page.total_count;
    append_browse_page(&mut folders, &mut files, page.folders, page.files);

    Ok(RemoteGroupedPage {
        folders,
        files,
        has_more,
        total_count,
    })
}

/// How far [`locate_remote_folder_entry`] walks before giving up: a file
/// past this many pages is left where the reader can page to it, rather than
/// spending a request per page on a camera roll.
const LOCATE_MAX_PAGES: u32 = 50;

/// Whether a listed entry is the file `name`: exact, in one Unicode form
/// (macOS hands out decomposed names), never trimmed. Folders never match.
fn is_named_file(entry: &super::files::FileEntry, name: &str) -> bool {
    use unicode_normalization::UnicodeNormalization;
    !entry.is_folder && entry.name.nfc().eq(name.nfc())
}

/// The 1-based page of a level that lists the file `name`, walking the pages
/// exactly as the Drive page asks for them (`offset = (page - 1) * size`,
/// same size, same sort), so the answer is the page the reader will see it
/// on. `None` when it is not listed within `max_pages`.
async fn find_page_holding<F, Fut>(name: &str, page_size: u32, max_pages: u32, mut fetch: F) -> Result<Option<u32>>
where
    F: FnMut(u32) -> Fut,
    Fut: std::future::Future<Output = Result<(Vec<super::files::FileEntry>, bool)>>,
{
    let page_size = page_size.max(1);
    for page in 1..=max_pages {
        let (entries, has_more) = fetch((page - 1).saturating_mul(page_size)).await?;
        if entries.iter().any(|e| is_named_file(e, name)) {
            return Ok(Some(page));
        }
        if !has_more || entries.is_empty() {
            break;
        }
    }
    Ok(None)
}

/// Which page of a REMOTE level lists the file `name`, for "Show in folder"
/// (a capture's card, the sync queue): the Drive page holds one server page
/// at a time, so it cannot find a file on another page by itself. `page_size`
/// and the sort are the ones on screen. `None` when it is not listed (yet):
/// a file uploaded moments ago may not be, and the page asks again.
///
/// # Errors
///
/// The same as [`list_remote_folder_grouped`].
#[tauri::command]
#[allow(clippy::too_many_arguments)] // the listing's own surface, plus the name
pub async fn locate_remote_folder_entry(
    state: tauri::State<'_, AppState>,
    account_id: String,
    label: String,
    subfolder: String,
    name: String,
    page_size: u32,
    sort_by: Option<String>,
    sort_order: Option<String>,
    owner_ss58: Option<String>,
    folder_hash: Option<String>,
) -> Result<Option<u32>> {
    let account_id = state.require_session_account(&account_id)?;
    let (identity, rooted) = resolve_browse_target(state.inner(), &account_id, &label, &subfolder, owner_ss58, folder_hash).await?;
    let limit = effective_browse_limit(Some(page_size));
    let state = state.inner();
    let (account_id, identity, rooted) = (&account_id, &identity, &rooted);
    let (sort_by, sort_order) = (sort_by.as_deref(), sort_order.as_deref());
    find_page_holding(&name, page_size, LOCATE_MAX_PAGES, |offset| async move {
        let page = browse_remote_page(state, account_id, identity, rooted, offset, limit, sort_by, sort_order).await?;
        let has_more = page.has_more;
        let (mut folders, mut files) = (Vec::new(), Vec::new());
        append_browse_page(&mut folders, &mut files, page.folders, page.files);
        folders.append(&mut files);
        Ok((folders, has_more))
    })
    .await
}

/// What one folder holds, over its whole subtree.
#[derive(Debug, Default, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderSubtreeStats {
    pub file_count: u64,
    pub total_bytes: u64,
    /// The walk stopped at [`MAX_STATS_PAGES`] with the server still
    /// reporting more, so both figures are lower bounds.
    pub truncated: bool,
}

/// Runaway guard: 50 pages of 200 direct children. Subfolder rows carry their
/// whole subtree's totals, so this bounds how WIDE one folder may be, not how
/// much is under it.
const MAX_STATS_PAGES: u32 = 50;

/// Add one `/browse` page of a folder to its totals: each subfolder row
/// already carries its whole subtree's `file_count` and `total_bytes` (hcfs
/// `browse.md`), and the files at this level are the rest. The two partition
/// the subtree, so nothing is counted twice. The console sums the same way
/// (`fetchHcfsFolderStats`).
fn add_browse_page_to_stats(stats: &mut FolderSubtreeStats, page: &BrowsePage) {
    for folder in &page.folders {
        stats.file_count = stats.file_count.saturating_add(folder.file_count);
        stats.total_bytes = stats.total_bytes.saturating_add(folder.total_bytes);
    }
    for file in &page.files {
        stats.file_count = stats.file_count.saturating_add(1);
        stats.total_bytes = stats.total_bytes.saturating_add(file.size_bytes);
    }
}

/// The size and file count of ONE folder shared with this account on its own
/// (a folder grant), for its row in "Shared with me".
///
/// The drive's totals would overstate it: the grant is one part of the
/// drive. A holder may browse at and below the granted folder, so browsing
/// the folder itself gives its own totals. Read-only, no key needed.
#[tauri::command]
pub async fn folder_grant_stats(
    state: tauri::State<'_, AppState>,
    owner_ss58: String,
    folder_hash: String,
    path_prefix: String,
) -> Result<FolderSubtreeStats> {
    let account_id = state.current_account_id()?;
    let identity = shared_drive_identity(&owner_ss58, &folder_hash)?;
    let path = path_prefix.trim().trim_matches('/');
    if path.is_empty() {
        // A folder grant names a folder. An empty path would total the whole
        // drive, which is the figure this exists to avoid.
        return Err(AppError::Validation("A shared folder needs its path.".into()));
    }

    let mut stats = FolderSubtreeStats::default();
    let mut offset: u32 = 0;
    for page_index in 0..MAX_STATS_PAGES {
        let page = browse_remote_page(state.inner(), &account_id, &identity, path, offset, BROWSE_PAGE_LIMIT, None, None)
            .await
            .inspect_err(|e| error!(path = %path, offset, "Failed to size a shared folder: {e}"))?;
        add_browse_page_to_stats(&mut stats, &page);
        let returned = u32::try_from(page.folders.len() + page.files.len()).unwrap_or(u32::MAX);
        if !page.has_more || returned == 0 {
            stats.truncated = false;
            break;
        }
        offset = offset.saturating_add(returned);
        // Still more to read and no pages left to read it with.
        stats.truncated = page_index + 1 == MAX_STATS_PAGES;
    }
    Ok(stats)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A `/browse` that answers a 502 to its first `failures` requests, then
    /// `status` with the body "page". Counts the requests it gets.
    async fn browse_mock(failures: usize, status: u16) -> (reqwest::Url, std::sync::Arc<std::sync::atomic::AtomicUsize>) {
        use axum::http::StatusCode;
        let hits = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = hits.clone();
        let router = axum::Router::new().route(
            "/browse",
            axum::routing::get(move || {
                let seen = seen.clone();
                async move {
                    let n = seen.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    if n < failures {
                        (StatusCode::BAD_GATEWAY, "no upstream".to_string())
                    } else {
                        (StatusCode::from_u16(status).expect("status"), "page".to_string())
                    }
                }
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            axum::serve(listener, router).await.expect("mock browse");
        });
        (reqwest::Url::parse(&format!("http://{addr}/browse")).expect("url"), hits)
    }

    const NO_WAIT: [Duration; 2] = [Duration::ZERO, Duration::ZERO];

    fn hits(count: &std::sync::atomic::AtomicUsize) -> usize {
        count.load(std::sync::atomic::Ordering::SeqCst)
    }

    /// A gateway with no server behind it for a moment (a restart): the
    /// level still loads, which a single try turned into "Couldn't load".
    #[tokio::test]
    async fn a_browse_that_meets_a_gateway_error_tries_again_and_gets_the_page() {
        let (url, count) = browse_mock(2, 200).await;
        let (status, body) = get_browse_page(&reqwest::Client::new(), &url, "token", &NO_WAIT).await.expect("page");
        assert_eq!(status.as_u16(), 200);
        assert_eq!(body, "page");
        assert_eq!(hits(&count), 3, "two retries, then the page");
    }

    /// Past the retries the page says the server is not answering, by its own
    /// kind, not a raw gateway body.
    #[tokio::test]
    async fn a_browse_the_server_never_answers_says_so() {
        let (url, count) = browse_mock(usize::MAX, 200).await;
        let err = get_browse_page(&reqwest::Client::new(), &url, "token", &NO_WAIT)
            .await
            .expect_err("no answer");
        assert!(matches!(&err, AppError::ServiceUnavailable(m) if m == SERVER_TROUBLE_COPY), "got {err:?}");
        assert_eq!(hits(&count), 3, "one try and two retries");
    }

    /// Nothing listening (offline, or the connection dropped): the page says
    /// Hippius can't be reached.
    #[tokio::test]
    async fn a_browse_that_cannot_connect_says_hippius_cannot_be_reached() {
        let closed = std::net::TcpListener::bind("127.0.0.1:0").expect("bind");
        let addr = closed.local_addr().expect("addr");
        drop(closed);
        let url = reqwest::Url::parse(&format!("http://{addr}/browse")).expect("url");
        let err = get_browse_page(&reqwest::Client::new(), &url, "token", &NO_WAIT)
            .await
            .expect_err("refused");
        assert!(matches!(&err, AppError::ServiceUnavailable(m) if m == UNREACHABLE_COPY), "got {err:?}");
    }

    /// An answer is an answer: a refusal or a missing page is read once and
    /// handed back as before, never asked again.
    #[tokio::test]
    async fn a_browse_the_server_refuses_is_not_asked_again() {
        let (url, count) = browse_mock(0, 403).await;
        let (status, _) = get_browse_page(&reqwest::Client::new(), &url, "token", &NO_WAIT).await.expect("answer");
        assert_eq!(status.as_u16(), 403);
        assert_eq!(hits(&count), 1);
    }

    fn stats_page(folders: &[(u64, u64)], file_sizes: &[u64], has_more: bool) -> BrowsePage {
        BrowsePage {
            folders: folders
                .iter()
                .enumerate()
                .map(|(i, (count, bytes))| BrowseFolderRow {
                    name: format!("f{i}"),
                    file_count: *count,
                    total_bytes: *bytes,
                    created_at: None,
                    favorite: None,
                })
                .collect(),
            files: file_sizes.iter().map(|size| browse_file(Some("x"), None, *size, 1, 1)).collect(),
            total_count: (folders.len() + file_sizes.len()) as u64,
            has_more,
        }
    }

    /// A shared folder's own size: its subfolders' subtree totals plus the
    /// files at its own level, never the drive's.
    #[test]
    fn a_folder_is_sized_by_its_subfolders_totals_and_its_own_files() {
        let mut stats = FolderSubtreeStats::default();
        add_browse_page_to_stats(&mut stats, &stats_page(&[(23, 20_000), (2, 500)], &[100, 50], true));
        add_browse_page_to_stats(&mut stats, &stats_page(&[], &[7], false));
        assert_eq!(
            stats,
            FolderSubtreeStats {
                file_count: 23 + 2 + 3,
                total_bytes: 20_000 + 500 + 157,
                truncated: false,
            }
        );
    }

    #[test]
    fn an_empty_folder_is_zero_not_unknown() {
        let mut stats = FolderSubtreeStats::default();
        add_browse_page_to_stats(&mut stats, &stats_page(&[], &[], false));
        assert_eq!(stats, FolderSubtreeStats::default());
    }

    #[test]
    fn folder_stats_serialize_camel_case_for_the_frontend() {
        let json = serde_json::to_value(FolderSubtreeStats {
            file_count: 1,
            total_bytes: 2,
            truncated: true,
        })
        .unwrap();
        assert_eq!(json, serde_json::json!({"fileCount": 1, "totalBytes": 2, "truncated": true}));
    }

    /// A shared drive browsed without syncing it resolves to the OWNER's
    /// namespace, and says so. Without `is_member` every downstream site that
    /// asks would treat the pair as this account's own drive.
    #[test]
    fn a_named_shared_drive_resolves_to_its_owner() {
        let id = shared_drive_identity("5Owner", "abc123").expect("identity");
        assert_eq!(id.wire_ss58, "5Owner");
        assert_eq!(id.wire_folder_hash, "abc123");
        assert!(id.is_member, "somebody else's drive is never own");
    }

    /// Half an identity must fail rather than fall back: the lenient resolver
    /// would answer with THIS account's namespace, which browses the wrong
    /// drive instead of failing.
    #[test]
    fn half_an_identity_is_refused_rather_than_guessed() {
        assert!(shared_drive_identity("", "abc123").is_err());
        assert!(shared_drive_identity("5Owner", "").is_err());
        assert!(shared_drive_identity("  ", "  ").is_err());
    }

    /// The server coerces anything above 200 down to 200. Sending more would
    /// not fail, it would hand back a shorter page than the caller sized its
    /// offsets for.
    #[test]
    fn browse_limit_never_exceeds_the_server_page_size() {
        assert_eq!(BROWSE_PAGE_LIMIT, 200);

        assert_eq!(effective_browse_limit(None), 200);
        assert_eq!(effective_browse_limit(Some(500)), 200);
        assert_eq!(effective_browse_limit(Some(u32::MAX)), 200);

        assert_eq!(effective_browse_limit(Some(200)), 200);
        assert_eq!(effective_browse_limit(Some(50)), 50);
        assert_eq!(effective_browse_limit(Some(0)), 1);
    }

    /// The whole point of issuing `/browse` ourselves. `hcfs_client::browse`
    /// builds `?path=&offset=&limit=` and stops, so a sort could only reorder
    /// the page already fetched.
    #[test]
    fn browse_url_carries_the_sort_the_server_pages_on() {
        let url = build_browse_url(
            "https://arion.example.com",
            "5Grwva",
            "abc123",
            "Camera Uploads",
            30,
            15,
            Some("file_name"),
            Some("asc"),
        )
        .expect("url");

        let pairs: Vec<(String, String)> = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
        assert!(pairs.contains(&("sort_by".into(), "file_name".into())), "{pairs:?}");
        assert!(pairs.contains(&("sort_order".into(), "asc".into())), "{pairs:?}");
        assert!(pairs.contains(&("offset".into(), "30".into())), "{pairs:?}");
        assert!(pairs.contains(&("limit".into(), "15".into())), "{pairs:?}");
        assert_eq!(url.path(), "/browse/5Grwva/abc123");
    }

    /// An unsorted browse must look exactly like it did before this existed,
    /// or every caller that never asked for a sort silently changes order.
    #[test]
    fn browse_url_sends_no_sort_when_none_is_asked_for() {
        let url = build_browse_url("https://arion.example.com", "5Grwva", "abc123", "", 0, 500, None, None).expect("url");

        let keys: Vec<String> = url.query_pairs().map(|(k, _)| k.into_owned()).collect();
        assert!(!keys.contains(&"sort_by".to_string()), "{keys:?}");
        assert!(!keys.contains(&"sort_order".to_string()), "{keys:?}");
    }

    /// The server defaults an explicit `sort_by` to `desc`, so leaving the
    /// direction off would silently invert an ascending sort.
    #[test]
    fn browse_url_always_states_the_direction_alongside_a_sort() {
        let url = build_browse_url("https://arion.example.com/", "5Grwva", "abc123", "", 0, 15, Some("size_bytes"), None).expect("url");

        let pairs: Vec<(String, String)> = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
        assert!(pairs.contains(&("sort_order".into(), "asc".into())), "{pairs:?}");
    }

    /// A folder name with a space or a `/` must not escape the query value.
    #[test]
    fn browse_url_encodes_the_path_rather_than_splicing_it() {
        let url = build_browse_url("https://arion.example.com", "5Grwva", "abc123", "Trip Photos/2024", 0, 15, None, None).expect("url");

        let path_value = url
            .query_pairs()
            .find(|(k, _)| k == "path")
            .map(|(_, v)| v.into_owned())
            .expect("path pair");
        assert_eq!(path_value, "Trip Photos/2024");
        assert_eq!(url.path(), "/browse/5Grwva/abc123");
    }

    /// This module hands the FE paths under `thumbnail_cache_root()` and
    /// `preview_cache_root_dir()`, which the webview loads through
    /// `convertFileSrc` — so the asset protocol's STATIC scope must allowlist
    /// BOTH directories. The thumbnail cache wasn't: thumbnails generated
    /// perfectly on disk while every `<img>` load was refused with no error
    /// anywhere, rendering broken-image glyphs across the filmstrip and grid
    /// (found live on 0.6.0-beta.8).
    ///
    /// The expected globs are DERIVED from the same functions the commands
    /// use, not hardcoded, so the pin is two-directional: moving a cache
    /// directory without moving its scope entry fails here too.
    #[test]
    fn webview_served_cache_roots_are_inside_the_asset_protocol_scope() {
        // Reads `$HOME` (via `dirs::home_dir()` inside the cache-root
        // helpers), and other tests in this binary swap `$HOME` to a tempdir
        // under `HOME_LOCK`. Without taking the lock this races them and
        // fails intermittently in a full `cargo test` run while passing when
        // filtered to itself.
        let _home_guard = crate::test_helpers::HOME_LOCK.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let conf = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/tauri.conf.json")).expect("read tauri.conf.json");
        let conf: serde_json::Value = serde_json::from_str(&conf).expect("parse tauri.conf.json");

        let scope = conf["app"]["security"]["assetProtocol"]["scope"]
            .as_array()
            .expect("assetProtocol.scope array");
        let home = dirs::home_dir().expect("home dir");

        let roots = [thumbnail_cache_root().unwrap(), preview_cache_root_dir().unwrap()];
        for root in roots {
            let rel = root.strip_prefix(&home).expect("cache root under $HOME");
            // Forward slashes regardless of platform: the scope globs in
            // tauri.conf.json are written with `/`.
            let rel: Vec<&str> = rel.components().map(|c| c.as_os_str().to_str().expect("utf-8 path component")).collect();
            let expected = format!("$HOME/{}/**", rel.join("/"));
            assert!(
                scope.iter().any(|s| s.as_str() == Some(expected.as_str())),
                "the asset-protocol scope must contain {expected:?} or every img load \
                 from {} is refused with no error anywhere; scope = {scope:?}",
                root.display(),
            );
        }
    }

    // ── Remote grouped listing (/browse page mapper) ────────────────────

    fn browse_file(name: Option<&str>, rel_path: Option<&str>, size: u64, created: i64, updated: i64) -> hcfs_shared::network::RemoteFileEntry {
        hcfs_shared::network::RemoteFileEntry {
            path_hash: hcfs_shared::path_hash::PathHash::from_bytes([7u8; 32]),
            salted_hash: hcfs_shared::salted_hash::SaltedHash::from_bytes([0u8; 32]),
            size_bytes: size,
            revision_seq: 1,
            revision_id: hcfs_shared::revision_id::RevisionId::from_bytes([0u8; 32]),
            // New upstream fields (hcfs #455 names beside the ss58); the browse
            // page mapper under test does not read them.
            uploaded_by_name: None,
            uploaded_by_email: None,
            encrypted_path: Vec::new(),
            file_name: name.map(str::to_string),
            relative_path: rel_path.map(str::to_string),
            arion_hash: Some("cid-abc".to_string()),
            chunk_hashes: None,
            created_at: created,
            updated_at: updated,
            // Unattributed, which is what the server sends for rows
            // predating attribution and for admin-bearer writes. These
            // fixtures exercise the folder/file grouping, which does not
            // read the uploader.
            uploaded_by: None,
            // Camera Uploads provenance and capture times (hcfs #524); the
            // browse mapper does not read them, and a desktop upload sends none.
            device_id: None,
            backup_id: None,
            backup_asset_key: None,
            backup_hint: None,
            source_taken_at: None,
            source_modified_at: None,
            // A recording's kind and the caller's favorite mark (hcfs #1368,
            // #1378); the browse mapper reads neither.
            capture_kind: None,
            favorite: None,
            // Set only on `/get_state` after a move between drives; `/browse` never sends it.
            moved_from: None,
        }
    }

    /// The server attributes every upload it can; the desktop dropped the
    /// field on the floor, so a shared drive could not say who put a file
    /// there. Folders are never attributed, and an empty string is the
    /// server's "unattributed", not a blank name to render.
    /// The server's star rides every `/browse` row to the webview, folders
    /// included (the pinned folder type has no such field, which is why the
    /// desktop reads folders into its own row). An absent `favorite` stays
    /// unknown rather than becoming "not starred".
    #[test]
    fn browse_page_carries_the_star_through_and_absent_stays_unknown() {
        let zeros = serde_json::json!(vec![0u8; 32]);
        let file = |name: &str, hash: u8, favorite: Option<bool>| {
            let mut v = serde_json::json!({
                "path_hash": vec![hash; 32], "salted_hash": zeros, "size_bytes": 1, "revision_seq": 1,
                "revision_id": zeros, "file_name": name, "relative_path": name, "created_at": 1, "updated_at": 1,
            });
            if let Some(f) = favorite {
                v["favorite"] = serde_json::json!(f);
            }
            v
        };
        let body = serde_json::json!({ "Success": {
            "folders": [
                { "name": "Taxes", "file_count": 1, "total_bytes": 2, "created_at": 3, "favorite": true },
                { "name": "Trips", "file_count": 1, "total_bytes": 2, "created_at": 3, "favorite": false },
                { "name": "Old", "file_count": 1, "total_bytes": 2 },
            ],
            "files": [file("a.pdf", 1, Some(true)), file("b.pdf", 2, Some(false)), file("c.pdf", 3, None)],
            "total_count": 6, "has_more": false,
        }});
        let parsed: hcfs_shared::network::NetworkResponse<BrowsePage> = serde_json::from_value(body).expect("browse page parses");
        let hcfs_shared::network::NetworkResponse::Success(page) = parsed else {
            panic!("expected Success");
        };
        let (mut folders, mut files) = (Vec::new(), Vec::new());
        append_browse_page(&mut folders, &mut files, page.folders, page.files);
        let stars = |rows: &[super::super::files::FileEntry]| rows.iter().map(|r| r.favorite).collect::<Vec<_>>();
        assert_eq!(stars(&folders), vec![Some(true), Some(false), None]);
        assert_eq!(stars(&files), vec![Some(true), Some(false), None]);
        // On the wire to the webview: present as a bool, absent when unknown.
        let wire = serde_json::to_value(&folders).expect("serialize");
        assert_eq!(wire[0]["favorite"], serde_json::json!(true));
        assert!(wire[2].get("favorite").is_none());
    }

    #[test]
    fn browse_page_carries_the_uploader_through() {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        let attributed = hcfs_shared::network::RemoteFileEntry {
            uploaded_by: Some("5Member".to_string()),
            uploaded_by_name: Some("Ada".to_string()),
            uploaded_by_email: Some("  ada@example.com ".to_string()),
            ..browse_file(Some("theirs.png"), None, 1, 10, 10)
        };
        let blank = hcfs_shared::network::RemoteFileEntry {
            uploaded_by: Some(String::new()),
            uploaded_by_email: Some("   ".to_string()),
            ..browse_file(Some("blank.png"), None, 1, 10, 10)
        };
        let unattributed = browse_file(Some("old.png"), None, 1, 10, 10);
        let placeholder = hcfs_shared::network::RemoteFileEntry {
            uploaded_by: Some("5Key".to_string()),
            uploaded_by_email: Some("user_key@hippius.local".to_string()),
            ..browse_file(Some("key.png"), None, 1, 10, 10)
        };

        append_browse_page(
            &mut folders,
            &mut files,
            vec![BrowseFolderRow {
                name: "sub".to_string(),
                file_count: 1,
                total_bytes: 1,
                created_at: Some(10),
                favorite: None,
            }],
            vec![attributed, blank, unattributed, placeholder],
        );

        assert_eq!(files[0].uploaded_by.as_deref(), Some("5Member"));
        assert_eq!(files[0].uploaded_by_name.as_deref(), Some("Ada"));
        assert_eq!(files[0].uploaded_by_email.as_deref(), Some("ada@example.com"), "email is trimmed");
        assert_eq!(files[1].uploaded_by, None, "an empty ss58 is unattributed, not a blank name");
        assert_eq!(files[1].uploaded_by_email, None, "a blank email is absent, not an empty line");
        assert_eq!(files[2].uploaded_by_email, None, "absent key means unknown");
        assert_eq!(files[2].uploaded_by, None);
        assert_eq!(files[3].uploaded_by_email, None, "a system placeholder email is never shown");
        assert_eq!(folders[0].uploaded_by, None, "a folder is not uploaded by anyone");
        assert_eq!(folders[0].uploaded_by_name, None, "a folder is not uploaded by anyone");
        assert_eq!(folders[0].uploaded_by_email, None, "a folder is not uploaded by anyone");
    }

    /// Wire pin: `FileEntry` is serialized with no `rename_all`, so the FE
    /// reads snake_case here. There is no codegen across IPC to catch a drift.
    #[test]
    fn file_entry_sends_the_uploader_as_snake_case() {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        append_browse_page(
            &mut folders,
            &mut files,
            Vec::new(),
            vec![hcfs_shared::network::RemoteFileEntry {
                uploaded_by: Some("5Member".to_string()),
                ..browse_file(Some("a.png"), None, 1, 10, 10)
            }],
        );
        let json = serde_json::to_value(&files[0]).unwrap();
        assert_eq!(json["uploaded_by"], "5Member");
    }

    /// The crux of the bug. The server has been sending `created_at` on folder
    /// rows since hcfs #427/#428, but the pinned `BrowseFolderEntry` does not
    /// declare it, so deserialising into that struct dropped it silently and
    /// every remote folder rendered a dash. Nothing failed; the field simply
    /// was not there to read.
    #[test]
    fn browse_page_deserializes_the_folder_date_the_pinned_type_drops() {
        // Shape taken from a live production response.
        let body = r#"{
            "folders": [{"name":"12mai","file_count":23,"total_bytes":20750257459,"created_at":1784659766}],
            "files": [],
            "total_count": 1,
            "has_more": false
        }"#;

        let page: BrowsePage = serde_json::from_str(body).expect("parses");
        assert_eq!(page.folders[0].created_at, Some(1_784_659_766));
        assert_eq!(page.folders[0].name, "12mai");
    }

    #[test]
    fn browse_page_gives_a_folder_the_date_it_first_appeared() {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        append_browse_page(
            &mut folders,
            &mut files,
            vec![BrowseFolderRow {
                name: "12mai".into(),
                file_count: 23,
                total_bytes: 999,
                created_at: Some(1_784_659_766),
                favorite: None,
            }],
            vec![],
        );

        assert_eq!(folders[0].uploaded_at, 1_784_659_766);
        assert_eq!(folders[0].updated_at, 1_784_659_766);
        assert_eq!(folders[0].modified, Some(1_784_659_766));
    }

    /// A server older than the field omits it. `0` is the sentinel the date
    /// cell renders as a dash; anything else would reach the formatter and
    /// render an invalid date.
    #[test]
    fn browse_page_folder_without_a_date_falls_back_to_the_dash_sentinel() {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        append_browse_page(
            &mut folders,
            &mut files,
            vec![BrowseFolderRow {
                name: "photos".into(),
                file_count: 1,
                total_bytes: 1,
                created_at: None,
                favorite: None,
            }],
            vec![],
        );

        assert_eq!(folders[0].uploaded_at, 0);
        assert_eq!(folders[0].modified, None);
    }

    /// A `0` FROM the server is its own answer: "no date for this folder". It
    /// is never a real timestamp, so it survives as 0 and shows as a dash
    /// rather than being turned into 1970.
    #[test]
    fn browse_page_keeps_a_server_sent_zero_as_zero() {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        append_browse_page(
            &mut folders,
            &mut files,
            vec![BrowseFolderRow {
                name: "empty".into(),
                file_count: 0,
                total_bytes: 0,
                created_at: Some(0),
                favorite: None,
            }],
            vec![],
        );

        assert_eq!(folders[0].uploaded_at, 0);
        assert_eq!(folders[0].modified, None);
    }

    #[test]
    fn browse_page_maps_folders_with_server_sizes() {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        append_browse_page(
            &mut folders,
            &mut files,
            vec![BrowseFolderRow {
                name: "photos".into(),
                file_count: 2500,
                total_bytes: 999,
                created_at: None,
                favorite: None,
            }],
            vec![],
        );
        assert_eq!(folders.len(), 1);
        assert!(folders[0].is_folder);
        // Server-computed recursive size/count survive onto the row — this is
        // what lets the desktop show a number where the console says Unknown.
        assert_eq!(folders[0].size, 999);
        assert_eq!(folders[0].file_count, 2500);
        assert_eq!(folders[0].sync_status, "synced");
    }

    #[test]
    fn browse_page_maps_files_with_path_hash_as_id() {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        append_browse_page(
            &mut folders,
            &mut files,
            vec![],
            vec![browse_file(Some("a.jpg"), Some("photos/a.jpg"), 20, 100, 250)],
        );
        assert_eq!(files.len(), 1);
        let row = &files[0];
        assert_eq!(row.name, "a.jpg");
        // The path_hash hex is the id download_remote_file/cache_remote_file
        // take — it rides in arion_hash exactly like the local listing.
        assert_eq!(row.arion_hash, hex::encode([7u8; 32]));
        assert_eq!(row.arion_cid, "cid-abc");
        assert_eq!(row.size, 20);
        assert_eq!(row.modified, Some(250));
        assert_eq!(row.sync_status, "synced");
    }

    #[test]
    fn browse_page_file_name_falls_back_to_rel_path_then_hash() {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        append_browse_page(
            &mut folders,
            &mut files,
            vec![],
            vec![
                browse_file(None, Some("deep/nested/b.txt"), 1, 1, 1),
                browse_file(None, None, 1, 1, 1),
                browse_file(Some(""), Some("c.txt"), 1, 1, 1),
            ],
        );
        assert_eq!(files[0].name, "b.txt");
        // No name anywhere → the hex hash renders rather than a blank row.
        assert_eq!(files[1].name, hex::encode([7u8; 32]));
        // Empty file_name is treated as absent, not as a real name.
        assert_eq!(files[2].name, "c.txt");
    }

    /// Wire-contract pin for [`RemoteGroupedPage`]: camelCase OUTER keys
    /// (`hasMore`/`totalCount`) wrapping snake_case `FileEntry` rows — the
    /// same mixed-case wire the local grouped listing ships and the FE types
    /// field-by-field (`use-nested-folder-listing.ts::RemoteGroupedPage`).
    /// A serde rename on either layer would silently stop remote pagination
    /// (the FE reads `page.hasMore` untyped at the IPC boundary).
    #[test]
    fn remote_grouped_page_pins_mixed_case_wire() {
        use std::collections::BTreeSet;
        let mut folders = Vec::new();
        let mut files = Vec::new();
        append_browse_page(
            &mut folders,
            &mut files,
            vec![BrowseFolderRow {
                name: "photos".into(),
                file_count: 1,
                total_bytes: 2,
                created_at: None,
                favorite: None,
            }],
            vec![browse_file(Some("a.jpg"), Some("a.jpg"), 3, 4, 5)],
        );
        let page = RemoteGroupedPage {
            folders,
            files,
            has_more: true,
            total_count: 7,
        };
        let json = serde_json::to_value(&page).expect("serialize RemoteGroupedPage");
        let outer: BTreeSet<String> = json.as_object().expect("object").keys().cloned().collect();
        let expected_outer: BTreeSet<String> = ["folders", "files", "hasMore", "totalCount"].into_iter().map(String::from).collect();
        assert_eq!(outer, expected_outer, "RemoteGroupedPage outer keys drifted");

        let row = &json["files"][0];
        for key in [
            "name",
            "is_folder",
            "size",
            "modified",
            "sync_status",
            "arion_hash",
            "arion_cid",
            "file_count",
            "uploaded_at",
            "updated_at",
        ] {
            assert!(row.get(key).is_some(), "FileEntry row lost snake_case key `{key}`");
        }
    }

    // ── Member-drive encryption key (shared drives phase 2) ─────────────

    /// In-memory pool with a plaintext (`encryption_version = 0`) drive
    /// password row, so `get_drive_password` resolves without a mnemonic
    /// round-trip and the tests stay hermetic.
    async fn pool_with_plaintext_password(account_id: &str, password: &str) -> SqlitePool {
        let pool = SqlitePool::connect("sqlite::memory:").await.expect("open in-memory db");
        sqlx::query(
            "CREATE TABLE hcfs_config (
                owner TEXT NOT NULL UNIQUE,
                server_url TEXT NOT NULL DEFAULT '',
                drive_password TEXT NOT NULL DEFAULT '',
                encryption_version INTEGER NOT NULL DEFAULT 0
            )",
        )
        .execute(&pool)
        .await
        .expect("schema");
        sqlx::query("INSERT INTO hcfs_config (owner, drive_password, encryption_version) VALUES (?, ?, 0)")
            .bind(crate::auth::account_key::account_key(account_id))
            .bind(password)
            .execute(&pool)
            .await
            .expect("seed password row");
        pool
    }

    fn member_identity() -> DriveIdentity {
        DriveIdentity {
            wire_ss58: "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty".to_string(),
            wire_folder_hash: "0123456789abcdef".to_string(),
            is_member: true,
        }
    }

    /// The member branch derives the key from the SEALED folder mnemonic
    /// (the owner's, installed from the grant blob) — the exact tail of
    /// hcfs-client's `derive_encryption_key` chain
    /// (`folder_mnemonic → to_seed("")[..32]`), which is what
    /// `Drive::unlock` derives from the same file. Deriving from this
    /// account's master would decrypt nothing on the owner's drive.
    #[tokio::test]
    #[allow(
        clippy::await_holding_lock,
        reason = "HOME_LOCK is held across awaits to serialise the process-global $HOME override; current-thread test runtime, see test_helpers.rs"
    )]
    async fn member_encryption_key_comes_from_the_sealed_folder_mnemonic() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let _home = crate::test_helpers::set_test_home(tmp.path());

        const ACCT: &str = "5RemoteMemberKeyTestAccount";
        const LABEL: &str = "team";
        const PW: &str = "pw";
        // A stable BIP-39 test vector standing in for the OWNER's folder
        // mnemonic — NOT a real secret.
        let owner_folder = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";

        let pool = pool_with_plaintext_password(ACCT, PW).await;
        let dir = crate::sync::mnemonic::config_dir_for_folder(ACCT, LABEL).expect("folder dir");
        std::fs::create_dir_all(&dir).expect("mk folder dir");
        hcfs_client::auth::save_encrypted_mnemonic(dir.join("enc_mnemonic.json"), owner_folder, PW).expect("seal folder key");

        let state = AppState::new();
        state.set_pool(pool);
        let key = encryption_key_for_label(&state, ACCT, LABEL, "unused-session-mnemonic", &member_identity())
            .await
            .expect("member key derivation succeeds");

        let expected_seed = <bip39::Mnemonic as std::str::FromStr>::from_str(owner_folder)
            .expect("valid mnemonic")
            .to_seed("");
        assert_eq!(
            key.as_bytes().as_slice(),
            &expected_seed[..32],
            "member key must be to_seed(\"\")[..32] of the sealed folder mnemonic"
        );
    }

    /// A member drive whose seal is missing is a drive shared with this
    /// account and merely BROWSED — never synced here, so there is no
    /// `enc_mnemonic.json` to read. That is not an error: the key lives in
    /// this account's own grant, and the funnel goes and fetches it.
    ///
    /// What must never happen is the fallthrough this test pins the absence
    /// of — dropping into the master-derivation branch and handing back a key
    /// derived from THIS account, which decrypts nothing on the owner's drive
    /// and fails as corruption rather than as a refusal. With no session
    /// account there is no grant to fetch, so the call errors; the assertion
    /// is that it errors rather than returning the own-drive key.
    #[tokio::test]
    #[allow(
        clippy::await_holding_lock,
        reason = "HOME_LOCK is held across awaits to serialise the process-global $HOME override; current-thread test runtime, see test_helpers.rs"
    )]
    async fn a_member_drive_with_no_seal_reaches_for_the_grant_not_this_accounts_master() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let _home = crate::test_helpers::set_test_home(tmp.path());

        const ACCT: &str = "5RemoteMemberKeyMissingSealAccount";
        const LABEL: &str = "team";
        const PW: &str = "pw";
        let pool = pool_with_plaintext_password(ACCT, PW).await;

        // A master seal that WOULD satisfy the own-drive branch, so a
        // fallthrough returns a key instead of failing for want of one.
        let master = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        let master_path = master_mnemonic_path(ACCT).expect("master path");
        std::fs::create_dir_all(master_path.parent().expect("parent")).expect("mk config dir");
        hcfs_client::auth::save_encrypted_mnemonic(&master_path, master, PW).expect("seal master");

        // Proof that the fallthrough would have succeeded: the own-drive
        // chain answers for this exact account and label.
        own_drive_encryption_key(&pool, ACCT, LABEL, "unused-session-mnemonic")
            .await
            .expect("own-drive derivation is available, so a fallthrough would return a key");

        let state = AppState::new();
        state.set_pool(pool);
        let err = encryption_key_for_label(&state, ACCT, LABEL, "unused-session-mnemonic", &member_identity())
            .await
            .expect_err("a member drive must not fall through to this account's master");
        assert!(
            matches!(err, AppError::Auth(_)),
            "with no session the grant cannot be fetched, so the failure is the session's, got {err:?}"
        );
    }

    /// The live lane's `encryption_key_for_tests` derives an own-drive key
    /// straight from hcfs-client, while every in-app caller goes through the
    /// folder-phrase funnel. Collapsing the member branches left those two
    /// own-drive chains side by side, so pin that they agree: a drift makes
    /// the live lane upload under one key and the app read under another.
    #[tokio::test]
    #[allow(
        clippy::await_holding_lock,
        reason = "HOME_LOCK is held across awaits to serialise the process-global $HOME override; current-thread test runtime, see test_helpers.rs"
    )]
    async fn the_two_own_drive_key_chains_agree() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let _home = crate::test_helpers::set_test_home(tmp.path());

        const ACCT: &str = "5RemoteOwnDriveKeyChainAccount";
        const LABEL: &str = "chains";
        const PW: &str = "pw";
        let pool = pool_with_plaintext_password(ACCT, PW).await;

        let master = "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about";
        let master_path = master_mnemonic_path(ACCT).expect("master path");
        std::fs::create_dir_all(master_path.parent().expect("parent")).expect("mk config dir");
        hcfs_client::auth::save_encrypted_mnemonic(&master_path, master, PW).expect("seal master");

        let direct = own_drive_encryption_key(&pool, ACCT, LABEL, "unused-session-mnemonic")
            .await
            .expect("own-drive chain");

        let state = AppState::new();
        state.set_pool(pool);
        let via_funnel = encryption_key_for_label(
            &state,
            ACCT,
            LABEL,
            "unused-session-mnemonic",
            &DriveIdentity::own(ACCT, &hcfs_client::drive::keys::folder_hash(LABEL)),
        )
        .await
        .expect("funnel");

        assert_eq!(
            direct.as_bytes(),
            via_funnel.as_bytes(),
            "the funnel and the live lane must derive one own-drive key"
        );
    }

    #[test]
    fn unique_part_path_is_distinct_per_attempt_but_keeps_the_cache_name_stem() {
        let root = std::path::Path::new("/tmp/hippius-preview-cache");
        let cache_name = "abc123def.png";
        let a = unique_part_path(root, cache_name);
        let b = unique_part_path(root, cache_name);

        // The core of the race guard: two concurrent previews of the SAME
        // uncached file must download to DIFFERENT temp paths so they can't
        // interleave into one file or race the rename.
        assert_ne!(a, b, "two attempts on the same cache_name must produce distinct temp paths");

        for p in [&a, &b] {
            let s = p.to_str().expect("temp path is UTF-8");
            assert!(
                p.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("part")),
                "temp file must end in .part: {s}"
            );
            // The deterministic cache_name stem is preserved so the file keeps
            // its extension (MIME inference) and is recognisably a sibling.
            assert!(s.contains(cache_name), "temp path must carry the cache_name stem: {s}");
            assert!(s.starts_with(root.to_str().unwrap()), "temp path must live under the cache root: {s}");
        }
    }

    #[test]
    fn evict_preview_cache_skips_under_cap() {
        let keep = PathBuf::from("/cache/keep.bin");
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(10_000_000);
        let old = now - PREVIEW_CACHE_MIN_AGE - Duration::from_secs(1);
        let entries = vec![(PathBuf::from("/cache/a.bin"), 100, old), (keep.clone(), 50, old)];
        assert!(evict_preview_cache(entries, 200, &keep, now, PREVIEW_CACHE_MIN_AGE).is_empty());
    }

    #[test]
    fn evict_preview_cache_drops_oldest_over_cap_but_keeps_fresh_and_part() {
        let keep = PathBuf::from("/cache/keep.bin");
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(10_000_000);
        let old = now - PREVIEW_CACHE_MIN_AGE - Duration::from_mins(1);
        let older = now - PREVIEW_CACHE_MIN_AGE - Duration::from_mins(2);
        let fresh = now - Duration::from_mins(1);
        let entries = vec![
            (PathBuf::from("/cache/older.bin"), 80, older),
            (PathBuf::from("/cache/old.bin"), 80, old),
            (PathBuf::from("/cache/fresh.bin"), 80, fresh),
            (PathBuf::from("/cache/dl.1.part"), 500, older),
            (keep.clone(), 80, older),
        ];
        // non-part total = 80*4 = 320 > cap 150. Only aged non-keep
        // files are candidates; oldest first until under cap.
        let deleted = evict_preview_cache(entries, 150, &keep, now, PREVIEW_CACHE_MIN_AGE);
        assert_eq!(deleted, vec![PathBuf::from("/cache/older.bin"), PathBuf::from("/cache/old.bin")]);
    }

    #[test]
    fn evict_preview_cache_never_deletes_keep_or_part() {
        let keep = PathBuf::from("/cache/keep.bin");
        let now = SystemTime::UNIX_EPOCH + Duration::from_secs(10_000_000);
        let old = now - PREVIEW_CACHE_MIN_AGE - Duration::from_secs(1);
        let entries = vec![(keep.clone(), 500, old), (PathBuf::from("/cache/x.2.part"), 500, old)];
        assert!(evict_preview_cache(entries, 10, &keep, now, PREVIEW_CACHE_MIN_AGE).is_empty());
    }

    #[test]
    fn thumbnail_cache_name_is_content_and_size_addressed() {
        assert_eq!(thumbnail_cache_name("abc", 256), format!("abc_256_v{THUMBNAIL_PIPELINE_VERSION}.jpg"));
        // Different sizes must not collide so a 128px request never serves a
        // cached 256px thumbnail (or vice versa).
        assert_ne!(thumbnail_cache_name("abc", 256), thumbnail_cache_name("abc", 128));
        // Different content hashes must not collide.
        assert_ne!(thumbnail_cache_name("abc", 256), thumbnail_cache_name("xyz", 256));
    }

    /// A change to the thumbnail PIXELS for an unchanged source file only
    /// reaches the user if the cache name changes with it — otherwise the
    /// thumbnail already on disk is served forever. This is what carried
    /// the EXIF-orientation fix onto images that had been viewed before it.
    #[test]
    fn thumbnail_cache_name_is_versioned_by_the_pipeline() {
        let name = thumbnail_cache_name("abc", 256);
        assert!(
            name.contains(&format!("_v{THUMBNAIL_PIPELINE_VERSION}")),
            "cache name {name} carries no pipeline version, so changing how a \
             thumbnail is generated cannot invalidate the ones already on disk"
        );
    }

    /// Wire-contract pin for the FOREIGN `hcfs_client::drive::remote::RemoteFileInfo`,
    /// which `list_remote_folder_files` returns RAW (no desktop wrapper) and the FE
    /// `RemoteFolderBrowser` reads as `{file_id, path, name, size_bytes, arion_hash,
    /// created_at, updated_at}`. The struct is foreign and `#[derive(Serialize)]`
    /// with NO `rename_all`, so an hcfs bump that renames a field — or adds
    /// `rename_all = "camelCase"` — would break the browser with NO compile error
    /// here (the desktop never names these fields) and NO existing test failure.
    /// This pins the snake_case key set so such a bump fails CI instead. AUDIT gap H3.
    #[test]
    fn remote_file_info_pins_wire_shape() {
        use std::collections::BTreeSet;

        let info = RemoteFileInfo {
            file_id: "deadbeef".to_string(),
            path: "photos/beach.jpg".to_string(),
            name: "beach.jpg".to_string(),
            size_bytes: 2048,
            arion_hash: Some("Qm123".to_string()),
            created_at: 1_700_000_000,
            updated_at: 1_700_000_005,
            salted_hash: "ab".repeat(32),
            revision_seq: 3,
            revision_id: "cd".repeat(32),
        };
        let json = serde_json::to_value(&info).expect("serialize RemoteFileInfo");
        let keys: BTreeSet<String> = json.as_object().expect("object").keys().cloned().collect();
        // `salted_hash` / `revision_seq` / `revision_id` (hcfs #502) are
        // additive: the browser ignores them, and they let a download be
        // verified against this listing row.
        let expected: BTreeSet<String> = [
            "arion_hash",
            "created_at",
            "file_id",
            "name",
            "path",
            "revision_id",
            "revision_seq",
            "salted_hash",
            "size_bytes",
            "updated_at",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        assert_eq!(
            keys, expected,
            "RemoteFileInfo wire keys drifted — FE RemoteFolderBrowser reads these snake_case keys"
        );

        // `arion_hash` is `Option` with no `skip_serializing_if`, so the key must
        // stay present (serialized `null`) when None — the FE types it `string | null`.
        let none_hash = RemoteFileInfo { arion_hash: None, ..info };
        let json_none = serde_json::to_value(&none_hash).expect("serialize None arion_hash");
        assert!(
            json_none.get("arion_hash").is_some_and(serde_json::Value::is_null),
            "arion_hash must serialize as null, not be omitted"
        );
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn local_source_path_only_resolves_existing_regular_files() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        // None / blank / missing all fall through to the download path.
        assert!(local_source_path(None).await.is_none());
        assert!(local_source_path(Some("   ")).await.is_none());
        assert!(local_source_path(Some("/no/such/hippius/file.png")).await.is_none());
        // A directory is not a usable file source.
        assert!(local_source_path(dir.path().to_str()).await.is_none());
        // A real file resolves.
        let f = dir.path().join("pic.png");
        tokio::fs::write(&f, b"bytes").await.expect("write");
        assert_eq!(local_source_path(f.to_str()).await.expect("resolves"), f);
    }

    /// Splice a minimal EXIF block carrying one Orientation tag into an
    /// encoded JPEG.
    ///
    /// Hand-built because this is the only way to get a file that is stored
    /// one way round and displayed another — which is the entire condition
    /// under test, and the one a plain `image` round-trip cannot produce.
    fn jpeg_with_orientation(pixels: &image::RgbImage, orientation: u16) -> Vec<u8> {
        let mut encoded = Vec::new();
        pixels
            .write_to(&mut std::io::Cursor::new(&mut encoded), image::ImageFormat::Jpeg)
            .expect("encode jpeg");

        // TIFF header, then one IFD entry: tag 0x0112 (Orientation), type 3
        // (SHORT), count 1. Little-endian throughout, which "II" declares.
        let mut tiff: Vec<u8> = vec![b'I', b'I', 0x2A, 0x00, 0x08, 0x00, 0x00, 0x00];
        tiff.extend_from_slice(&1u16.to_le_bytes()); // entry count
        tiff.extend_from_slice(&0x0112u16.to_le_bytes()); // Orientation
        tiff.extend_from_slice(&3u16.to_le_bytes()); // SHORT
        tiff.extend_from_slice(&1u32.to_le_bytes()); // count
        tiff.extend_from_slice(&orientation.to_le_bytes());
        tiff.extend_from_slice(&[0, 0]); // value field padded to 4 bytes
        tiff.extend_from_slice(&0u32.to_le_bytes()); // no next IFD

        let mut app1: Vec<u8> = b"Exif\0\0".to_vec();
        app1.extend_from_slice(&tiff);
        // JPEG segment lengths are big-endian and count themselves.
        let len = u16::try_from(app1.len() + 2).expect("exif block fits a segment");

        let mut out: Vec<u8> = vec![0xFF, 0xD8]; // SOI
        out.extend_from_slice(&[0xFF, 0xE1]);
        out.extend_from_slice(&len.to_be_bytes());
        out.extend_from_slice(&app1);
        out.extend_from_slice(&encoded[2..]); // everything after the original SOI
        out
    }

    /// The bug: a camera stores the sensor's pixels unrotated and records
    /// the turn in EXIF. The viewer's `<img>` applies that tag on its own,
    /// so a portrait photo sat sideways in the grid and snapped upright the
    /// moment it was opened — one file, two orientations, because only the
    /// thumbnail path ignored the tag.
    ///
    /// Orientation 6 is "rotate 90° clockwise", so a landscape source must
    /// come back out of the thumbnailer as a portrait.
    #[test]
    fn generate_thumbnail_file_applies_exif_orientation() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let src = dir.path().join("rotated.jpg");
        // Clearly landscape, so the assertion cannot pass by accident.
        let pixels = image::RgbImage::from_pixel(80, 40, image::Rgb([200, 40, 40]));
        std::fs::write(&src, jpeg_with_orientation(&pixels, 6)).expect("write exif jpeg");

        let target = dir.path().join("thumb.jpg");
        generate_thumbnail_file(&src, dir.path(), "thumb.jpg", &target, 64).expect("thumbnail");

        let out = image::ImageReader::open(&target).expect("open thumb").decode().expect("decode thumb");
        assert!(
            out.height() > out.width(),
            "an EXIF-rotated landscape source thumbnailed to {}x{}; the orientation tag was \
             ignored, so this thumbnail is sideways next to a viewer that shows it upright",
            out.width(),
            out.height()
        );
    }

    /// Most images carry no EXIF at all. Reading the tag must not become a
    /// reason to fail those — refusing to thumbnail them would be far worse
    /// than the rotation the tag fixes.
    #[test]
    fn generate_thumbnail_file_handles_an_image_with_no_exif() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        let src = dir.path().join("plain.png");
        image::RgbImage::from_pixel(80, 40, image::Rgb([10, 10, 200]))
            .save(&src)
            .expect("write src");

        let target = dir.path().join("thumb.jpg");
        generate_thumbnail_file(&src, dir.path(), "thumb.jpg", &target, 64).expect("thumbnail");

        let out = image::ImageReader::open(&target).expect("open").decode().expect("decode");
        assert!(out.width() > out.height(), "an untagged landscape image must stay landscape");
    }

    #[test]
    fn generate_thumbnail_file_downscales_preserving_aspect_and_writes_jpeg() {
        let dir = tempfile::TempDir::new().expect("tempdir");
        // 400×200 source → fitting 128 keeps aspect → 128×64.
        let src = dir.path().join("src.png");
        image::RgbImage::from_pixel(400, 200, image::Rgb([10, 200, 30]))
            .save(&src)
            .expect("write src");

        let target = dir.path().join("out_128.jpg");
        generate_thumbnail_file(&src, dir.path(), "out_128.jpg", &target, 128).expect("thumbnail");

        assert!(std::fs::metadata(&target).expect("exists").len() > 0, "thumbnail must be non-empty");
        let thumb = image::open(&target).expect("decodes as a valid image");
        assert_eq!((thumb.width(), thumb.height()), (128, 64), "aspect ratio must be preserved");
    }

    #[test]
    fn generate_thumbnail_file_decodes_despite_a_non_image_extension() {
        // The cloud-download temp is named `<name>.jpg.<pid>.<n>.part`, so the
        // decoder must sniff bytes, not trust the extension.
        let dir = tempfile::TempDir::new().expect("tempdir");
        let src = dir.path().join("payload.part");
        image::RgbImage::from_pixel(64, 64, image::Rgb([0, 0, 0]))
            .save_with_format(&src, image::ImageFormat::Png)
            .expect("write png-as-part");

        let target = dir.path().join("out_32.jpg");
        generate_thumbnail_file(&src, dir.path(), "out_32.jpg", &target, 32).expect("decodes via byte sniffing");
        assert!(std::fs::metadata(&target).expect("exists").len() > 0);
    }

    /// Build an in-memory pool with the production schema (so `hcfs_config`
    /// matches `ensure_hcfs_config`, not a hand-rolled DDL that could drift).
    async fn schema_pool() -> SqlitePool {
        let pool = SqlitePool::connect("sqlite::memory:").await.expect("open sqlite::memory:");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("apply schema");
        pool
    }

    /// `download_cloud_file_to` is the shared cloud-fetch core behind the
    /// preview cache and the thumbnailer, adapted to hcfs-client's
    /// `RemoteFileAccess` API. Before any network/crypto it must fail closed
    /// with `NotReady(NoEncryptionKey)` when the session carries no mnemonic
    /// (the cold-start "Mnemonic required" guard) — never panic or proceed.
    #[tokio::test]
    async fn download_cloud_file_to_requires_session_mnemonic() {
        let state = AppState::new();
        state.set_pool(schema_pool().await);
        // No mnemonic seeded on `state.auth`.

        let dir = tempfile::TempDir::new().expect("tempdir");
        let dest = dir.path().join("out.bin");
        let err = download_cloud_file_to(&state, "5SessionlessAccount", "label", "deadbeef", &dest)
            .await
            .expect_err("must fail without a session mnemonic");

        assert!(
            matches!(err, AppError::NotReady(crate::error::NotReadyKind::NoEncryptionKey)),
            "expected NotReady(NoEncryptionKey), got {err:?}"
        );
    }

    /// With a session mnemonic and a `hcfs_config` drive-password row, but no
    /// `master_enc_mnemonic.json` on disk, key derivation must surface a clear
    /// `AppError::Hcfs` (from `recover_mnemonic`) rather than panicking — the
    /// guard the cloud-fetch path relies on before building the HCFS client.
    /// `HOME` is pointed at a tempdir so `master_mnemonic_path` resolves to a
    /// directory with no key file; serialised by `HOME_LOCK`.
    #[allow(
        clippy::await_holding_lock,
        reason = "Test holds HOME_LOCK across awaits to serialise $HOME overrides. #[tokio::test] runs on a current-thread runtime so awaits don't contend on this lock — see test_helpers.rs."
    )]
    #[tokio::test]
    async fn download_cloud_file_to_errors_when_master_mnemonic_missing() {
        let tmp = tempfile::TempDir::new().expect("tempdir");
        let _home = crate::test_helpers::set_test_home(tmp.path());

        let account = "5MasterMissingAccount";
        let pool = schema_pool().await;
        // encryption_version = 0 -> get_drive_password returns the plaintext, so
        // the failure lands at recover_mnemonic (missing file), not earlier.
        sqlx::query("INSERT INTO hcfs_config (owner, server_url, drive_password, encryption_version) VALUES (?, '', ?, 0)")
            .bind(account_key(account))
            .bind("pw-123")
            .execute(&pool)
            .await
            .expect("seed hcfs_config");

        let state = AppState::new();
        state.set_pool(pool);
        state.auth.lock().expect("auth lock").mnemonic = Some(zeroize::Zeroizing::new("test mnemonic phrase".to_string()));

        let dest = tmp.path().join("out.bin");
        let err = download_cloud_file_to(&state, account, "label", "deadbeef", &dest)
            .await
            .expect_err("must fail when the master mnemonic file is absent");

        assert!(
            matches!(err, AppError::Hcfs(_)),
            "expected Hcfs(recover master mnemonic) error, got {err:?}"
        );
    }

    /// One level as the server pages it: `names` in order, a trailing `/`
    /// marking a folder.
    fn level(names: &[&str]) -> Vec<super::super::files::FileEntry> {
        let mut folders = Vec::new();
        let mut files = Vec::new();
        for n in names {
            if let Some(folder) = n.strip_suffix('/') {
                append_browse_page(
                    &mut folders,
                    &mut files,
                    vec![BrowseFolderRow {
                        name: folder.to_string(),
                        file_count: 0,
                        total_bytes: 0,
                        created_at: None,
                        favorite: None,
                    }],
                    vec![],
                );
            } else {
                append_browse_page(&mut folders, &mut files, vec![], vec![browse_file(Some(n), None, 1, 1, 1)]);
            }
        }
        folders.append(&mut files);
        folders
    }

    /// Serves the level `names` the way `/browse` does, counting requests.
    fn serve<'a>(
        names: &'a [String],
        size: u32,
        asked: &'a std::cell::Cell<u32>,
    ) -> impl FnMut(u32) -> std::future::Ready<Result<(Vec<super::super::files::FileEntry>, bool)>> + 'a {
        move |offset| {
            asked.set(asked.get() + 1);
            let start = (offset as usize).min(names.len());
            let end = (start + size as usize).min(names.len());
            let page: Vec<&str> = names[start..end].iter().map(String::as_str).collect();
            std::future::ready(Ok((level(&page), end < names.len())))
        }
    }

    fn numbered(n: usize, name: impl Fn(usize) -> String) -> Vec<String> {
        (0..n).map(name).collect()
    }

    #[tokio::test]
    async fn the_page_holding_a_file_is_the_one_the_reader_will_see_it_on() {
        let names = numbered(45, |i| format!("Screen Recording {i:02}.mp4"));
        let asked = std::cell::Cell::new(0);
        assert_eq!(
            find_page_holding("Screen Recording 00.mp4", 20, 50, serve(&names, 20, &asked))
                .await
                .unwrap(),
            Some(1)
        );
        assert_eq!(
            find_page_holding("Screen Recording 20.mp4", 20, 50, serve(&names, 20, &asked))
                .await
                .unwrap(),
            Some(2)
        );
        asked.set(0);
        assert_eq!(
            find_page_holding("Screen Recording 44.mp4", 20, 50, serve(&names, 20, &asked))
                .await
                .unwrap(),
            Some(3)
        );
        assert_eq!(asked.get(), 3, "stops at the page that lists it");
    }

    #[tokio::test]
    async fn a_file_not_listed_yet_is_none_after_the_last_page() {
        let names = numbered(3, |i| format!("{i}.png"));
        let asked = std::cell::Cell::new(0);
        assert_eq!(find_page_holding("new.png", 2, 50, serve(&names, 2, &asked)).await.unwrap(), None);
        assert_eq!(asked.get(), 2, "stops when the server says there is no more");
    }

    #[tokio::test]
    async fn the_walk_is_bounded() {
        let names = numbered(100, |i| format!("{i}.png"));
        let asked = std::cell::Cell::new(0);
        assert_eq!(find_page_holding("99.png", 10, 3, serve(&names, 10, &asked)).await.unwrap(), None);
        assert_eq!(asked.get(), 3);
    }

    /// Names compare in NFC, exactly, and a folder of the same name is not
    /// the file.
    #[test]
    fn a_name_matches_in_one_unicode_form_and_only_a_file() {
        let decomposed = "Cafe\u{301}.png";
        let entries = level(&[decomposed, "Notes/", "Notes ", "Screen.png"]);
        assert!(is_named_file(&entries[1], "Café.png"), "NFD listed, NFC asked");
        assert!(!entries.iter().any(|e| is_named_file(e, "Notes")), "a folder is never the file");
        assert!(is_named_file(&entries[2], "Notes "), "never trimmed");
        assert!(!is_named_file(&entries[3], "screen.png"), "exact case");
    }

    #[test]
    fn validate_cache_key_rejects_traversal_and_absolute_paths() {
        assert_eq!(validate_cache_key("abc123_DEF-9").unwrap(), "abc123_DEF-9");
        for bad in ["", "../escape", "a/b", "a\\b", "/etc/passwd", "foo.bar", "key?x=1"] {
            assert!(matches!(validate_cache_key(bad), Err(AppError::Validation(_))), "bad={bad:?}");
        }
    }

    #[test]
    fn sanitize_cache_extension_strips_non_alphanumeric_values() {
        assert_eq!(sanitize_cache_extension("photo.png"), "png");
        assert_eq!(sanitize_cache_extension("clip.MP4"), "MP4");
        assert_eq!(sanitize_cache_extension("noext"), "");
        assert_eq!(sanitize_cache_extension("bad.p/ng"), "");
        assert_eq!(sanitize_cache_extension("bad.a..b"), "b");
        assert_eq!(sanitize_cache_extension("bad.toolongextensionname"), "");
    }

    #[test]
    fn build_browse_url_rejects_unsafe_segments() {
        assert!(build_browse_url("https://arion.hippius.com", "../admin", "abc123", "", 0, 50, None, None).is_err());
        assert!(build_browse_url("https://arion.hippius.com", "5GrwvaEF", "../../etc", "", 0, 50, None, None).is_err());
        assert!(build_browse_url("https://arion.hippius.com", "5GrwvaEF", "abc123", "", 0, 50, None, None).is_ok());
    }
}
