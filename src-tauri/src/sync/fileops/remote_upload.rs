//! Upload a file into a Drive folder that is NOT synced on this computer.
//!
//! The sync engine's upload path is built around a local sync root: it
//! walks a directory, diffs it against server state, and pushes what
//! changed. A folder the user is only browsing has no such root, which is
//! why the Drive header hid the upload buttons there.
//!
//! Nothing new is invented here. Every step below is a public
//! `hcfs-client` primitive, assembled in the same order the engine
//! assembles them, and posted to the same `/upload` route the web console
//! posts to. The console builds its manifest from the mirrored
//! `hcfs-client-wasm` primitives, whose byte-for-byte equivalence with
//! these is pinned upstream — so a file uploaded from here and one
//! uploaded from the console are the same bytes on the server.
//!
//! What is deliberately NOT done here: re-deriving any of the crypto. A
//! hand-rolled ciphertext or manifest signature would upload happily and
//! fail to decrypt later, which is silent data loss discovered by a user.

use std::path::Path;

use ed25519_dalek::{Signer, SigningKey};
use hcfs_crypto::FileKey;
use hcfs_shared::network::Manifest;
use hcfs_shared::salted_hash::SaltedHash;
use sqlx::sqlite::SqlitePool;
use zeroize::Zeroize;

use tauri::Emitter;

use crate::sync::projection::events::REMOTE_UPLOAD_PROGRESS;

/// One transport chunk, mirroring hcfs-client's `UPLOAD_CHUNK_FILE_SIZE`
/// (which is `pub(super)`, so it cannot be imported).
///
/// This is not a tuning knob: hcfs keeps a ciphertext that fits ONE chunk
/// on the single-shot `POST /upload` and requires a session for anything
/// larger. Sending a multi-chunk body single-shot is refused by the
/// server — which is exactly what made a large file fail here while the
/// same file uploaded fine through a synced drive.
pub(crate) const UPLOAD_CHUNK_SIZE: u64 = 8 * 1024 * 1024;

/// Smallest gap between two transfer-progress frames for one file.
///
/// Matches the sync engine's own snapshot throttle: the widget cannot
/// render faster than that, so anything more is webview traffic nobody
/// sees.
const PROGRESS_EMIT_INTERVAL: std::time::Duration = std::time::Duration::from_millis(250);

use crate::app_state::AppState;
use crate::error::{AppError, Result};
use crate::sync::files::move_entries::ClashChoice;
use crate::sync::files::pathops::{VisibleKind, visible_children};
use crate::sync::files::upload_clash::{self, ClashChoices, Placement, Present};
use crate::sync::identity::DriveIdentity;

/// One file's position in a remote upload, as the widget renders it.
#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUploadProgress {
    /// Which upload this row belongs to — see [`UploadBatch`].
    pub batch_id: u64,
    /// Stable per-file key for the whole upload — the wire path, which is
    /// unique within the folder, so two files of the same name in
    /// different subfolders do not collapse into one row.
    pub path: String,
    pub file_name: String,
    /// The drive label, shown as the row's folder.
    pub label: String,
    pub bytes_transferred: u64,
    pub total_bytes: u64,
    /// `encrypting` | `inProgress` | `completed` | `error` — the same
    /// vocabulary `FileProgress.status` already uses, so the merge does
    /// not have to translate.
    pub status: String,
    pub error: Option<String>,
    /// What this row is, in Rust's words, when it is not a plain upload: a
    /// capture's copy saved into the drive after its link made its own copy
    /// ([`UploadBatch::capture_backup`]) says "Backing up to Drive". The
    /// widget shows it in the size's place. `None` for every other upload.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub note: Option<String>,
}

/// [`RemoteUploadProgress::note`] while a capture's drive copy is on its way.
pub const BACKUP_UPLOADING: &str = "Backing up to Drive";
/// [`RemoteUploadProgress::note`] once a capture's drive copy has landed.
pub const BACKUP_DONE: &str = "Backed up to Drive";
/// [`RemoteUploadProgress::note`], and its error, when it failed.
pub const BACKUP_FAILED: &str = "Couldn't back up to Drive";

/// The row a batch emits: as built, or for a capture's drive copy
/// (`capture_backup`) worded as a backup, its failure included. The link is
/// the capture's own copy and is already out, so this upload is the backup
/// that puts the capture in Captures, not the capture being sent again.
fn stamped(capture_backup: bool, row: RemoteUploadProgress) -> RemoteUploadProgress {
    if !capture_backup {
        return row;
    }
    let note = match row.status.as_str() {
        "completed" => BACKUP_DONE,
        "error" | "cancelled" => BACKUP_FAILED,
        _ => BACKUP_UPLOADING,
    };
    let error = row.error.is_some().then(|| BACKUP_FAILED.to_string());
    RemoteUploadProgress {
        note: Some(note.to_string()),
        error,
        ..row
    }
}

/// One user-initiated upload, and the handle its rows are emitted on.
///
/// The id groups every file of one pick, so the widget can tell a NEW
/// upload from the next file of the current one and clear the previous
/// batch exactly then. The frontend cannot derive that boundary itself: a
/// small file can finish before the next file's first event arrives,
/// which looks identical to a fresh upload starting.
pub(crate) struct UploadBatch<R: tauri::Runtime = tauri::Wry> {
    app: tauri::AppHandle<R>,
    id: u64,
    /// A capture's drive copy whose link is already out: its rows say
    /// "Backing up to Drive" ([`stamped`]).
    capture_backup: bool,
}

impl<R: tauri::Runtime> UploadBatch<R> {
    pub(crate) fn new(app: tauri::AppHandle<R>) -> Self {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
        Self {
            app,
            id: NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed),
            capture_backup: false,
        }
    }

    /// The batch for a capture's copy saved into the drive after its link
    /// made the capture's own copy: every row is worded as a backup.
    pub(crate) fn capture_backup(app: tauri::AppHandle<R>) -> Self {
        Self {
            capture_backup: true,
            ..Self::new(app)
        }
    }

    pub(crate) fn emit(&self, row: RemoteUploadProgress) {
        let _ = self.app.emit(REMOTE_UPLOAD_PROGRESS, stamped(self.capture_backup, row));
    }

    /// The id every row of this upload carries.
    pub(crate) fn id(&self) -> u64 {
        self.id
    }
}

/// The Ed25519 key the manifest is signed with.
///
/// Mirrors `hcfs-client`'s `Drive::unlock`: the folder mnemonic's seed,
/// first 32 bytes. Derived here rather than reusing the encryption key —
/// the two happen to be the same bytes today, and writing that assumption
/// into a second place is how it survives a change upstream that breaks it.
///
/// Takes the FOLDER PHRASE, not the master. It used to derive the phrase
/// itself from `(master, label)`, which has no member branch: on a drive
/// shared with this account a file was encrypted with the OWNER's folder key
/// and signed with one derived from this account's master. Two keys for one
/// file, and nothing local fails when they disagree. Both now come from
/// `remote::drive_key_material_for_label`.
pub(crate) fn signing_key_for_folder(folder_phrase: &str) -> Result<SigningKey> {
    use bip39::Mnemonic;
    use std::str::FromStr;

    let folder = Mnemonic::from_str(folder_phrase).map_err(|e| AppError::Crypto(format!("Invalid folder mnemonic: {e}")))?;
    let mut seed = folder.to_seed("");
    let mut secret = [0u8; 32];
    secret.copy_from_slice(&seed[..32]);
    seed.zeroize();
    let key = SigningKey::from_bytes(&secret);
    secret.zeroize();
    Ok(key)
}

/// The file's path inside the folder, as the server stores it.
///
/// Empty `parent_path` means the folder root. Separators are normalised to
/// `/` because this string is hashed into `path_hash` and encrypted into
/// `encrypted_path`: a Windows client sending `Photos\2024\a.jpg` would
/// produce a different hash for the same logical file than a Mac client,
/// and the two would stop recognising each other's uploads.
pub(crate) fn wire_relative_path(parent_path: &str, file_name: &str) -> String {
    let parent = parent_path.replace('\\', "/");
    let parent = parent.trim_matches('/');
    if parent.is_empty() {
        file_name.to_string()
    } else {
        format!("{parent}/{file_name}")
    }
}

/// One file in the folder an upload goes into, as the server lists it: what
/// a Replace needs to write the next revision of exactly that file.
#[derive(Clone, Debug)]
pub(crate) struct ListedFile {
    pub name: String,
    pub path_hash: [u8; 32],
    pub revision_id: hcfs_shared::revision_id::RevisionId,
    pub revision_seq: u64,
}

/// What is already in the folder an upload goes into.
#[derive(Default, Debug)]
pub(crate) struct RemoteListing {
    pub folders: Vec<String>,
    pub files: Vec<ListedFile>,
}

impl RemoteListing {
    /// The listing as the clash rules read it (`files::upload_clash`).
    pub(crate) fn present(&self) -> Vec<Present> {
        let folders = self.folders.iter().map(|name| Present {
            name: name.clone(),
            is_folder: true,
        });
        let files = self.files.iter().map(|file| Present {
            name: file.name.clone(),
            is_folder: false,
        });
        folders.chain(files).collect()
    }

    /// The file of exactly this name, the one a Replace writes over.
    fn file_named(&self, name: &str) -> Option<&ListedFile> {
        self.files.iter().find(|file| file.name == name)
    }
}

/// List one folder of a drive this device does not sync: every page, so a
/// Keep both name is free of everything there, not just the first page.
pub(crate) async fn list_remote_destination(
    pool: &SqlitePool,
    account_id: &str,
    identity: &DriveIdentity,
    wire_parent: &str,
) -> Result<RemoteListing> {
    let client = crate::sync::fileops::remote::build_client(pool, account_id, identity).await?;
    let (folders, entries) =
        crate::sync::remote_rename::browse_directory(&client, &identity.wire_ss58, &identity.wire_folder_hash, wire_parent.trim_matches('/')).await?;
    let mut files = Vec::with_capacity(entries.len());
    for entry in entries {
        let name = entry
            .relative_path
            .as_deref()
            .map(|p| p.trim_end_matches('/').rsplit('/').next().unwrap_or_default().to_string())
            .or(entry.file_name.clone())
            .filter(|n| !n.is_empty());
        if let Some(name) = name {
            files.push(ListedFile {
                name,
                path_hash: *entry.path_hash.as_bytes(),
                revision_id: entry.revision_id,
                revision_seq: entry.revision_seq,
            });
        }
    }
    Ok(RemoteListing { folders, files })
}

/// The file a Replace uploads over: its id in the form its device hashed it
/// in, and the revision the new one follows. The server takes the new bytes
/// only as the next revision of exactly that one, so nothing is deleted, and
/// the file is not touched at all unless the upload completes.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) struct Replaces {
    pub path_hash: [u8; 32],
    pub form: crate::sync::remote_move::PathForm,
    pub revision_id: hcfs_shared::revision_id::RevisionId,
    pub revision_seq: u64,
}

/// Where one file of an upload lands: under its own name unless a Keep both
/// gave it another, and over the file it replaces, if any.
#[derive(Clone, Debug, Default)]
pub(crate) struct UploadAs {
    pub name: Option<String>,
    pub replaces: Option<Replaces>,
}

impl UploadAs {
    /// The file's id and the path sealed for it. A Replace keeps the id and
    /// path spelling the file already has (a Mac sync hashes NFD names, a
    /// Windows one backslashes), so the server sees a new revision of that
    /// file, not a second file beside it.
    fn wire_ids(&self, relative_path: &str) -> ([u8; 32], String) {
        match &self.replaces {
            Some(r) => (r.path_hash, r.form.sealed(relative_path)),
            None => (hcfs_crypto::compute_path_hash(relative_path), relative_path.to_string()),
        }
    }

    /// For a Replace, the next revision of the file it replaces: the server
    /// accepts it only while that file is still at the listed revision, so a
    /// newer upload from another device is never overwritten, and swaps it
    /// in only once the whole upload has landed. The signature covers only
    /// the ciphertext hash, so it still holds.
    fn revision_of(&self, manifest: Manifest) -> Manifest {
        match &self.replaces {
            Some(r) => Manifest {
                revision_seq: r.revision_seq.saturating_add(1),
                base_revision_id: Some(r.revision_id),
                ..manifest
            },
            None => manifest,
        }
    }
}

/// Apply a clash choice to one picked file going into `wire_parent`.
///
/// Replace is honoured only when the listed file's id is one this path can
/// have (`PathForm::candidates`); otherwise the upload keeps both, so a
/// choice never writes over a file it cannot name exactly. `None` skips it.
pub(crate) fn upload_as_for(
    name: &str,
    choice: ClashChoice,
    listing: &RemoteListing,
    taken: &upload_clash::Taken,
    wire_parent: &str,
) -> Result<Option<UploadAs>> {
    let replaces = |target: &str| {
        let file = listing.file_named(target)?;
        let wire = wire_relative_path(wire_parent, target);
        let (_, form) = crate::sync::remote_move::PathForm::candidates(&wire)
            .into_iter()
            .find(|(hash, _)| *hash == file.path_hash)?;
        Some(Replaces {
            path_hash: file.path_hash,
            form,
            revision_id: file.revision_id,
            revision_seq: file.revision_seq,
        })
    };
    match upload_clash::place(name, false, choice, taken)? {
        Placement::Skip => Ok(None),
        Placement::As(target) => Ok(Some(UploadAs {
            name: (target != name).then_some(target),
            replaces: None,
        })),
        Placement::Replace(target) => match replaces(&target) {
            Some(r) => Ok(Some(UploadAs {
                name: None,
                replaces: Some(r),
            })),
            None => Ok(Some(UploadAs {
                name: taken.keep_both(name, false),
                replaces: None,
            })),
        },
    }
}

/// Encrypt `source` into `dest` and return `(ciphertext_hash, size_bytes)`.
fn encrypt_to_temp(source: &Path, dest: &Path, key: &FileKey) -> Result<String> {
    let mut reader = std::io::BufReader::new(std::fs::File::open(source)?);
    let file_size = std::fs::metadata(source)?.len();
    let mut writer = std::io::BufWriter::new(std::fs::File::create(dest)?);
    let mut hasher = blake3::Hasher::new();

    hcfs_crypto::encrypt_stream_with_hash(&mut reader, &mut writer, key, file_size, &mut hasher, None::<fn(u64, u64)>)
        .map_err(|e| AppError::Crypto(format!("Encryption failed: {e}")))?;

    use std::io::Write;
    writer.flush()?;
    Ok(hasher.finalize().to_hex().to_string())
}

/// The per-chunk transfer callback, throttled.
///
/// hcfs calls this per chunk, so a large file would emit hundreds of
/// events into the webview — the same per-item flood `sync-engine.md`
/// warns about, and the reason the engine's own scan/fetch progress rides
/// a throttled snapshot rather than its own channel. One frame per
/// [`PROGRESS_EMIT_INTERVAL`] is all a bar can show; the terminal states
/// are emitted separately and unthrottled, so a row always settles even
/// if its last transfer frame was dropped.
fn transfer_progress<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    batch_id: u64,
    capture_backup: bool,
    relative_path: &str,
    file_name: &str,
    label: &str,
    size_bytes: u64,
) -> impl Fn(u64, u64) + Send + Sync + 'static {
    let path = relative_path.to_string();
    let file_name = file_name.to_string();
    let label = label.to_string();
    let last_emit = std::sync::Mutex::new(None::<std::time::Instant>);

    move |sent: u64, total: u64| {
        {
            // A poisoned lock must not stop the upload — skipping a frame
            // is the correct degradation for a progress bar.
            let Ok(mut last) = last_emit.lock() else { return };
            if last.is_some_and(|at| at.elapsed() < PROGRESS_EMIT_INTERVAL) {
                return;
            }
            *last = Some(std::time::Instant::now());
        }
        let _ = app.emit(
            REMOTE_UPLOAD_PROGRESS,
            stamped(
                capture_backup,
                RemoteUploadProgress {
                    batch_id,
                    path: path.clone(),
                    file_name: file_name.clone(),
                    label: label.clone(),
                    bytes_transferred: sent,
                    // hcfs reports the CIPHERTEXT length; the row is measured
                    // in plaintext bytes so it matches the size shown
                    // everywhere else, and a ciphertext slightly larger than
                    // the plaintext cannot push the bar past 100%.
                    total_bytes: total.max(size_bytes),
                    status: "inProgress".into(),
                    error: None,
                    note: None,
                },
            ),
        );
    }
}

/// Everything the manifest for one file is built from.
struct SealRequest<'a> {
    source: &'a Path,
    ciphertext_path: &'a Path,
    encryption_key: &'a FileKey,
    signing_key: &'a SigningKey,
    /// The drive this file is being written INTO, resolved once by the
    /// caller. The manifest names the namespace the file lands in, which for
    /// a drive shared with this account is the OWNER's -- not the caller's.
    identity: &'a DriveIdentity,
    size_bytes: u64,
    path_hash: [u8; 32],
    salted_hash: SaltedHash,
    encrypted_path: Vec<u8>,
    file_name: &'a str,
    relative_path: &'a str,
    /// The screen capture this file is, for the server's Free plan
    /// recording limits; `None` for every file that is not a capture.
    capture: Option<hcfs_shared::network::Capture>,
}

/// Encrypt the file and describe it in the manifest the server verifies.
///
/// The two belong together: the manifest signs the ciphertext's hash, so a
/// manifest built against a different encryption than the bytes actually
/// uploaded is a file that lands and cannot be read back.
fn seal_and_describe(req: SealRequest<'_>) -> Result<Manifest> {
    let ciphertext_hash = encrypt_to_temp(req.source, req.ciphertext_path, req.encryption_key)?;
    let manifest = signed_manifest(ManifestFields {
        signing_key: req.signing_key,
        identity: req.identity,
        ciphertext_hash,
        size_bytes: req.size_bytes,
        path_hash: req.path_hash,
        salted_hash: req.salted_hash,
        encrypted_path: req.encrypted_path,
        file_name: req.file_name,
        relative_path: req.relative_path,
    });
    // Set here, not in `signed_manifest`: a copy between drives shares that
    // builder and must declare no capture (`drive_move::copy::stage`). The
    // signature covers only the ciphertext hash, so it still holds.
    Ok(Manifest {
        capture: req.capture,
        ..manifest
    })
}

/// What a new file's manifest says, once its ciphertext exists.
pub(crate) struct ManifestFields<'a> {
    pub signing_key: &'a SigningKey,
    /// The drive the file is written INTO.
    pub identity: &'a DriveIdentity,
    /// BLAKE3 of the ciphertext, hex: what the signature covers.
    pub ciphertext_hash: String,
    pub size_bytes: u64,
    pub path_hash: [u8; 32],
    pub salted_hash: SaltedHash,
    pub encrypted_path: Vec<u8>,
    pub file_name: &'a str,
    pub relative_path: &'a str,
}

/// The signed manifest for a NEW file (no base revision) in
/// `fields.identity`'s drive. Shared with the move between drives, whose
/// copies are new files of the destination, so the two cannot describe a
/// file differently.
pub(crate) fn signed_manifest(req: ManifestFields<'_>) -> Manifest {
    let ciphertext_hash = req.ciphertext_hash;
    let signature = req.signing_key.sign(Manifest::generate_text(&ciphertext_hash).as_bytes());

    Manifest {
        // The WIRE identity, never the caller's account or the local label.
        // Both were wrong for a member drive in the same way: a file uploaded
        // into a drive somebody shared landed in the uploader's OWN namespace
        // under a hash derived from their local name for it, and the server
        // accepted it because it is a perfectly valid file -- just not in the
        // drive they were looking at. This is land mine 3 from the
        // shared-drive rules, in a manifest assembled by hand.
        ss58_address: req.identity.wire_ss58.clone(),
        folder_hash: req.identity.wire_folder_hash.clone(),
        ciphertext_hash,
        size_bytes: req.size_bytes,
        timestamp: chrono::Utc::now().timestamp(),
        signature: signature.to_bytes(),
        signing_key: req.signing_key.verifying_key().to_bytes(),
        path_hash: hcfs_shared::path_hash::PathHash::from_bytes(req.path_hash),
        salted_hash: req.salted_hash,
        // A first upload of this path has no base revision; the server
        // treats it as a new file and rejects a stale one on conflict.
        revision_seq: 0,
        base_revision_id: None,
        encrypted_path: req.encrypted_path,
        file_name: Some(req.file_name.to_string()),
        relative_path: Some(req.relative_path.to_string()),
        ..Default::default()
    }
}

/// How many transport chunks a ciphertext of this size takes.
///
/// A zero-length ciphertext still takes one: `div_ceil` gives 0, and a
/// session that declares no chunks has nothing to finalize.
pub(crate) fn transport_chunk_count(ciphertext_size: u64) -> Result<u32> {
    ciphertext_size
        .div_ceil(UPLOAD_CHUNK_SIZE)
        .max(1)
        .try_into()
        .map_err(|_| AppError::Validation("That file is too large to upload.".into()))
}

/// Mirrors hcfs-client's own rule: one chunk stays on `POST /upload`,
/// anything larger MUST use a session.
///
/// Sending an oversized body single-shot is refused by the server at the
/// END of the transfer — which is why a large file failed there while the
/// same file into a synced drive succeeded: the engine makes this choice
/// for the drives it owns, and this path was not making it at all.
fn upload_uses_session(chunk_count: u32) -> bool {
    chunk_count > 1
}

/// Upload a ciphertext too large for one request, as a chunked session.
///
/// hcfs keeps a single-chunk ciphertext on `POST /upload` and requires a
/// session above that; there is deliberately no fallback between them, so
/// picking the wrong one is a hard failure rather than a slow success.
/// The engine makes the same choice for a synced drive — this is that
/// decision, for a drive with no local root.
///
/// Up to [`CHUNK_UPLOAD_CONCURRENCY`] chunks are in flight at once, each
/// read from its own offset when its PUT starts, so at most that many
/// chunk buffers are held. The server accepts chunks in any order. The
/// first chunk that fails after its retries fails the upload; chunks still
/// in flight are dropped and the session is deleted.
///
/// Progress is reported as each chunk is acknowledged, in whole chunks:
/// hcfs-client reports no bytes within a chunk PUT. On a slow uplink the
/// first chunks share it and finish close together, so the row can sit at
/// zero for a while and then jump.
async fn send_in_session<F>(
    client: &hcfs_client::client::HcfsClient,
    manifest: Manifest,
    ciphertext_path: &Path,
    ciphertext_size: u64,
    chunk_count: u32,
    progress: Option<&F>,
) -> Result<()>
where
    F: Fn(u64, u64),
{
    use futures_util::{StreamExt, TryStreamExt};

    let request = hcfs_shared::network::CreateSessionRequest {
        manifest,
        chunk_count,
        chunk_size: UPLOAD_CHUNK_SIZE,
        ciphertext_size,
    };
    // Verified: the server resumes a live session for the same path, and one
    // opened for an earlier encryption would finalize its own manifest over
    // these chunks. hcfs replaces such a session once, or refuses.
    let (session, _status) = client
        .create_verified_upload_session(&request)
        .await
        .map_err(|e| upload_failure("start", &e))?;

    let session_id = session.session_id.as_str();
    // Each chunk yields its length; the fold sums them in completion order,
    // so the reported total only grows.
    let chunks_sent = futures_util::stream::iter(0..chunk_count)
        .map(|index| async move {
            let chunk = read_chunk(ciphertext_path, index, ciphertext_size).await?;
            let len = chunk.len() as u64;
            client
                .upload_chunk_with_retry(session_id, index, chunk, CHUNK_UPLOAD_ATTEMPTS)
                .await
                .map_err(|e| upload_failure("chunk", &e))?;
            Ok::<u64, AppError>(len)
        })
        .buffer_unordered(CHUNK_UPLOAD_CONCURRENCY)
        .try_fold(0u64, |sent, len| {
            let sent = sent + len;
            if let Some(report) = progress {
                report(sent, ciphertext_size);
            }
            std::future::ready(Ok(sent))
        })
        .await;
    if let Err(e) = chunks_sent {
        // The chunks still in flight were dropped with the stream above. A
        // session left open holds one of the drive's upload-session slots on
        // the server until it expires a day later, so it is deleted now. The
        // row shows the error only once this returns, and hcfs-client retries
        // a delete for up to a minute, which is likely when the chunk failed
        // because the network went away; so the delete is bounded and its
        // failure only logged. Expiry still removes a session it missed.
        let delete = tokio::time::timeout(SESSION_DELETE_TIMEOUT, client.delete_session(session_id)).await;
        match delete {
            Ok(Ok(())) => {}
            Ok(Err(delete_error)) => tracing::debug!(error = %delete_error, "could not delete a failed remote upload's session"),
            Err(_) => tracing::debug!("deleting a failed remote upload's session timed out"),
        }
        return Err(e);
    }

    // Only finalize claims the upload succeeded; a session left unfinalized
    // is discarded server-side rather than becoming a partial file.
    //
    // With the manifest, hcfs treats a resent finalize that gets 404 (or 409
    // while an earlier copy is still committing) as success when the
    // server's entry is this upload; the bare `finalize_session` would fail
    // it. On that 409 it waits for the other copy for up to 30 s, with the
    // row at 100%. A 409 conflict also deletes the session, so a retry does
    // not resume it and conflict again.
    client
        .finalize_session_for_file(&session.session_id, &request.manifest)
        .await
        .map_err(|e| upload_failure("finalize", &e))?;
    Ok(())
}

/// The error a person reads for a failed upload step: Rust's sentence for
/// its failure kind, never hcfs's text (which carries transport causes and
/// server slugs). The hcfs error goes to the debug log, tagged with `step`.
///
/// The server's two recording refusals stay typed, so a capture delivered
/// here gets the card's Upgrade without its text being matched.
fn upload_failure(step: &str, error: &hcfs_client::sync::SyncError) -> AppError {
    use crate::error::NotReadyKind;
    use crate::sync::events::{RECORDING_LIMIT_REACHED_CODE, RECORDING_TOO_LONG_CODE};
    use hcfs_client::engine::events::FileFailureKind;

    tracing::debug!(step, error = %error, "remote upload step failed");
    let (kind, _) = FileFailureKind::classify(error);
    match &kind {
        FileFailureKind::RecordingLimit { code } if code == RECORDING_LIMIT_REACHED_CODE => AppError::NotReady(NotReadyKind::RecordingLimitReached),
        FileFailureKind::RecordingLimit { code } if code == RECORDING_TOO_LONG_CODE => AppError::NotReady(NotReadyKind::RecordingTooLong),
        _ => AppError::Hcfs(crate::sync::events::FileFailureKindPayload::from(&kind).display_reason()),
    }
}

/// The upload widget row's text for a file that failed. A recording the
/// server refused for the Free plan's count reads as the sync path's row
/// does (`recording_limit_reached_copy`), not as the `NotReady` sentence the
/// pre-record dialog shows.
fn failure_text(error: &AppError) -> String {
    match error {
        AppError::NotReady(crate::error::NotReadyKind::RecordingLimitReached) => crate::sync::events::recording_limit_reached_copy(),
        other => other.to_string(),
    }
}

/// Read chunk `index` of the ciphertext at `path`, on the blocking pool so
/// an 8 MiB read does not stall the async runtime.
pub(crate) async fn read_chunk(path: &Path, index: u32, ciphertext_size: u64) -> Result<bytes::Bytes> {
    use std::io::{Read, Seek, SeekFrom};

    let offset = u64::from(index) * UPLOAD_CHUNK_SIZE;
    let len = ciphertext_size.saturating_sub(offset).min(UPLOAD_CHUNK_SIZE);
    let len = usize::try_from(len).expect("a chunk is at most UPLOAD_CHUNK_SIZE, 8 MiB");
    let path = path.to_path_buf();
    let read = tokio::task::spawn_blocking(move || -> std::io::Result<bytes::Bytes> {
        let mut file = std::fs::File::open(&path)?;
        file.seek(SeekFrom::Start(offset))?;
        let mut buf = vec![0u8; len];
        file.read_exact(&mut buf)?;
        Ok(bytes::Bytes::from(buf))
    })
    .await
    .unwrap_or_else(|join_error| Err(std::io::Error::other(join_error)));
    read.map_err(|e| {
        // The cause (a file shorter than its ciphertext, a permission change,
        // a panic in the task) is for the log, not the upload row.
        tracing::debug!(index, error = %e, "remote upload chunk read failed");
        AppError::Hcfs(CHUNK_READ_FAILED.into())
    })
}

/// What the person reads when a chunk of the encrypted copy cannot be read.
const CHUNK_READ_FAILED: &str = "Could not read the file to upload. Please try again.";

/// Longest a failed upload waits to delete its session before the error is
/// shown. Arbitrary: long enough for one round trip to the server from far
/// away, short enough that the row does not look stuck.
const SESSION_DELETE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(5);

/// Attempts per chunk before giving up, matching the engine's own retry
/// posture: transient transport and 5xx/429 are retried, 4xx is not.
const CHUNK_UPLOAD_ATTEMPTS: u32 = 3;

/// Chunk PUTs one file keeps in flight, matching hcfs-client's per-file
/// `CHUNK_UPLOAD_CONCURRENCY` (`pub(super)`, so it cannot be imported).
///
/// A chunk is acknowledged only after a full round trip plus the server's
/// synchronous write to object storage, so one chunk at a time leaves the
/// uplink idle for most of each chunk. Measured from San Diego against the
/// US endpoint: about 4 s per 8 MiB chunk, under 2 MB/s serially. Memory
/// cost: this many chunk buffers, 64 MiB.
const CHUNK_UPLOAD_CONCURRENCY: usize = 8;

/// Send one file to a folder this device does not sync.
///
/// `app` is optional so the live lane can drive this without a Tauri
/// runtime; when present, each phase is emitted so the sync widget can
/// show the file moving instead of a toast sitting there.
pub async fn upload_to_remote_folder(
    state: &AppState,
    pool: &SqlitePool,
    account_id: &str,
    label: &str,
    parent_path: &str,
    source: &Path,
    identity: &DriveIdentity,
) -> Result<()> {
    let mnemonic = crate::sync::fileops::remote::session_mnemonic(state)?;
    let keys = crate::sync::fileops::remote::drive_key_material_for_label(state, account_id, label, &mnemonic, identity).await?;
    upload_to_remote_folder_with_progress(
        pool,
        account_id,
        label,
        parent_path,
        source,
        identity,
        &keys,
        None::<&UploadBatch>,
        None,
        &UploadAs::default(),
    )
    .await
}

#[allow(clippy::too_many_arguments)] // one file's worth of context, not a call site's
pub(crate) async fn upload_to_remote_folder_with_progress<R: tauri::Runtime>(
    pool: &SqlitePool,
    account_id: &str,
    label: &str,
    parent_path: &str,
    source: &Path,
    identity: &DriveIdentity,
    // The drive's key material, resolved ONCE by the caller. Deriving it
    // here meant a key derivation PER FILE, and for a drive shared with this
    // account that is not synced here that is an Argon2id grant open apiece,
    // seconds each, so a fifty-file upload spent over a minute re-deriving
    // the same key.
    keys: &crate::sync::fileops::remote::DriveKeyMaterial,
    batch: Option<&UploadBatch<R>>,
    capture: Option<hcfs_shared::network::Capture>,
    upload_as: &UploadAs,
) -> Result<()> {
    let own_name = source
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::Validation("File has no usable name".into()))?;
    // A Keep both answer gives it a new name; everything below names the
    // file by what it is called on the server.
    let file_name = upload_as.name.clone().unwrap_or_else(|| own_name.to_string());

    // ONE source for both keys: they must agree, and only the encryption
    // path used to have a member branch. A folder grant holder's material is
    // the derived key itself, which is both (see `DriveKeyMaterial`).
    let encryption_key = keys.encryption_key()?;
    let signing_key = keys.signing_key()?;

    // The salted hash is over the PLAINTEXT and is what the server uses to
    // recognise the same content again, so it is computed from the source
    // file, never from the ciphertext.
    // Salted with the namespace the file LANDS in, matching the manifest: the
    // server recognises identical content by this, so salting with the
    // uploader's account on somebody else's drive would never match the
    // drive's own files.
    let (salted_hash, size_bytes) = hcfs_client::hash::compute_salted_hash_file(source, &identity.wire_ss58)
        .map_err(|e| AppError::Crypto(format!("Failed to hash {}: {e}", source.display())))?;

    let relative_path = wire_relative_path(parent_path, &file_name);
    let (path_hash, sealed_path) = upload_as.wire_ids(&relative_path);
    let encrypted_path =
        hcfs_crypto::encrypt_small(sealed_path.as_bytes(), &encryption_key).map_err(|e| AppError::Crypto(format!("Failed to seal path: {e}")))?;

    // Encrypt beside the app's own temp area, not next to the user's file:
    // the source may sit on a read-only volume or one the app cannot write.
    let temp_dir = std::env::temp_dir().join("hippius-remote-upload");
    std::fs::create_dir_all(&temp_dir)?;
    let ciphertext_path = temp_dir.join(format!("{}.bin", uuid::Uuid::new_v4()));

    // One emitter for every phase, so a row cannot appear with one shape
    // here and another there.
    let emit = |status: &str, sent: u64, error: Option<String>| {
        if let Some(batch) = batch {
            batch.emit(RemoteUploadProgress {
                batch_id: batch.id,
                path: relative_path.clone(),
                file_name: file_name.clone(),
                label: label.to_string(),
                bytes_transferred: sent,
                total_bytes: size_bytes,
                status: status.to_string(),
                error,
                note: None,
            });
        }
    };

    emit("encrypting", 0, None);
    let result = seal_and_describe(SealRequest {
        source,
        ciphertext_path: &ciphertext_path,
        encryption_key: &encryption_key,
        signing_key: &signing_key,
        identity,
        size_bytes,
        path_hash,
        salted_hash,
        encrypted_path,
        file_name: &file_name,
        relative_path: &relative_path,
        capture,
    });

    // The ciphertext is a plaintext-equivalent artifact; remove it whether
    // the upload succeeded, failed, or the manifest never got built.
    let cleanup = |path: &Path| {
        if let Err(e) = std::fs::remove_file(path) {
            tracing::warn!(error = %e, "failed to remove remote-upload ciphertext");
        }
    };

    let manifest = match result {
        Ok(m) => m,
        Err(e) => {
            cleanup(&ciphertext_path);
            emit("error", 0, Some(e.to_string()));
            return Err(e);
        }
    };
    let manifest = upload_as.revision_of(manifest);

    let client = crate::sync::fileops::remote::build_client(pool, account_id, identity).await?;

    // The transfer callback runs on hcfs's thread, so it gets its own
    // owned copies rather than borrowing the closure above.
    let progress = batch.map(|batch| {
        transfer_progress(
            batch.app.clone(),
            batch.id,
            batch.capture_backup,
            &relative_path,
            &file_name,
            label,
            size_bytes,
        )
    });

    let ciphertext_size = std::fs::metadata(&ciphertext_path).map_or(0, |m| m.len());
    // Not `?`: the ciphertext still has to be cleaned up below, whichever
    // way this goes.
    let outcome = match transport_chunk_count(ciphertext_size) {
        Err(e) => Err(e),
        Ok(chunks) if upload_uses_session(chunks) => {
            send_in_session(&client, manifest, &ciphertext_path, ciphertext_size, chunks, progress.as_ref()).await
        }
        Ok(_) => client
            .upload(manifest, &ciphertext_path, progress)
            .await
            .map(|_| ())
            .map_err(|e| upload_failure("upload", &e)),
    };
    cleanup(&ciphertext_path);
    match &outcome {
        Ok(()) => emit("completed", size_bytes, None),
        Err(e) => emit("error", 0, Some(e.to_string())),
    }
    outcome
}

/// Upload files into a folder this device does not sync.
///
/// Gated like every other Drive write: the bytes have to fit the plan
/// allowance before anything is encrypted, so an over-quota account is
/// refused here rather than after the upload work is done.
///
/// Partial success is real — each file is independent, and one failure
/// should not discard the ones that landed — so failures come back per
/// file rather than as a single error.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // the IPC payload's shape, not a call site's
pub async fn upload_files_to_remote_folder<R: tauri::Runtime>(
    state: tauri::State<'_, AppState>,
    app: tauri::AppHandle<R>,
    account_id: String,
    label: String,
    parent_path: Option<String>,
    file_paths: Vec<String>,
    owner_ss58: Option<String>,
    folder_hash: Option<String>,
    // Keep both / Replace / Skip per picked path, from the name clash dialog.
    // A path with no answer uploads as before, and the server refuses it if
    // its name is taken.
    on_clash: Option<ClashChoices>,
) -> Result<Vec<RemoteUploadFailure>> {
    let account_id = state.require_session_account(&account_id)?;
    upload_files_to_remote_folder_inner(
        state.inner(),
        app,
        &account_id,
        &label,
        parent_path,
        &file_paths,
        owner_ss58,
        folder_hash,
        None,
        false,
        on_clash.as_ref(),
    )
    .await
}

/// Body of [`upload_files_to_remote_folder`], for callers inside the backend
/// that have no `tauri::State` — screen capture files its screenshots through
/// here, so a capture takes exactly the path, gate and progress rows a
/// dropped file does rather than a second upload path.
///
/// `account_id` MUST already be the validated session account. `capture` is
/// declared on every file in `file_paths`, so only a capture delivery passes
/// one, with its one file. `capture_backup` is that file's copy saved into
/// the drive after its link made the capture's own copy, and words its rows
/// as a backup ([`UploadBatch::capture_backup`]).
#[allow(clippy::too_many_arguments)] // the IPC payload's shape, passed through
pub(crate) async fn upload_files_to_remote_folder_inner<R: tauri::Runtime>(
    state: &AppState,
    app: tauri::AppHandle<R>,
    account_id: &str,
    label: &str,
    parent_path: Option<String>,
    file_paths: &[String],
    owner_ss58: Option<String>,
    folder_hash: Option<String>,
    capture: Option<hcfs_shared::network::Capture>,
    capture_backup: bool,
    on_clash: Option<&ClashChoices>,
) -> Result<Vec<RemoteUploadFailure>> {
    let account_id = account_id.to_string();
    let label = label.to_string();

    let pool = state.pool()?;
    // Resolved BEFORE the gate, and resolved ONCE. Two things depend on it:
    // a drive shared with this account that is not synced here has no local
    // row, so the lenient fallback would answer with THIS account's namespace
    // and upload into the wrong drive; and storage there is paid for by the
    // OWNER, so the pre-flight has to name the drive or it asks about the
    // caller's own allowance instead.
    let identity = crate::sync::fileops::remote::upload_target_identity(pool, &account_id, &label, owner_ss58, folder_hash).await?;

    // A picked link is refused (F-24), never followed out of what was
    // picked: it is reported as that file's failure and nothing else about
    // it is read, sized or uploaded.
    let (file_paths, mut failures) = screen_picked_files(file_paths).await;
    let file_paths = file_paths.as_slice();
    let total_bytes: u64 = file_paths.iter().filter_map(|p| std::fs::metadata(p).ok()).map(|m| m.len()).sum();
    crate::billing::eligibility::require_eligible_for_drive(
        state,
        &account_id,
        crate::billing::eligibility::InsufficientCreditsAction::FileUpload,
        total_bytes,
        Some(&identity),
    )
    .await?;
    // Relative to what the user is looking at; a folder grant is browsed
    // rooted at its folder, so the grant goes in front (`rooted_path`).
    let parent = crate::sync::identity::rooted_path(&label, &parent_path.unwrap_or_default());

    // Each file's name and what it replaces, decided before anything is
    // announced so a renamed file's rows carry its new name. The folder is
    // listed only when an answer needs it.
    let listing = if upload_clash::needs_listing(on_clash) {
        list_remote_destination(pool, &account_id, &identity, &parent).await?
    } else {
        RemoteListing::default()
    };
    let mut taken = upload_clash::Taken::new(listing.present());
    let mut planned: Vec<(&String, UploadAs)> = Vec::with_capacity(file_paths.len());
    for path in file_paths {
        let Some(name) = upload_clash::picked_name(path) else {
            planned.push((path, UploadAs::default()));
            continue;
        };
        let choice = upload_clash::choice_for(on_clash, path);
        match upload_as_for(&name, choice, &listing, &taken, &parent) {
            Ok(Some(upload_as)) => {
                taken.claim(upload_as.name.as_deref().unwrap_or(&name), false);
                planned.push((path, upload_as));
            }
            Ok(None) => {}
            Err(e) => failures.push(RemoteUploadFailure {
                name,
                error: failure_text(&e),
                cause: e,
            }),
        }
    }

    // Announce the WHOLE batch before uploading any of it, so the widget
    // shows a queue rather than one row that is replaced each time the
    // next file starts. Sizes come from disk here because nothing has
    // been read yet; a file that cannot be stat'd still gets a row, since
    // a missing row is worse than an unknown size.
    let batch = if capture_backup {
        UploadBatch::capture_backup(app)
    } else {
        UploadBatch::new(app)
    };
    // ONCE per upload, not per file: deriving it inside the loop meant a key
    // derivation for every file, and for an unsynced shared drive that is an
    // Argon2id grant open apiece.
    let keys = {
        let mnemonic = crate::sync::fileops::remote::session_mnemonic(state)?;
        crate::sync::fileops::remote::drive_key_material_for_label(state, &account_id, &label, &mnemonic, &identity).await?
    };
    for (path, upload_as) in &planned {
        let source = std::path::Path::new(path.as_str());
        let Some(name) = upload_as.name.as_deref().or_else(|| source.file_name().and_then(|n| n.to_str())) else {
            continue;
        };
        batch.emit(RemoteUploadProgress {
            batch_id: batch.id,
            path: wire_relative_path(&parent, name),
            file_name: name.to_string(),
            label: label.clone(),
            bytes_transferred: 0,
            total_bytes: std::fs::metadata(source).map_or(0, |m| m.len()),
            status: "pending".into(),
            error: None,
            note: None,
        });
    }

    for (path, upload_as) in &planned {
        let path = path.as_str();
        let source = std::path::Path::new(path);
        let sent = upload_to_remote_folder_with_progress(
            pool,
            &account_id,
            &label,
            &parent,
            source,
            &identity,
            &keys,
            Some(&batch),
            capture,
            upload_as,
        )
        .await;
        if let Err(e) = sent {
            tracing::warn!(file = %path, error = %e, "remote upload failed");
            failures.push(RemoteUploadFailure {
                name: source.file_name().and_then(|n| n.to_str()).unwrap_or(path).to_string(),
                // Rust owns the sentence the user reads — never reqwest's Display.
                error: failure_text(&e),
                cause: e,
            });
        }
    }
    Ok(failures)
}

/// One file inside a folder being uploaded: where it is, and the wire
/// folder it belongs in once uploaded.
struct PlannedUpload {
    source: std::path::PathBuf,
    parent: String,
    /// Length when the walk listed it. The gate total and the queued rows
    /// read this rather than stat every file again on the async runtime.
    size: u64,
}

/// Most segments a wire path may have (`hcfs_shared::path_validator`'s
/// depth rule, which counts the file itself). The walk measures each folder
/// by its full wire path, upload target included, so no planned file is
/// one the server refuses for depth. Symlinks are never followed
/// (`visible_children`), so this is not a cycle guard: it refuses a tree
/// too deep to address rather than walking it to the end.
const REMOTE_FOLDER_WALK_MAX_DEPTH: usize = hcfs_shared::path_validator::MAX_DEPTH;

/// Flatten a folder into the files to upload and the wire folder each
/// belongs in.
///
/// Pure apart from reading the directory tree, so the path arithmetic —
/// the part that decides where a file LANDS on the server — is testable
/// without a server. Hidden names and symlinks are skipped by
/// `pathops::visible_children`, the rule every tree upload shares, so a
/// folder uploaded here and the same folder synced locally produce the
/// same file set. Children it reports as unreadable or as non-UTF-8 are
/// skipped too.
///
/// # Errors
///
/// [`AppError::Validation`] naming the first folder whose wire path leaves
/// no room for a file under [`REMOTE_FOLDER_WALK_MAX_DEPTH`]. Refused rather
/// than skipped: a silently partial upload is what this used to do.
///
/// `name` puts the folder under another name than its own: the Keep both
/// name a clash answer gave it.
fn plan_folder_upload(root: &Path, wire_parent: &str, name: Option<&str>) -> Result<Vec<PlannedUpload>> {
    let Some(folder_name) = name.or_else(|| root.file_name().and_then(|n| n.to_str())) else {
        return Ok(Vec::new());
    };
    let base = wire_relative_path(wire_parent, folder_name);
    let base_depth = base.split('/').count();
    if base_depth >= REMOTE_FOLDER_WALK_MAX_DEPTH {
        return Err(too_deep(root, folder_name, root));
    }

    let mut planned = Vec::new();
    // Each entry carries its wire path's segment count: the stack's length
    // is how many folders are waiting, which a wide folder makes large.
    let mut stack = vec![(root.to_path_buf(), base, base_depth)];
    while let Some((dir, parent, depth)) = stack.pop() {
        // An unreadable subfolder is skipped here (the other files still
        // upload and the result lists per-file failures); a share instead
        // treats it as fatal.
        let Ok(children) = visible_children(&dir, usize::MAX) else { continue };
        for child in children {
            match child.kind {
                // A file inside the child would take `depth + 2` segments.
                VisibleKind::Dir if depth + 2 > REMOTE_FOLDER_WALK_MAX_DEPTH => {
                    return Err(too_deep(root, folder_name, &child.path));
                }
                VisibleKind::Dir => stack.push((child.path, wire_relative_path(&parent, &child.name), depth + 1)),
                VisibleKind::File { size } => planned.push(PlannedUpload {
                    source: child.path,
                    parent: parent.clone(),
                    size,
                }),
                // Skipped as an unreadable folder is: the rest still upload.
                // A non-UTF-8 name has no wire spelling (and never occurs
                // on APFS).
                VisibleKind::Unreadable { .. } | VisibleKind::NotText => {}
            }
        }
    }
    Ok(planned)
}

/// The refusal for a folder past the depth cap, named from the uploaded
/// folder down so the user can find it.
fn too_deep(root: &Path, folder_name: &str, dir: &Path) -> AppError {
    let inside = dir.strip_prefix(root).unwrap_or(dir);
    AppError::Validation(format!(
        "\u{201c}{}\u{201d} is nested too deeply to upload: a drive holds files at most \
         {REMOTE_FOLDER_WALK_MAX_DEPTH} levels deep. Upload a folder closer to it, or move it \
         higher up.",
        Path::new(folder_name).join(inside).display()
    ))
}

/// Upload a whole folder into a drive this device does not sync.
///
/// The desktop's other folder upload copies into a local sync root and
/// lets the engine push it; there is no such root here, so the tree is
/// walked and each file posted with the wire path that reproduces the
/// folder structure on the server.
///
/// Gated on the total bytes before anything is read, like every other
/// Drive write, and reports per-file failures rather than one error — the
/// files are independent and one failure must not discard the rest.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // the IPC payload's shape, not a call site's
pub async fn upload_folder_to_remote_folder<R: tauri::Runtime>(
    state: tauri::State<'_, AppState>,
    app: tauri::AppHandle<R>,
    account_id: String,
    label: String,
    parent_path: Option<String>,
    folder_path: String,
    owner_ss58: Option<String>,
    folder_hash: Option<String>,
    // The answer to the name clash dialog when a folder of this name is
    // already there: Keep both uploads it as "Name (1)", Skip uploads
    // nothing. None uploads into the folder that is there, as before.
    on_clash: Option<ClashChoice>,
) -> Result<Vec<RemoteUploadFailure>> {
    let account_id = state.require_session_account(&account_id)?;
    let root = std::path::Path::new(&folder_path);
    check_picked_folder(root).await?;
    let on_clash = on_clash.unwrap_or_default();
    if on_clash == ClashChoice::Skip {
        return Ok(Vec::new());
    }

    // Relative to what the user is looking at; a folder grant is browsed
    // rooted at its folder, so the grant goes in front (`rooted_path`).
    let parent = crate::sync::identity::rooted_path(&label, &parent_path.unwrap_or_default());

    // Keep both names the folder before the walk, so every file's wire path
    // is under the new name. Replace never deletes a folder: `place` keeps
    // both instead.
    let pool = state.pool()?;
    let identity = crate::sync::fileops::remote::upload_target_identity(pool, &account_id, &label, owner_ss58, folder_hash).await?;
    let folder_name = match (on_clash, root.file_name().and_then(|n| n.to_str())) {
        (ClashChoice::KeepBoth | ClashChoice::Replace, Some(own)) => {
            let listing = list_remote_destination(pool, &account_id, &identity, &parent).await?;
            match upload_clash::place(own, true, on_clash, &upload_clash::Taken::new(listing.present()))? {
                Placement::As(name) | Placement::Replace(name) if name != own => Some(name),
                _ => None,
            }
        }
        _ => None,
    };
    let planned = tokio::task::spawn_blocking({
        let root = root.to_path_buf();
        let parent = parent.clone();
        move || plan_folder_upload(&root, &parent, folder_name.as_deref())
    })
    .await
    .map_err(|e| AppError::Other(format!("Could not read that folder: {e}")))??;

    if planned.is_empty() {
        return Err(AppError::Validation("That folder has no files to upload.".into()));
    }
    // The drive was resolved above, before the walk; it is named so the
    // OWNER's allowance is what the pre-flight asks about.

    let total_bytes: u64 = planned.iter().map(|p| p.size).sum();
    crate::billing::eligibility::require_eligible_for_drive(
        state.inner(),
        &account_id,
        crate::billing::eligibility::InsufficientCreditsAction::FolderUpload,
        total_bytes,
        Some(&identity),
    )
    .await?;
    let batch = UploadBatch::new(app);
    // ONCE per upload, not per file: deriving it inside the loop meant a key
    // derivation for every file, and for an unsynced shared drive that is an
    // Argon2id grant open apiece.
    let keys = {
        let mnemonic = crate::sync::fileops::remote::session_mnemonic(state.inner())?;
        crate::sync::fileops::remote::drive_key_material_for_label(state.inner(), &account_id, &label, &mnemonic, &identity).await?
    };

    // The whole batch is announced before any of it moves, so the widget
    // shows a queue rather than one row replaced per file.
    for item in &planned {
        let Some(name) = item.source.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        batch.emit(RemoteUploadProgress {
            batch_id: batch.id,
            path: wire_relative_path(&item.parent, name),
            file_name: name.to_string(),
            label: label.clone(),
            bytes_transferred: 0,
            total_bytes: item.size,
            status: "pending".into(),
            error: None,
            note: None,
        });
    }

    let mut failures = Vec::new();
    for item in &planned {
        let sent = upload_to_remote_folder_with_progress(
            pool,
            &account_id,
            &label,
            &item.parent,
            &item.source,
            &identity,
            &keys,
            Some(&batch),
            None,
            &UploadAs::default(),
        )
        .await;
        if let Err(e) = sent {
            tracing::warn!(file = %item.source.display(), error = %e, "remote folder upload failed for one file");
            failures.push(RemoteUploadFailure {
                name: item.source.file_name().and_then(|n| n.to_str()).unwrap_or_default().to_string(),
                error: failure_text(&e),
                cause: e,
            });
        }
    }
    Ok(failures)
}

/// One file that did not make it, named so the UI can say which.
#[derive(serde::Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct RemoteUploadFailure {
    pub name: String,
    pub error: String,
    /// The error `error` was written from, for a backend caller that answers
    /// it by kind (a capture's card). Not sent to the UI.
    #[serde(skip)]
    pub cause: AppError,
}

/// Split the picked files into those to upload and a failure for each one
/// that is a symbolic link (or Windows junction): the same refusal and
/// wording as adding to a drive synced here (`refuse_picked_link`, F-24).
async fn screen_picked_files(file_paths: &[String]) -> (Vec<String>, Vec<RemoteUploadFailure>) {
    let mut allowed = Vec::with_capacity(file_paths.len());
    let mut refused = Vec::new();
    for path in file_paths {
        match crate::sync::fileops::files::refuse_picked_link(std::path::Path::new(path)).await {
            Ok(()) => allowed.push(path.clone()),
            Err(e) => refused.push(RemoteUploadFailure {
                name: std::path::Path::new(path)
                    .file_name()
                    .and_then(|n| n.to_str())
                    .unwrap_or(path)
                    .to_string(),
                error: failure_text(&e),
                cause: e,
            }),
        }
    }
    (allowed, refused)
}

/// The picked folder of a folder upload: refused when it is a link (F-24),
/// before anything under it is listed or sized, then required to be a folder.
async fn check_picked_folder(root: &std::path::Path) -> Result<()> {
    crate::sync::fileops::files::refuse_picked_link(root).await?;
    if !root.is_dir() {
        return Err(AppError::Validation("That is not a folder.".into()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn row(status: &str, error: Option<&str>) -> RemoteUploadProgress {
        RemoteUploadProgress {
            batch_id: 7,
            path: "Recording 2026-11-27 at 06.15.00.mp4".into(),
            file_name: "Recording 2026-11-27 at 06.15.00.mp4".into(),
            label: "Hippius Captures".into(),
            bytes_transferred: 24,
            total_bytes: 100,
            status: status.into(),
            error: error.map(str::to_string),
            note: None,
        }
    }

    /// A capture's drive copy, sent after its link made the capture's own
    /// copy, reads as a backup in the upload list at every step, its failure
    /// included; every other upload is left exactly as it was built.
    #[test]
    fn a_captures_drive_copy_reads_as_a_backup_and_nothing_else_does() {
        let note = |status: &str| stamped(true, row(status, None)).note;
        for status in ["pending", "encrypting", "inProgress"] {
            assert_eq!(note(status).as_deref(), Some(BACKUP_UPLOADING), "{status}");
        }
        assert_eq!(note("completed").as_deref(), Some(BACKUP_DONE));
        let failed = stamped(true, row("error", Some("Network error: error sending request for url (https://x)")));
        assert_eq!(failed.note.as_deref(), Some(BACKUP_FAILED));
        assert_eq!(
            failed.error.as_deref(),
            Some(BACKUP_FAILED),
            "the widget's red line says the backup failed"
        );
        let sent = stamped(true, row("inProgress", None));
        assert_eq!((sent.bytes_transferred, sent.total_bytes, sent.status.as_str()), (24, 100, "inProgress"));
        assert_eq!(sent.error, None);

        let plain = stamped(false, row("inProgress", None));
        assert_eq!(plain.note, None);
        let json = serde_json::to_value(&plain).unwrap();
        assert!(json.get("note").is_none(), "an ordinary row carries no note");
        assert_eq!(serde_json::to_value(&sent).unwrap()["note"], BACKUP_UPLOADING, "sent as `note`");
    }

    /// The server's recording refusals come back typed, so the capture card
    /// answers them by kind (`capture::deliver::failure_reason`), and the
    /// widget row's text for each is the copy the sync path shows. Any other
    /// failure stays Rust's sentence for its kind.
    #[test]
    fn a_recording_refusal_stays_typed() {
        use crate::error::NotReadyKind;
        let refused = |code: &str| hcfs_client::sync::SyncError::Http {
            status: 403,
            code: Some(code.to_string()),
            message: "refused".to_string(),
        };

        let limit = upload_failure("finalize", &refused("recording_limit_reached"));
        assert!(matches!(limit, AppError::NotReady(NotReadyKind::RecordingLimitReached)), "{limit:?}");
        assert_eq!(failure_text(&limit), crate::sync::events::recording_limit_reached_copy());

        let long = upload_failure("finalize", &refused("recording_too_long"));
        assert!(matches!(long, AppError::NotReady(NotReadyKind::RecordingTooLong)), "{long:?}");
        assert_eq!(failure_text(&long), crate::sync::events::recording_too_long_copy());

        let other = upload_failure("finalize", &refused("forbidden"));
        assert!(matches!(other, AppError::Hcfs(_)), "{other:?}");
    }

    /// The wire path is hashed and encrypted, so a Windows separator would
    /// give the same logical file a different identity than a Mac client's.
    #[test]
    fn the_wire_path_always_uses_forward_slashes() {
        assert_eq!(wire_relative_path("Photos\\2024", "a.jpg"), "Photos/2024/a.jpg");
        assert_eq!(wire_relative_path("Photos/2024", "a.jpg"), "Photos/2024/a.jpg");
    }

    /// The folder root is the empty parent, and must not become "/a.jpg" —
    /// a leading slash is a different path_hash.
    #[test]
    fn a_root_upload_is_just_the_file_name() {
        for parent in ["", "/", "//"] {
            assert_eq!(wire_relative_path(parent, "a.jpg"), "a.jpg");
        }
    }

    #[test]
    fn surrounding_separators_do_not_leak_into_the_path() {
        assert_eq!(wire_relative_path("/Photos/", "a.jpg"), "Photos/a.jpg");
    }

    /// The bug this boundary fixes: everything above one chunk was posted
    /// single-shot, and the server refused it at the end of the transfer.
    #[test]
    fn anything_past_one_chunk_goes_through_a_session() {
        let session = |size: u64| upload_uses_session(transport_chunk_count(size).unwrap());

        assert!(!session(0));
        assert!(!session(1));
        assert!(!session(UPLOAD_CHUNK_SIZE));
        assert!(session(UPLOAD_CHUNK_SIZE + 1));
        assert!(session(UPLOAD_CHUNK_SIZE * 40));
    }

    /// A partial last chunk is still a chunk; rounding down would leave
    /// the tail of every file that is not an exact multiple unsent.
    #[test]
    fn the_chunk_count_covers_the_whole_ciphertext() {
        assert_eq!(transport_chunk_count(UPLOAD_CHUNK_SIZE).unwrap(), 1);
        assert_eq!(transport_chunk_count(UPLOAD_CHUNK_SIZE + 1).unwrap(), 2);
        assert_eq!(transport_chunk_count(UPLOAD_CHUNK_SIZE * 3).unwrap(), 3);
        assert_eq!(transport_chunk_count(UPLOAD_CHUNK_SIZE * 3 - 1).unwrap(), 3);
    }

    /// The folder's own name is part of the wire path, so uploading
    /// `~/Photos` into a drive root puts its files under `Photos/`, not
    /// loose in the root where they would collide with everything else.
    #[test]
    fn a_folder_upload_keeps_its_own_name_and_shape() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        std::fs::create_dir_all(root.join("2024")).expect("nested dir");
        std::fs::write(root.join("a.jpg"), b"a").expect("root file");
        std::fs::write(root.join("2024").join("b.jpg"), b"b").expect("nested file");

        let mut planned: Vec<String> = plan_folder_upload(&root, "", None)
            .expect("plan")
            .into_iter()
            .map(|p| wire_relative_path(&p.parent, p.source.file_name().unwrap().to_str().unwrap()))
            .collect();
        planned.sort();

        assert_eq!(planned, vec!["Photos/2024/b.jpg", "Photos/a.jpg"]);
    }

    /// Keep both on a folder upload puts every file under the new name.
    #[test]
    fn a_folder_kept_both_uploads_under_its_new_name() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        std::fs::create_dir_all(root.join("2024")).expect("nested dir");
        std::fs::write(root.join("2024").join("b.jpg"), b"b").expect("nested file");

        let planned: Vec<String> = plan_folder_upload(&root, "Trips", Some("Photos (1)"))
            .expect("plan")
            .into_iter()
            .map(|p| wire_relative_path(&p.parent, p.source.file_name().unwrap().to_str().unwrap()))
            .collect();
        assert_eq!(planned, vec!["Trips/Photos (1)/2024/b.jpg"]);
    }

    fn listed(name: &str, wire: &str, seq: u64) -> ListedFile {
        ListedFile {
            name: name.to_string(),
            path_hash: hcfs_crypto::compute_path_hash(wire),
            revision_id: hcfs_shared::revision_id::RevisionId::from_bytes([seq as u8; 32]),
            revision_seq: seq,
        }
    }

    fn listing(files: Vec<ListedFile>, folders: &[&str]) -> RemoteListing {
        RemoteListing {
            folders: folders.iter().map(ToString::to_string).collect(),
            files,
        }
    }

    /// Replace writes the next revision of exactly the listed file: its id,
    /// its revision as the base, and the sequence after it.
    #[test]
    fn replace_targets_the_listed_revision_of_that_file() {
        let there = listing(vec![listed("report.pdf", "Docs/report.pdf", 4)], &[]);
        let taken = upload_clash::Taken::new(there.present());
        let placed = upload_as_for("report.pdf", ClashChoice::Replace, &there, &taken, "Docs")
            .unwrap()
            .expect("uploaded");
        assert_eq!(placed.name, None, "a replace keeps the name");
        let r = placed.replaces.expect("replaces the file there");
        assert_eq!(r.path_hash, hcfs_crypto::compute_path_hash("Docs/report.pdf"));
        assert_eq!(r.revision_seq, 4);
        assert_eq!(r.revision_id, hcfs_shared::revision_id::RevisionId::from_bytes([4; 32]));
    }

    /// A file a Mac synced is hashed under its NFD spelling: Replace finds
    /// that form, so the server sees a new revision and not a second file.
    #[test]
    fn replace_keeps_the_form_the_file_was_hashed_in() {
        use unicode_normalization::UnicodeNormalization;
        let nfc = "caf\u{e9}.txt";
        let nfd: String = nfc.nfd().collect();
        let mut file = listed(nfc, &nfd, 1);
        file.path_hash = hcfs_crypto::compute_path_hash(&nfd);
        let there = listing(vec![file], &[]);
        let taken = upload_clash::Taken::new(there.present());
        let r = upload_as_for(nfc, ClashChoice::Replace, &there, &taken, "")
            .unwrap()
            .unwrap()
            .replaces
            .expect("replaces");
        assert_eq!(r.form.sealed(nfc), nfd);
    }

    /// A listed id this path cannot have is never written over: the file is
    /// kept beside it instead.
    #[test]
    fn replace_without_a_matching_id_keeps_both() {
        let there = listing(vec![listed("a.txt", "elsewhere/a.txt", 2)], &[]);
        let taken = upload_clash::Taken::new(there.present());
        let placed = upload_as_for("a.txt", ClashChoice::Replace, &there, &taken, "").unwrap().unwrap();
        assert_eq!(placed.replaces, None);
        assert_eq!(placed.name.as_deref(), Some("a (1).txt"));
    }

    #[test]
    fn keep_both_skip_and_no_clash_on_a_remote_folder() {
        let there = listing(vec![listed("a.txt", "a.txt", 1)], &["Photos"]);
        let taken = upload_clash::Taken::new(there.present());
        let kept = upload_as_for("a.txt", ClashChoice::KeepBoth, &there, &taken, "").unwrap().unwrap();
        assert_eq!(kept.name.as_deref(), Some("a (1).txt"));
        assert_eq!(kept.replaces, None);
        assert!(upload_as_for("a.txt", ClashChoice::Skip, &there, &taken, "").unwrap().is_none());
        let over_folder = upload_as_for("Photos", ClashChoice::Replace, &there, &taken, "").unwrap().unwrap();
        assert_eq!(over_folder.name.as_deref(), Some("Photos (1)"), "a folder is never replaced");
        let fresh = upload_as_for("new.txt", ClashChoice::Ask, &there, &taken, "").unwrap().unwrap();
        assert_eq!((fresh.name, fresh.replaces), (None, None));
    }

    /// Each planned file carries the length the walk listed, which is what
    /// the eligibility gate totals: no second stat per file.
    #[test]
    fn a_folder_upload_carries_each_file_size() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        std::fs::create_dir_all(root.join("2024")).expect("nested dir");
        std::fs::write(root.join("a.jpg"), b"abc").expect("root file");
        std::fs::write(root.join("2024").join("b.jpg"), vec![0u8; 1_000]).expect("nested file");

        let mut sizes: Vec<u64> = plan_folder_upload(&root, "", None).expect("plan").iter().map(|p| p.size).collect();
        sizes.sort_unstable();
        assert_eq!(sizes, vec![3, 1_000]);
    }

    /// Uploading into a subfolder nests under it rather than replacing it.
    #[test]
    fn a_folder_upload_nests_under_the_parent_it_was_started_from() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        std::fs::create_dir_all(&root).expect("dir");
        std::fs::write(root.join("a.jpg"), b"a").expect("file");

        let planned = plan_folder_upload(&root, "Archive/2023", None).expect("plan");
        assert_eq!(planned.len(), 1);
        assert_eq!(planned[0].parent, "Archive/2023/Photos");
    }

    /// The same hidden-name rule the engine uses, so a folder uploaded
    /// here and the same folder synced locally hold one file set.
    #[test]
    fn a_folder_upload_skips_what_the_engine_skips() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        std::fs::create_dir_all(root.join(".git")).expect("hidden dir");
        std::fs::write(root.join(".DS_Store"), b"x").expect("hidden file");
        std::fs::write(root.join(".git").join("config"), b"x").expect("file in hidden dir");
        std::fs::write(root.join("a.jpg"), b"a").expect("visible file");

        let planned = plan_folder_upload(&root, "", None).expect("plan");
        assert_eq!(planned.len(), 1, "only the visible file is uploaded");
        assert_eq!(planned[0].source.file_name().unwrap(), "a.jpg");
    }

    /// A symlink is never uploaded: it is neither a file nor a directory to
    /// the walk, which is also what keeps a link cycle out of it.
    #[cfg(unix)]
    #[test]
    fn a_folder_upload_skips_symlinks() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        std::fs::create_dir_all(&root).expect("dir");
        std::fs::write(root.join("a.jpg"), b"a").expect("file");
        std::os::unix::fs::symlink(root.join("a.jpg"), root.join("link.jpg")).expect("file link");
        std::os::unix::fs::symlink(&root, root.join("loop")).expect("dir link");

        let planned = plan_folder_upload(&root, "", None).expect("plan");
        assert_eq!(planned.len(), 1);
        assert_eq!(planned[0].source.file_name().unwrap(), "a.jpg");
    }

    /// A picked folder link is refused before its target is listed, with
    /// the same wording as adding it to a drive synced here (F-24).
    #[cfg(unix)]
    #[tokio::test]
    async fn a_picked_folder_link_is_refused_for_a_remote_upload() {
        let dir = tempfile::tempdir().expect("temp dir");
        let target = dir.path().join("Elsewhere");
        std::fs::create_dir_all(&target).expect("dir");
        std::fs::write(target.join("secret.txt"), b"s").expect("file");
        let link = dir.path().join("Photos");
        std::os::unix::fs::symlink(&target, &link).expect("folder link");

        let err = check_picked_folder(&link).await.expect_err("a folder link is refused");
        assert!(matches!(err, AppError::Validation(ref m) if m.contains("Photos")), "{err:?}");
        for spelled in [format!("{}/", link.display()), format!("{}/.", link.display())] {
            assert!(check_picked_folder(std::path::Path::new(&spelled)).await.is_err(), "{spelled}");
        }
        check_picked_folder(&target).await.expect("a real folder is allowed");
    }

    /// A picked file link becomes that file's failure; the other files go on.
    #[cfg(unix)]
    #[tokio::test]
    async fn a_picked_file_link_is_reported_and_the_rest_upload() {
        let dir = tempfile::tempdir().expect("temp dir");
        let real = dir.path().join("a.jpg");
        std::fs::write(&real, b"a").expect("file");
        let link = dir.path().join("link.jpg");
        std::os::unix::fs::symlink(&real, &link).expect("file link");
        let picked = vec![real.display().to_string(), link.display().to_string()];

        let (allowed, refused) = screen_picked_files(&picked).await;
        assert_eq!(allowed, vec![real.display().to_string()]);
        assert_eq!(refused.len(), 1);
        assert_eq!(refused[0].name, "link.jpg");
        assert!(matches!(refused[0].cause, AppError::Validation(_)));
    }

    /// Both upload commands run the check before reading anything.
    #[test]
    fn both_remote_upload_commands_refuse_picked_links_first() {
        let src = include_str!("remote_upload.rs");
        let files = &src[src
            .find("pub(crate) async fn upload_files_to_remote_folder_inner<R: tauri::Runtime>(")
            .expect("files")..];
        assert!(
            files.find("screen_picked_files(").expect("files screened") < files.find("metadata(p)").expect("sizing"),
            "files are screened before they are sized"
        );
        let folder = &src[src
            .find("pub async fn upload_folder_to_remote_folder<R: tauri::Runtime>(")
            .expect("folder")..];
        assert!(
            folder.find("check_picked_folder(root)").expect("folder checked") < folder.find("plan_folder_upload(").expect("walk"),
            "the folder is checked before it is walked"
        );
    }

    /// A wide folder is not a deep one: more subfolders than the depth cap,
    /// side by side, all upload. The cap used to be checked against the
    /// count of folders waiting to be walked, so this uploaded only the
    /// files at the top.
    #[test]
    fn a_folder_upload_with_many_subfolders_plans_every_file() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        for i in 0..70 {
            let sub = root.join(format!("sub-{i:02}"));
            std::fs::create_dir_all(&sub).expect("subfolder");
            std::fs::write(sub.join("a.jpg"), b"a").expect("file");
        }

        let planned = plan_folder_upload(&root, "", None).expect("plan");
        assert_eq!(planned.len(), 70);
    }

    /// The deepest file the walk plans has a wire path the server's depth
    /// rule accepts (it counts the upload target and the file itself); a
    /// folder one level deeper is refused, naming it, rather than planned
    /// into uploads the server would refuse one by one.
    #[test]
    fn a_folder_upload_refuses_a_tree_past_the_depth_cap_naming_it() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Deep");
        // "Archive/Deep" + 61 folders + the file = 64 segments.
        let at_cap = root.join(vec!["d"; REMOTE_FOLDER_WALK_MAX_DEPTH - 3].join("/"));
        std::fs::create_dir_all(&at_cap).expect("deep folders");
        std::fs::write(at_cap.join("a.txt"), b"a").expect("deepest file");
        let planned = plan_folder_upload(&root, "Archive", None).expect("the deepest valid file is allowed");
        assert_eq!(planned.len(), 1);
        let wire = wire_relative_path(&planned[0].parent, "a.txt");
        assert_eq!(hcfs_shared::path_validator::validate(&wire), Ok(()), "{wire}");

        std::fs::create_dir_all(at_cap.join("too-deep")).expect("one level more");
        let err = plan_folder_upload(&root, "Archive", None).err().expect("one level more is refused");
        let AppError::Validation(message) = err else {
            panic!("expected a validation error, got {err:?}");
        };
        assert!(message.contains("/d/too-deep\u{201d}"), "{message}");
        assert!(message.starts_with("\u{201c}Deep/d/"), "{message}");
        assert!(message.contains("at most 64 levels deep"), "{message}");
    }

    /// An upload target already at the depth cap leaves no room for a file.
    #[test]
    fn a_folder_upload_into_a_target_at_the_depth_cap_is_refused() {
        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        std::fs::create_dir_all(&root).expect("dir");
        std::fs::write(root.join("a.jpg"), b"a").expect("file");
        let target = vec!["t"; REMOTE_FOLDER_WALK_MAX_DEPTH - 1].join("/");

        let err = plan_folder_upload(&root, &target, None).err().expect("no room for a file");
        assert!(matches!(err, AppError::Validation(_)), "{err:?}");
    }

    /// Unlike a share, a drive upload carries on past what it cannot read:
    /// the files are independent and the rest still upload. A folder that
    /// can be listed but not entered leaves its children out, nothing else.
    #[cfg(unix)]
    #[test]
    fn a_folder_upload_skips_children_it_cannot_examine() {
        use std::os::unix::fs::PermissionsExt;

        let dir = tempfile::tempdir().expect("temp dir");
        let root = dir.path().join("Photos");
        std::fs::create_dir_all(root.join("locked/inner")).expect("dirs");
        std::fs::write(root.join("a.jpg"), b"a").expect("root file");
        std::fs::write(root.join("locked/b.jpg"), b"b").expect("locked file");
        let locked = root.join("locked");
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o400)).expect("chmod");
        // Root ignores permissions; the case is unobservable there.
        let examinable_anyway = std::fs::symlink_metadata(locked.join("b.jpg")).is_ok();
        let planned = plan_folder_upload(&root, "", None).expect("plan");
        std::fs::set_permissions(&locked, std::fs::Permissions::from_mode(0o755)).expect("restore");
        if examinable_anyway {
            return;
        }

        let names: Vec<_> = planned.iter().map(|p| p.source.file_name().unwrap().to_owned()).collect();
        assert_eq!(names, vec!["a.jpg"]);
    }

    /// An empty ciphertext must not declare a zero-chunk session, which
    /// has nothing to finalize.
    #[test]
    fn an_empty_ciphertext_is_still_one_chunk() {
        assert_eq!(transport_chunk_count(0).unwrap(), 1);
    }

    /// The count is sent as a u32; a size that cannot be expressed is
    /// refused with a sentence rather than wrapping to a wrong count.
    #[test]
    fn a_size_past_the_wire_type_is_refused() {
        let too_big = (u64::from(u32::MAX) + 1) * UPLOAD_CHUNK_SIZE;
        assert!(transport_chunk_count(too_big).is_err());
    }

    /// The mock server below: its address, and what it was sent.
    struct LostFinalize {
        base: String,
        /// Finalize POSTs received.
        finalizes: std::sync::Arc<std::sync::atomic::AtomicUsize>,
        /// Session status reads received (the session check before chunks).
        statuses: std::sync::Arc<std::sync::atomic::AtomicUsize>,
        server: tokio::task::JoinHandle<()>,
    }

    /// A server that takes the session (its status matching
    /// [`committed_manifest`]) and its chunk, answers the first finalize with
    /// a proxy's HTML 502 (a copy that may have committed, which hcfs sends
    /// again) and every later one with 404 `session_not_found`, and lists
    /// `docs/big.bin` with salted hash `[listed_salt; 32]` at revision 0.
    async fn serve_lost_finalize(listed_salt: u8) -> LostFinalize {
        use axum::http::StatusCode;
        use axum::response::IntoResponse;
        use axum::routing::{get, post, put};
        use axum::{Json, Router};
        use serde_json::json;
        use std::sync::atomic::Ordering;

        let finalizes = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let seen = std::sync::Arc::clone(&finalizes);
        let statuses = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let read = std::sync::Arc::clone(&statuses);
        let router = Router::new()
            .route(
                "/upload/session",
                post(|| async {
                    let created = json!({ "Success": { "session_id": "s1", "expires_at": 9_999_999_999_i64 } });
                    (StatusCode::CREATED, Json(created))
                }),
            )
            .route(
                "/upload/session/s1/status",
                get(move || {
                    read.fetch_add(1, Ordering::SeqCst);
                    async {
                        Json(json!({
                        "session_id": "s1",
                        "state": "uploading",
                        "total_chunks": 1,
                        "chunks_received": [],
                        "expires_at": 9_999_999_999_i64,
                        "ciphertext_hash": "aa",
                        }))
                    }
                }),
            )
            .route("/upload/session/s1/chunk/{index}", put(|| async { Json(json!({ "chunk_index": 0 })) }))
            .route(
                "/upload/session/s1/finalize",
                post(move || {
                    let first = seen.fetch_add(1, Ordering::SeqCst) == 0;
                    async move {
                        if first {
                            let page = [(axum::http::header::CONTENT_TYPE, "text/html")];
                            return (StatusCode::BAD_GATEWAY, page, "<html>502</html>").into_response();
                        }
                        let gone = json!({ "error": "session_not_found", "message": "Upload session not found" });
                        (StatusCode::NOT_FOUND, Json(gone)).into_response()
                    }
                }),
            )
            .route(
                "/browse/{ss58}/{folder_hash}",
                get(move || async move {
                    Json(json!({ "Success": {
                        "ss58_address": "5Owner",
                        "folder_hash": "0123456789abcdef",
                        "path": "docs",
                        "folders": [],
                        "files": [{
                            "path_hash": vec![7u8; 32],
                            "salted_hash": vec![listed_salt; 32],
                            "size_bytes": 5,
                            "revision_seq": 0,
                            "revision_id": vec![5u8; 32],
                            "arion_hash": "blob-1",
                            "updated_at": 11,
                        }],
                        "total_count": 1,
                        "has_more": false,
                        "offset": 0,
                        "limit": 1000,
                    }}))
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.expect("serve");
        });
        LostFinalize {
            base: format!("http://{addr}"),
            finalizes,
            statuses,
            server,
        }
    }

    /// The manifest `seal_and_describe` sends for a first upload of
    /// `docs/big.bin` (revision 0, no base revision).
    fn committed_manifest() -> Manifest {
        Manifest {
            ss58_address: "5Owner".to_string(),
            folder_hash: "0123456789abcdef".to_string(),
            ciphertext_hash: "aa".to_string(),
            size_bytes: 5,
            path_hash: hcfs_shared::path_hash::PathHash::from_bytes([7u8; 32]),
            salted_hash: SaltedHash::from_bytes([3u8; 32]),
            revision_seq: 0,
            relative_path: Some("docs/big.bin".to_string()),
            ..Default::default()
        }
    }

    /// Runs `send_in_session` for [`committed_manifest`] against `server`.
    async fn send_one_chunk(server: &LostFinalize) -> Result<()> {
        let identity = DriveIdentity::own("5Owner", "0123456789abcdef");
        let config = crate::sync::drive::config::build_hcfs_config(&server.base, "bearer", &identity);
        let client = hcfs_client::client::HcfsClient::new(config).expect("client");
        let dir = tempfile::tempdir().expect("temp dir");
        let ciphertext = dir.path().join("ciphertext");
        std::fs::write(&ciphertext, b"bytes").expect("write ciphertext");
        send_in_session(&client, committed_manifest(), &ciphertext, 5, 1, None::<&fn(u64, u64)>).await
    }

    /// A finalize resent after a proxy dropped the first copy, which had
    /// committed, gets 404. The session's manifest goes with it, so hcfs
    /// checks the server's entry, finds this upload, and the upload succeeds.
    #[tokio::test]
    async fn a_finalize_resent_after_its_own_commit_succeeds() {
        let server = serve_lost_finalize(3).await;

        send_one_chunk(&server).await.expect("the committed first copy is this upload");

        assert_eq!(server.finalizes.load(std::sync::atomic::Ordering::SeqCst), 2, "the 502 copy was resent");
        assert_eq!(
            server.statuses.load(std::sync::atomic::Ordering::SeqCst),
            1,
            "the session was checked against this upload before any chunk"
        );
        server.server.abort();
    }

    /// The same 404 with another upload's content listed is still a failure,
    /// and the person reads Rust's sentence, not hcfs's text.
    #[tokio::test]
    async fn a_finalize_404_for_another_entry_still_fails() {
        let server = serve_lost_finalize(9).await;

        let err = send_one_chunk(&server).await.expect_err("the listed entry is not this upload");

        let AppError::Hcfs(message) = &err else {
            panic!("expected AppError::Hcfs, got {err:?}");
        };
        assert_eq!(message, "Server error (404). Please try again.");
        server.server.abort();
    }

    /// Byte `i` of the multi-chunk test ciphertext. 251 is prime, so no
    /// chunk starts with the same bytes as another: a chunk sent under the
    /// wrong index, or read from the wrong offset, does not match.
    fn pattern_byte(i: u64) -> u8 {
        u8::try_from(i % 251).expect("a remainder of 251 fits a byte")
    }

    /// A multi-chunk session stand-in: what it was sent, and its handle.
    struct ChunkServer {
        base: String,
        /// Chunk indices whose body was exactly the expected bytes.
        intact: std::sync::Arc<std::sync::Mutex<std::collections::BTreeSet<u32>>>,
        /// Most chunk PUTs the server was handling at one time.
        max_in_flight: std::sync::Arc<std::sync::atomic::AtomicUsize>,
        /// Chunks received when each finalize arrived.
        finalized_after: std::sync::Arc<std::sync::Mutex<Vec<usize>>>,
        /// Session DELETEs received.
        deletes: std::sync::Arc<std::sync::atomic::AtomicUsize>,
        /// Once set, a session DELETE is never answered, as over a dead link.
        hang_deletes: std::sync::Arc<std::sync::atomic::AtomicBool>,
        server: tokio::task::JoinHandle<()>,
    }

    /// Serves a session of `total_chunks` for [`committed_manifest`].
    ///
    /// When the session has at least [`CHUNK_UPLOAD_CONCURRENCY`] chunks,
    /// the first that many chunk PUTs wait at a barrier until they are all
    /// in flight together, so a client that sends one chunk at a time never
    /// gets an answer. `refuse` answers that chunk with a 400, which the
    /// client does not retry.
    async fn serve_chunks(total_chunks: u32, ciphertext_size: u64, refuse: Option<u32>) -> ChunkServer {
        use axum::extract::{DefaultBodyLimit, Path as UrlPath};
        use axum::http::StatusCode;
        use axum::response::IntoResponse;
        use axum::routing::{get, post, put};
        use axum::{Json, Router};
        use serde_json::json;
        use std::sync::Arc;
        use std::sync::atomic::{AtomicUsize, Ordering};

        let intact = Arc::new(std::sync::Mutex::new(std::collections::BTreeSet::new()));
        let max_in_flight = Arc::new(AtomicUsize::new(0));
        let finalized_after = Arc::new(std::sync::Mutex::new(Vec::new()));
        let deletes = Arc::new(AtomicUsize::new(0));
        let hang_deletes = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let in_flight = Arc::new(AtomicUsize::new(0));
        let barrier = Arc::new(tokio::sync::Barrier::new(CHUNK_UPLOAD_CONCURRENCY));
        let fills_the_window = total_chunks as usize >= CHUNK_UPLOAD_CONCURRENCY;

        let chunk = {
            let intact = Arc::clone(&intact);
            let max_in_flight = Arc::clone(&max_in_flight);
            move |UrlPath(index): UrlPath<u32>, body: axum::body::Bytes| async move {
                let now = in_flight.fetch_add(1, Ordering::SeqCst) + 1;
                max_in_flight.fetch_max(now, Ordering::SeqCst);
                if fills_the_window && (index as usize) < CHUNK_UPLOAD_CONCURRENCY {
                    barrier.wait().await;
                }
                in_flight.fetch_sub(1, Ordering::SeqCst);

                if refuse == Some(index) {
                    let refused = json!({ "error": "bad_chunk", "message": "refused" });
                    return (StatusCode::BAD_REQUEST, Json(refused)).into_response();
                }
                let offset = u64::from(index) * UPLOAD_CHUNK_SIZE;
                let len = ciphertext_size.saturating_sub(offset).min(UPLOAD_CHUNK_SIZE);
                let expected = (offset..offset + len).map(pattern_byte);
                if body.len() as u64 == len && body.iter().copied().eq(expected) {
                    intact.lock().expect("intact lock").insert(index);
                }
                Json(json!({ "chunk_index": index })).into_response()
            }
        };
        let finalize = {
            let intact = Arc::clone(&intact);
            let finalized_after = Arc::clone(&finalized_after);
            move || async move {
                let received = intact.lock().expect("intact lock").len();
                finalized_after.lock().expect("finalize lock").push(received);
                let done = json!({ "Success": { "upload_id": "u1", "timestamp": 1, "revision_id": vec![9u8; 32] } });
                Json(done)
            }
        };
        let status = json!({
            "session_id": "s1",
            "state": "uploading",
            "total_chunks": total_chunks,
            "chunks_received": [],
            "expires_at": 9_999_999_999_i64,
            "ciphertext_hash": "aa",
        });
        let router = Router::new()
            .route(
                "/upload/session",
                post(|| async {
                    let created = json!({ "Success": { "session_id": "s1", "expires_at": 9_999_999_999_i64 } });
                    (StatusCode::CREATED, Json(created))
                }),
            )
            .route("/upload/session/s1/status", get(move || async move { Json(status) }))
            // axum refuses bodies over 2 MB by default; a chunk is 8 MiB.
            .route("/upload/session/s1/chunk/{index}", put(chunk).layer(DefaultBodyLimit::disable()))
            .route("/upload/session/s1/finalize", post(finalize))
            .route(
                "/upload/session/s1",
                axum::routing::delete({
                    let deletes = Arc::clone(&deletes);
                    let hang_deletes = Arc::clone(&hang_deletes);
                    move || async move {
                        deletes.fetch_add(1, Ordering::SeqCst);
                        if hang_deletes.load(Ordering::SeqCst) {
                            std::future::pending::<()>().await;
                        }
                        StatusCode::OK
                    }
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.expect("bind");
        let addr = listener.local_addr().expect("addr");
        let server = tokio::spawn(async move {
            axum::serve(listener, router).await.expect("serve");
        });
        ChunkServer {
            base: format!("http://{addr}"),
            intact,
            max_in_flight,
            finalized_after,
            deletes,
            hang_deletes,
            server,
        }
    }

    /// Runs `send_in_session` for a ciphertext of `size` pattern bytes
    /// against `server`, returning the progress totals it reported.
    async fn send_pattern(server: &ChunkServer, size: u64) -> (Result<()>, Vec<u64>) {
        send_pattern_written(server, size, size).await
    }

    /// [`send_pattern`], with only the first `written` bytes on disk, to
    /// stand in for a ciphertext file that is shorter than its declared size.
    async fn send_pattern_written(server: &ChunkServer, size: u64, written: u64) -> (Result<()>, Vec<u64>) {
        let identity = DriveIdentity::own("5Owner", "0123456789abcdef");
        let config = crate::sync::drive::config::build_hcfs_config(&server.base, "bearer", &identity);
        let client = hcfs_client::client::HcfsClient::new(config).expect("client");
        let dir = tempfile::tempdir().expect("temp dir");
        let ciphertext = dir.path().join("ciphertext");
        std::fs::write(&ciphertext, (0..written).map(pattern_byte).collect::<Vec<u8>>()).expect("write ciphertext");
        let chunks = transport_chunk_count(size).expect("chunk count");

        let reports = std::sync::Mutex::new(Vec::new());
        let report = |sent: u64, _total: u64| reports.lock().expect("reports lock").push(sent);
        // A bound on the whole upload, not a wait for anything: where the
        // server has a barrier, the serial regression never fills it and
        // would otherwise hang.
        let sending = send_in_session(&client, committed_manifest(), &ciphertext, size, chunks, Some(&report));
        let outcome = tokio::time::timeout(std::time::Duration::from_mins(1), sending)
            .await
            .expect("the upload finishes within a minute; where there is a barrier, a serial client never fills it");
        let reports = reports.into_inner().expect("reports lock");
        (outcome, reports)
    }

    /// A large file keeps several chunks in flight instead of waiting out
    /// each one's round trip, every chunk arrives intact under its own
    /// index (the short last one included), finalize comes only after all
    /// of them, and progress only grows and ends at the full size.
    #[tokio::test]
    async fn a_large_file_sends_its_chunks_concurrently_and_intact() {
        let size = 9 * UPLOAD_CHUNK_SIZE + 1_000;
        let server = serve_chunks(10, size, None).await;

        let (outcome, reports) = send_pattern(&server, size).await;

        outcome.expect("upload succeeds");
        let intact = server.intact.lock().expect("intact lock").clone();
        assert_eq!(intact, (0..10).collect(), "every chunk arrived intact");
        assert_eq!(
            server.max_in_flight.load(std::sync::atomic::Ordering::SeqCst),
            CHUNK_UPLOAD_CONCURRENCY,
            "as many chunks in flight as the limit, never more"
        );
        assert_eq!(
            *server.finalized_after.lock().expect("finalize lock"),
            vec![10],
            "one finalize, after every chunk"
        );
        assert_eq!(reports.len(), 10, "one progress report per chunk");
        assert!(reports.is_sorted(), "progress only grows: {reports:?}");
        assert_eq!(reports.last(), Some(&size));
        assert_eq!(
            server.deletes.load(std::sync::atomic::Ordering::SeqCst),
            0,
            "a finished upload's session is not deleted"
        );
        server.server.abort();
    }

    /// A chunk the server refuses fails the upload, the session is never
    /// finalized into a file with a hole in it, and it is deleted rather
    /// than left holding a session slot until it expires.
    #[tokio::test]
    async fn a_refused_chunk_fails_the_upload_and_deletes_the_session() {
        let size = 4 * UPLOAD_CHUNK_SIZE;
        let server = serve_chunks(4, size, Some(2)).await;

        let (outcome, _) = send_pattern(&server, size).await;

        assert!(matches!(outcome, Err(AppError::Hcfs(_))), "{outcome:?}");
        assert!(
            server.finalized_after.lock().expect("finalize lock").is_empty(),
            "no finalize after a failed chunk"
        );
        assert_eq!(server.deletes.load(std::sync::atomic::Ordering::SeqCst), 1, "the session was deleted");
        server.server.abort();
    }

    /// A session delete that never gets an answer does not hold back the
    /// failed upload's error: hcfs-client would wait out its 60 s read
    /// timeout, and the delete is bounded well under the 30 s allowed here.
    #[tokio::test]
    async fn a_hung_session_delete_does_not_hold_back_the_error() {
        let size = 4 * UPLOAD_CHUNK_SIZE;
        let server = serve_chunks(4, size, Some(2)).await;
        server.hang_deletes.store(true, std::sync::atomic::Ordering::SeqCst);

        let sending = send_pattern(&server, size);
        let (outcome, _) = tokio::time::timeout(std::time::Duration::from_secs(30), sending)
            .await
            .expect("the error comes back without waiting out the delete");

        assert!(matches!(outcome, Err(AppError::Hcfs(_))), "{outcome:?}");
        assert_eq!(server.deletes.load(std::sync::atomic::Ordering::SeqCst), 1, "the delete was attempted");
        server.server.abort();
    }

    /// A chunk that cannot be read from disk fails the upload the same way
    /// a refused one does: no finalize, and the session is deleted.
    #[tokio::test]
    async fn an_unreadable_chunk_fails_the_upload_and_deletes_the_session() {
        let size = 4 * UPLOAD_CHUNK_SIZE;
        let server = serve_chunks(4, size, None).await;

        let (outcome, _) = send_pattern_written(&server, size, size - 1).await;

        let Err(AppError::Hcfs(message)) = &outcome else {
            panic!("expected the read failure's sentence, got {outcome:?}");
        };
        assert_eq!(message, CHUNK_READ_FAILED, "the last chunk is one byte short on disk");
        assert!(
            server.finalized_after.lock().expect("finalize lock").is_empty(),
            "no finalize after a failed read"
        );
        assert_eq!(server.deletes.load(std::sync::atomic::Ordering::SeqCst), 1, "the session was deleted");
        server.server.abort();
    }
}
