//! Tauri IPC commands for the file-sharing feature.
//!
//! Three owner-facing commands:
//!
//! - `hcfs_create_share` — mint a new share for a synced file.
//! - `hcfs_list_shares` — list this caller's currently-active shares.
//! - `hcfs_revoke_share` — revoke a share by token.
//!
//! All three delegate to `hcfs_client::client::HcfsClient` via
//! [`super::client::build_account_client`] and route their keystore
//! through [`super::SqliteShareKeystore`]. The recipient page lives in the
//! Drive web app (`hippius-drive`; the console serves the same page for links
//! minted before); this crate only handles the sender flow.

use crate::app_state::AppState;
use crate::auth::account_key::account_key;
use crate::billing::eligibility::{InsufficientCreditsAction, require_eligible};
use crate::error::{AppError, Result};
use crate::finder_bridge::protocol::BadgeState;
use crate::release_channel::ReleaseChannel;
use crate::shares::SqliteShareKeystore;
use crate::shares::capabilities::fetch_capabilities;
use crate::shares::client::build_account_client;
use crate::shares::history::{self, HistoryEntry};
use crate::shares::origin;
use base64::Engine;
use base64::engine::general_purpose::STANDARD;
use chrono::Utc;
use hcfs_client::client::folder_link::{FolderLinkMint, mint_folder_link};
use hcfs_client::client::folder_share::{
    FolderLinkFormat, FolderShareError, FolderShareListItem, FolderShareSource, build_folder_share_url_for, folder_share_token_hash,
};
use hcfs_client::client::share::{
    ShareKeystore, ShareOptions, ShareProgress, ShareProgressFn, ShareSecret, ShareSummary as UpstreamShareSummary, ShareTtl, build_share_url_for,
    generate_share_password, validate_share_password,
};
use serde::Serialize;
use sqlx::sqlite::SqlitePool;
use std::collections::HashMap;
use std::path::{Component, Path, PathBuf};
use std::sync::Arc;
use tauri::ipc::Channel;
use tracing::{debug, info, warn};

/// The runtime override for the origin minted links use.
const DRIVE_BASE_URL_ENV: &str = "HIPPIUS_DRIVE_BASE_URL";

/// The override's name before links moved to the Drive web app. Still read,
/// after [`DRIVE_BASE_URL_ENV`], so an existing `.env` keeps working.
const LEGACY_CONSOLE_BASE_URL_ENV: &str = "HIPPIUS_CONSOLE_BASE_URL";

/// Whether this build honors the Drive base URL runtime override.
///
/// Dev builds and STAGING builds do; production and beta release binaries do
/// not — their link base is not configuration, so a stray line in a bundled
/// `.env` can never repoint them. Beta sits with production rather than with
/// staging deliberately: it is a public lane shipped to real users, and it
/// carries the same "a link must go where the user expects" obligation.
fn honors_drive_override(channel: ReleaseChannel, dev_build: bool) -> bool {
    dev_build || channel == ReleaseChannel::Staging
}

/// The origin to embed in minted share and invite links: the Drive web app
/// (`hippius-drive`), which serves `/share/<token>`, `/share/folder/<token>`
/// and `/invite/<token>` with the same fragments the console does. Links
/// already sent with `console.hippius.com` keep working, because the console
/// still serves those pages.
///
/// The default follows the channel ([`ReleaseChannel::drive_origin`]):
/// staging builds mint at `drive.hippicode.com`, every public lane at
/// `drive.hippius.com`. Both talk to the same API and HCFS server, so either
/// link opens for any recipient. `HIPPIUS_DRIVE_BASE_URL` (or the older
/// `HIPPIUS_CONSOLE_BASE_URL`) overrides it where [`honors_drive_override`]
/// allows.
pub(crate) fn drive_base_url() -> String {
    let channel = crate::release_channel::current();
    let dev_build = cfg!(debug_assertions);
    let override_value = pick_drive_override(std::env::var(DRIVE_BASE_URL_ENV).ok(), std::env::var(LEGACY_CONSOLE_BASE_URL_ENV).ok());
    if override_value.is_some() && !honors_drive_override(channel, dev_build) {
        warn!("Drive base URL override is set but ignored: release builds always mint links at production Drive");
    }
    resolve_drive_base_url(channel, dev_build, override_value)
}

/// The override to use: `HIPPIUS_DRIVE_BASE_URL` when it holds anything, else
/// the older `HIPPIUS_CONSOLE_BASE_URL`. A blank new name falls through to the
/// old one rather than hiding it.
fn pick_drive_override(drive: Option<String>, legacy_console: Option<String>) -> Option<String> {
    drive.filter(|value| !value.trim().is_empty()).or(legacy_console)
}

/// Pure resolver for [`drive_base_url`], split out so the env-independent
/// logic is unit-testable without mutating process env under the parallel test
/// runner (env writes are process-global and racy). A blank/whitespace override
/// falls back to the default, and any trailing `/` is trimmed so callers can
/// join `/share/<token>` without doubling the separator.
fn resolve_drive_base_url(channel: ReleaseChannel, dev_build: bool, override_value: Option<String>) -> String {
    let channel_default = channel.drive_origin();
    if !honors_drive_override(channel, dev_build) {
        return channel_default.to_string();
    }
    override_value
        // Strip leading whitespace, and any trailing run of whitespace-OR-`/`, in
        // ONE pass, so the result's last char is neither — which makes the
        // normalization idempotent. The two-step `.trim().trim_end_matches('/')`
        // was NOT idempotent: removing a trailing slash can re-expose trailing
        // whitespace (e.g. "x\u{b}/" → "x\u{b}"), which a second pass would then
        // trim (proptest `resolve_drive_base_url_is_idempotent`).
        .map(|value| value.trim_start().trim_end_matches(|c: char| c.is_whitespace() || c == '/').to_string())
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| channel_default.to_string())
}

// ─── Wire types ────────────────────────────────────────────────────────────

/// Result returned to the FE on a successful share creation.
///
/// `share_url` already includes the `#k=<key>` URL fragment so the
/// frontend can hand it directly to the user; the fragment is never
/// transmitted to the server because browsers don't send fragments
/// on navigation.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareLink {
    pub share_token: String,
    pub share_url: String,
    /// `None` (JSON `null`) when the link stays reachable until revoked.
    pub expires_at: Option<String>,
    /// Present only for a password-protected share, and only on the response
    /// that created it. The password is never persisted, so this is the one
    /// and only time the app can show it — the Shares page cannot recover it
    /// later, by design.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub password: Option<String>,
}

/// What the user chose about a share's visibility, after the untrusted IPC
/// strings have been validated at the boundary.
///
/// Modelled as an enum rather than a `(String, Option<String>)` pair so the
/// contradictory combinations — private with no password, public with one —
/// are unrepresentable everywhere downstream of [`ShareChoice::parse`].
#[derive(Debug, Clone)]
pub enum ShareChoice {
    /// Anyone holding the link can open it.
    Public,
    /// The link carries a password-wrapped key and is useless without the
    /// password.
    Private { password: String },
}

impl ShareChoice {
    /// Validate the `(visibility, password)` pair coming off the IPC
    /// boundary.
    ///
    /// A `None` password on the private branch means "generate one for me",
    /// which is what the modal sends when the user does not type their own.
    /// A caller-supplied password is checked here, in Rust — the frontend
    /// never decides whether a password is acceptable.
    ///
    /// # Errors
    ///
    /// [`AppError::Validation`] for an unknown visibility token or a
    /// password below hcfs-client's minimum length.
    pub fn parse(visibility: &str, password: Option<String>) -> Result<Self> {
        match visibility {
            "public" => Ok(Self::Public),
            "private" => {
                let password = match password {
                    Some(supplied) => {
                        validate_share_password(&supplied).map_err(|e| AppError::Validation(e.to_string()))?;
                        supplied
                    }
                    None => generate_share_password(),
                };
                Ok(Self::Private { password })
            }
            other => Err(AppError::Validation(format!("Unknown share visibility: {other}"))),
        }
    }

    /// The password to wrap the share key under, if any.
    pub(crate) fn password(&self) -> Option<&str> {
        match self {
            Self::Public => None,
            Self::Private { password } => Some(password),
        }
    }

    /// The password to surface to the user, cloned onto the response. Only
    /// a private share has one.
    pub(crate) fn into_password(self) -> Option<String> {
        match self {
            Self::Public => None,
            Self::Private { password } => Some(password),
        }
    }
}

/// Parse an untrusted `ttl` string from the IPC boundary into a
/// [`ShareTtl`].
///
/// Goes through serde so the accepted vocabulary is literally the one
/// hcfs-server validates against, rather than a hand-written match that
/// could drift from it.
///
/// # Errors
///
/// [`AppError::Validation`] for anything outside the preset set.
pub(crate) fn parse_ttl(ttl: &str) -> Result<ShareTtl> {
    serde_json::from_value(serde_json::Value::String(ttl.to_owned())).map_err(|_| AppError::Validation(format!("Unknown share expiry: {ttl}")))
}

/// One row of the owner's "My Shares" page. Mirrors
/// `hcfs_client::client::share::ShareSummary` but with three
/// FE-friendly tweaks:
///
/// 1. `DateTime<Utc>` fields formatted as RFC 3339 strings.
/// 2. `revoked_at` omitted because the server only returns
///    currently-active shares — a revoked row is reaped before it
///    could surface here.
/// 3. `share_url` re-derived from `(share_token, stored secret)` so the
///    "My Shares" page can offer a Copy button without a second IPC
///    round-trip per row. `None` when this device has no key and the
///    listing wrap did not open (wiped DB, wrap never uploaded).
///    `filename` is independent: the server returns plaintext names.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShareSummary {
    pub share_token: String,
    pub filename: String,
    pub plaintext_size: u64,
    pub ciphertext_size: u64,
    pub mime_type: String,
    pub created_at: String,
    /// `None` (JSON `null`) when the link stays reachable until revoked.
    pub expires_at: Option<String>,
    pub share_url: Option<String>,
    /// Whether this link is password-protected. Drives the lock badge and
    /// tells the UI that Copy hands out a link the recipient still needs a
    /// password for. `false` when this device has no key material for the
    /// row (a share minted elsewhere), which is also when `share_url` is
    /// `None` — the UI shows neither a lock nor a Copy button then.
    pub is_private: bool,
    /// `(folder_label, relative_path)` of the source file, if this
    /// device knows it. `None` for legacy shares created before the
    /// `share_origin` sidecar table existed, or for shares minted on
    /// a different device whose origin row was never replicated. Both
    /// surface the same way in the UI: no per-file badge, no Reshare
    /// button — but Copy and Revoke still work.
    pub folder_label: Option<String>,
    pub relative_path: Option<String>,
}

// ─── Path resolution ───────────────────────────────────────────────────────

/// Look up the on-disk sync root for `(account_id, folder_label)`.
/// Reuses the same DB row the sync engine reads from, so a UI that
/// can see a label can always share files in it.
async fn sync_root_for_label(pool: &SqlitePool, account_id: &str, label: &str) -> Result<PathBuf> {
    let owner = account_key(account_id);
    let row: Option<(String,)> = sqlx::query_as("SELECT path FROM sync_paths WHERE owner = ? AND label = ?")
        .bind(&owner)
        .bind(label)
        .fetch_optional(pool)
        .await?;
    let raw = row
        .map(|(p,)| p)
        .ok_or_else(|| AppError::Validation(format!("Unknown sync folder label: {label}")))?;
    Ok(PathBuf::from(raw))
}

/// Join `relative_path` onto the sync root and verify the resolved
/// path is still inside it. Rejects absolute paths, parent-directory
/// hops (`..`), and any prefix-rewriting tricks.
///
/// We canonicalize both ends so symlinks and case-folded macOS
/// duplicates can't smuggle a sibling-directory file into the share.
async fn resolve_inside_sync_root(sync_root: &Path, relative_path: &str) -> Result<PathBuf> {
    let rel = Path::new(relative_path);
    if rel.is_absolute() {
        return Err(AppError::Validation("relative_path must not be absolute".into()));
    }
    for component in rel.components() {
        match component {
            Component::Normal(_) => {}
            // Reject `..`, `.`, prefix (`C:`), and root components —
            // each could escape the sync root. We accept only plain
            // `Normal` segments.
            _ => return Err(AppError::Validation("relative_path contains an illegal component".into())),
        }
    }

    let canonical_root = tokio::fs::canonicalize(sync_root)
        .await
        .map_err(|e| AppError::Validation(format!("sync root unreachable: {e}")))?;
    let candidate = canonical_root.join(rel);
    let canonical_candidate = tokio::fs::canonicalize(&candidate)
        .await
        .map_err(|e| AppError::Validation(format!("file not found in sync folder: {e}")))?;
    if !canonical_candidate.starts_with(&canonical_root) {
        return Err(AppError::Validation("relative_path escapes the sync folder".into()));
    }
    // TOCTOU acknowledgement: the canonical path is resolved here but
    // re-opened later by `tokio::fs::File::open` in `hcfs_create_share`
    // and stat'd by the size check in between. An attacker with write
    // access to the sync folder could swap the inode between calls.
    // The threat model already assumes the user controls writes inside
    // their sync folder, so closing this window is not pursued — same
    // posture as the existing `sync::files::resolve_file_path`.
    Ok(canonical_candidate)
}

// ─── Capability gate ───────────────────────────────────────────────────────

/// Single-shot capability check. The `Validation` error variant is the
/// one the FE already knows how to surface in the share modal; the
/// message is stable enough for an FE substring test if we ever need
/// one. A typed `NotReadyKind::FeatureUnavailable` would be cleaner
/// but would bloat that enum for a single one-off gate — revisit if a
/// second feature acquires the same shape.
///
/// No caching here on purpose. The frontend caches `serverCapabilitiesAtom`
/// for UX (hides the menu item without an HTTP round-trip per right-click),
/// but this gate is the IPC's security check: if a server toggles
/// `shares: false` mid-session, the FE atom won't notice but the next
/// `hcfs_create_share` call will. Favoring authority over latency on
/// the security path.
async fn require_shares_supported(state: &AppState, account_id: &str) -> Result<()> {
    let caps = fetch_capabilities(state, account_id).await?;
    if !caps.shares {
        return Err(AppError::Validation("File sharing is not enabled on this server.".into()));
    }
    Ok(())
}

// ─── Source stability ──────────────────────────────────────────────────────

/// A source file's identity at one instant: length plus mtime.
///
/// Compared either side of a mint with [`hcfs_client::drive::content_changed`]
/// — the sync engine's own in-flight-write predicate — so there is one
/// definition of "this file moved under us" rather than a second one here.
type SourceStamp = (u64, Option<std::time::SystemTime>);

fn stamp(meta: &std::fs::Metadata) -> SourceStamp {
    (meta.len(), meta.modified().ok())
}

/// Re-stat `path` and report whether it differs from the stamp taken before
/// the mint.
///
/// An unreadable re-stat reports `false`. It is not evidence of a change — the
/// file may have been legitimately moved or removed after being read, and a
/// share of bytes we already hold is still valid — so it must not fail a share
/// the user asked for.
async fn source_moved(path: &Path, before: SourceStamp) -> bool {
    let Ok(after) = tokio::fs::metadata(path).await.map(|m| stamp(&m)) else {
        return false;
    };
    hcfs_client::drive::content_changed(before.0, before.1, after.0, after.1)
}

/// Refuse a share whose source changed while it was being minted, destroying
/// the token before it can reach the user.
///
/// **What this catches, precisely.** hcfs-client already refuses a source
/// whose byte count disagrees with the declared size, but it can only see the
/// window it is reading in. This widens that to the whole mint — encrypt,
/// upload and finalize, seconds rather than milliseconds — and additionally
/// catches an in-place rewrite that kept the same length, which no size check
/// can see.
///
/// **What it does not catch**, and must not be mistaken for catching: a file
/// that is a stalled prefix for the entire mint. A download that has written
/// 4 MiB and paused looks identical at both stats, which is exactly what
/// happened on 2026-08-31. Nothing on the filesystem distinguishes that from a
/// finished smaller file; the size shown in the chooser is what covers it.
///
/// Revoking is best-effort. If it fails the link is live but was never
/// returned to anyone, and the user still gets an error instead of a URL to a
/// version that no longer exists — so a failed revoke is logged, not
/// propagated over the more useful error.
async fn refuse_if_source_moved(
    client: &hcfs_client::client::HcfsClient,
    keystore: &SqliteShareKeystore,
    path: &Path,
    before: SourceStamp,
    share_token: &str,
) -> Result<()> {
    if !source_moved(path, before).await {
        return Ok(());
    }

    warn!(
        path = %path.display(),
        before_len = before.0,
        "source changed during the mint; revoking the share it produced",
    );
    if let Err(e) = client.revoke_share(share_token, keystore).await {
        warn!(error = %e, "revoke of a stale-source share failed; the link is live but was never returned");
    }
    Err(AppError::Validation(
        "The file changed while it was being shared, so the link was cancelled. \
         If it is still downloading, wait for it to finish, then share again."
            .into(),
    ))
}

// ─── Commands ──────────────────────────────────────────────────────────────

/// Inner share-creation pipeline for a file inside a synced folder.
///
/// Caller responsibilities (everything outside the pipeline):
/// - extract `account_id`,
/// - run [`require_shares_supported`],
/// - hand us the `(folder_label, relative_path)` of the source file.
///
/// We do everything else: resolve the plaintext path, run the storage
/// gate on the file's real size, run the streaming share via hcfs-client,
/// persist the origin sidecar, and return the wire `ShareLink`.
///
/// `progress`, when `Some`, is hcfs-client's per-phase
/// encrypting→uploading→finalizing callback, so the share modal can render
/// a live bar.
async fn create_share_inner(
    state: &AppState,
    account_id: &str,
    folder_label: &str,
    relative_path: &str,
    ttl: ShareTtl,
    choice: ShareChoice,
    progress: Option<ShareProgressFn>,
) -> Result<ShareLink> {
    let pool = state.pool()?;

    // Resolve the local plaintext path. Synced-folder files are
    // stored unencrypted on disk (the sync engine encrypts on the
    // way out), so no folder-key dance is required here — we just
    // need a `tokio::fs::File`.
    let sync_root = sync_root_for_label(pool, account_id, folder_label).await?;
    let local_path = resolve_inside_sync_root(&sync_root, relative_path).await?;

    let metadata = tokio::fs::metadata(&local_path).await?;
    if !metadata.is_file() {
        return Err(AppError::Validation("Cannot share a directory".into()));
    }
    let plaintext_size = metadata.len();
    // A share link is not free storage: the file is re-encrypted under a
    // per-share key and uploaded again, and hcfs-server bills that copy
    // through the same quota gate as `/upload`. So the pre-flight carries
    // the real size — an earlier version passed `0` on the theory that a
    // share only served bytes already paid for, which the server never
    // agreed with. Sits here rather than in the callers because this is
    // where the size becomes known.
    require_eligible(state, account_id, InsufficientCreditsAction::Sharing, plaintext_size).await?;
    // Kept for the post-mint comparison — see `refuse_if_source_moved`.
    let before = stamp(&metadata);

    let filename = local_path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| AppError::Validation("File has no usable name".into()))?
        .to_owned();
    // Extension-based MIME inference only — `mime_guess` does not read
    // the file's magic bytes. A `.txt` containing arbitrary content
    // will surface as `text/plain`. The recipient's browser is the
    // second line of validation (it sniffs and re-validates against
    // its own rules), so we accept the cheap guess here.
    let mime_type = mime_guess::from_path(&local_path).first_or_octet_stream().essence_str().to_owned();

    info!(
        label = %folder_label,
        relative_path = %relative_path,
        plaintext_size,
        mime_type = %mime_type,
        "Creating share"
    );

    // Build the client, open the file, run the share. The keystore
    // persists the per-share key automatically inside hcfs-client
    // via `ShareKeystore::put`, so on success the row is in our DB
    // before we even return.
    let client = build_account_client(pool, account_id).await?;
    let mut reader = tokio::fs::File::open(&local_path).await?;
    let keystore = super::keystore::keystore_for(state, account_id).await?;
    let drive_base = drive_base_url();
    let result = client
        .create_share(
            &mut reader,
            plaintext_size,
            &ShareOptions {
                filename: &filename,
                mime_type: &mime_type,
                ttl,
                password: choice.password(),
                console_base_url: &drive_base,
            },
            &keystore,
            progress,
        )
        .await
        .map_err(|e| {
            warn!(error = %e, "create_share failed");
            AppError::Hcfs(format!("create_share: {e}"))
        })?;

    // Before the sidecar, before the URL is returned: if the source moved
    // under the mint, this destroys the token rather than handing out a link
    // to bytes that no longer exist.
    refuse_if_source_moved(&client, &keystore, &local_path, before, &result.share_token).await?;

    // Record the (folder_label, relative_path) the share was minted
    // from in the local sidecar so the per-file badge and Reshare
    // button can find it later. A failure here does NOT fail the
    // user-facing share — the link is already live; missing the
    // sidecar row only means the file won't render its "Shared" badge
    // until a future create_share for the same path repopulates the
    // row. We log at warn so a stuck sidecar shows up in support logs.
    let owner = account_key(account_id);
    if let Err(e) = origin::record(pool, &result.share_token, &owner, folder_label, relative_path).await {
        warn!(
            share_token = %result.share_token,
            error = %e,
            "Failed to record share_origin (share itself succeeded)"
        );
    }
    crate::finder_bridge::badges::push_from_state(state, folder_label, relative_path, BadgeState::Shared);

    super::file_link_key::keep_after_mint(
        &client,
        &keystore,
        &super::file_link_key::FileLinkKeys::for_keystore(&keystore),
        &result.share_token,
    )
    .await;
    if let Ok(Some(secret)) = keystore.get(&result.share_token) {
        super::owner_wrap::push_for_account(state, account_id, &[(result.share_token.clone(), secret)]).await;
    }

    Ok(ShareLink {
        share_token: result.share_token,
        share_url: result.share_url,
        expires_at: result.expires_at.map(|e| e.to_rfc3339()),
        password: choice.into_password(),
    })
}

/// Adapt a webview [`Channel`] into hcfs-client's [`ShareProgressFn`].
///
/// hcfs-client invokes the returned closure on every phase edge and
/// byte-ramp tick; we forward each [`ShareProgress`] straight to the
/// channel, which serializes it to the FE's committed camelCase shape
/// (`{bytesDone, bytesTotal, phase}`) with no adapter struct.
///
/// A `send` failure means the webview side of the channel is gone (the
/// share modal was closed, the window dropped) — that is expected and
/// non-fatal: the share itself is the user-facing outcome, so we log at
/// debug and keep going rather than aborting the upload. The closure is
/// deliberately `send`-only and panic-free because hcfs-client may call
/// it from the chunked path's blocking encryption thread, where a panic
/// would surface as a misleading `ShareError::Crypto`.
pub(crate) fn share_progress_forwarder(channel: Channel<ShareProgress>) -> ShareProgressFn {
    Arc::new(move |update: ShareProgress| {
        if let Err(e) = channel.send(update) {
            debug!(error = %e, "share progress channel send failed (receiver gone)");
        }
    })
}

/// Mint a share link for a file already inside a synced folder.
///
/// Resolves the on-disk plaintext path from `(folder_label, relative_path)`,
/// streams it through `hcfs_client::HcfsClient::create_share` (single-shot
/// for ≤ 8 MiB, chunked above), persists the per-share secret in our
/// `share_keystore`, and returns a `ShareLink` whose `share_url` already
/// contains the key fragment — `#k=` for a public share, `#p=` for a
/// password-protected one.
///
/// `ttl` is one of `24h` / `7d` / `30d` / `never`; `visibility` is `public`
/// or `private`. On the private branch, `password` may be omitted to have one
/// generated — the generated value comes back on the response, and that is
/// the only time it is ever available, since it is never persisted.
///
/// `on_progress` is a webview channel the FE opens with `new Channel()`;
/// progress updates flow through it while the share runs so the modal
/// can show a determinate bar.
///
/// `chat_preview` is the dialog's "Show a preview in chats" switch: once the
/// link is minted, a picture of the file is uploaded for chat apps in the
/// background (`shares::preview`). Never for a password share, whatever the
/// switch says.
///
/// `link_settings` is the dialog's Insights, Comments and Reactions switches,
/// sent to the server once the link exists, in the background
/// (`shares::insights`); `None` (an older front end) sends nothing.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // the dialog's choices plus the app handle the background preview needs
pub async fn hcfs_create_share(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    folder_label: String,
    relative_path: String,
    ttl: String,
    visibility: String,
    password: Option<String>,
    chat_preview: Option<bool>,
    link_settings: Option<super::insights::LinkSettings>,
    on_progress: Channel<ShareProgress>,
) -> Result<ShareLink> {
    let account_id = state.current_account_id()?;

    // Validate the untrusted arguments before any network or disk work, so a
    // bad preset or a too-short password costs nothing.
    let ttl = parse_ttl(&ttl)?;
    let choice = ShareChoice::parse(&visibility, password)?;
    let send_preview = super::preview::allowed(&choice, chat_preview.unwrap_or(false));

    // Capability gate. A single anonymous HTTP request; we accept the
    // round-trip so that an old server hides the feature instead of failing
    // create_share with a 404 several KB into a multipart upload. The
    // storage gate runs inside `create_share_inner`, once the file's size
    // is known — see the note there.
    require_shares_supported(&state, &account_id).await?;

    let progress = share_progress_forwarder(on_progress);
    let link = create_share_inner(&state, &account_id, &folder_label, &relative_path, ttl, choice, Some(progress)).await?;
    if let Some(settings) = link_settings {
        super::insights::spawn_apply(&app, &account_id, &link.share_token, settings);
    }
    if send_preview {
        spawn_preview_for_synced(&app, &state, &account_id, &folder_label, &relative_path, &link.share_token).await;
    }
    Ok(link)
}

/// Start the chat preview of a synced file that was just shared. Resolved
/// the same way the share resolved it; a file that can no longer be found
/// simply gets no preview, the link being already made.
async fn spawn_preview_for_synced(
    app: &tauri::AppHandle,
    state: &AppState,
    account_id: &str,
    folder_label: &str,
    relative_path: &str,
    share_token: &str,
) {
    let resolved = async {
        let sync_root = sync_root_for_label(state.pool()?, account_id, folder_label).await?;
        resolve_inside_sync_root(&sync_root, relative_path).await
    }
    .await;
    let Ok(path) = resolved else {
        debug!("share preview skipped: the shared file could not be found again");
        return;
    };
    let Some(file_name) = path.file_name().and_then(|n| n.to_str()).map(str::to_owned) else {
        return;
    };
    super::preview::spawn_upload(app.clone(), account_id.to_owned(), share_token.to_owned(), path, file_name, false);
}

/// Turn an existing share's chat preview on or off (the share dialog's
/// switch, after the link was made). Off is `DELETE /v1/shares/{token}/preview`.
/// On makes the preview again from the file this device shared it from
/// (`share_origin`), and is refused for a password share and for a file that
/// is not on this computer.
///
/// # Errors
///
/// [`AppError::Validation`] with the sentence to show when it cannot be
/// turned on; the server's refusal when it cannot be turned off.
#[tauri::command]
pub async fn hcfs_set_share_preview(app: tauri::AppHandle, state: tauri::State<'_, AppState>, share_token: String, enabled: bool) -> Result<()> {
    let account_id = state.current_account_id()?;
    if !enabled {
        return super::preview::remove(&state, &account_id, &share_token).await;
    }
    let pool = state.pool()?;
    preview_key_allows(&state, &account_id, &share_token).await?;
    let owner = account_key(&account_id);
    let origin_row = origin::fetch_for_tokens(pool, &owner, &[share_token.as_str()])
        .await?
        .remove(share_token.as_str())
        .ok_or_else(|| AppError::Validation(PREVIEW_NEEDS_LOCAL_FILE.into()))?;
    let sync_root = sync_root_for_label(pool, &account_id, &origin_row.folder_label)
        .await
        .map_err(|_| AppError::Validation(PREVIEW_NEEDS_LOCAL_FILE.into()))?;
    let path = resolve_inside_sync_root(&sync_root, &origin_row.relative_path)
        .await
        .map_err(|_| AppError::Validation(PREVIEW_NEEDS_LOCAL_FILE.into()))?;
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .map(str::to_owned)
        .ok_or_else(|| AppError::Validation(PREVIEW_NEEDS_LOCAL_FILE.into()))?;
    super::preview::spawn_upload(app, account_id, share_token, path, file_name, false);
    Ok(())
}

const PREVIEW_NEEDS_LOCAL_FILE: &str = "A preview can only be made when the file is on this computer.";
const PREVIEW_PASSWORD_LINK: &str = "Links with a password can't show a preview in chats.";
const PREVIEW_KEY_NOT_HERE: &str = "This link's key can't be read on this computer, so a preview can't be made here.";
const PREVIEW_NEEDS_UNLOCK: &str = "Unlock your Drive in Hippius to make a preview on this computer.";

/// Whether `share_token`'s stored secret lets its preview be turned on, read
/// with this account's key: a locked Drive refuses with the unlock sentence
/// ([`preview_lock_refusal`]), not as if the link had a password.
async fn preview_key_allows(state: &AppState, account_id: &str, share_token: &str) -> Result<()> {
    let keystore = super::keystore::keystore_for(state, account_id).await.map_err(preview_lock_refusal)?;
    preview_allowed_for(keystore.get(share_token))
}

/// A preview refused because the Drive is locked here says to unlock, as a
/// sentence the dialog shows as is; the generic `NotReady` copy would say to
/// sign in again, which does not help. Any other failure is passed on.
fn preview_lock_refusal(e: AppError) -> AppError {
    if matches!(e, AppError::NotReady(crate::error::NotReadyKind::MasterMnemonicUnrecoverable)) {
        AppError::Validation(PREVIEW_NEEDS_UNLOCK.into())
    } else {
        e
    }
}

/// Whether the stored secret lets `hcfs_set_share_preview` turn a preview
/// on: only a password link is refused as one; a secret that is missing or
/// does not open here says so instead.
fn preview_allowed_for(read: std::result::Result<Option<ShareSecret>, hcfs_client::client::share::ShareError>) -> Result<()> {
    match read {
        Ok(Some(secret)) if super::preview::secret_takes_preview(&secret) => Ok(()),
        Ok(Some(_)) => Err(AppError::Validation(PREVIEW_PASSWORD_LINK.into())),
        Ok(None) | Err(_) => Err(AppError::Validation(PREVIEW_KEY_NOT_HERE.into())),
    }
}

/// Where the share dialog's "Show a preview in chats" switch starts for a
/// file: shown for a picture or video a preview can be made of, on for a
/// screenshot or recording (by the drive it is in or its capture name) when
/// Settings says so, off for everything else. Folders get none.
#[tauri::command]
pub async fn hcfs_share_preview_default(
    state: tauri::State<'_, AppState>,
    folder_label: Option<String>,
    file_name: String,
    is_folder: bool,
) -> Result<super::preview::PreviewDefault> {
    let pool = state.pool()?;
    let in_captures_drive = match (folder_label, state.current_account_id()) {
        (Some(label), Ok(account_id)) => crate::capture::destination::own_capture_labels(pool, &account_id)
            .await
            .is_ok_and(|labels| labels.contains(&label)),
        _ => false,
    };
    let is_capture = in_captures_drive || super::preview::is_capture_name(&file_name);
    let captures_default = crate::capture::bar::load_options(pool).await.map_or(true, |o| o.chat_preview);
    Ok(super::preview::default_for(&file_name, is_folder, is_capture, captures_default))
}

/// Mint a share for a synced file with the same capability guard as
/// [`hcfs_create_share`]. Entry point for the macOS Finder bridge
/// dispatcher. `progress` streams the encrypt/upload bar to the confirm modal
/// (`Some`) — the Finder confirm flow opens a webview `Channel`.
///
/// macOS-only: the Finder dispatcher is its sole caller, so leaving it un-gated
/// would be dead code on the Linux CI job.
#[cfg(any(unix, windows))]
pub(crate) async fn share_synced_file(
    state: &AppState,
    account_id: &str,
    folder_label: &str,
    relative_path: &str,
    ttl: ShareTtl,
    choice: ShareChoice,
    progress: Option<ShareProgressFn>,
) -> Result<ShareLink> {
    require_shares_supported(state, account_id).await?;
    create_share_inner(state, account_id, folder_label, relative_path, ttl, choice, progress).await
}

/// Mint a public share for a file that is NOT inside a synced folder by reading
/// its bytes directly ("upload & share"). The byte stream is uploaded to the
/// same encrypted-share storage as a synced file; only the reshare-origin
/// sidecar is skipped (there is no `(folder_label, relative_path)` to reshare
/// from). Entry point for the macOS Finder dispatcher, and the last Finder
/// path that uploads bytes now that a folder mints a browsable link instead
/// of a zip.
#[cfg(any(unix, windows))]
pub(crate) async fn share_external_file(
    state: &AppState,
    account_id: &str,
    abs_path: &Path,
    ttl: ShareTtl,
    choice: ShareChoice,
    progress: Option<ShareProgressFn>,
) -> Result<ShareLink> {
    share_external_file_reporting_link(state, account_id, abs_path, ttl, choice, progress, None).await
}

/// [`share_external_file`], also handing the link to `on_link` the moment it
/// exists: right after the server opens a chunked share, before its chunks
/// go up (hcfs-client's `create_share_reporting_link`). A capture's link is
/// copied from there while its file is still uploading.
///
/// Until the upload completes the link does not open, and if it then fails
/// hcfs-client revokes the share and forgets its secret: the call returns
/// the error and the link reported through `on_link` never works.
#[cfg(any(unix, windows))]
pub(crate) async fn share_external_file_reporting_link(
    state: &AppState,
    account_id: &str,
    abs_path: &Path,
    ttl: ShareTtl,
    choice: ShareChoice,
    progress: Option<ShareProgressFn>,
    on_link: Option<hcfs_client::client::share::ShareLinkFn>,
) -> Result<ShareLink> {
    require_shares_supported(state, account_id).await?;

    let pool = state.pool()?;
    let metadata = tokio::fs::metadata(abs_path).await?;
    if !metadata.is_file() {
        return Err(AppError::Validation("Cannot share a directory".into()));
    }
    let plaintext_size = metadata.len();
    // The upload the server bills is this file's size — see `create_share_inner`.
    require_eligible(state, account_id, InsufficientCreditsAction::Sharing, plaintext_size).await?;
    // Kept for the post-mint comparison — see `refuse_if_source_moved`. This
    // is the path a Finder right-click takes, so it is the one that shared a
    // still-downloading zip on 2026-08-31.
    let before = stamp(&metadata);

    let filename = abs_path
        .file_name()
        .and_then(|s| s.to_str())
        .ok_or_else(|| AppError::Validation("File has no usable name".into()))?;
    let mime_type = mime_guess::from_path(abs_path).first_or_octet_stream().essence_str().to_owned();

    info!(filename, plaintext_size, mime_type = %mime_type, "Creating share from local file");

    let client = build_account_client(pool, account_id).await?;
    let mut reader = tokio::fs::File::open(abs_path).await?;
    let keystore = super::keystore::keystore_for(state, account_id).await?;
    let drive_base = drive_base_url();
    let result = client
        .create_share_reporting_link(
            &mut reader,
            plaintext_size,
            &ShareOptions {
                filename,
                mime_type: &mime_type,
                ttl,
                password: choice.password(),
                console_base_url: &drive_base,
            },
            &keystore,
            progress,
            on_link,
        )
        .await
        .map_err(|e| {
            warn!(error = %e, "create_share failed");
            AppError::Hcfs(format!("create_share: {e}"))
        })?;

    refuse_if_source_moved(&client, &keystore, abs_path, before, &result.share_token).await?;

    super::file_link_key::keep_after_mint(
        &client,
        &keystore,
        &super::file_link_key::FileLinkKeys::for_keystore(&keystore),
        &result.share_token,
    )
    .await;
    if let Ok(Some(secret)) = keystore.get(&result.share_token) {
        super::owner_wrap::push_for_account(state, account_id, &[(result.share_token.clone(), secret)]).await;
    }

    Ok(ShareLink {
        share_token: result.share_token,
        share_url: result.share_url,
        expires_at: result.expires_at.map(|e| e.to_rfc3339()),
        password: choice.into_password(),
    })
}

// ─── Remote (server-only) file shares ──────────────────────────────────────

/// Mint a share link for a file that exists ONLY on the server — a row inside
/// a browsable remote drive with no local copy on this machine.
///
/// Console parity, built from existing parts: the file is downloaded and
/// decrypted to a private temp path (`sync::remote::download_cloud_file_to`,
/// the same folder-key chain the remote preview uses), streamed through the
/// SAME `create_share` pipeline as a local file — re-encrypted under a fresh
/// per-share key, uploaded to share storage — and the temp copy is removed on
/// every exit. The share therefore costs a download + upload, which is why
/// the FE offers it only on remote rows: a locally synced file shares
/// straight from disk via [`create_share_inner`].
///
/// `relative_path` is the file's drive-relative path (for the share-origin
/// sidecar, so the "Shared" badge finds it), `file_id` the hex path_hash the
/// remote listing carries — the same id `download_remote_file` takes.
#[allow(clippy::too_many_arguments)] // mirrors hcfs_create_share's surface + the file_id the remote listing adds
pub(crate) async fn create_remote_share_inner(
    state: &AppState,
    account_id: &str,
    folder_label: &str,
    relative_path: &str,
    file_id: &str,
    ttl: ShareTtl,
    choice: ShareChoice,
    progress: Option<ShareProgressFn>,
    preview: Option<PreviewAfterMint>,
) -> Result<ShareLink> {
    require_shares_supported(state, account_id).await?;
    // The exact gate runs in `mint_remote_share_at` once the copy is on disk
    // and its size is known. This zero-byte probe runs BEFORE the download so
    // an account the server already refuses outright (past its allowance
    // with nothing to pay the overflow) is told so without first pulling the
    // whole file down only to delete it. It cannot pass anything the sized
    // gate would refuse; it only spares the download when the answer is
    // already no.
    require_eligible(state, account_id, InsufficientCreditsAction::Sharing, 0).await?;

    let filename = relative_path
        .trim_matches('/')
        .rsplit('/')
        .next()
        .filter(|name| !name.is_empty())
        .ok_or_else(|| AppError::Validation("File has no usable name".into()))?
        .to_owned();

    // Per-ATTEMPT-unique staging path (pid + counter — two concurrent shares
    // of the same file must not interleave one temp), placed under the
    // preview cache rather than the OS temp dir so a crash-orphaned
    // plaintext copy is eventually reclaimed by the cache's eviction sweep.
    let cache_root = crate::sync::remote::preview_cache_root_dir()?;
    tokio::fs::create_dir_all(&cache_root).await?;
    let tmp = crate::sync::remote::unique_transient_path(&cache_root, &format!("remote-share-{file_id}"));

    let minted = mint_remote_share_at(
        state,
        account_id,
        folder_label,
        relative_path,
        file_id,
        &filename,
        &tmp,
        ttl,
        choice,
        progress,
    )
    .await;
    // The temp copy is plaintext: remove it on success AND on every error.
    // A chat preview made from it takes it over and removes it once read.
    match (&minted, preview) {
        (Ok(link), Some(PreviewAfterMint { app })) => {
            super::preview::spawn_upload(app, account_id.to_owned(), link.share_token.clone(), tmp, filename, true);
        }
        _ => {
            let _ = tokio::fs::remove_file(&tmp).await;
        }
    }
    minted
}

/// Asks a share for a chat preview once it is minted (see
/// `shares::preview`). Carries the app handle the background upload runs on.
pub(crate) struct PreviewAfterMint {
    pub app: tauri::AppHandle,
}

/// Body of [`create_remote_share_inner`] between temp-path creation and
/// cleanup, split out so the caller can guarantee the plaintext temp file is
/// removed on every exit without a maze of early-return cleanup calls.
#[allow(clippy::too_many_arguments)]
async fn mint_remote_share_at(
    state: &AppState,
    account_id: &str,
    folder_label: &str,
    relative_path: &str,
    file_id: &str,
    filename: &str,
    tmp: &Path,
    ttl: ShareTtl,
    choice: ShareChoice,
    progress: Option<ShareProgressFn>,
) -> Result<ShareLink> {
    let pool = state.pool()?;

    crate::sync::remote::download_cloud_file_to(state, account_id, folder_label, file_id, tmp).await?;

    let metadata = tokio::fs::metadata(tmp).await?;
    let plaintext_size = metadata.len();
    // The size is only known once the copy is on disk, so the storage gate
    // runs after the download rather than before it; the caller removes
    // `tmp` on this error like on every other. See `create_share_inner`.
    require_eligible(state, account_id, InsufficientCreditsAction::Sharing, plaintext_size).await?;
    // No `refuse_if_source_moved` here, deliberately: `tmp` is a per-attempt
    // path this function just wrote and nothing else can reach, so a
    // before/after comparison could only ever agree. The guard belongs on the
    // two paths that read a file the user (or a download) still owns.
    // MIME from the REAL filename, not the `.part` temp name.
    let mime_type = mime_guess::from_path(filename).first_or_octet_stream().essence_str().to_owned();

    info!(
        label = %folder_label,
        relative_path = %relative_path,
        plaintext_size,
        mime_type = %mime_type,
        "Creating share from remote file (download → re-encrypt → upload)"
    );

    let client = build_account_client(pool, account_id).await?;
    let mut reader = tokio::fs::File::open(tmp).await?;
    let keystore = super::keystore::keystore_for(state, account_id).await?;
    let drive_base = drive_base_url();
    let result = client
        .create_share(
            &mut reader,
            plaintext_size,
            &ShareOptions {
                filename,
                mime_type: &mime_type,
                ttl,
                password: choice.password(),
                console_base_url: &drive_base,
            },
            &keystore,
            progress,
        )
        .await
        .map_err(|e| {
            warn!(error = %e, "create_share (remote source) failed");
            AppError::Hcfs(format!("create_share: {e}"))
        })?;

    // Same best-effort share-origin sidecar as the local path — the remote
    // row has a real (label, relative_path), so the "Shared" badge works.
    let owner = account_key(account_id);
    if let Err(e) = origin::record(pool, &result.share_token, &owner, folder_label, relative_path).await {
        warn!(
            share_token = %result.share_token,
            error = %e,
            "Failed to record share_origin (share itself succeeded)"
        );
    }
    crate::finder_bridge::badges::push_from_state(state, folder_label, relative_path, BadgeState::Shared);

    super::file_link_key::keep_after_mint(
        &client,
        &keystore,
        &super::file_link_key::FileLinkKeys::for_keystore(&keystore),
        &result.share_token,
    )
    .await;
    if let Ok(Some(secret)) = keystore.get(&result.share_token) {
        super::owner_wrap::push_for_account(state, account_id, &[(result.share_token.clone(), secret)]).await;
    }

    Ok(ShareLink {
        share_token: result.share_token,
        share_url: result.share_url,
        expires_at: result.expires_at.map(|e| e.to_rfc3339()),
        password: choice.into_password(),
    })
}

/// Mint a share link for a file in a REMOTE (server-only) drive. Same
/// argument surface as [`hcfs_create_share`] plus the `file_id` the remote
/// listing carries; the download → re-encrypt → upload behavior is
/// documented on [`create_remote_share_inner`].
#[tauri::command]
#[allow(clippy::too_many_arguments)] // one arg over hcfs_create_share: the file_id the remote listing carries
pub async fn hcfs_create_remote_share(
    app: tauri::AppHandle,
    state: tauri::State<'_, AppState>,
    folder_label: String,
    relative_path: String,
    file_id: String,
    ttl: String,
    visibility: String,
    password: Option<String>,
    chat_preview: Option<bool>,
    link_settings: Option<super::insights::LinkSettings>,
    on_progress: Channel<ShareProgress>,
) -> Result<ShareLink> {
    let account_id = state.current_account_id()?;
    let ttl = parse_ttl(&ttl)?;
    let choice = ShareChoice::parse(&visibility, password)?;
    let preview = super::preview::allowed(&choice, chat_preview.unwrap_or(false)).then_some(PreviewAfterMint { app: app.clone() });
    let progress = share_progress_forwarder(on_progress);
    let link = create_remote_share_inner(
        &state,
        &account_id,
        &folder_label,
        &relative_path,
        &file_id,
        ttl,
        choice,
        Some(progress),
        preview,
    )
    .await?;
    if let Some(settings) = link_settings {
        super::insights::spawn_apply(&app, &account_id, &link.share_token, settings);
    }
    Ok(link)
}

// ─── Folder shares (browsable live links) ──────────────────────────────────

/// Capability gate for the folder-share mint. Same posture as
/// [`require_shares_supported`]: the FE atom hides the menu item for UX, but
/// this check is the IPC's authority — an old server (or a mid-session
/// toggle) must be refused here, with a message the modal can show verbatim.
async fn require_folder_shares_supported(state: &AppState, account_id: &str) -> Result<()> {
    let caps = fetch_capabilities(state, account_id).await?;
    if !caps.folder_shares {
        return Err(AppError::Validation("Folder sharing is not enabled on this server.".into()));
    }
    Ok(())
}

/// Normalize and validate an untrusted drive-relative folder path into the
/// `path_prefix` the server scopes the share to.
///
/// Surrounding `/` runs are trimmed — the FE and the Finder resolver both
/// produce clean paths, but a stray separator must not change WHICH folder is
/// shared — and the result may be empty: that is the whole-drive share. The
/// component check mirrors [`resolve_inside_sync_root`]'s rules without
/// touching the disk, because the mint is metadata-only: the folder does not
/// need to exist locally (a cloud-only folder is shareable), but a `..` or a
/// prefix/root component must still never reach the wire.
fn folder_share_path_prefix(relative_path: &str) -> Result<&str> {
    let prefix = relative_path.trim_matches('/');
    for component in Path::new(prefix).components() {
        match component {
            Component::Normal(_) => {}
            _ => return Err(AppError::Validation("relative_path contains an illegal component".into())),
        }
    }
    Ok(prefix)
}

/// The plaintext name the recipient page titles itself with: the shared
/// folder's last path segment, or the drive label for a whole-drive share —
/// the same choice the console's mint makes for its rows.
fn folder_share_display_name<'a>(folder_label: &'a str, path_prefix: &'a str) -> &'a str {
    path_prefix
        .rsplit('/')
        .next()
        .filter(|segment| !segment.is_empty())
        .unwrap_or(folder_label)
}

/// Map hcfs-client's folder-share failures onto the app error taxonomy. The
/// one case a user can act on — the server does not know this drive — stays a
/// `Validation` message the share modal shows verbatim; everything else is a
/// transport-shaped `Hcfs` error.
fn map_folder_share_error(e: hcfs_client::client::folder_share::FolderShareError) -> AppError {
    match e {
        hcfs_client::client::folder_share::FolderShareError::FolderNotRegistered => {
            AppError::Validation("This drive isn't registered on the server yet. Let it finish a sync, then share again.".into())
        }
        other => AppError::Hcfs(format!("create_folder_share: {other}")),
    }
}

/// Inner folder-share mint shared by the in-app IPC and the Finder
/// right-click. EVERY gate lives here rather than in the commands — the same
/// lesson the zip pipeline learned: the Finder path calls this directly, and
/// a guard sitting one level up would silently not cover it.
///
/// The mint is one metadata POST, so two zip-era guards are deliberately
/// absent: no settlement check (the recipient browses the SERVER's state, not
/// this disk, so a half-downloaded local copy cannot corrupt the share) and
/// no billing eligibility gate (nothing is uploaded — the shared bytes were
/// already paid for when they were stored).
///
/// `pub` (not `pub(crate)`) so the mock-server integration suite can drive it
/// without a `tauri::State` — the same seam `list_remote_folder_files_inner`
/// and the shared-drives helpers expose.
pub async fn create_folder_share_inner(
    state: &AppState,
    account_id: &str,
    folder_label: &str,
    relative_path: &str,
    ttl: ShareTtl,
    choice: ShareChoice,
) -> Result<ShareLink> {
    let pool = state.pool()?;
    // Rooted at a folder grant's folder when the label is one; the grant's
    // path is part of the share's server-side identity.
    let rooted = crate::sync::identity::rooted_path(folder_label, relative_path);
    let path_prefix = folder_share_path_prefix(&rooted)?;

    require_folder_shares_supported(state, account_id).await?;

    // Resolve the drive's wire identity ONCE and thread it down (resolver
    // call discipline). The LENIENT variant (the remote-browse IPCs' form):
    // since remote drives became browsable, `folder_label` may legitimately
    // name a server-only drive with no local row — the mint is metadata-only
    // and the derived key chain below works from the master mnemonic, so a
    // local sync path was never actually required. A member row still
    // resolves to member identity and is refused just below.
    let identity = crate::sync::identity::resolve_drive_identity_or_own(pool, account_id, folder_label).await?;

    // A folder in somebody else's drive (hcfs #458): an Editor or Manager
    // may share it by link, naming the owner on the POST. Gated on the
    // server knowing `owner_ss58` there (`member_folder_shares`) AND on this
    // account's write access, both checked before any key is touched. The
    // key is the drive's DERIVED file key through the same funnel below, which
    // for a member drive reads the owner's seal or this account's grant: never
    // a key derived from this account's own master.
    if identity.is_member {
        let link = create_member_folder_share(state, account_id, folder_label, path_prefix, ttl, choice, &identity).await?;
        super::folder_insights::apply_new_link_default(state, account_id, &link.share_token).await;
        return Ok(link);
    }

    info!(label = %folder_label, path_prefix = %path_prefix, "Creating folder share");

    // The DERIVED drive file key, from the same chain the sync engine and the
    // remote preview use (`encryption_key_for_label`) — the link fragment
    // carries this key, never folder-mnemonic entropy. Wiped on drop.
    let mnemonic = crate::sync::remote::session_mnemonic(state)?;
    let file_key = crate::sync::remote::encryption_key_for_label(state, account_id, folder_label, &mnemonic, &identity).await?;

    // Drive-scoped client: `create_folder_share` sends the folder_hash from
    // the client CONFIG, so `build_account_client`'s label-less client would
    // be refused (`MissingFolderHash`) before any request went out.
    let client = crate::sync::remote::build_client(pool, account_id, &identity).await?;
    let keystore = super::keystore::keystore_for(state, account_id).await?;
    let drive_base = drive_base_url();
    let result = client
        .create_folder_share(
            &file_key,
            &hcfs_client::client::folder_share::FolderShareOptions {
                path_prefix,
                display_name: folder_share_display_name(folder_label, path_prefix),
                ttl,
                password: choice.password(),
                console_base_url: &drive_base,
            },
            &keystore,
        )
        .await
        .map_err(|e| {
            warn!(error = %e, "create_folder_share failed");
            map_folder_share_error(e)
        })?;

    let owner = account_key(account_id);
    if let Err(e) = origin::record_folder(pool, &result.share_token, &owner, folder_label, path_prefix).await {
        warn!(
            share_token = %result.share_token,
            error = %e,
            "Failed to record folder_share_origin (share itself succeeded)"
        );
    }
    crate::finder_bridge::badges::push_from_state(state, folder_label, path_prefix, BadgeState::Shared);

    if let Ok(Some(secret)) = keystore.get(&result.share_token) {
        super::owner_wrap::push_folder_for_account(state, account_id, &[(result.share_token.clone(), secret)]).await;
    }
    super::folder_insights::apply_new_link_default(state, account_id, &result.share_token).await;

    Ok(ShareLink {
        share_token: result.share_token,
        share_url: result.share_url,
        expires_at: result.expires_at.map(|e| e.to_rfc3339()),
        password: choice.into_password(),
    })
}

/// Why a folder in somebody else's drive cannot be shared by link, or `None`
/// when it can.
///
/// Pure so the rule is testable without a server: the server needs to know
/// `owner_ss58` on the mint (`member_folder_shares`), and admits only an
/// Editor or a Manager of a drive that is not frozen (it answers a Viewer
/// with the same 404 as a stranger, so saying why here is the only place it
/// gets said).
pub(crate) fn member_folder_share_refusal(member_folder_shares: bool, access: Option<(&str, bool)>) -> Option<&'static str> {
    if !member_folder_shares {
        return Some("Sharing a folder from someone else's drive needs a newer server.");
    }
    match access {
        None => Some("You are no longer a member of this drive."),
        Some((_, true)) => Some("This drive is frozen, so nothing in it can be shared right now."),
        Some(("writer" | "manager", false)) => None,
        Some(_) => Some("Only Editors and Managers can share a folder from this drive by link."),
    }
}

/// This account's role on a drive it does not own, and whether the drive is
/// frozen, from the memberships listing. A whole-drive membership wins; a
/// folder grant counts only when it covers `path_prefix` (a grant holder's
/// role is `reader` unless the server says otherwise). A whole-drive role
/// reads through `drive_role_from_wire`, so an unknown one is a Viewer.
pub(crate) fn member_access_for(
    memberships: &hcfs_shared::network::DriveMembershipsResponse,
    owner_ss58: &str,
    folder_hash: &str,
    path_prefix: &str,
) -> Option<(String, bool)> {
    if let Some(m) = memberships
        .memberships
        .iter()
        .find(|m| m.owner_ss58 == owner_ss58 && m.folder_hash == folder_hash)
    {
        return Some((crate::shared_drives::commands::drive_role_from_wire(&m.role), m.frozen));
    }
    memberships
        .folder_grants
        .iter()
        .filter(|g| g.owner_ss58 == owner_ss58 && g.folder_hash == folder_hash)
        .find(|g| crate::shared_drives::folder_grant_path::prefix_covers(&g.path_prefix, path_prefix))
        .map(|g| (g.role.clone(), g.frozen))
}

/// `POST /v1/folder-shares` for a folder in somebody else's drive.
///
/// hcfs-client's `create_folder_share` has no `owner_ss58`, so a member's
/// mint is issued here with the same four metadata fields plus the owner.
/// No key the URL fragment carries ever joins the body: a link-secret mint
/// adds only the sealed drive key and the fetch-key digest, which the server
/// cannot open.
pub(crate) struct MemberFolderShareRequest<'a> {
    pub folder_hash: &'a str,
    pub path_prefix: &'a str,
    pub display_name: &'a str,
    pub ttl: ShareTtl,
    pub owner_ss58: &'a str,
    /// The link-secret material (thenervelab/hcfs#665), when the server
    /// advertises `folder_share_link_envelopes`; `None` mints a legacy link.
    pub link: Option<&'a FolderLinkMint>,
}

/// The server's answer to a member mint: the token (a capability, never
/// logged) and its expiry.
pub(crate) struct MemberFolderShareCreated {
    pub share_token: String,
    pub expires_at: Option<chrono::DateTime<Utc>>,
    /// Whether the server stored a link envelope. A server that predates them
    /// ignores the fields and answers `false` (or nothing), and a link-secret
    /// URL over such a share opens nothing.
    pub link_envelope_stored: bool,
}

/// The create body for [`http_create_member_folder_share`]: the metadata,
/// the owner, and the link-secret pair when there is one.
fn member_folder_share_body(req: &MemberFolderShareRequest<'_>) -> serde_json::Value {
    let mut body = serde_json::json!({
        "folder_hash": req.folder_hash,
        "path_prefix": req.path_prefix,
        "display_name": req.display_name,
        "ttl": req.ttl,
        "owner_ss58": req.owner_ss58,
    });
    if let Some(link) = req.link {
        body["link_envelope"] = STANDARD.encode(&link.link_envelope).into();
        body["link_fetch_digest"] = STANDARD.encode(link.link_fetch_digest).into();
    }
    body
}

pub(crate) async fn http_create_member_folder_share(
    http: &reqwest::Client,
    base_url: &str,
    bearer: &str,
    req: &MemberFolderShareRequest<'_>,
) -> Result<MemberFolderShareCreated> {
    let resp = http
        .post(format!("{}/v1/folder-shares", base_url.trim_end_matches('/')))
        .header("Authorization", format!("Bearer {bearer}"))
        .json(&member_folder_share_body(req))
        .timeout(std::time::Duration::from_secs(30))
        .send()
        .await
        .map_err(|e| AppError::Hcfs(format!("member folder-share request failed: {e}")))?;
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        return Err(map_member_folder_share_status(status.as_u16(), &body));
    }
    #[derive(serde::Deserialize)]
    struct Created {
        share_token: String,
        #[serde(default)]
        expires_at: Option<chrono::DateTime<Utc>>,
        #[serde(default)]
        link_envelope: bool,
    }
    let created: Created = serde_json::from_str(&body).map_err(|e| AppError::Hcfs(format!("member folder-share response did not parse: {e}")))?;
    Ok(MemberFolderShareCreated {
        share_token: created.share_token,
        expires_at: created.expires_at,
        link_envelope_stored: created.link_envelope,
    })
}

/// A refused member mint, in words. The server answers a Viewer, a stranger
/// and a missing folder with the same 404, so a JSON 404 says the one thing
/// that covers all three.
fn map_member_folder_share_status(status: u16, body: &str) -> AppError {
    let enveloped = serde_json::from_str::<serde_json::Value>(body).is_ok_and(|v| v.get("error").is_some());
    match status {
        404 if enveloped => AppError::Validation(
            "This folder could not be shared. You need to be an Editor or Manager of the drive, and the folder must still exist.".into(),
        ),
        404 => AppError::Validation("Folder sharing is not enabled on this server.".into()),
        401 | 403 => AppError::Auth(format!("folder-share mint rejected (status {status})")),
        _ => AppError::Hcfs(format!("folder-share mint failed (status {status})")),
    }
}

/// The member half of [`create_folder_share_inner`]: every gate, then the
/// direct POST, then the same keystore, origin and URL steps the owner path
/// takes through hcfs-client.
async fn create_member_folder_share(
    state: &AppState,
    account_id: &str,
    folder_label: &str,
    path_prefix: &str,
    ttl: ShareTtl,
    choice: ShareChoice,
    identity: &crate::sync::identity::DriveIdentity,
) -> Result<ShareLink> {
    let pool = state.pool()?;
    let caps = fetch_capabilities(state, account_id).await?;
    let ctx = crate::shared_drives::commands::api_ctx_for(state).await?;

    let access = if caps.member_folder_shares {
        let memberships = crate::shared_drives::commands::http_list_memberships(&state.api_client, ctx.base_url(), ctx.bearer()).await?;
        member_access_for(&memberships, &identity.wire_ss58, &identity.wire_folder_hash, path_prefix)
    } else {
        None
    };
    if let Some(reason) = member_folder_share_refusal(caps.member_folder_shares, access.as_ref().map(|(r, f)| (r.as_str(), *f))) {
        return Err(AppError::Validation(reason.into()));
    }

    info!(label = %folder_label, path_prefix = %path_prefix, "Creating folder share in a member drive");

    let mnemonic = crate::sync::remote::session_mnemonic(state)?;
    let file_key = crate::sync::remote::encryption_key_for_label(state, account_id, folder_label, &mnemonic, identity).await?;

    // Build the secret BEFORE minting, as hcfs-client does: a failure must not
    // leave a live share whose only plaintext token was in the 201 body. A
    // link-secret link (thenervelab/hcfs#665) only when the server advertises
    // it, which it does once the console can open one; until then the
    // fragment stays the drive key, as for the owner's own mints.
    let link = if caps.folder_share_link_envelopes {
        Some(mint_folder_link(&file_key, choice.password()).map_err(|e| AppError::Validation(e.to_string()))?)
    } else {
        None
    };
    let secret = match (&link, choice.password()) {
        (Some(link), _) => link.secret.clone(),
        (None, Some(password)) => ShareSecret::Private(
            hcfs_client::client::share::wrap_share_key(password, file_key.as_bytes()).map_err(|e| AppError::Validation(e.to_string()))?,
        ),
        (None, None) => ShareSecret::Public(*file_key.as_bytes()),
    };

    // Opened before the mint: without this account's key nothing could
    // store the new token, and a share whose token exists nowhere else is
    // unrevokable.
    let keystore = super::keystore::keystore_for(state, account_id).await?;
    let created = http_create_member_folder_share(
        &state.api_client,
        ctx.base_url(),
        ctx.bearer(),
        &MemberFolderShareRequest {
            folder_hash: &identity.wire_folder_hash,
            path_prefix,
            display_name: folder_share_display_name(folder_label, path_prefix),
            ttl,
            owner_ss58: &identity.wire_ss58,
            link: link.as_ref(),
        },
    )
    .await?;

    // A server that dropped the envelope would leave a `#s=` link that opens
    // nothing, and the only copy of its token is this response.
    if link.is_some() && !created.link_envelope_stored {
        warn!("member folder-share mint stored no link envelope; revoking the new share");
        revoke_member_mint(state, &ctx, &created.share_token).await;
        return Err(AppError::Hcfs(
            "the server did not keep the folder link's key, so the link was turned off".into(),
        ));
    }

    if let Err(e) = keystore.put(&created.share_token, &secret) {
        warn!(error = ?e, "member folder-share keystore put failed; revoking the new share");
        // Compensate: a share whose token exists nowhere else is unrevokable.
        revoke_member_mint(state, &ctx, &created.share_token).await;
        return Err(AppError::Other(format!("could not store the share link: {e}")));
    }

    let share_url = build_folder_share_url_for(&drive_base_url(), &created.share_token, &secret)
        .expect("a member mint's secret is a folder link secret or the drive key, never a file link secret");
    let owner = account_key(account_id);
    if let Err(e) = origin::record_folder(pool, &created.share_token, &owner, folder_label, path_prefix).await {
        warn!(share_token = %created.share_token, error = %e, "Failed to record folder_share_origin (share itself succeeded)");
    }
    super::owner_wrap::push_folder_for_account(state, account_id, &[(created.share_token.clone(), secret)]).await;

    Ok(ShareLink {
        share_token: created.share_token,
        share_url,
        expires_at: created.expires_at.map(|e| e.to_rfc3339()),
        password: choice.into_password(),
    })
}

/// Best-effort revoke of a member mint this device cannot keep, so no live
/// link survives whose token exists nowhere else. A failure is logged: the
/// caller is already returning the error that explains the mint.
async fn revoke_member_mint(state: &AppState, ctx: &crate::shared_drives::commands::ApiCtx, share_token: &str) {
    if !crate::utils::url_segment::is_segment(share_token) {
        warn!("not revoking a member folder share whose token is not a token");
        return;
    }
    let result = state
        .api_client
        .delete(format!("{}/v1/folder-shares/{share_token}", ctx.base_url().trim_end_matches('/')))
        .header("Authorization", format!("Bearer {}", ctx.bearer()))
        .send()
        .await;
    if let Err(e) = result {
        warn!(error = %e.without_url(), "revoking an unusable member folder share failed");
    }
}

/// Mint a live, browsable share link for a folder inside a synced drive.
///
/// One metadata POST against `/v1/folder-shares`: the recipient browses and
/// downloads the drive's EXISTING ciphertext through the console's share
/// page, so the link is live (later changes appear in it) and creation is
/// instant regardless of folder size — nothing is packed or uploaded, which
/// is why this command has no progress channel. `relative_path` may be empty
/// to share the whole drive.
///
/// Deliberately records NO `share_origin` row: folder shares live server-side
/// keyed by `(folder_hash, path_prefix)`, and the owner listing resolves them
/// back to local rows by that identity — a `share_origin` row keyed by a
/// folder-share token would be evicted by `hcfs_list_shares`' file-share
/// prune on the next refresh anyway.
#[tauri::command]
pub async fn hcfs_create_folder_share(
    state: tauri::State<'_, AppState>,
    folder_label: String,
    relative_path: String,
    ttl: String,
    visibility: String,
    password: Option<String>,
) -> Result<ShareLink> {
    let account_id = state.current_account_id()?;

    // Validate the untrusted arguments before any network work, mirroring
    // `hcfs_create_share`.
    let ttl = parse_ttl(&ttl)?;
    let choice = ShareChoice::parse(&visibility, password)?;

    create_folder_share_inner(&state, &account_id, &folder_label, &relative_path, ttl, choice).await
}

// ─── Folder-share owner ops (list / revoke / expiry) ───────────────────────

/// Where a folder link's contents come from, as the shares page labels it.
///
/// Desktop-owned rather than hcfs-client's [`FolderShareSource`], so the FE
/// reads a key Rust chose, and the `From` below is an exhaustive match: a
/// new upstream variant fails the build here instead of silently being
/// labelled (or badged) as a drive folder.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderShareOrigin {
    /// A live link onto a drive folder.
    Drive,
    /// A copy uploaded from a folder outside every drive. It has no drive
    /// identity (`folder_hash` and `path_prefix` are `""`), so it never
    /// badges a drive folder, and later changes to the source folder are
    /// not in it.
    UploadedCopy,
}

impl From<FolderShareSource> for FolderShareOrigin {
    fn from(source: FolderShareSource) -> Self {
        match source {
            FolderShareSource::Drive => Self::Drive,
            FolderShareSource::Upload => Self::UploadedCopy,
        }
    }
}

/// What a folder link's URL fragment carries, as the shares page reads it.
///
/// Desktop-owned rather than hcfs-client's [`FolderLinkFormat`] (which may
/// grow), so the FE reads a key Rust chose.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FolderLinkKind {
    /// `#s=` / `#sp=`: a per-link secret; the server keeps the drive key
    /// sealed under it (thenervelab/hcfs#665).
    LinkSecret,
    /// `#k=` / `#p=`: the drive key itself, or wrapped under the password.
    /// Everyone who ever held the link holds the key to the whole drive.
    Legacy,
    /// An uploaded copy, under a key of its own that opens nothing else.
    OwnKey,
    /// A server that predates the field, or a value this build does not know.
    Unknown,
}

impl From<FolderLinkFormat> for FolderLinkKind {
    fn from(format: FolderLinkFormat) -> Self {
        match format {
            FolderLinkFormat::Envelope => Self::LinkSecret,
            FolderLinkFormat::Legacy => Self::Legacy,
            FolderLinkFormat::OwnKey => Self::OwnKey,
            // `FolderLinkFormat` is non-exhaustive, and its own `Unknown`
            // means the server did not say.
            _ => Self::Unknown,
        }
    }
}

/// One row of the owner's folder-share listing, resolved against this
/// device's keystore. Mirrors the server's listing fields (camelCased,
/// timestamps as RFC 3339 strings) plus the local resolution.
///
/// The server returns `token_hash` (blake3 hex) only — a folder-share
/// token is never echoed after create. A row this device can resolve
/// (local keystore hit, or an `owner_wrap` that opened under the
/// mnemonic) comes back with the plaintext token — the handle
/// `hcfs_revoke_folder_share` and `hcfs_update_folder_share_expiry`
/// take — and the rebuilt recipient URL. A row with no wrap and no
/// local secret stays view-only: `resolvable: false`, token and URL
/// `null`.
///
/// Unlike the file-share listing, revoked and expired rows ARE present
/// (with `revoked_at` set / `expires_at` in the past) until the server's
/// reaper sweeps them; the FE renders their dead state from the row.
/// `folder_hash` + `path_prefix` are the share's stable identity — the
/// per-folder "Shared" badge keys on that pair (console
/// `folderShareTarget` parity), never on `share_origin` rows.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderShareSummary {
    pub token_hash: String,
    pub folder_hash: String,
    /// `""` means the share covers the whole drive.
    pub path_prefix: String,
    pub display_name: String,
    /// RFC 3339 timestamp.
    pub created_at: String,
    /// `None` (JSON `null`) when the link stays reachable until revoked.
    pub expires_at: Option<String>,
    /// `Some` once the owner has revoked the share.
    pub revoked_at: Option<String>,
    /// Whether this device's keystore holds the plaintext token.
    pub resolvable: bool,
    /// Plaintext token, present only for resolvable rows.
    pub share_token: Option<String>,
    /// Recipient URL rebuilt from the stored secret, `None` when the row
    /// is not resolvable on this device.
    pub share_url: Option<String>,
    /// Whether the link is password-protected. `None` for a foreign row:
    /// there is no secret to inspect, so protection is UNKNOWN on this
    /// device — reporting `false` would label a password-protected share
    /// "public". `None` coincides with `share_url` being `None`.
    pub is_private: Option<bool>,
    /// Drive folder or uploaded copy. Only a `Drive` row may feed a
    /// folder badge; an uploaded copy's empty `folder_hash` must never be
    /// read as "the whole drive".
    pub source: FolderShareOrigin,
    /// What the link's fragment carries.
    pub link_format: FolderLinkKind,
    /// Whether this device can replace the link with one that keeps the
    /// drive key off the URL ([`reshare_folder_link_inner`]). Decided in
    /// Rust by [`reshare_offered`].
    pub reshare_offered: bool,
    /// The link is off while its folder is in Drive Trash: recipients get a
    /// dead link until a restore in place turns it back on. `false` when
    /// the server does not say, and on a revoked row ([`super::link_pause`]).
    pub paused: bool,
    /// Off for the owner to revoke: its folder left Trash another way, so
    /// no restore turns it back on. Implies `paused`.
    pub held: bool,
}

/// Whether a listing row may be reshared from this device: a live legacy
/// link onto a drive folder, on a server that serves link envelopes, minted
/// here (`minted_here`: this device holds its secret and its origin row, so
/// it knows the folder and whether the link had a password).
///
/// A legacy link on a server without envelopes is not offered: resharing
/// would mint another legacy link.
pub(crate) fn reshare_offered(row: &FolderShareListItem, envelopes: bool, minted_here: bool, now: chrono::DateTime<Utc>) -> bool {
    let live = row.revoked_at.is_none() && row.expires_at.is_none_or(|expires_at| expires_at > now);
    envelopes && minted_here && live && row.source == FolderShareSource::Drive && row.link_format == FolderLinkFormat::Legacy
}

/// The expiry preset for a reshared link: the shortest preset that still
/// covers the old link's remaining lifetime, so a reshare never ends sooner
/// than the link it replaces. Anything past 30 days keeps 30, the longest
/// dated preset, rather than turning into a link that never expires.
pub(crate) fn reshare_ttl(expires_at: Option<chrono::DateTime<Utc>>, now: chrono::DateTime<Utc>) -> ShareTtl {
    let Some(expires_at) = expires_at else {
        return ShareTtl::Never;
    };
    let remaining = expires_at - now;
    if remaining <= chrono::Duration::hours(24) {
        ShareTtl::Hours24
    } else if remaining <= chrono::Duration::days(7) {
        ShareTtl::Days7
    } else {
        ShareTtl::Days30
    }
}

/// The path a mint takes for a stored `path_prefix`: the prefix as the
/// SERVER stores it is rooted at a folder grant's folder for a grant label
/// (`rooted_path`), and the mint roots it again, so the grant's own path is
/// taken off here.
///
/// # Errors
///
/// [`AppError::Validation`] when the prefix is not inside the label's root,
/// which a row this device recorded never is.
pub(crate) fn mint_path_for_prefix(folder_label: &str, path_prefix: &str) -> Result<String> {
    let root = crate::sync::identity::rooted_path(folder_label, "");
    if root.is_empty() {
        return Ok(path_prefix.to_string());
    }
    if path_prefix == root {
        return Ok(String::new());
    }
    path_prefix
        .strip_prefix(&root)
        .and_then(|rest| rest.strip_prefix('/'))
        .map(str::to_string)
        .ok_or_else(|| AppError::Validation("This link's folder is no longer inside the shared folder it came from.".into()))
}

/// Index the keystore's stored tokens by their blake3 hex — the join key
/// the folder-share listing speaks. File-share tokens share the table and
/// get hashed too; their hashes simply never appear in the folder listing.
pub(super) fn folder_share_secrets_by_hash(keystore: &SqliteShareKeystore) -> Result<HashMap<String, (String, ShareSecret)>> {
    let entries = keystore.all_entries().map_err(|e| AppError::Hcfs(format!("keystore scan: {e}")))?;
    Ok(entries
        .into_iter()
        .map(|(token, secret)| (folder_share_token_hash(&token), (token, secret)))
        .collect())
}

/// Join the server's listing rows to the locally stored tokens. Pure —
/// the IPC does the I/O — so the resolution rules are unit-testable.
///
/// URL rebuilding goes through `build_folder_share_url_for`, which
/// dispatches on the stored [`ShareSecret`] variant: a password share can
/// only ever yield its `#p=` link, same invariant as the file-share list.
fn resolve_folder_share_rows(
    rows: Vec<FolderShareListItem>,
    secrets_by_hash: &HashMap<String, (String, ShareSecret)>,
    drive_base: &str,
    reshare: &ReshareContext,
) -> Vec<FolderShareSummary> {
    rows.into_iter()
        .map(|row| {
            // A file link secret is never a folder link's, whatever its token
            // hashes to: `build_folder_share_url_for` refuses it.
            let resolved = secrets_by_hash.get(&row.token_hash).filter(|(_, secret)| !secret.is_file_link());
            let minted_here = resolved.is_some_and(|(token, _)| reshare.origins.contains(token));
            FolderShareSummary {
                link_format: row.link_format.into(),
                reshare_offered: reshare_offered(&row, reshare.envelopes, minted_here, reshare.now),
                resolvable: resolved.is_some(),
                share_token: resolved.map(|(token, _)| token.clone()),
                share_url: resolved.and_then(|(token, secret)| build_folder_share_url_for(drive_base, token, secret).ok()),
                is_private: resolved.map(|(_, secret)| secret.is_private()),
                token_hash: row.token_hash,
                folder_hash: row.folder_hash,
                path_prefix: row.path_prefix,
                display_name: row.display_name,
                created_at: row.created_at.to_rfc3339(),
                expires_at: row.expires_at.map(|e| e.to_rfc3339()),
                revoked_at: row.revoked_at.map(|e| e.to_rfc3339()),
                source: row.source.into(),
                // Laid on afterwards from the raw listing (`link_pause`).
                paused: false,
                held: false,
            }
        })
        .collect()
}

/// List every folder share this account has minted, newest first —
/// including revoked and not-yet-reaped expired rows in their dead state.
/// Rows minted on this machine resolve against the persistent keystore
/// (token + rebuilt URL); rows minted elsewhere come back view-only.
///
/// Deliberately NO `shared_link_history` integration here:
/// `history::diff_active_lists` detects death by DISAPPEARANCE between
/// consecutive active lists, and this listing retains dead rows until the
/// server reaper sweeps them — a row would only "disappear" at reap time,
/// recording a bogus end moment. The dead state is already ON the row
/// (`revoked_at` / past `expires_at`), so the FE renders it directly,
/// same as the console's owner page.
///
/// Also deliberately NO `share_origin` involvement: folder-share badge
/// identity is `(folder_hash, path_prefix)` from these rows, and a
/// sidecar row keyed by a folder token would be evicted by
/// `hcfs_list_shares`' file-share prune anyway.
#[tauri::command]
pub async fn hcfs_list_folder_shares(state: tauri::State<'_, AppState>) -> Result<Vec<FolderShareSummary>> {
    let account_id = state.current_account_id()?;
    list_folder_shares_inner(&state, &account_id).await
}

/// Inner of [`hcfs_list_folder_shares`], taking `&AppState` so the mock-server
/// integration suite can drive it without a `tauri::State` (the `*_inner`
/// split `list_remote_folder_files` uses).
pub async fn list_folder_shares_inner(state: &AppState, account_id: &str) -> Result<Vec<FolderShareSummary>> {
    let pool = state.pool()?;
    let client = build_account_client(pool, account_id).await?;
    // hcfs-client's listing drops the Drive Trash pause, so the same route
    // is read once more for it, alongside; its failure pauses nothing.
    let (rows, pauses) = tokio::join!(client.list_folder_shares(), super::link_pause::fetch_pauses(state, account_id));
    let rows = rows.map_err(|e| AppError::Hcfs(format!("list_folder_shares: {e}")))?;

    let keystore = super::keystore::keystore_for_reading(state, account_id).await?;
    // Rows from before the `owner` column holding a share the server lists
    // as this account's become this account's (by token hash).
    keystore.claim_listed(&rows.iter().map(|row| row.token_hash.clone()).collect()).await;
    let mut secrets_by_hash = folder_share_secrets_by_hash(&keystore)?;
    let hashes: Vec<String> = rows.iter().map(|row| row.token_hash.clone()).collect();
    super::owner_wrap::sync_folder_wraps(state, account_id, &keystore, &mut secrets_by_hash, &hashes).await;
    let reshare = reshare_context(state, account_id, &rows, &secrets_by_hash).await;
    let mut summaries = resolve_folder_share_rows(rows, &secrets_by_hash, &drive_base_url(), &reshare);
    super::link_pause::apply_pauses(&mut summaries, &pauses);
    Ok(summaries)
}

/// What [`reshare_offered`] needs beyond the row itself.
struct ReshareContext {
    /// The server advertises `folder_share_link_envelopes`.
    envelopes: bool,
    /// Tokens of legacy rows this device holds an origin row for.
    origins: std::collections::HashSet<String>,
    now: chrono::DateTime<Utc>,
}

/// Look up what the reshare offer needs, only when a listed row is a legacy
/// drive link this device can resolve: otherwise no request and no read.
/// A failed capabilities read offers nothing, the safe direction.
async fn reshare_context(
    state: &AppState,
    account_id: &str,
    rows: &[FolderShareListItem],
    secrets_by_hash: &HashMap<String, (String, ShareSecret)>,
) -> ReshareContext {
    let now = Utc::now();
    let candidates: Vec<&str> = rows
        .iter()
        .filter(|row| row.link_format == FolderLinkFormat::Legacy && row.source == FolderShareSource::Drive)
        .filter_map(|row| secrets_by_hash.get(&row.token_hash).map(|(token, _)| token.as_str()))
        .collect();
    let mut context = ReshareContext {
        envelopes: false,
        origins: std::collections::HashSet::new(),
        now,
    };
    if candidates.is_empty() {
        return context;
    }
    context.envelopes = fetch_capabilities(state, account_id)
        .await
        .is_ok_and(|caps| caps.folder_share_link_envelopes);
    if !context.envelopes {
        return context;
    }
    let Ok(pool) = state.pool() else {
        return context;
    };
    let owner = account_key(account_id);
    for token in candidates {
        if matches!(origin::folder_origin(pool, &owner, token).await, Ok(Some(_))) {
            context.origins.insert(token.to_string());
        }
    }
    context
}

/// A reshared link and whether the link it replaces was turned off.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReshareOutcome {
    /// The new link. Carries the generated password when the old link had one.
    pub link: ShareLink,
    /// `false` when the old link could not be revoked and still works; the FE
    /// says so, and the old row stays in the listing to revoke by hand.
    pub old_link_revoked: bool,
}

/// What [`reshare_folder_link_inner`] says when this device did not mint the
/// link, so it knows neither the folder nor whether the link had a password.
pub const RESHARE_ELSEWHERE: &str =
    "This link was made on another device. Share the folder again from there, or from its folder here, and revoke this link.";

/// Replace a legacy folder link (its fragment is the drive key) with one that
/// keeps the drive key off the URL (thenervelab/hcfs#665), then revoke the
/// old link.
///
/// The new link shares the same folder, keeps a password if the old one had
/// one (a newly generated password, since none is ever stored), and lasts at
/// least as long as the old one had left ([`reshare_ttl`]). It is minted
/// through [`create_folder_share_inner`], so every gate, the member path and
/// the owner wrap apply exactly as for a new share.
#[tauri::command]
pub async fn hcfs_reshare_folder_link(state: tauri::State<'_, AppState>, share_token: String) -> Result<ReshareOutcome> {
    let account_id = state.current_account_id()?;
    reshare_folder_link_inner(&state, &account_id, &share_token).await
}

/// Inner of [`hcfs_reshare_folder_link`], taking `&AppState` so the
/// mock-server suite can drive it.
pub async fn reshare_folder_link_inner(state: &AppState, account_id: &str, share_token: &str) -> Result<ReshareOutcome> {
    let pool = state.pool()?;
    let owner = account_key(account_id);
    let (folder_label, path_prefix) = origin::folder_origin(pool, &owner, share_token)
        .await?
        .ok_or_else(|| AppError::Validation(RESHARE_ELSEWHERE.into()))?;
    let keystore = super::keystore::keystore_for(state, account_id).await?;
    let secret = keystore
        .get(share_token)
        .map_err(|e| AppError::Hcfs(format!("keystore lookup: {e}")))?
        .ok_or_else(|| AppError::Validation(RESHARE_ELSEWHERE.into()))?;

    let caps = fetch_capabilities(state, account_id).await?;
    let client = build_account_client(pool, account_id).await?;
    let token_hash = folder_share_token_hash(share_token);
    let row = client
        .list_folder_shares()
        .await
        .map_err(|e| AppError::Hcfs(format!("list_folder_shares: {e}")))?
        .into_iter()
        .find(|row| row.token_hash == token_hash)
        .ok_or_else(|| AppError::Validation("This link no longer exists.".into()))?;
    let now = Utc::now();
    if !reshare_offered(&row, caps.folder_share_link_envelopes, true, now) {
        return Err(AppError::Validation(
            "This link cannot be replaced: it is already protected, or it no longer works.".into(),
        ));
    }

    let choice = if secret.is_private() {
        ShareChoice::Private {
            password: generate_share_password(),
        }
    } else {
        ShareChoice::Public
    };
    let relative_path = mint_path_for_prefix(&folder_label, &path_prefix)?;
    // hcfs-client mints only link-secret links: a server that drops the
    // envelope fails the mint (`LinkEnvelopeNotStored`, with the new share
    // revoked), so a link returned here never carries the drive key.
    let link = create_folder_share_inner(state, account_id, &folder_label, &relative_path, reshare_ttl(row.expires_at, now), choice).await?;

    // The new link exists, so a failed revoke is reported, not returned as an
    // error: an error here would lose the new link's generated password.
    let old_link_revoked = match revoke_folder_share_inner(state, account_id, share_token).await {
        Ok(()) => true,
        Err(e) => {
            warn!(error = %e, "reshare: revoking the replaced folder link failed");
            false
        }
    };
    // The revoke above returns the folder's Finder badge to "not shared",
    // but the new link shares that same folder.
    crate::finder_bridge::badges::push_from_state(state, &folder_label, &path_prefix, BadgeState::Shared);
    Ok(ReshareOutcome { link, old_link_revoked })
}

/// Revoke a folder share by its plaintext token (from a resolvable
/// listing row). hcfs-client forgets the keystore secret on the wire
/// success — there is no further use for it.
///
/// The server collapses unknown / someone else's / already-revoked
/// tokens into one bodiless 404. That maps to `Ok(())` here, mirroring
/// the file-share revoke's "I just tapped Revoke twice" idempotency, and
/// the local secret is forgotten too so a token revoked from another
/// device stops resolving on this one — but only after a capability
/// probe confirms the 404 came from a folder-shares-capable server (a
/// rolled-back server 404s the route itself, and its 404 says nothing
/// about the token). The token itself never reaches a log line — it is
/// the capability.
#[tauri::command]
pub async fn hcfs_revoke_folder_share(state: tauri::State<'_, AppState>, share_token: String) -> Result<()> {
    let account_id = state.current_account_id()?;
    revoke_folder_share_inner(&state, &account_id, &share_token).await
}

/// Inner of [`hcfs_revoke_folder_share`], taking `&AppState` so the
/// mock-server integration suite can drive it without a `tauri::State`.
pub async fn revoke_folder_share_inner(state: &AppState, account_id: &str, share_token: &str) -> Result<()> {
    let pool = state.pool()?;
    let client = build_account_client(pool, account_id).await?;
    let keystore = super::keystore::keystore_for_reading(state, account_id).await?;
    let owner = account_key(account_id);
    let origin_row = origin::folder_origin(pool, &owner, share_token).await.ok().flatten();
    match client.revoke_folder_share(share_token, &keystore).await {
        Ok(()) => {
            forget_folder_origin_and_badge(state, pool, &owner, share_token, origin_row).await;
            Ok(())
        }
        Err(FolderShareError::NotFound) => {
            // A 404 normally means already-revoked / never-existed, which
            // makes forgetting the local secret safe. But a server ROLLBACK
            // to a build without /v1/folder-shares answers every route with
            // the same bare 404, and forgetting on that would delete the
            // ONLY plaintext copy of a token that still guards a live share
            // once the server rolls forward. Probe the capability first:
            // only a folder-shares-capable server's 404 is authoritative.
            require_folder_shares_supported(state, account_id).await?;
            if let Err(e) = keystore.forget(share_token) {
                warn!(error = %e, "folder-share keystore forget failed after 404 revoke (non-fatal)");
            }
            forget_folder_origin_and_badge(state, pool, &owner, share_token, origin_row).await;
            Ok(())
        }
        Err(e) => Err(AppError::Hcfs(format!("revoke_folder_share: {e}"))),
    }
}

async fn forget_folder_origin_and_badge(state: &AppState, pool: &SqlitePool, owner: &str, share_token: &str, origin_row: Option<(String, String)>) {
    if let Err(e) = origin::forget_folder(pool, owner, share_token).await {
        warn!(share_token = %share_token, error = %e, "Failed to forget folder_share_origin after revoke");
    }
    if let Some((label, prefix)) = origin_row {
        let badge = crate::finder_bridge::badges::badge_after_unshare(state, &label, &prefix, true);
        crate::finder_bridge::badges::push_from_state(state, &label, &prefix, badge);
    }
}

/// Change an existing folder share's expiry, returning the new one
/// (`None` when the link now stays reachable until revoked). Only the
/// expiry is mutable — same contract as `hcfs_update_share_expiry`; the
/// PATCH response deliberately carries no token echo.
#[tauri::command]
pub async fn hcfs_update_folder_share_expiry(state: tauri::State<'_, AppState>, share_token: String, ttl: String) -> Result<Option<String>> {
    let account_id = state.current_account_id()?;
    let ttl = parse_ttl(&ttl)?;
    update_folder_share_expiry_inner(&state, &account_id, &share_token, ttl).await
}

/// Inner of [`hcfs_update_folder_share_expiry`], taking `&AppState` (and an
/// already-parsed [`ShareTtl`]) so the mock-server integration suite can
/// drive it without a `tauri::State`.
pub async fn update_folder_share_expiry_inner(state: &AppState, account_id: &str, share_token: &str, ttl: ShareTtl) -> Result<Option<String>> {
    require_folder_shares_supported(state, account_id).await?;

    let pool = state.pool()?;
    let client = build_account_client(pool, account_id).await?;
    let expires_at = client.update_folder_share_expiry(share_token, ttl).await.map_err(|e| {
        warn!(error = %e, "update_folder_share_expiry failed");
        // The server's bodiless 404 covers unknown / not-yours / revoked /
        // already-expired alike — say what the user can act on instead.
        match e {
            FolderShareError::NotFound => AppError::Validation("This link is no longer active, so its expiry cannot be changed.".into()),
            other => AppError::Hcfs(format!("update_folder_share_expiry: {other}")),
        }
    })?;

    Ok(expires_at.map(|e| e.to_rfc3339()))
}

/// Capability gate for the by-hash pair, and the reason it must be checked
/// BEFORE the call rather than only after a 404.
///
/// A `token_hash` is not a capability — it is what the server stores and
/// what the listing already returns — so these routes are safe to expose.
/// What is not safe is guessing at their 404. On a server without them the
/// route itself answers a bare 404, which is byte-identical to the
/// "already revoked" 404, and treating that as success would tell the user
/// a live, anonymously readable share had been turned off.
/// True only for the shape the server's `token_hash` takes: 64 lowercase hex
/// characters, a blake3 digest.
///
/// hcfs-client refuses a malformed hash by returning `NotFound` BEFORE any
/// network call, and both inners below treat `NotFound` as an idempotent
/// success. Without this check "I refused to send that" and "the server has
/// no such live share" would produce the same "Share link revoked" toast —
/// the same false reassurance the capability gate exists to prevent, arriving
/// through a different door.
///
/// Not reachable today, since every hash comes from the server's own listing.
/// It is the cost of one comparison to keep it that way.
fn is_folder_share_token_hash(candidate: &str) -> bool {
    candidate.len() == 64 && candidate.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

async fn require_revoke_by_hash_supported(state: &AppState, account_id: &str) -> Result<()> {
    let caps = fetch_capabilities(state, account_id).await?;
    if !caps.folder_share_revoke_by_hash {
        return Err(AppError::Validation(
            "This server cannot revoke a link created on another device yet.".into(),
        ));
    }
    Ok(())
}

/// Revoke a folder share by the `token_hash` the listing returns, for a row
/// this device never minted.
///
/// The plaintext token lives only on the device that created the share, so
/// without this an owner could close a live, anonymously readable view of a
/// drive subtree from exactly one machine — and losing that machine meant
/// never.
///
/// Deliberately does NOT touch the keystore. This device holds no secret
/// for the share, so there is nothing to forget; [`hcfs_revoke_folder_share`]
/// stays the right call where the plaintext token IS resolvable, because it
/// also clears the local secret and the folder badge.
#[tauri::command]
pub async fn hcfs_revoke_folder_share_by_hash(state: tauri::State<'_, AppState>, token_hash: String) -> Result<()> {
    let account_id = state.current_account_id()?;
    revoke_folder_share_by_hash_inner(&state, &account_id, &token_hash).await
}

/// Inner of [`hcfs_revoke_folder_share_by_hash`], taking `&AppState` so the
/// mock-server integration suite can drive it without a `tauri::State`.
pub async fn revoke_folder_share_by_hash_inner(state: &AppState, account_id: &str, token_hash: &str) -> Result<()> {
    require_revoke_by_hash_supported(state, account_id).await?;
    if !is_folder_share_token_hash(token_hash) {
        return Err(AppError::Validation("Not a folder-share link id.".into()));
    }

    let pool = state.pool()?;
    let client = build_account_client(pool, account_id).await?;
    match client.revoke_folder_share_by_hash(token_hash).await {
        // Both are success. The gate above already established that the
        // routes exist, so a 404 here is the server saying "no such live
        // share" — unknown, someone else's, or already revoked — rather than
        // "no such route". Idempotent, matching the token path, so a
        // double-tapped Revoke needs no special-casing.
        //
        // Nothing to forget locally either way: this device holds no secret
        // for a share it did not mint.
        Ok(()) | Err(FolderShareError::NotFound) => Ok(()),
        Err(e) => Err(AppError::Hcfs(format!("revoke_folder_share_by_hash: {e}"))),
    }
}

/// Change a folder share's expiry by `token_hash`, for a row this device
/// never minted. The by-hash counterpart to
/// [`hcfs_update_folder_share_expiry`].
#[tauri::command]
pub async fn hcfs_update_folder_share_expiry_by_hash(state: tauri::State<'_, AppState>, token_hash: String, ttl: String) -> Result<Option<String>> {
    let account_id = state.current_account_id()?;
    let ttl = parse_ttl(&ttl)?;
    update_folder_share_expiry_by_hash_inner(&state, &account_id, &token_hash, ttl).await
}

/// Inner of [`hcfs_update_folder_share_expiry_by_hash`].
pub async fn update_folder_share_expiry_by_hash_inner(state: &AppState, account_id: &str, token_hash: &str, ttl: ShareTtl) -> Result<Option<String>> {
    require_revoke_by_hash_supported(state, account_id).await?;
    if !is_folder_share_token_hash(token_hash) {
        return Err(AppError::Validation("Not a folder-share link id.".into()));
    }

    let pool = state.pool()?;
    let client = build_account_client(pool, account_id).await?;
    let expires_at = client.update_folder_share_expiry_by_hash(token_hash, ttl).await.map_err(|e| {
        warn!(error = %e, "update_folder_share_expiry_by_hash failed");
        match e {
            FolderShareError::NotFound => AppError::Validation("This link is no longer active, so its expiry cannot be changed.".into()),
            other => AppError::Hcfs(format!("update_folder_share_expiry_by_hash: {other}")),
        }
    })?;

    Ok(expires_at.map(|e| e.to_rfc3339()))
}

/// Generate a share password for the modal to pre-fill.
///
/// Exists so the password the user sees is produced by the same CSPRNG and the
/// same alphabet as the one the backend would pick for them — rather than the
/// frontend rolling its own, which would put key-adjacent crypto in
/// TypeScript and let the two drift.
///
/// Purely a UI convenience: the user can overwrite it, and leaving the
/// password unset entirely still makes the backend generate one during the
/// mint. Nothing here is persisted.
#[tauri::command]
pub fn hcfs_generate_share_password() -> String {
    generate_share_password()
}

/// Change an existing share's expiry.
///
/// Replaces the former `hcfs_reshare`, which "extended" a link by revoking it
/// and re-uploading the whole file under a brand-new URL — the only option
/// before hcfs-server exposed `PATCH /v1/shares/{token}`. This changes one
/// row and leaves the link the user already handed out working.
///
/// The share's password, if it has one, is untouched and cannot be changed:
/// the server holds no key material and this device does not persist a
/// private share's raw key. Handing out a different password means revoking
/// and re-sharing, which is also the only thing that cuts off whoever already
/// has the old link.
///
/// Returns the new expiry, or `None` when the share now stays reachable until
/// revoked.
#[tauri::command]
pub async fn hcfs_update_share_expiry(state: tauri::State<'_, AppState>, share_token: String, ttl: String) -> Result<Option<String>> {
    let account_id = state.current_account_id()?;
    let ttl = parse_ttl(&ttl)?;

    require_shares_supported(&state, &account_id).await?;

    let pool = state.pool()?;
    let client = build_account_client(pool, &account_id).await?;
    let expires_at = client.update_share_expiry(&share_token, ttl).await.map_err(|e| {
        warn!(share_token = %share_token, error = %e, "update_share_expiry failed");
        // The server collapses unknown / not-yours / revoked / expired into
        // one 404, so we cannot tell the user which it was — say what they
        // can act on instead.
        match e {
            hcfs_client::client::share::ShareError::NotFound => {
                AppError::Validation("This link is no longer active, so its expiry cannot be changed.".into())
            }
            other => AppError::Hcfs(format!("update_share_expiry: {other}")),
        }
    })?;

    Ok(expires_at.map(|e| e.to_rfc3339()))
}

/// List all of this caller's currently-active shares, newest first.
/// The server returns plaintext filenames, so every row has a real
/// `filename` regardless of whether this device knows the share key.
/// Only `share_url` is keystore-dependent — a row whose key this
/// device never held and whose listing wrap is missing surfaces with
/// `share_url = None` and the UI hides the Copy button while still
/// offering Revoke.
#[tauri::command]
pub async fn hcfs_list_shares(state: tauri::State<'_, AppState>) -> Result<Vec<ShareSummary>> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    let client = build_account_client(pool, &account_id).await?;
    let keystore = super::keystore::keystore_for_reading(&state, &account_id).await?;
    let summaries = client.list_shares().await.map_err(|e| AppError::Hcfs(format!("list_shares: {e}")))?;

    // Rebuild the share URL per row from the keystore. We do this with
    // ONE batched `WHERE share_token IN (...)` SELECT instead of a
    // per-row `keystore.get` loop because every per-row lookup goes
    // through `block_in_place` on a small fixed-size sqlx connection
    // pool — a 50-share page would otherwise issue 50 sequential
    // round-trips. See `SqliteShareKeystore::get_many`.
    //
    // A keystore miss for a token leaves `share_url = None`; the FE
    // renders such rows as "key forgotten on this device" (the row
    // still has a real plaintext `filename` from the server) and
    // still offers Revoke.
    let tokens: Vec<&str> = summaries.iter().map(|s| s.share_token.as_str()).collect();
    // The server lists these as this account's own shares, so a row from
    // before the `owner` column holding one of them is this account's.
    keystore.claim_listed(&super::keystore::hashes_of(tokens.iter().copied())).await;
    let mut key_map = keystore.get_many(&tokens).map_err(|e| AppError::Hcfs(format!("keystore lookup: {e}")))?;
    super::owner_wrap::sync_file_wraps(&state, &account_id, &keystore, &mut key_map, &tokens).await;
    // Same batched-IN trick as the keystore: one round-trip for the
    // whole page so the per-file badge and Reshare button can resolve
    // origin in O(1) per row.
    let owner = account_key(&account_id);
    let origin_map = origin::fetch_for_tokens(pool, &owner, &tokens).await.unwrap_or_else(|e| {
        // A sidecar miss is never fatal — fall back to "no origin
        // known" for every row so the page still renders.
        warn!(error = %e, "share_origin fetch failed; rendering without origins");
        std::collections::HashMap::new()
    });

    // Mirror server-side TTL reaping into our local sidecar so the
    // table doesn't accumulate dangling rows after expiry. Scoped to
    // this `owner` so a multi-account install never cross-evicts.
    // Best-effort: prune logs but does not return errors.
    //
    // Correctness depends on `summaries` (and therefore `tokens`) being
    // the complete unpaged list of this owner's active shares — see
    // `origin::prune`'s "Caller invariant" doc. If hcfs-server ever
    // paginates `list_shares`, swap this prune for a TTL-based reaper.
    // `owner` is computed above (shared with the origin fetch).
    origin::prune(pool, &owner, &tokens).await;

    // Diff the previous active-list snapshot against the current one
    // and persist any tokens that have left the set. Best-effort: a
    // diff/upsert failure must never fail the user-facing list call.
    // The cache is per-account (mirrors origin::prune's scoping) and
    // lives only in memory — see AppState::share_active_list_cache.
    let previous_snapshot = state.share_active_list_cache.lock().map_or_else(
        |e| {
            warn!(error = %e, "share_active_list_cache lock poisoned; skipping diff");
            Vec::new()
        },
        |guard| guard.get(&account_id).cloned().unwrap_or_default(),
    );
    let now = Utc::now();
    let events = history::diff_active_lists(&previous_snapshot, &summaries, now);
    for event in events {
        if let Err(e) = history::record_event(pool, &account_id, &event.entry).await {
            warn!(
                share_token = %event.entry.share_token,
                end_reason = ?event.end_reason,
                error = %e,
                "shared_link_history upsert failed (non-fatal)"
            );
        }
    }
    // Replace the snapshot with the current list so the next call
    // diffs against this baseline. We store the upstream summaries
    // (not the wire ShareSummary) because the diff path and the
    // revoke-here lookup both consume `UpstreamShareSummary`.
    if let Ok(mut cache) = state.share_active_list_cache.lock() {
        cache.insert(account_id.clone(), summaries.clone());
    }

    let drive_base = drive_base_url();
    let wire = summaries
        .into_iter()
        .map(|s| {
            // Dispatch on the stored variant. This is the fix for the defect
            // where every row was rendered as a `#k=` link from a raw key:
            // a password-protected share persists only its wrapped blob, so
            // the only URL derivable from it is the `#p=` one.
            let secret = key_map.get(&s.share_token);
            // A folder-link secret under a file token has no file-share URL
            // (`WrongShareKind`); the row then reads as "key not on this device".
            let share_url = secret.and_then(|secret| build_share_url_for(&drive_base, &s.share_token, secret).ok());
            let is_private = secret.is_some_and(ShareSecret::is_private);
            let (folder_label, relative_path) = origin_map
                .get(&s.share_token)
                .map_or((None, None), |o| (Some(o.folder_label.clone()), Some(o.relative_path.clone())));
            ShareSummary {
                share_token: s.share_token,
                filename: s.filename,
                plaintext_size: s.plaintext_size,
                ciphertext_size: s.ciphertext_size,
                mime_type: s.mime_type,
                created_at: s.created_at.to_rfc3339(),
                expires_at: s.expires_at.map(|e| e.to_rfc3339()),
                share_url,
                is_private,
                folder_label,
                relative_path,
            }
        })
        .collect();
    Ok(wire)
}

/// Revoke a share by token. Idempotent on the server — calling on a
/// missing or already-revoked token returns `Ok(())` so the FE doesn't
/// have to special-case "I just tapped Revoke twice".
#[tauri::command]
pub async fn hcfs_revoke_share(state: tauri::State<'_, AppState>, share_token: String) -> Result<()> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;

    // Snapshot the cached active-list entry for this token BEFORE the
    // revoke fires so we can carry filename/mime/timestamps into the
    // history row. Cloning out of the lock keeps the mutex-hold to
    // microseconds. A `None` here is the rare race where the user
    // revokes before this device has called `list_shares` even once;
    // history::entry_for_revoke_here handles that minimally.
    let cached_summary: Option<UpstreamShareSummary> = state.share_active_list_cache.lock().ok().and_then(|guard| {
        guard
            .get(&account_id)
            .and_then(|list| list.iter().find(|s| s.share_token == share_token).cloned())
    });

    let client = build_account_client(pool, &account_id).await?;
    let keystore = super::keystore::keystore_for_reading(&state, &account_id).await?;
    client
        .revoke_share(&share_token, &keystore)
        .await
        .map_err(|e| AppError::Hcfs(format!("revoke_share: {e}")))?;

    // Record the revoke in the history sidecar. Best-effort — a
    // history miss is purely cosmetic (the row won't appear in the
    // FE's history list until the next call_share that detects it as
    // RevokedElsewhere), never a reason to fail a successful revoke.
    let entry: HistoryEntry = history::entry_for_revoke_here(share_token.clone(), cached_summary.as_ref(), Utc::now());
    if let Err(e) = history::record_event(pool, &account_id, &entry).await {
        warn!(
            share_token = %share_token,
            error = %e,
            "Failed to record shared_link_history after successful revoke"
        );
    }

    // Drop the active-list cache entry for this token so a near-immediate
    // follow-up `list_shares` doesn't re-detect it as RevokedElsewhere
    // (the server has the revoke, but the cached snapshot still shows it).
    if let Ok(mut cache) = state.share_active_list_cache.lock()
        && let Some(list) = cache.get_mut(&account_id)
    {
        list.retain(|s| s.share_token != share_token);
    }

    // Drop the sidecar row so the per-file badge clears and the
    // Reshare button stops offering this token. Idempotent — a missing
    // row is fine — and best-effort: a sidecar leftover after a
    // successful revoke would only show up as a "ghost" badge until
    // the next prune in `hcfs_list_shares`, never as a security issue.
    //
    // The row is read first because it is the only record of which file the
    // token was minted from, and the Finder badge on that file has to step
    // back from "shared" once the row is gone.
    let owner = account_key(&account_id);
    let origin_row = origin::fetch_for_tokens(pool, &owner, &[share_token.as_str()])
        .await
        .ok()
        .and_then(|mut rows| rows.remove(share_token.as_str()));
    if let Err(e) = origin::forget(pool, &owner, &share_token).await {
        warn!(
            share_token = %share_token,
            error = %e,
            "Failed to forget share_origin after successful revoke"
        );
    }
    if let Some(row) = origin_row {
        let badge = crate::finder_bridge::badges::badge_after_unshare(&state, &row.folder_label, &row.relative_path, false);
        crate::finder_bridge::badges::push_from_state(&state, &row.folder_label, &row.relative_path, badge);
    }
    Ok(())
}

// ─── History IPC commands ──────────────────────────────────────────────────

/// List all share-link history rows for the current account, newest
/// first. See [`crate::shares::history`] for the lifecycle and
/// `EndReason` semantics.
#[tauri::command]
pub async fn hcfs_list_share_history(state: tauri::State<'_, AppState>) -> Result<Vec<HistoryEntry>> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    Ok(history::list_for_account(pool, &account_id).await?)
}

/// Remove a single history row. Idempotent — calling on a missing row
/// returns `Ok(())` so the FE doesn't have to special-case "I just
/// tapped Remove twice".
#[tauri::command]
pub async fn hcfs_remove_share_history(state: tauri::State<'_, AppState>, share_token: String) -> Result<()> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    history::remove_one(pool, &account_id, &share_token).await?;
    Ok(())
}

/// Bulk clear all history rows for the current account. Scoped per
/// account so a multi-account install never wipes another account's
/// rows.
#[tauri::command]
pub async fn hcfs_clear_share_history(state: tauri::State<'_, AppState>) -> Result<()> {
    let account_id = state.current_account_id()?;
    let pool = state.pool()?;
    history::clear_all_for_account(pool, &account_id).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    /// The account every keystore handle in these tests belongs to.
    const TEST_ACCOUNT: &str = "5TestShareKeystoreAccount";
    #[test]
    fn only_a_real_token_hash_shape_is_accepted() {
        use super::is_folder_share_token_hash;

        assert!(is_folder_share_token_hash(&"a".repeat(64)));
        assert!(is_folder_share_token_hash(&"0123456789abcdef".repeat(4)));

        // Length boundary.
        assert!(!is_folder_share_token_hash(&"a".repeat(63)));
        assert!(!is_folder_share_token_hash(&"a".repeat(65)));
        assert!(!is_folder_share_token_hash(""));

        // Uppercase is not what the server emits, so it is not a hash we
        // produced — same strictness as the server-side predicate.
        assert!(!is_folder_share_token_hash(&"A".repeat(64)));
        assert!(!is_folder_share_token_hash(&"g".repeat(64)));

        // A folder-share TOKEN is 43 chars of base64url, so it can never be
        // mistaken for a hash. That is what stops a caller passing the wrong
        // one and getting a "revoked" toast for a request never sent.
        assert!(!is_folder_share_token_hash("Zm9vYmFyYmF6cXV4Zm9vYmFyYmF6cXV4Zm9vYmFyYmE"));
    }

    use super::*;
    use proptest::prelude::*;
    use tempfile::TempDir;

    proptest! {
        // Normalizing an already-resolved base is a no-op: whatever the resolver
        // produces from arbitrary input must be a fixed point. Guards against a
        // future edit that trims or re-defaults inconsistently on the second pass.
        #[test]
        fn resolve_drive_base_url_is_idempotent(raw in ".*", staging in proptest::bool::ANY) {
            let channel = if staging { ReleaseChannel::Staging } else { ReleaseChannel::Production };
            let once = resolve_drive_base_url(channel, true, Some(raw));
            let twice = resolve_drive_base_url(channel, true, Some(once.clone()));
            prop_assert_eq!(once, twice);
        }
    }

    /// Helper: stamp a path the way the mint does before reading it.
    async fn stamp_of(path: &Path) -> SourceStamp {
        stamp(&tokio::fs::metadata(path).await.expect("stat"))
    }

    /// The production shape this exists for: a download that resumes while the
    /// share is being encrypted and uploaded. hcfs-client only sees the window
    /// it reads in; this widens the refusal to the whole mint.
    #[tokio::test]
    async fn source_moved_detects_a_file_that_grew_during_the_mint() {
        let dir = TempDir::new().expect("tempdir");
        let file = dir.path().join("qa-build.zip");
        std::fs::write(&file, vec![0u8; 4_194_304]).expect("write prefix");
        let before = stamp_of(&file).await;

        std::fs::write(&file, vec![0u8; 6_765_321]).expect("download resumes");
        assert!(source_moved(&file, before).await);
    }

    // A same-length in-place rewrite is the other case the stamp catches, via
    // its mtime half. Not tested here on purpose: forcing it needs either a
    // `filetime` dev-dependency for one assertion, or a sleep long enough to
    // clear the coarsest filesystem timestamp granularity across three OS
    // lanes. The predicate itself is `hcfs_client::drive::content_changed`,
    // whose own tests already pin the mtime arm
    // (`content_changed_when_mtime_moves`); what is worth testing here is the
    // stat-and-compare wiring around it, which the cases either side do.

    #[tokio::test]
    async fn source_moved_is_false_for_a_file_nobody_touched() {
        let dir = TempDir::new().expect("tempdir");
        let file = dir.path().join("settled.bin");
        std::fs::write(&file, vec![7u8; 1_024]).expect("write");
        let before = stamp_of(&file).await;

        assert!(
            !source_moved(&file, before).await,
            "an untouched source must not fail the share it was read for",
        );
    }

    /// A vanished source is not evidence the bytes we uploaded were wrong, and
    /// refusing here would fail a share the user legitimately asked for after
    /// they moved the file.
    #[tokio::test]
    async fn source_moved_is_false_when_the_path_can_no_longer_be_read() {
        let dir = TempDir::new().expect("tempdir");
        let file = dir.path().join("gone.bin");
        std::fs::write(&file, b"transient").expect("write");
        let before = stamp_of(&file).await;
        std::fs::remove_file(&file).expect("remove");

        assert!(!source_moved(&file, before).await);
    }

    const PRODUCTION_DRIVE: &str = "https://drive.hippius.com";
    const STAGING_DRIVE: &str = "https://drive.hippicode.com";

    #[test]
    fn drive_base_url_defaults_when_override_absent_or_blank() {
        let dev = true;
        assert_eq!(resolve_drive_base_url(ReleaseChannel::Production, dev, None), PRODUCTION_DRIVE);
        // A set-but-empty / whitespace-only env value is a no-op, not a broken base.
        assert_eq!(
            resolve_drive_base_url(ReleaseChannel::Production, dev, Some(String::new())),
            PRODUCTION_DRIVE
        );
        assert_eq!(
            resolve_drive_base_url(ReleaseChannel::Production, dev, Some("   ".into())),
            PRODUCTION_DRIVE
        );
        // A value that is only slashes trims to empty → still the default.
        assert_eq!(
            resolve_drive_base_url(ReleaseChannel::Production, dev, Some("/".into())),
            PRODUCTION_DRIVE
        );
    }

    #[test]
    fn drive_base_url_uses_override_and_normalizes_it() {
        assert_eq!(
            resolve_drive_base_url(ReleaseChannel::Production, true, Some("https://drive.example.dev".into())),
            "https://drive.example.dev"
        );
        // Surrounding whitespace and trailing slashes are stripped so callers can
        // append `/share/<token>` without doubling the separator.
        assert_eq!(
            resolve_drive_base_url(ReleaseChannel::Production, true, Some("  https://drive.example.dev///  ".into())),
            "https://drive.example.dev"
        );
    }

    /// Links open in the Drive web app: production Drive on every public lane,
    /// the staging deployment on staging. Never the console.
    #[test]
    fn each_channel_mints_at_its_drive_by_default() {
        for (channel, expected) in [
            (ReleaseChannel::Production, PRODUCTION_DRIVE),
            (ReleaseChannel::Beta, PRODUCTION_DRIVE),
            (ReleaseChannel::Staging, STAGING_DRIVE),
        ] {
            assert_eq!(resolve_drive_base_url(channel, false, None), expected, "{channel:?}");
        }
    }

    /// Staging keeps the override so an internal build can still be pointed at
    /// another deployment (a local Drive, or the console) deliberately.
    #[test]
    fn a_staging_build_can_still_be_repointed() {
        assert_eq!(
            resolve_drive_base_url(ReleaseChannel::Staging, false, Some("https://console.example.dev".into())),
            "https://console.example.dev"
        );
    }

    #[test]
    fn release_builds_ignore_the_override() {
        // A RELEASE binary on a public lane always mints prod links — a stray
        // override in a bundled .env must not repoint it (the pre-channel
        // design's standing release hazard). Beta is a public lane shipped to
        // real users, so it is bound by this too, not by staging's looser rule.
        for channel in [ReleaseChannel::Production, ReleaseChannel::Beta] {
            assert_eq!(
                resolve_drive_base_url(channel, false, Some("https://console.hippicode.com".into())),
                PRODUCTION_DRIVE,
                "{channel:?} is a release lane and must ignore the override"
            );
        }
    }

    /// `HIPPIUS_DRIVE_BASE_URL` wins; the older `HIPPIUS_CONSOLE_BASE_URL` is
    /// still read when the new name is absent or blank, so an existing `.env`
    /// keeps working.
    #[test]
    fn the_old_override_name_is_still_read() {
        let new = || Some("https://drive.example.dev".to_string());
        let old = || Some("https://console.example.dev".to_string());
        assert_eq!(pick_drive_override(new(), old()), new());
        assert_eq!(pick_drive_override(None, old()), old());
        assert_eq!(pick_drive_override(Some("  ".into()), old()), old());
        assert_eq!(pick_drive_override(new(), None), new());
        assert_eq!(pick_drive_override(None, None), None);
    }

    /// Wire-contract pin for the FOREIGN `hcfs_client::client::share::ShareProgress`,
    /// which `share_progress_forwarder` rides straight onto a `Channel<ShareProgress>`
    /// to the webview — no desktop adapter. The FE `shares.ts` reads `{bytesDone,
    /// bytesTotal, phase}` and its own doc comment says the casing "must not drift
    /// from the backend serde derive", yet nothing pinned it. `ShareProgress` is
    /// `#[serde(rename_all = "camelCase")]`; this pins the keys. AUDIT gap H5.
    #[test]
    fn share_progress_pins_wire_shape() {
        use hcfs_client::client::share::{SharePhase, ShareProgress};
        use std::collections::BTreeSet;

        let update = ShareProgress {
            phase: SharePhase::Uploading,
            bytes_done: 10,
            bytes_total: 20,
        };
        let json = serde_json::to_value(update).expect("serialize ShareProgress");
        let keys: BTreeSet<String> = json.as_object().expect("object").keys().cloned().collect();
        let expected: BTreeSet<String> = ["bytesDone", "bytesTotal", "phase"].into_iter().map(String::from).collect();
        assert_eq!(
            keys, expected,
            "ShareProgress wire keys drifted — FE shares.ts reads bytesDone/bytesTotal/phase"
        );
    }

    /// The `SharePhase` variant strings drive the FE share-progress bar's label
    /// (`shares.ts::SharePhase = "encrypting" | "uploading" | "finalizing"`). A
    /// rename in hcfs would break the bar silently. `#[serde(rename_all =
    /// "lowercase")]`, pinned here. AUDIT gap H5.
    #[test]
    fn share_phase_pins_wire_strings() {
        use hcfs_client::client::share::SharePhase;

        let cases = [
            (SharePhase::Encrypting, "encrypting"),
            (SharePhase::Uploading, "uploading"),
            (SharePhase::Finalizing, "finalizing"),
        ];
        for (phase, wire) in cases {
            let json = serde_json::to_value(phase).expect("serialize SharePhase");
            assert_eq!(
                json,
                serde_json::Value::String(wire.to_string()),
                "SharePhase wire string drifted (expected {wire})"
            );
        }
    }

    /// Extract the `{ ... }` body of the first fn whose declaration contains
    /// `sig`, by brace matching. Same static-invariant style as `sync::folders`
    /// uses for teardown ordering — the reshare ordering is impractical to
    /// exercise end-to-end (real account client + server) in a unit test.
    fn fn_body<'a>(src: &'a str, sig: &str) -> &'a str {
        let sig_idx = src.find(sig).expect("fn declaration present");
        let body_start = src[sig_idx..].find('{').expect("fn body opens") + sig_idx;
        let mut depth = 0usize;
        let mut body_end = body_start;
        for (i, ch) in src[body_start..].char_indices() {
            match ch {
                '{' => depth += 1,
                '}' => {
                    depth -= 1;
                    if depth == 0 {
                        body_end = body_start + i;
                        break;
                    }
                }
                _ => {}
            }
        }
        &src[body_start..=body_end]
    }

    /// `hcfs_list_shares` must build every row's URL through
    /// `build_share_url_for`, which dispatches on the stored `ShareSecret`
    /// variant — never through the raw `build_share_url`, which takes a key
    /// and can only ever produce a password-free `#k=` link.
    ///
    /// This is a source-text pin because the failure it guards is invisible
    /// to a type check: `build_share_url` still exists and still compiles
    /// here, it just silently hands out a public link for a
    /// password-protected share. That was the original defect — the Shares
    /// page offered a Copy button that bypassed the password — and a
    /// well-meaning "simplification" back to the direct call would
    /// reintroduce it with no test failing.
    #[test]
    fn list_shares_never_builds_a_url_from_a_raw_key() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/shares/commands.rs")).expect("read commands.rs");
        let body = fn_body(&src, "pub async fn hcfs_list_shares(");
        assert!(
            body.contains("build_share_url_for("),
            "hcfs_list_shares must rebuild URLs via build_share_url_for so a private \
             share can only ever yield its #p= link",
        );
        // `build_share_url_for(` contains `build_share_url` as a prefix, so
        // strip the correct calls before looking for a bare one.
        let without_correct_calls = body.replace("build_share_url_for(", "");
        assert!(
            !without_correct_calls.contains("build_share_url("),
            "hcfs_list_shares must NOT call build_share_url directly — that takes a raw \
             key and would emit a password-free #k= link for a password-protected share",
        );
    }

    /// Every path that uploads a share copy must run the storage gate on the
    /// copy's real size, after that size is known. A `0` here re-opens the
    /// bug where a share was judged as free storage the server then billed;
    /// a gate placed before the stat has no size to pass.
    #[test]
    fn every_share_upload_is_gated_on_its_plaintext_size() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/shares/commands.rs")).expect("read commands.rs");
        const GATE: &str = "require_eligible(state, account_id, InsufficientCreditsAction::Sharing, plaintext_size)";

        for sig in [
            "async fn create_share_inner(",
            "async fn share_external_file_reporting_link(",
            "async fn mint_remote_share_at(",
        ] {
            let body = fn_body(&src, sig);
            let size_known = body
                .find("let plaintext_size = metadata.len();")
                .unwrap_or_else(|| panic!("{sig} stats its source"));
            let gated = body.find(GATE).unwrap_or_else(|| panic!("{sig} must gate on the plaintext size"));
            assert!(size_known < gated, "{sig} must gate AFTER the size is known, not before");
        }
    }

    /// A zero-byte gate is never the ONLY gate on a share, and exists in one
    /// place: the pre-download probe in `create_remote_share_inner`, which
    /// spares an already-refused account a download the sized gate would
    /// then throw away. Anywhere else it would judge a share as free storage
    /// the server then bills.
    ///
    /// Scans the production half of the file only: this test names the
    /// needle it hunts, so an unbounded scan would find itself and fail
    /// forever (the same trap `enablement.rs`'s pins guard against).
    #[test]
    fn a_zero_byte_gate_exists_only_as_the_remote_predownload_probe() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/shares/commands.rs")).expect("read commands.rs");
        let tests_start = src.find("#[cfg(test)]\nmod tests").expect("test module follows the production code");
        let production = &src[..tests_start];
        const ZERO_GATE: &str = "InsufficientCreditsAction::Sharing, 0)";

        assert_eq!(
            production.matches(ZERO_GATE).count(),
            1,
            "exactly one zero-byte probe, in create_remote_share_inner"
        );
        let body = fn_body(production, "async fn create_remote_share_inner(");
        let probe = body.find(ZERO_GATE).expect("the probe lives in create_remote_share_inner");
        let download = body.find("mint_remote_share_at(").expect("the mint follows");
        assert!(probe < download, "the probe must run before the download it exists to spare");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn resolve_rejects_absolute_paths() {
        let dir = TempDir::new().expect("tempdir");
        let err = resolve_inside_sync_root(dir.path(), "/etc/passwd").await.unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn resolve_rejects_parent_dir_components() {
        let dir = TempDir::new().expect("tempdir");
        let err = resolve_inside_sync_root(dir.path(), "../sibling.txt").await.unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn resolve_accepts_nested_path_inside_root() {
        let dir = TempDir::new().expect("tempdir");
        let nested = dir.path().join("sub/deep");
        tokio::fs::create_dir_all(&nested).await.expect("mkdir");
        let target = nested.join("file.txt");
        tokio::fs::write(&target, b"hello").await.expect("write");
        let resolved = resolve_inside_sync_root(dir.path(), "sub/deep/file.txt").await.expect("resolve");
        // Compare canonical forms so macOS `/private/var` symlinks etc don't
        // make the equality test brittle.
        let expected = tokio::fs::canonicalize(&target).await.expect("canon");
        assert_eq!(resolved, expected);
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn resolve_rejects_missing_file() {
        let dir = TempDir::new().expect("tempdir");
        let err = resolve_inside_sync_root(dir.path(), "missing.txt").await.unwrap_err();
        assert!(matches!(err, AppError::Validation(_)));
    }

    // ─── Boundary parsing ──────────────────────────────────────────────────

    #[test]
    fn parse_ttl_accepts_exactly_the_server_presets() {
        use hcfs_client::client::share::ShareTtl;
        assert_eq!(parse_ttl("24h").expect("24h"), ShareTtl::Hours24);
        assert_eq!(parse_ttl("7d").expect("7d"), ShareTtl::Days7);
        assert_eq!(parse_ttl("30d").expect("30d"), ShareTtl::Days30);
        assert_eq!(parse_ttl("never").expect("never"), ShareTtl::Never);
    }

    /// A typo must be a typed rejection, never a silent default. Falling back
    /// to `never` would leave a permanent link the user never asked for;
    /// falling back to `24h` would silently shorten one they did.
    #[test]
    fn parse_ttl_rejects_anything_else() {
        for bad in ["", "48h", "1d", "forever", "NEVER", " 24h ", "0"] {
            let err = parse_ttl(bad).expect_err("must reject");
            assert!(matches!(err, AppError::Validation(_)), "{bad:?} → {err:?}");
        }
    }

    #[test]
    fn share_choice_parses_public_without_a_password() {
        let choice = ShareChoice::parse("public", None).expect("public");
        assert!(matches!(choice, ShareChoice::Public));
        assert_eq!(choice.password(), None);
    }

    /// A password sent alongside "public" is dropped rather than honoured:
    /// the user chose a public link, and silently protecting it would produce
    /// a link nobody can open.
    #[test]
    fn share_choice_ignores_a_password_on_the_public_branch() {
        let choice = ShareChoice::parse("public", Some("correct horse battery".into())).expect("public");
        assert_eq!(choice.password(), None);
        assert_eq!(choice.into_password(), None);
    }

    #[test]
    fn share_choice_generates_a_password_when_none_is_supplied() {
        let choice = ShareChoice::parse("private", None).expect("private");
        let password = choice.password().expect("private must carry a password").to_owned();
        assert!(
            validate_share_password(&password).is_ok(),
            "a generated password must satisfy our own rule, got {password:?}",
        );
        // Two draws must differ, or every private share would share one password.
        let other = ShareChoice::parse("private", None).expect("private");
        assert_ne!(Some(password.as_str()), other.password());
    }

    #[test]
    fn share_choice_keeps_a_caller_supplied_password() {
        let choice = ShareChoice::parse("private", Some("correct horse battery".into())).expect("private");
        assert_eq!(choice.password(), Some("correct horse battery"));
    }

    /// Password strength is decided in Rust, not by the frontend — an IPC
    /// caller that skips the UI must hit the same floor.
    #[test]
    fn share_choice_rejects_a_weak_supplied_password() {
        for weak in ["", "a", "short", "1234567"] {
            let err = ShareChoice::parse("private", Some(weak.into())).expect_err("must reject");
            assert!(matches!(err, AppError::Validation(_)), "{weak:?} → {err:?}");
        }
    }

    #[test]
    fn share_choice_rejects_an_unknown_visibility() {
        for bad in ["", "Public", "PRIVATE", "anyone", "protected", " public "] {
            let err = ShareChoice::parse(bad, None).expect_err("must reject");
            assert!(matches!(err, AppError::Validation(_)), "{bad:?} → {err:?}");
        }
    }

    // ─── Folder-share mint helpers ─────────────────────────────────────────

    #[test]
    fn folder_share_path_prefix_trims_and_accepts_drive_relative_paths() {
        assert_eq!(folder_share_path_prefix("").expect("root"), "");
        assert_eq!(folder_share_path_prefix("photos").expect("flat"), "photos");
        assert_eq!(folder_share_path_prefix("trips/photos").expect("nested"), "trips/photos");
        // A stray separator must not change WHICH folder is shared, and "/"
        // alone collapses to the whole-drive prefix rather than being refused
        // as an absolute path.
        assert_eq!(folder_share_path_prefix("/photos/").expect("trimmed"), "photos");
        assert_eq!(folder_share_path_prefix("/").expect("bare slash"), "");
    }

    /// The wire must never see a path that could name anything outside the
    /// drive — same refusal set as `resolve_inside_sync_root`, minus the disk.
    #[test]
    fn folder_share_path_prefix_rejects_escaping_components() {
        for bad in ["..", "../outside", "a/../b", "./a"] {
            let err = folder_share_path_prefix(bad).expect_err("must reject");
            assert!(matches!(err, AppError::Validation(_)), "{bad:?} → {err:?}");
        }
    }

    /// Last path segment for a nested folder, the drive label at root — the
    /// console mint's `displayName` rule, mirrored so the recipient page
    /// titles itself the same regardless of which client minted the link.
    #[test]
    fn folder_share_display_name_mirrors_the_console_choice() {
        assert_eq!(folder_share_display_name("Drive", ""), "Drive");
        assert_eq!(folder_share_display_name("Drive", "photos"), "photos");
        assert_eq!(folder_share_display_name("Drive", "trips/photos"), "photos");
    }

    /// `folder_not_found` is the one create failure the user can fix (sync
    /// the drive first), so it must surface as showable Validation text; the
    /// indistinct transport failures stay `Hcfs`.
    #[test]
    fn folder_share_errors_map_onto_the_app_taxonomy() {
        use hcfs_client::client::folder_share::FolderShareError;

        let err = map_folder_share_error(FolderShareError::FolderNotRegistered);
        assert!(matches!(err, AppError::Validation(_)), "got {err:?}");

        let err = map_folder_share_error(FolderShareError::NotFound);
        assert!(matches!(err, AppError::Hcfs(_)), "got {err:?}");

        let err = map_folder_share_error(FolderShareError::MissingFolderHash);
        assert!(matches!(err, AppError::Hcfs(_)), "got {err:?}");
    }

    // ─── Folder-share listing resolution ───────────────────────────────────

    fn mk_folder_row(token_hash: &str, path_prefix: &str) -> FolderShareListItem {
        FolderShareListItem {
            token_hash: token_hash.to_string(),
            folder_hash: "abcdef0123456789".to_string(),
            path_prefix: path_prefix.to_string(),
            display_name: "Photos".to_string(),
            // New upstream field (hcfs #457/#458 sealed invite tokens); the
            // listing-resolution tests do not exercise it.
            owner_wrap: None,
            // A drive folder link: these resolution tests predate uploaded
            // copies, whose rows the listing labels `Upload`.
            source: FolderShareSource::Drive,
            // A pre-#665 drive link: the format every row had before
            // link-secret links, and the one a reshare replaces.
            link_format: FolderLinkFormat::Legacy,
            created_at: Utc::now(),
            expires_at: None,
            revoked_at: None,
        }
    }

    /// A reshare context that offers nothing: the resolution tests below do
    /// not exercise the offer.
    fn no_reshare() -> ReshareContext {
        ReshareContext {
            envelopes: false,
            origins: std::collections::HashSet::new(),
            now: Utc::now(),
        }
    }

    /// Wire pin for the listing row the FE consumes: exactly the server
    /// fields camelCased plus the three resolution fields. The shares
    /// page and the (folderHash, pathPrefix) badge identity read these keys.
    #[test]
    fn folder_share_summary_pins_wire_shape() {
        use std::collections::BTreeSet;

        let summary = FolderShareSummary {
            token_hash: "ab".repeat(32),
            folder_hash: "abcdef0123456789".to_string(),
            path_prefix: "photos".to_string(),
            display_name: "Photos".to_string(),
            created_at: Utc::now().to_rfc3339(),
            expires_at: None,
            revoked_at: None,
            resolvable: true,
            share_token: Some("tok".to_string()),
            share_url: Some("https://x.io/share/folder/tok#k=AA".to_string()),
            is_private: Some(false),
            source: FolderShareOrigin::Drive,
            link_format: FolderLinkKind::Legacy,
            reshare_offered: false,
            paused: false,
            held: false,
        };
        let json = serde_json::to_value(&summary).expect("serialize FolderShareSummary");
        let keys: BTreeSet<String> = json.as_object().expect("object").keys().cloned().collect();
        let expected: BTreeSet<String> = [
            "tokenHash",
            "folderHash",
            "pathPrefix",
            "displayName",
            "createdAt",
            "expiresAt",
            "revokedAt",
            "resolvable",
            "shareToken",
            "shareUrl",
            "isPrivate",
            "source",
            "linkFormat",
            "reshareOffered",
            "paused",
            "held",
        ]
        .into_iter()
        .map(String::from)
        .collect();
        assert_eq!(keys, expected, "FolderShareSummary wire keys drifted — FE shares.ts reads these");
    }

    /// The Drive Trash pause reaches the FE on the row the server marked,
    /// `held` with it, and never on a revoked row or one the server said
    /// nothing about.
    #[test]
    fn a_paused_listing_row_reaches_the_fe_paused() {
        let mut revoked = mk_folder_row(&"c".repeat(64), "old");
        revoked.revoked_at = Some(Utc::now());
        let rows = vec![
            mk_folder_row(&"a".repeat(64), "trip"),
            mk_folder_row(&"b".repeat(64), "team"),
            revoked,
            mk_folder_row(&"d".repeat(64), "live"),
        ];
        let body = serde_json::json!([
            { "token_hash": "a".repeat(64), "paused": true, "held": false },
            { "token_hash": "b".repeat(64), "paused": true, "held": true },
            { "token_hash": "c".repeat(64), "paused": true, "held": false },
            { "token_hash": "d".repeat(64) },
        ])
        .to_string();
        let mut out = resolve_folder_share_rows(rows, &HashMap::new(), "https://x.io", &no_reshare());
        super::super::link_pause::apply_pauses(&mut out, &super::super::link_pause::parse_pauses(&body));
        let state: Vec<(bool, bool)> = out.iter().map(|r| (r.paused, r.held)).collect();
        assert_eq!(state, [(true, false), (true, true), (false, false), (false, false)]);
        let json = serde_json::to_value(&out[1]).expect("serialize");
        assert_eq!((json["paused"].as_bool(), json["held"].as_bool()), (Some(true), Some(true)));
    }

    /// An uploaded-copy row reaches the FE as `"uploadedCopy"`: Rust picks
    /// the key the shares page labels and the badge index skips. A drive
    /// row stays `"drive"`.
    #[test]
    fn listing_rows_carry_their_source_to_the_fe() {
        let mut upload = mk_folder_row(&"cd".repeat(32), "");
        upload.source = FolderShareSource::Upload;
        upload.folder_hash = String::new();
        let rows = resolve_folder_share_rows(
            vec![mk_folder_row(&"ab".repeat(32), "photos"), upload],
            &HashMap::new(),
            "https://x.io",
            &no_reshare(),
        );

        let json = serde_json::to_value(&rows).expect("serialize");
        assert_eq!(json[0]["source"], "drive");
        assert_eq!(json[1]["source"], "uploadedCopy");
        assert_eq!(json[1]["folderHash"], "", "an uploaded copy names no drive folder");
        assert_eq!(json[1]["pathPrefix"], "");
    }

    /// The resolution rules in one place: a hash with a stored token
    /// resolves (token + URL + privateness from the secret), a foreign
    /// hash comes back view-only, and a private secret can only ever
    /// rebuild its `#p=` link.
    #[test]
    fn resolve_folder_share_rows_joins_rows_to_stored_tokens() {
        use hcfs_client::client::folder_share::build_folder_share_url;

        let public_key = [7u8; 32];
        let secrets: HashMap<String, (String, ShareSecret)> = [
            (
                folder_share_token_hash("tok-pub"),
                ("tok-pub".to_string(), ShareSecret::Public(public_key)),
            ),
            (
                folder_share_token_hash("tok-priv"),
                ("tok-priv".to_string(), ShareSecret::Private(vec![2u8; 89])),
            ),
        ]
        .into_iter()
        .collect();

        let rows = vec![
            mk_folder_row(&folder_share_token_hash("tok-pub"), "photos"),
            mk_folder_row(&folder_share_token_hash("tok-priv"), ""),
            mk_folder_row(&folder_share_token_hash("minted-on-another-device"), "docs"),
        ];
        let out = resolve_folder_share_rows(rows, &secrets, "https://console.example.com", &no_reshare());
        assert_eq!(out.len(), 3);

        let public = &out[0];
        assert!(public.resolvable);
        assert_eq!(public.share_token.as_deref(), Some("tok-pub"));
        assert_eq!(
            public.share_url.as_deref(),
            Some(build_folder_share_url("https://console.example.com", "tok-pub", &hcfs_crypto::FileKey::from_bytes(public_key)).as_str()),
        );
        assert_eq!(public.is_private, Some(false));
        assert_eq!(public.path_prefix, "photos");

        let private = &out[1];
        assert!(private.resolvable);
        assert_eq!(private.is_private, Some(true));
        let url = private.share_url.as_deref().expect("private row rebuilds a URL");
        assert!(url.contains("#p="), "private secret must yield its #p= link: {url}");
        assert!(!url.contains("#k="), "private secret must never yield a #k= link: {url}");

        let foreign = &out[2];
        assert!(!foreign.resolvable, "a hash with no stored token is view-only");
        assert_eq!(foreign.share_token, None);
        assert_eq!(foreign.share_url, None);
        // Protection is unknown without the secret — `None`, never a
        // fabricated `false` that would label a protected share "public".
        assert_eq!(foreign.is_private, None);
        assert_eq!(foreign.folder_hash, "abcdef0123456789", "identity fields survive for the badge");
        assert_eq!(foreign.path_prefix, "docs");
    }

    /// Rust picks the format key the shares page reads; hcfs-client's own
    /// `Unknown` (a server without the field) stays unknown, never legacy.
    #[test]
    fn link_formats_reach_the_fe_as_desktop_keys() {
        for (format, wire) in [
            (FolderLinkFormat::Envelope, "linkSecret"),
            (FolderLinkFormat::Legacy, "legacy"),
            (FolderLinkFormat::OwnKey, "ownKey"),
            (FolderLinkFormat::Unknown, "unknown"),
        ] {
            let kind = FolderLinkKind::from(format);
            assert_eq!(serde_json::to_value(kind).expect("serialize"), wire, "{format:?}");
        }
    }

    /// A link-secret row rebuilds its `#s=` / `#sp=` link from the stored
    /// secret and never a `#k=` / `#p=` one, which would put the link secret
    /// where a recipient expects the drive key.
    #[test]
    fn a_link_secret_row_rebuilds_its_link_secret_url() {
        let secrets: HashMap<String, (String, ShareSecret)> = [
            (
                folder_share_token_hash("tok-s"),
                ("tok-s".to_string(), ShareSecret::FolderLink([3u8; 32])),
            ),
            (
                folder_share_token_hash("tok-sp"),
                ("tok-sp".to_string(), ShareSecret::FolderLinkPrivate(vec![4u8; 89])),
            ),
        ]
        .into_iter()
        .collect();
        let mut public = mk_folder_row(&folder_share_token_hash("tok-s"), "photos");
        public.link_format = FolderLinkFormat::Envelope;
        let mut private = mk_folder_row(&folder_share_token_hash("tok-sp"), "photos");
        private.link_format = FolderLinkFormat::Envelope;

        let out = resolve_folder_share_rows(vec![public, private], &secrets, "https://x.io", &no_reshare());
        let public_url = out[0].share_url.as_deref().expect("public url");
        assert!(public_url.contains("#s=") && !public_url.contains("#k="), "{public_url}");
        let private_url = out[1].share_url.as_deref().expect("private url");
        assert!(private_url.contains("#sp=") && !private_url.contains("#p="), "{private_url}");
        assert_eq!(out[1].is_private, Some(true));
        assert_eq!(out[0].link_format, FolderLinkKind::LinkSecret);
    }

    /// A file link secret never resolves a folder row, even under a token
    /// whose hash the folder listing names: it would put a file link's secret
    /// in a `/share/folder/` link (thenervelab/hcfs#1253).
    #[test]
    fn a_file_link_secret_never_resolves_a_folder_row() {
        for secret in [ShareSecret::FileLink([3u8; 32]), ShareSecret::FileLinkPrivate(vec![4u8; 89])] {
            let secrets: HashMap<String, (String, ShareSecret)> =
                [(folder_share_token_hash("tok-f"), ("tok-f".to_string(), secret))].into_iter().collect();
            let row = mk_folder_row(&folder_share_token_hash("tok-f"), "photos");

            let out = resolve_folder_share_rows(vec![row], &secrets, "https://x.io", &no_reshare());
            assert!(!out[0].resolvable);
            assert_eq!(out[0].share_token, None);
            assert_eq!(out[0].share_url, None);
            assert_eq!(out[0].is_private, None);
        }
    }

    /// The reshare offer: only a live legacy drive link, minted here, on a
    /// server that serves link envelopes. Each condition alone withholds it.
    #[test]
    fn reshare_is_offered_only_for_a_live_legacy_drive_link_minted_here() {
        let now = Utc::now();
        let row = mk_folder_row(&"ab".repeat(32), "photos");
        assert!(reshare_offered(&row, true, true, now));

        assert!(
            !reshare_offered(&row, false, true, now),
            "a server without envelopes would mint another legacy link"
        );
        assert!(!reshare_offered(&row, true, false, now), "a link minted elsewhere names no folder here");

        let mut revoked = row.clone();
        revoked.revoked_at = Some(now);
        assert!(!reshare_offered(&revoked, true, true, now));

        let mut expired = row.clone();
        expired.expires_at = Some(now - chrono::Duration::seconds(1));
        assert!(!reshare_offered(&expired, true, true, now));
        let mut dated = row.clone();
        dated.expires_at = Some(now + chrono::Duration::hours(1));
        assert!(reshare_offered(&dated, true, true, now), "a dated live link is offered");

        for format in [FolderLinkFormat::Envelope, FolderLinkFormat::OwnKey, FolderLinkFormat::Unknown] {
            let mut other = row.clone();
            other.link_format = format;
            assert!(!reshare_offered(&other, true, true, now), "{format:?}");
        }

        let mut upload = row;
        upload.source = FolderShareSource::Upload;
        assert!(!reshare_offered(&upload, true, true, now), "an uploaded copy never carried the drive key");
    }

    /// A reshare never ends sooner than the link it replaces, and never
    /// turns a dated link into one that never expires.
    #[test]
    fn reshare_ttl_covers_what_the_old_link_had_left() {
        let now = Utc::now();
        let at = |d: chrono::Duration| Some(now + d);
        assert_eq!(reshare_ttl(None, now), ShareTtl::Never);
        assert_eq!(reshare_ttl(at(chrono::Duration::hours(3)), now), ShareTtl::Hours24);
        assert_eq!(reshare_ttl(at(chrono::Duration::hours(24)), now), ShareTtl::Hours24);
        assert_eq!(reshare_ttl(at(chrono::Duration::hours(25)), now), ShareTtl::Days7);
        assert_eq!(reshare_ttl(at(chrono::Duration::days(7)), now), ShareTtl::Days7);
        assert_eq!(reshare_ttl(at(chrono::Duration::days(8)), now), ShareTtl::Days30);
        assert_eq!(reshare_ttl(at(chrono::Duration::days(90)), now), ShareTtl::Days30);
    }

    /// An own drive's stored prefix is minted as is; a folder-grant label's
    /// stored prefix carries the grant's root, which the mint adds back.
    #[test]
    fn a_stored_prefix_maps_back_to_the_path_the_mint_takes() {
        assert_eq!(mint_path_for_prefix("photo-drive", "a/b").expect("own"), "a/b");
        assert_eq!(mint_path_for_prefix("photo-drive", "").expect("own root"), "");

        // `grant:<owner>~<hash>~<hex of the granted folder>`, rooted at `team/docs`.
        let grant = format!("grant:5Owner~abcdef0123456789~{}", hex::encode("team/docs"));
        assert_eq!(mint_path_for_prefix(&grant, "team/docs").expect("grant root"), "");
        assert_eq!(mint_path_for_prefix(&grant, "team/docs/q3").expect("inside grant"), "q3");
        assert_eq!(
            crate::sync::identity::rooted_path(&grant, &mint_path_for_prefix(&grant, "team/docs/q3").expect("inside")),
            "team/docs/q3",
            "the mint roots the path back to the stored prefix"
        );
        assert!(
            mint_path_for_prefix(&grant, "team/docsx").is_err(),
            "a sibling that shares a prefix is not inside"
        );
        assert!(mint_path_for_prefix(&grant, "other").is_err());
    }

    /// Dead rows pass through with their timestamps intact — the listing
    /// retains revoked/expired rows until the server reaper sweeps them,
    /// and the FE renders the dead state from `revokedAt`/`expiresAt`.
    #[test]
    fn resolve_folder_share_rows_keeps_dead_state_timestamps() {
        let now = Utc::now();
        let mut row = mk_folder_row(&folder_share_token_hash("tok"), "photos");
        row.expires_at = Some(now);
        row.revoked_at = Some(now);
        let out = resolve_folder_share_rows(vec![row], &HashMap::new(), "https://x.io", &no_reshare());
        assert_eq!(out[0].expires_at.as_deref(), Some(now.to_rfc3339().as_str()));
        assert_eq!(out[0].revoked_at.as_deref(), Some(now.to_rfc3339().as_str()));
    }

    /// End-to-end over the real keystore: a token minted into a temp
    /// `SqliteShareKeystore` must come back keyed by exactly the blake3
    /// hex the server's listing would carry for it.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn folder_share_secrets_by_hash_resolves_a_minted_token() {
        use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
        use std::str::FromStr;

        let dir = TempDir::new().expect("tempdir");
        let db_path = dir.path().join("test.db");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");

        let keystore = SqliteShareKeystore::for_account(pool, TEST_ACCOUNT, super::super::keystore::test_seal(TEST_ACCOUNT));
        let secret = ShareSecret::Public([9u8; 32]);
        keystore.put("minted-token", &secret).expect("put");

        let by_hash = folder_share_secrets_by_hash(&keystore).expect("scan");
        let (token, stored) = by_hash.get(&folder_share_token_hash("minted-token")).expect("hash must match");
        assert_eq!(token, "minted-token");
        assert_eq!(stored, &secret);
    }

    /// Same source-text pin as `list_shares_never_builds_a_url_from_a_raw_key`,
    /// for the folder listing's URL rebuild: `resolve_folder_share_rows` must
    /// go through `build_folder_share_url_for` (variant dispatch), never the
    /// raw-key `build_folder_share_url`, which can only emit a `#k=` link.
    #[test]
    fn folder_listing_never_builds_a_url_from_a_raw_key() {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/shares/commands.rs")).expect("read commands.rs");
        let body = fn_body(&src, "fn resolve_folder_share_rows(");
        assert!(
            body.contains("build_folder_share_url_for("),
            "resolve_folder_share_rows must rebuild URLs via build_folder_share_url_for so a \
             password-protected folder share can only ever yield its #p= link",
        );
        let without_correct_calls = body.replace("build_folder_share_url_for(", "");
        assert!(
            !without_correct_calls.contains("build_folder_share_url("),
            "resolve_folder_share_rows must NOT call build_folder_share_url directly — that takes \
             a raw key and would emit a password-free #k= link for a password-protected share",
        );
    }

    // ── Folder shares inside somebody else's drive (hcfs #458) ────────────

    #[test]
    fn a_member_folder_share_needs_the_capability_and_write_access() {
        assert!(member_folder_share_refusal(false, Some(("writer", false))).is_some(), "old server");
        assert!(member_folder_share_refusal(true, None).is_some(), "not a member");
        assert!(member_folder_share_refusal(true, Some(("reader", false))).is_some(), "a Viewer");
        assert!(member_folder_share_refusal(true, Some(("writer", true))).is_some(), "frozen drive");
        assert!(member_folder_share_refusal(true, Some(("manager", true))).is_some(), "frozen drive");
        assert_eq!(member_folder_share_refusal(true, Some(("writer", false))), None);
        assert_eq!(member_folder_share_refusal(true, Some(("manager", false))), None);
        // An unknown role degrades to "no", never to management.
        assert!(member_folder_share_refusal(true, Some(("owner", false))).is_some());
    }

    fn memberships(json: serde_json::Value) -> hcfs_shared::network::DriveMembershipsResponse {
        serde_json::from_value(json).expect("memberships fixture")
    }

    #[test]
    fn access_comes_from_the_membership_first_then_a_covering_grant() {
        let resp = memberships(serde_json::json!({
            "memberships": [{
                "owner_ss58": "5O", "folder_hash": "h1", "role": "writer", "grant_blob": "",
                "display_label": "d", "created_at": "t", "frozen": true
            }],
            "folder_grants": [{
                "owner_ss58": "5O", "folder_hash": "h2", "display_label": "d", "path_prefix": "Clients/ACME",
                "role": "writer", "grant_blob": "", "created_at": "t"
            }]
        }));
        assert_eq!(member_access_for(&resp, "5O", "h1", "any"), Some(("writer".into(), true)));
        assert_eq!(member_access_for(&resp, "5O", "h2", "Clients/ACME/x"), Some(("writer".into(), false)));
        assert_eq!(member_access_for(&resp, "5O", "h2", "Clients"), None, "above the grant is out of reach");
        assert_eq!(member_access_for(&resp, "5Other", "h1", "any"), None, "hash alone never matches");
    }

    /// A Manager shares a folder by link like an Editor; an unknown role
    /// reads as a Viewer and is refused.
    #[test]
    fn a_manager_shares_a_folder_and_an_unknown_role_does_not() {
        let resp = memberships(serde_json::json!({
            "memberships": [
                {"owner_ss58":"5O","folder_hash":"h1","role":"manager","grant_blob":"","display_label":"d","created_at":"t"},
                {"owner_ss58":"5O","folder_hash":"h2","role":"admin","grant_blob":"","display_label":"d","created_at":"t"}
            ],
            "folder_grants": []
        }));
        let access = member_access_for(&resp, "5O", "h1", "any");
        assert_eq!(access, Some(("manager".into(), false)));
        let (role, frozen) = access.expect("member");
        assert_eq!(member_folder_share_refusal(true, Some((role.as_str(), frozen))), None);
        let (role, frozen) = member_access_for(&resp, "5O", "h2", "any").expect("member");
        assert_eq!(role, "reader");
        assert!(member_folder_share_refusal(true, Some((role.as_str(), frozen))).is_some());
    }

    #[test]
    fn a_refused_member_mint_is_worded_for_the_user() {
        assert!(matches!(
            map_member_folder_share_status(404, r#"{"error":"folder_not_found","message":"x"}"#),
            AppError::Validation(m) if m.contains("Editor or Manager")
        ));
        assert!(matches!(map_member_folder_share_status(404, ""), AppError::Validation(m) if m.contains("not enabled")));
        assert!(matches!(map_member_folder_share_status(403, ""), AppError::Auth(_)));
        assert!(matches!(map_member_folder_share_status(500, ""), AppError::Hcfs(_)));
    }

    /// A link whose key does not open here (a locked or another phrase) is
    /// not reported as a password link when its preview is turned on.
    #[test]
    fn a_preview_is_refused_as_a_password_link_only_for_one() {
        use super::{PREVIEW_KEY_NOT_HERE, PREVIEW_PASSWORD_LINK, preview_allowed_for};
        use hcfs_client::client::share::{ShareError, ShareSecret};
        let refused = |read| match preview_allowed_for(read) {
            Err(AppError::Validation(m)) => m,
            other => panic!("expected a refusal, got {other:?}"),
        };
        assert!(preview_allowed_for(Ok(Some(ShareSecret::Public([1u8; 32])))).is_ok());
        assert_eq!(refused(Ok(Some(ShareSecret::Private(vec![1u8; 89])))), PREVIEW_PASSWORD_LINK);
        assert_eq!(refused(Err(ShareError::Keystore("does not open".into()))), PREVIEW_KEY_NOT_HERE);
        assert_eq!(refused(Ok(None)), PREVIEW_KEY_NOT_HERE);
    }

    /// Turning a preview on while the Drive is locked here says to unlock,
    /// in Rust's words, never the generic "sign in again".
    #[expect(
        clippy::await_holding_lock,
        reason = "HOME_LOCK held so no master seal is found on disk; see test_helpers"
    )]
    // Multi-threaded: the keystore reads through `block_in_place`.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_preview_on_a_locked_drive_says_to_unlock() {
        let home = tempfile::TempDir::new().expect("home");
        let _home = crate::test_helpers::set_test_home(home.path());
        let opts = sqlx::sqlite::SqliteConnectOptions::new()
            .filename(home.path().join("p.db"))
            .create_if_missing(true);
        let pool = sqlx::sqlite::SqlitePoolOptions::new()
            .max_connections(1)
            .connect_with(opts)
            .await
            .expect("pool");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        let state = AppState::new();
        state.set_pool(pool);
        state
            .set_active_account("5PreviewLockedOwner", crate::auth::state::AuthCapabilities::default())
            .expect("account");
        match super::preview_key_allows(&state, "5PreviewLockedOwner", "abcdefghijabcdefghijab").await {
            Err(AppError::Validation(m)) => assert_eq!(m, super::PREVIEW_NEEDS_UNLOCK),
            other => panic!("expected the unlock sentence, got {other:?}"),
        }
        let other = super::preview_lock_refusal(AppError::Other("x".into()));
        assert!(matches!(other, AppError::Other(_)), "any other failure is passed on");
    }
}
