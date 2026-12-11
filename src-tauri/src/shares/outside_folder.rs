//! Share a folder that lives outside every synced drive as a link.
//!
//! An in-drive folder link reads the drive's server-side records; an
//! outside folder has none, so its files are uploaded as a copy under the
//! link's own key (hcfs-client `create_upload_folder_share`). The copy never
//! enters a drive and never shows in the user's Drive, and the server
//! deletes it when the link expires or is revoked. Recipients and the owner
//! listing treat the result like any other folder link.
//!
//! EVERY gate lives in [`share_outside_folder`], not in its caller. That is
//! the lesson `create_folder_share_inner` records: the Finder dispatcher
//! calls the funnel directly, and a guard one level up would not cover it.

use std::path::Path;

use hcfs_client::client::folder_share::{FolderShareError, UploadFolderShareOptions};
use hcfs_client::client::share::{ShareError, ShareKeystore, ShareProgressFn, ShareTtl};
use hcfs_shared::shares::MAX_UPLOAD_FOLDER_SHARE_FILE_CIPHERTEXT;
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

use crate::app_state::AppState;
use crate::billing::eligibility::{InsufficientCreditsAction, require_eligible};
use crate::error::{AppError, NotReadyKind, Result};
use crate::shares::SqliteShareKeystore;
use crate::shares::capabilities::fetch_capabilities;
use crate::shares::client::build_account_client;
use crate::shares::commands::{ShareChoice, ShareLink, drive_base_url};
use crate::shares::folder_scan::{FolderScan, ScanLimits, empty_folder_names_too_long, scan_until_dropped, too_many_items};

/// Refusal on a server without uploaded-copy folder links. The mock-server
/// suite asserts it verbatim.
pub const UPLOAD_FOLDER_SHARES_UNAVAILABLE: &str = "Sharing folders from outside a Hippius drive isn't available yet.";

/// What a cancelled share reports, worded like every other Finder share's
/// cancel so the modal treats both alike.
pub const SHARE_CANCELLED: &str = "Share cancelled.";

/// What a cancel reports when the link was already finished and revoking
/// it failed. Not [`SHARE_CANCELLED`]: the link is still live, so the user
/// is told it exists and where to remove it.
pub const CANCELLED_BUT_LINK_LIVE: &str = "Cancelled, but the link could not be removed. Revoke it from Shared Links.";

/// One outside-folder share, bundled so the entry point stays within five
/// parameters.
pub struct OutsideFolderShare<'a> {
    /// The clicked folder, canonical from Finder.
    pub folder: &'a Path,
    pub ttl: ShareTtl,
    pub choice: ShareChoice,
    /// Encrypt, upload, finalize, summed across files by hcfs-client.
    pub progress: Option<ShareProgressFn>,
    /// The modal's Cancel. Passed INTO the upload, never raced against it:
    /// the client has to get to send the abort that tears down the
    /// half-built link on the server, and a dropped future sends nothing.
    pub cancel: CancellationToken,
}

/// Upload `request.folder` as a copy and return its folder link.
///
/// The order is the point. The capability probe comes first, so an older
/// server refuses before the disk is walked; a folder that holds a drive,
/// or has no name to share it under, refuses before the walk too. The scan comes before the gate,
/// because the gate needs the real bytes. The gate comes before any upload
/// request, so an account over its plan uploads nothing. The owner wrap
/// comes last, because only a sealed link has a secret worth wrapping.
///
/// Cancel is honoured at every step. Before the upload opens, nothing exists
/// on the server, so each preparing step is simply abandoned when the token
/// fires ([`before_open`]); from the open on, the token goes into the upload,
/// which aborts the half-built link itself. A cancel that lands after the
/// client handed back a finished link (or while its owner wrap is pushed)
/// revokes that link ([`revoke_cancelled`]): the modal has stopped waiting,
/// so nobody would ever see the link it would otherwise return.
///
/// # Errors
///
/// [`AppError::Validation`] for the capability refusal, every scan refusal,
/// every refusal a person can act on, a dropped connection, a full disk,
/// and a cancel; `NotReady(StorageLimitReached)` from the quota gate or the
/// server's own 402; [`AppError::Hcfs`] for other server failures.
pub async fn share_outside_folder(state: &AppState, account_id: &str, request: OutsideFolderShare<'_>) -> Result<ShareLink> {
    let cancel = &request.cancel;
    before_open(cancel, require_upload_folder_shares_supported(state, account_id)).await?;
    before_open(cancel, refuse_a_folder_holding_a_drive(state, account_id, request.folder)).await?;
    let display_name = folder_display_name(request.folder)?;
    let scan = before_open(cancel, scan_off_main_thread(request.folder)).await?;
    // The server bills the copy against the Drive quota, so the gate asks
    // about the bytes the copy will hold, same as a file share.
    before_open(
        cancel,
        require_eligible(state, account_id, InsufficientCreditsAction::Sharing, scan.total_bytes),
    )
    .await?;

    // One line per share, never per file: the support bundle caps each log.
    info!(
        folder = %display_name,
        file_count = scan.file_count,
        entry_count = scan.entries.len(),
        total_bytes = scan.total_bytes,
        "Creating uploaded-copy folder share"
    );

    let pool = state.pool()?;
    let client = before_open(cancel, build_account_client(pool, account_id)).await?;
    let keystore = SqliteShareKeystore::for_account(pool.clone(), account_id);
    let drive_base = drive_base_url();
    let options = UploadFolderShareOptions {
        display_name: &display_name,
        ttl: request.ttl,
        password: request.choice.password(),
        console_base_url: &drive_base,
    };
    let created = client
        .create_upload_folder_share(scan.entries, &options, &keystore, request.progress, request.cancel.clone())
        .await
        .map_err(|e| {
            warn!(error = %e, "create_upload_folder_share failed");
            map_upload_folder_share_error(e)
        })?;
    if cancel.is_cancelled() {
        return Err(revoke_cancelled(state, account_id, &display_name, &created.share_token, &keystore).await);
    }

    // The client does not push the owner wrap; without it the console's
    // Copy works on this device only. Same call, same inputs as a drive
    // folder link, so the console opens both the same way.
    // The link works either way, so a missing secret only costs the wrap
    // and is logged rather than failing a share that already exists.
    match keystore.get(&created.share_token) {
        Ok(Some(secret)) => {
            super::owner_wrap::push_folder_for_account(state, account_id, &[(created.share_token.clone(), secret)]).await;
        }
        Ok(None) => warn!("uploaded-copy share: no keystore secret to wrap; Copy works on this device only"),
        Err(error) => warn!(%error, "uploaded-copy share: keystore read failed; owner wrap not pushed"),
    }
    if cancel.is_cancelled() {
        return Err(revoke_cancelled(state, account_id, &display_name, &created.share_token, &keystore).await);
    }

    Ok(ShareLink {
        share_token: created.share_token,
        share_url: created.share_url,
        expires_at: created.expires_at.map(|e| e.to_rfc3339()),
        password: request.choice.into_password(),
    })
}

/// Run one step that precedes the upload's open, abandoning it when the
/// modal's Cancel fires. Dropping such a step is safe: none of them leaves
/// anything on the server (the quota pre-flight is a question, not a hold).
/// The upload itself must never go through here; it takes the token so it
/// can abort the link it opened.
async fn before_open<T>(cancel: &CancellationToken, step: impl Future<Output = Result<T>>) -> Result<T> {
    tokio::select! {
        biased;
        () = cancel.cancelled() => Err(AppError::Validation(SHARE_CANCELLED.into())),
        done = step => done,
    }
}

/// Tear down a finished link whose share was cancelled, and return the
/// cancel to report. A failed revoke reports [`CANCELLED_BUT_LINK_LIVE`]
/// rather than a plain cancel: the link then lives until it expires, and
/// the user must know to revoke it from the shares page (by its hash).
/// The modal closed on Cancel, so that error reaches no one; the lasting
/// word is the notification [`notify_link_still_live`] saves.
/// The key is forgotten either way, so this device never offers to copy a
/// link the user cancelled.
async fn revoke_cancelled(state: &AppState, account_id: &str, folder_name: &str, share_token: &str, keystore: &SqliteShareKeystore) -> AppError {
    info!("uploaded-copy share cancelled after the link was sealed; revoking it");
    let revoked = crate::shares::commands::revoke_folder_share_inner(state, account_id, share_token).await;
    if let Err(error) = keystore.forget(share_token) {
        warn!(%error, "uploaded-copy share: forgetting a cancelled link's key failed");
    }
    match revoked {
        Ok(()) => AppError::Validation(SHARE_CANCELLED.into()),
        Err(error) => {
            warn!(%error, "uploaded-copy share: revoking a cancelled link failed; it stays live until it expires");
            notify_link_still_live(state, account_id, folder_name).await;
            AppError::Validation(CANCELLED_BUT_LINK_LIVE.into())
        }
    }
}

/// Save the notification that a cancelled share's link is still live, for
/// the account that shared (unless it turned Files notifications off), and
/// refresh the bell. Awaited rather than spawned so the row exists by the
/// time the share returns. A failed save is logged: the share's outcome is
/// already decided and the warn above records the live link.
async fn notify_link_still_live(state: &AppState, account_id: &str, folder_name: &str) {
    let pool = match state.pool() {
        Ok(pool) => pool,
        Err(error) => {
            warn!(%error, "uploaded-copy share: no database for the live-link notification");
            return;
        }
    };
    let saved = crate::notifications::credits::create_cancelled_share_link_live_notification(pool, account_id, folder_name).await;
    match saved {
        Ok(Some(_)) => state.sync_bridge.emit_cancelled_share_link_live_notify(),
        Ok(None) => info!("Files notifications are off; live-link notification not saved"),
        Err(error) => warn!(%error, "uploaded-copy share: could not save the live-link notification"),
    }
}

/// Refuse to copy a folder that holds one of the account's drives. The walk
/// would upload that drive's files a second time, billed again, without
/// its exclude rules, and, for a shared drive, other members' files into a
/// link that outlives their membership. The user wants a live link inside
/// the drive, or a folder that holds none.
///
/// # Errors
///
/// [`AppError::Validation`] naming the drive folder; a database error
/// reading the drive roots.
pub(crate) async fn refuse_a_folder_holding_a_drive(state: &AppState, account_id: &str, folder: &Path) -> Result<()> {
    let roots = crate::sync::paths::list_drive_roots(state.pool()?, account_id).await?;
    let roots = crate::sync::paths::with_canonical_roots(roots).await;
    match drive_root_inside(folder, &roots) {
        Some(root) => Err(AppError::Validation(format!(
            "\u{201c}{}\u{201d} can't be shared as a copy: it holds your Hippius drive folder \
             \u{201c}{}\u{201d}. Share a folder inside the drive instead.",
            name_of(folder),
            name_of(root)
        ))),
        None => Ok(()),
    }
}

/// The first drive root at or below `folder`, compared by whole path
/// components so `/a/b` does not hold `/a/bc`.
fn drive_root_inside<'r>(folder: &Path, roots: &'r [(String, std::path::PathBuf)]) -> Option<&'r Path> {
    roots.iter().map(|(_, root)| root.as_path()).find(|root| root.starts_with(folder))
}

/// A path's last component for a sentence, or the whole path when it has
/// none.
fn name_of(path: &Path) -> String {
    path.file_name()
        .map_or_else(|| path.display().to_string(), |name| name.to_string_lossy().into_owned())
}

/// Capability gate. It is this path's own authority: the Finder menu shows
/// on every folder, so nothing upstream filtered an older server out.
async fn require_upload_folder_shares_supported(state: &AppState, account_id: &str) -> Result<()> {
    let caps = fetch_capabilities(state, account_id).await?;
    if !caps.upload_folder_shares {
        return Err(AppError::Validation(UPLOAD_FOLDER_SHARES_UNAVAILABLE.into()));
    }
    Ok(())
}

/// The scan, off the main thread. A cancel drops this future (see
/// [`before_open`]), which also stops the walk.
async fn scan_off_main_thread(folder: &Path) -> Result<FolderScan> {
    scan_until_dropped(folder.to_path_buf()).await.map_err(|e| scan_task_failed(&e))?
}

/// The scan task panicked or was cancelled at shutdown. The modal shows the
/// message verbatim, so the `JoinError` goes to the log, not the user.
fn scan_task_failed(e: &tokio::task::JoinError) -> AppError {
    warn!(error = %e, "uploaded-copy share: the folder scan task failed");
    AppError::Validation("Hippius Drive couldn't read that folder. Try again.".into())
}

/// The recipient page's title: the folder's own name.
fn folder_display_name(folder: &Path) -> Result<String> {
    folder
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .ok_or_else(|| AppError::Validation("This folder has no name to share it under.".into()))
}

/// Map the upload's failures onto the app taxonomy, by variant and never by
/// message text. Everything a person can act on is a `Validation` sentence
/// the modal shows verbatim, naming the item where the variant has one:
/// "something changed" with 50,000 candidates is no help.
///
/// Split in three by kind of failure (link lifecycle, folder contents, one
/// item) to keep each match small.
fn map_upload_folder_share_error(e: FolderShareError) -> AppError {
    match e {
        FolderShareError::Server { status, message: _ } => map_upload_server_status(status),
        FolderShareError::Cancelled => AppError::Validation(SHARE_CANCELLED.into()),
        // The client already retried; the half-built link was aborted.
        FolderShareError::Network(_) => {
            AppError::Validation("The connection to Hippius dropped while the folder was uploading. Share it again.".into())
        }
        FolderShareError::NotFound => {
            AppError::Validation("The link expired or was removed while the folder was uploading. Share the folder again.".into())
        }
        FolderShareError::TooManyUploadsInProgress { max } => AppError::Validation(format!(
            "{max} folder shares are already uploading. Wait for one to finish or cancel it, then share again."
        )),
        other => map_folder_refusal(other),
    }
}

/// Refusals about the folder as a whole.
fn map_folder_refusal(e: FolderShareError) -> AppError {
    match e {
        FolderShareError::EmptyFolder => AppError::Validation("This folder has no files to share.".into()),
        // The scan refuses both in practice; these are the client's
        // backstop, worded exactly alike. `TooManyItems` counts files OR
        // folders without saying which, so the sentence names both caps.
        FolderShareError::TooManyItems { count: _, max: _ } => too_many_items(&ScanLimits::SHARED_FOLDER),
        FolderShareError::DirListTooLarge { bytes: _, max: _ } => empty_folder_names_too_long(),
        other => map_item_refusal(other),
    }
}

/// Refusals about one item, each naming it; then everything that is not the
/// user's to fix.
fn map_item_refusal(e: FolderShareError) -> AppError {
    match e {
        // The validator's reason is engineer wording; the caller's warn
        // already logged it as part of the error's Display.
        FolderShareError::InvalidPath { relative_path, reason: _ } => AppError::Validation(format!(
            "\u{201c}{relative_path}\u{201d} has a name a link can't hold (a special character, or too \
                 long). Rename it, then share again."
        )),
        // The scan refuses the same file first in practice; this is the
        // client's backstop (a file that grew after the scan), worded alike.
        FolderShareError::FileTooLarge { relative_path, size: _ } => {
            crate::shares::folder_scan::too_large(&relative_path, MAX_UPLOAD_FOLDER_SHARE_FILE_CIPHERTEXT)
        }
        FolderShareError::PathCollision { relative_path } => AppError::Validation(format!(
            "Two items in this folder are both named \u{201c}{relative_path}\u{201d}. Rename one, then share again."
        )),
        FolderShareError::SourceChanged { relative_path } => AppError::Validation(format!(
            "\u{201c}{relative_path}\u{201d} changed while the folder was being shared, so the link was \
             cancelled. If something is still copying into the folder, wait for it to finish, then share again."
        )),
        // Staging the encrypted copy in the temp dir failed: almost always a
        // full disk. The detail is in the caller's warn.
        FolderShareError::Share(ShareError::Io(_)) => AppError::Validation(
            "Hippius Drive couldn't prepare the folder's files for upload. Make sure your disk has free space, then \
             share again."
                .into(),
        ),
        // Display omits the io::Error (it is the `#[source]`), so it is
        // logged here.
        FolderShareError::SourceUnreadable { relative_path, source } => {
            warn!(error = %source, "uploaded-copy share could not read a file");
            AppError::Validation(format!(
                "\u{201c}{relative_path}\u{201d} couldn't be read. Check that you can open it, then share again."
            ))
        }
        // Transport, configuration and crypto failures, plus any variant a
        // later hcfs-client adds (the enum is non_exhaustive): not the
        // user's to fix, so they keep the engineer wording.
        other => AppError::Hcfs(format!("create_upload_folder_share: {other}")),
    }
}

/// A server status the client passed through unmapped. 402 is the server's
/// own quota gate (raced past ours, or the hold's re-check), so it opens the
/// same plans dialog. 502/503 usually mean billing could not be reached,
/// but the client hands over no structured code to tell that from a proxy
/// failure, so the copy stays neutral.
fn map_upload_server_status(status: u16) -> AppError {
    match status {
        402 => AppError::NotReady(NotReadyKind::StorageLimitReached),
        502 | 503 => AppError::Validation("Hippius couldn't finish the share just now. Try again in a few minutes.".into()),
        401 | 403 => AppError::Auth(format!("uploaded-copy folder share rejected (status {status})")),
        _ => AppError::Hcfs(format!("create_upload_folder_share failed (status {status})")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn validation(e: FolderShareError) -> String {
        match map_upload_folder_share_error(e) {
            AppError::Validation(message) => message,
            other => panic!("expected Validation, got {other:?}"),
        }
    }

    fn named(path: &str) -> String {
        format!("\u{201c}{path}\u{201d}")
    }

    #[test]
    fn a_cancel_reads_like_every_other_finder_cancel() {
        assert_eq!(validation(FolderShareError::Cancelled), SHARE_CANCELLED);
    }

    #[test]
    fn a_link_gone_mid_upload_says_to_share_again() {
        let message = validation(FolderShareError::NotFound);
        assert!(
            message.contains("expired or was removed") && message.contains("Share the folder again"),
            "{message}"
        );
    }

    #[test]
    fn too_many_uploads_names_the_limit_and_the_way_out() {
        let message = validation(FolderShareError::TooManyUploadsInProgress { max: 8 });
        assert!(message.starts_with("8 folder shares are already uploading"), "{message}");
        assert!(message.contains("Wait for one to finish or cancel it"), "{message}");
    }

    #[test]
    fn an_empty_folder_says_it_has_no_files() {
        assert!(validation(FolderShareError::EmptyFolder).contains("no files"));
    }

    #[test]
    fn too_many_items_counts_files_and_folders() {
        // Worded exactly as the scan's own refusal, which usually comes
        // first: the client cannot say which cap it hit, so both name both.
        let message = validation(FolderShareError::TooManyItems { count: 50_001, max: 50_000 });
        let scan = too_many_items(&ScanLimits::SHARED_FOLDER);
        assert!(matches!(&scan, AppError::Validation(m) if *m == message), "{message} vs {scan:?}");
        assert!(message.contains("at most 50,000 files and 50,000 folders"), "{message}");
    }

    #[test]
    fn long_empty_folder_names_say_what_to_shorten() {
        let message = validation(FolderShareError::DirListTooLarge {
            bytes: 300_000,
            max: 262_144,
        });
        let scan = empty_folder_names_too_long();
        assert!(matches!(&scan, AppError::Validation(m) if *m == message), "{message} vs {scan:?}");
    }

    #[test]
    fn a_bad_name_is_named_without_the_validator_jargon() {
        let message = validation(FolderShareError::InvalidPath {
            relative_path: "a\\b.txt".into(),
            reason: "path contains a backslash".into(),
        });
        assert!(message.contains(&named("a\\b.txt")) && message.contains("Rename it"), "{message}");
        assert!(!message.contains("backslash"), "{message}");
    }

    #[test]
    fn a_too_large_file_is_named() {
        let message = validation(FolderShareError::FileTooLarge {
            relative_path: "video/raw.mov".into(),
            size: 6 << 30,
        });
        assert!(message.contains(&named("video/raw.mov")) && message.contains("too large"), "{message}");
        // Word for word what the scan says when it refuses the same file
        // first, so one limit never reads two ways.
        assert!(message.contains("one file in a shared folder can be at most about 5 GB."), "{message}");
    }

    #[test]
    fn a_collision_names_the_item_to_rename() {
        let message = validation(FolderShareError::PathCollision {
            relative_path: "caf\u{e9}.txt".into(),
        });
        assert!(message.contains(&named("caf\u{e9}.txt")) && message.contains("Rename one"), "{message}");
    }

    #[test]
    fn a_changed_file_is_named() {
        let message = validation(FolderShareError::SourceChanged {
            relative_path: "photos/IMG_1.heic".into(),
        });
        assert!(message.contains(&named("photos/IMG_1.heic")) && message.contains("changed"), "{message}");
    }

    #[test]
    fn an_unreadable_file_is_named() {
        let message = validation(FolderShareError::SourceUnreadable {
            relative_path: "locked.pdf".into(),
            source: std::io::Error::from(std::io::ErrorKind::PermissionDenied),
        });
        assert!(
            message.contains(&named("locked.pdf")) && message.contains("couldn't be read"),
            "{message}"
        );
    }

    #[test]
    fn a_server_402_opens_the_plans_dialog() {
        let mapped = map_upload_folder_share_error(FolderShareError::Server {
            status: 402,
            message: "drive_quota_exceeded".into(),
        });
        assert!(matches!(mapped, AppError::NotReady(NotReadyKind::StorageLimitReached)), "{mapped:?}");
    }

    #[test]
    fn billing_unavailable_says_try_again_later() {
        for status in [502, 503] {
            let message = validation(FolderShareError::Server {
                status,
                message: "billing_unavailable".into(),
            });
            assert_eq!(
                message, "Hippius couldn't finish the share just now. Try again in a few minutes.",
                "{status}"
            );
        }
    }

    /// The modal shows every error's message verbatim, so a dropped
    /// connection must not surface reqwest's engineer wording.
    #[test]
    fn a_dropped_connection_says_share_again() {
        let message = validation(FolderShareError::Network("connection reset by peer".into()));
        assert_eq!(
            message,
            "The connection to Hippius dropped while the folder was uploading. Share it again."
        );
    }

    /// Staging the encrypted copy on local disk failed (full disk, the temp
    /// dir gone). The user can free space; the engineer detail is logged.
    #[test]
    fn a_staging_failure_points_at_disk_space() {
        let e = FolderShareError::Share(hcfs_client::client::share::ShareError::Io("No space left on device".into()));
        let message = validation(e);
        assert!(message.contains("couldn't prepare the folder's files"), "{message}");
        assert!(message.contains("free space"), "{message}");
        assert!(!message.contains("No space left"), "{message}");
    }

    /// A scan task that died (panicked) is a plain sentence, not a
    /// `JoinError` dump.
    #[tokio::test]
    async fn a_failed_scan_task_reads_as_plain_copy() {
        let join_error = tokio::spawn(async { panic!("scan panicked") }).await.expect_err("panicked");
        match scan_task_failed(&join_error) {
            AppError::Validation(message) => assert_eq!(message, "Hippius Drive couldn't read that folder. Try again."),
            other => panic!("expected Validation, got {other:?}"),
        }
    }

    #[test]
    fn other_failures_stay_engineer_errors() {
        let unauthorized = map_upload_folder_share_error(FolderShareError::Server {
            status: 401,
            message: String::new(),
        });
        assert!(matches!(unauthorized, AppError::Auth(_)), "{unauthorized:?}");

        for e in [
            FolderShareError::Server {
                status: 500,
                message: String::new(),
            },
            FolderShareError::MissingFolderHash,
        ] {
            let mapped = map_upload_folder_share_error(e);
            assert!(matches!(mapped, AppError::Hcfs(_)), "{mapped:?}");
        }
    }

    #[test]
    fn a_folder_holds_a_drive_by_whole_components_only() {
        let roots = vec![
            ("docs".to_string(), std::path::PathBuf::from("/Users/me/Documents/Hippius")),
            ("pics".to_string(), std::path::PathBuf::from("/Volumes/USB/Photos")),
        ];
        let holds = |folder: &str| drive_root_inside(Path::new(folder), &roots).map(Path::to_path_buf);

        assert_eq!(holds("/Users/me/Documents"), Some("/Users/me/Documents/Hippius".into()));
        assert_eq!(holds("/Users/me"), Some("/Users/me/Documents/Hippius".into()));
        assert_eq!(holds("/Users/me/Documents/Hippius"), Some("/Users/me/Documents/Hippius".into()));
        assert_eq!(holds("/Users/me/Documents/Hip"), None, "a name prefix is not a parent");
        assert_eq!(holds("/Users/me/Downloads"), None);
    }

    #[test]
    fn the_display_name_is_the_folder_s_own_name() {
        assert_eq!(folder_display_name(Path::new("/Users/me/Downloads/T2-KD")).unwrap(), "T2-KD");
        assert!(folder_display_name(Path::new("/")).is_err());
    }

    /// Body of `share_outside_folder`, from its signature to its closing brace.
    fn funnel_body() -> String {
        let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/shares/outside_folder.rs")).expect("read outside_folder.rs");
        let start = src.find("pub async fn share_outside_folder(").expect("funnel exists");
        let end = src[start..].find("\n}\n").expect("funnel closes") + start;
        src[start..end].to_string()
    }

    /// The gate order is the security property: capability, then the real
    /// bytes, then the quota gate, then the upload, then the owner wrap.
    /// Behaviour is covered in `tests/shares_server_mock.rs`; this pin keeps
    /// a refactor from reordering the steps while those tests still pass.
    #[test]
    fn the_funnel_gates_before_it_uploads() {
        let body = funnel_body();
        let at = |needle: &str| body.find(needle).unwrap_or_else(|| panic!("funnel must call {needle}"));
        let order = [
            at("require_upload_folder_shares_supported("),
            at("refuse_a_folder_holding_a_drive("),
            at("folder_display_name("),
            at("scan_off_main_thread("),
            at("require_eligible(state, account_id, InsufficientCreditsAction::Sharing, scan.total_bytes)"),
            at(".create_upload_folder_share("),
            at("push_folder_for_account("),
        ];
        assert!(order.windows(2).all(|w| w[0] < w[1]), "funnel steps out of order: {order:?}");
    }

    /// A cancel that lands after the client returned a sealed link is
    /// checked before the owner wrap, so a cancelled link never gets one.
    /// The window is a few instructions wide, too narrow for the mock suite
    /// to hit on purpose (it covers the cancel during the wrap push), so
    /// the order is pinned here.
    #[test]
    fn a_cancel_after_the_upload_is_checked_before_the_owner_wrap() {
        let body = funnel_body();
        let upload = body.find(".create_upload_folder_share(").expect("upload");
        let wrap = body.find("push_folder_for_account(").expect("wrap");
        let check = body[upload..].find("cancel.is_cancelled()").expect("a cancel check after the upload") + upload;
        assert!(check < wrap, "the post-upload cancel check must precede the owner wrap");
        assert!(body[wrap..].contains("cancel.is_cancelled()"), "and the wrap push is followed by one too");
    }

    /// The modal's Cancel must reach the client, which then aborts the link
    /// on the server. A fresh token here would compile, pass the success
    /// test, and leave every cancelled share uploading until the reaper.
    #[test]
    fn the_funnel_hands_the_cancel_token_to_the_upload() {
        let body = funnel_body();
        assert!(
            body.contains("request.progress, request.cancel.clone())"),
            "the upload must take request.cancel"
        );
        assert!(!body.contains("CancellationToken::new()"), "never a fresh token");
        assert!(!body.contains("select!"), "never race the upload; the client must get to abort");
    }
}
