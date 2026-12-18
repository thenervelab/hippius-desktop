//! Files a support ticket may carry, as the user picked them.
//!
//! An attachment leaves this machine on the account's own ticket, so the
//! webview must not be able to name the file: `upload_ticket_attachment`
//! used to read whatever path it was handed, and any file the app can read
//! could be sent. Now Rust opens the picker itself
//! ([`pick_ticket_attachment`]), keeps the chosen path here under a random
//! token, and the upload takes only that token. The webview learns the file's
//! name and size, never a path it could swap for another.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use rand::Rng;
use serde::Serialize;

use crate::error::AppError;

pub use super::ticket_attachment_size::MAX_ATTACHMENT_BYTES;
use super::ticket_attachment_size::{check_size, prepare, size_cap};

/// The file types the support API accepts, by extension (lower case, no dot):
/// PNG, JPEG, GIF, WebP, PDF and UTF-8 text. It refuses anything else with
/// HTTP 400 ("Unsupported file extension: .zip"). The picker's filter and
/// [`check_attachable`] both read this one list. The log bundle
/// (`hippius-logs.txt`) is within it.
pub const ALLOWED_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "pdf", "txt", "log"];

/// How long a pick stays usable: long enough to write the ticket.
const PICK_LIFETIME: Duration = Duration::from_hours(1);

/// Picks held at once; the oldest goes first past this.
const MAX_PICKS: usize = 16;

const WRONG_TYPE: &str = "This file type can't be attached. Use an image, PDF or text file.";
const NOT_A_FILE: &str = "That can't be attached. Choose a file.";
const GONE: &str = "That attachment is no longer available. Attach the file again.";

/// What the webview gets back from the picker.
#[derive(Serialize, Debug, Clone, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PickedAttachment {
    /// Opaque handle `upload_ticket_attachment` takes in place of a path.
    pub token: String,
    pub name: String,
    pub size: u64,
}

#[derive(Debug, Clone)]
struct Pick {
    path: PathBuf,
    name: String,
    account: String,
    picked_at: Instant,
}

/// The files picked for tickets, by token. Lives on `AppState`.
#[derive(Default)]
pub struct AttachmentPicks {
    map: Mutex<HashMap<String, Pick>>,
}

impl AttachmentPicks {
    fn lock(&self) -> std::sync::MutexGuard<'_, HashMap<String, Pick>> {
        self.map.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Remember `path` for `account` and return its token. Expired picks and
    /// other accounts' picks are dropped first, then the oldest past
    /// [`MAX_PICKS`].
    pub fn remember(&self, path: PathBuf, name: String, account: &str, now: Instant) -> String {
        let mut bytes = [0u8; 32];
        rand::rng().fill_bytes(&mut bytes);
        let token = hex::encode(bytes);
        let mut map = self.lock();
        map.retain(|_, p| p.account == account && now.saturating_duration_since(p.picked_at) < PICK_LIFETIME);
        while map.len() >= MAX_PICKS {
            let Some(oldest) = map.iter().min_by_key(|(_, p)| p.picked_at).map(|(t, _)| t.clone()) else {
                break;
            };
            map.remove(&oldest);
        }
        map.insert(
            token.clone(),
            Pick {
                path,
                name,
                account: account.to_string(),
                picked_at: now,
            },
        );
        token
    }

    /// The path and name behind `token`, if it was picked by `account` and
    /// has not expired. The pick stays, so a failed upload can be retried;
    /// [`Self::forget`] drops it once the upload succeeds.
    pub fn resolve(&self, token: &str, account: &str, now: Instant) -> Result<(PathBuf, String), AppError> {
        let map = self.lock();
        match map.get(token) {
            Some(p) if p.account == account && now.saturating_duration_since(p.picked_at) < PICK_LIFETIME => Ok((p.path.clone(), p.name.clone())),
            _ => Err(AppError::Validation(GONE.into())),
        }
    }

    pub fn forget(&self, token: &str) {
        self.lock().remove(token);
    }
}

/// Whether `name` ends in one of [`ALLOWED_EXTENSIONS`], in any letter case.
pub fn extension_allowed(name: &str) -> bool {
    Path::new(name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .is_some_and(|e| ALLOWED_EXTENSIONS.contains(&e.as_str()))
}

/// Whether a file called `name` of `len` bytes, of this kind, may be attached.
pub fn check_attachable(name: &str, is_file: bool, len: u64) -> Result<(), AppError> {
    if !is_file {
        return Err(AppError::Validation(NOT_A_FILE.into()));
    }
    if !extension_allowed(name) {
        return Err(AppError::Validation(WRONG_TYPE.into()));
    }
    check_size(name, len)
}

/// A picked file as it is sent: its bytes and the name they go under.
#[derive(Debug)]
pub struct ReadAttachment {
    pub bytes: Vec<u8>,
    pub name: String,
}

/// Read a picked file for upload, checking it again: it may have been
/// replaced or grown since it was picked. The read stops one byte past the
/// cap, so a file that grows mid-read is refused rather than read whole. A
/// photo over [`MAX_ATTACHMENT_BYTES`] comes back smaller, as JPEG, under
/// `name` with a `.jpg` extension
/// ([`super::ticket_attachment_size::prepare`]).
pub async fn read_attachment(path: &Path, name: &str) -> Result<ReadAttachment, AppError> {
    use tokio::io::AsyncReadExt;
    let meta = tokio::fs::metadata(path).await.map_err(|_| AppError::Validation(GONE.into()))?;
    check_attachable(name, meta.is_file(), meta.len())?;
    let file = tokio::fs::File::open(path).await.map_err(|_| AppError::Validation(GONE.into()))?;
    let cap = size_cap(name);
    let mut bytes = Vec::with_capacity(usize::try_from(meta.len().min(cap)).unwrap_or(0));
    file.take(cap + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|e| AppError::Other(format!("Failed to read attachment file: {e}")))?;
    check_attachable(name, true, bytes.len() as u64)?;
    let owned = name.to_string();
    let (bytes, name) = tokio::task::spawn_blocking(move || prepare(bytes, &owned))
        .await
        .map_err(|e| AppError::Other(format!("Failed to prepare attachment: {e}")))??;
    Ok(ReadAttachment { bytes, name })
}

/// Open the system file picker for a ticket attachment. `None` when the user
/// cancels; a refusal (folder, over the cap) is a `Validation` with the
/// sentence to show.
#[tauri::command]
pub async fn pick_ticket_attachment(
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::app_state::AppState>,
) -> Result<Option<PickedAttachment>, AppError> {
    use tauri_plugin_dialog::DialogExt;
    let account = state.current_account_id()?;
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Attach a file")
        .add_filter("Images, PDF or text, up to 1 MB", ALLOWED_EXTENSIONS);
    if let Some(dir) = dirs::download_dir().filter(|d| d.is_dir()) {
        dialog = dialog.set_directory(dir);
    }
    let (tx, rx) = tokio::sync::oneshot::channel();
    dialog.pick_file(move |picked| {
        let _ = tx.send(picked);
    });
    let Some(picked) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|_| AppError::Validation(NOT_A_FILE.into()))?;
    let meta = tokio::fs::metadata(&path).await.map_err(|_| AppError::Validation(NOT_A_FILE.into()))?;
    // `to_string_lossy` so a non-UTF-8 name keeps its extension rather than
    // collapsing to a generic one.
    let name = path
        .file_name()
        .map_or_else(|| "attachment".to_string(), |n| n.to_string_lossy().into_owned());
    check_attachable(&name, meta.is_file(), meta.len())?;
    let token = state.ticket_attachments.remember(path, name.clone(), &account, Instant::now());
    Ok(Some(PickedAttachment {
        token,
        name,
        size: meta.len(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::utils::ticket_attachment_size::test_pictures::{jpeg, noisy};
    use crate::utils::ticket_attachment_size::{MAX_PHOTO_SOURCE_BYTES, PHOTO_TARGET_BYTES, PHOTO_TOO_LARGE, TOO_LARGE};

    #[test]
    fn a_token_resolves_only_for_the_account_that_picked_it() {
        let picks = AttachmentPicks::default();
        let now = Instant::now();
        let token = picks.remember(PathBuf::from("/picked/report.pdf"), "report.pdf".into(), "acct-a", now);
        assert_eq!(token.len(), 64);
        let (path, name) = picks.resolve(&token, "acct-a", now).expect("own pick");
        assert_eq!(path, PathBuf::from("/picked/report.pdf"));
        assert_eq!(name, "report.pdf");
        assert!(picks.resolve(&token, "acct-b", now).is_err(), "another account's pick");
        assert!(picks.resolve("/Users/x/.ssh/id_rsa", "acct-a", now).is_err(), "a path is not a token");
    }

    #[test]
    fn a_pick_survives_a_failed_upload_and_goes_after_success_or_expiry() {
        let picks = AttachmentPicks::default();
        let now = Instant::now();
        let token = picks.remember(PathBuf::from("/a"), "a".into(), "acct", now);
        picks.resolve(&token, "acct", now).expect("first try");
        picks.resolve(&token, "acct", now).expect("retry after a failure");
        picks.forget(&token);
        assert!(picks.resolve(&token, "acct", now).is_err());

        let token = picks.remember(PathBuf::from("/b"), "b".into(), "acct", now);
        assert!(picks.resolve(&token, "acct", now + PICK_LIFETIME).is_err(), "expired");
    }

    #[test]
    fn picks_are_bounded_and_drop_the_oldest() {
        let picks = AttachmentPicks::default();
        let start = Instant::now();
        let first = picks.remember(PathBuf::from("/0"), "0".into(), "acct", start);
        let mut last = String::new();
        for i in 1..=MAX_PICKS {
            last = picks.remember(
                PathBuf::from(format!("/{i}")),
                i.to_string(),
                "acct",
                start + Duration::from_secs(i as u64),
            );
        }
        let now = start + Duration::from_secs(MAX_PICKS as u64);
        assert!(picks.resolve(&first, "acct", now).is_err(), "oldest dropped");
        assert!(picks.resolve(&last, "acct", now).is_ok());
        assert!(picks.lock().len() <= MAX_PICKS);
    }

    fn refusal(r: Result<(), AppError>) -> String {
        match r {
            Err(AppError::Validation(m)) => m,
            other => panic!("expected a refusal, got {other:?}"),
        }
    }

    #[test]
    fn only_a_file_within_the_cap_is_attachable() {
        assert!(check_attachable("a.pdf", true, MAX_ATTACHMENT_BYTES).is_ok());
        assert_eq!(
            refusal(check_attachable("a.pdf", true, MAX_ATTACHMENT_BYTES + 1)),
            "This file is over 1 MB. Attach a smaller file."
        );
        assert_eq!(refusal(check_attachable("a.gif", true, MAX_ATTACHMENT_BYTES + 1)), TOO_LARGE);
        assert_eq!(refusal(check_attachable("a.webp", true, MAX_ATTACHMENT_BYTES + 1)), TOO_LARGE);
        assert!(matches!(check_attachable("a.pdf", false, 10), Err(AppError::Validation(_))));
    }

    #[test]
    fn a_photo_may_be_larger_as_it_is_made_smaller() {
        for name in ["LARGE-PHOTO.JPG", "too-big-over-5mb.jpg", "medium photo with spaces.jpeg", "shot.PNG"] {
            assert!(check_attachable(name, true, 10_088_545).is_ok(), "{name}");
        }
        assert_eq!(refusal(check_attachable("huge.jpg", true, MAX_PHOTO_SOURCE_BYTES + 1)), PHOTO_TOO_LARGE);
    }

    #[test]
    fn the_allowed_types_are_attachable_in_any_case() {
        for name in [
            "a.png",
            "a.jpg",
            "a.jpeg",
            "a.gif",
            "a.webp",
            "a.pdf",
            "a.txt",
            "a.log",
            "SHOT.PNG",
            "Photo.JpG",
            "hippius-logs.txt",
        ] {
            assert!(check_attachable(name, true, 10).is_ok(), "{name}");
        }
    }

    #[test]
    fn any_other_type_is_refused_with_one_plain_line() {
        for name in ["a.zip", "a.exe", "a.svg", "a.docx", "a.txt.zip", "noext", ".txt", "a."] {
            assert_eq!(
                refusal(check_attachable(name, true, 10)),
                "This file type can't be attached. Use an image, PDF or text file.",
                "{name}"
            );
        }
    }

    /// The upload reads only a picked file: its arguments carry no path, and
    /// it resolves the token before reading. A path argument here is how any
    /// file the app can read could leave the machine on a ticket.
    #[test]
    fn the_upload_takes_a_pick_never_a_path() {
        let src = include_str!("support.rs");
        let start = src.find("pub async fn upload_ticket_attachment(").expect("command present");
        let end = start + src[start..].find("\n}\n").expect("command ends");
        let body = &src[start..end];
        let args = &body[..body.find(") ->").expect("signature")];
        assert!(!args.contains("path"), "upload_ticket_attachment must not take a path: {args}");
        let resolve = body.find("ticket_attachments").expect("resolves the pick");
        let read = body.find("read_attachment(").expect("reads through read_attachment");
        assert!(resolve < read, "resolve the token before reading");
        assert!(!body.contains("tokio::fs::read("), "no direct read of a webview-named file");
    }

    #[tokio::test]
    async fn reading_checks_the_file_again() {
        let dir = tempfile::tempdir().expect("tempdir");
        let small = dir.path().join("small.txt");
        std::fs::write(&small, b"hello").unwrap();
        let read = read_attachment(&small, "small.txt").await.unwrap();
        assert_eq!(read.bytes, b"hello");
        assert_eq!(read.name, "small.txt");

        let big = dir.path().join("big.txt");
        std::fs::File::create(&big).unwrap().set_len(MAX_ATTACHMENT_BYTES + 1).unwrap();
        assert!(
            matches!(read_attachment(&big, "big.txt").await, Err(AppError::Validation(_))),
            "grew past the cap"
        );

        let zip = dir.path().join("logs.zip");
        std::fs::write(&zip, b"PK").unwrap();
        assert!(
            matches!(read_attachment(&zip, "logs.zip").await, Err(AppError::Validation(_))),
            "wrong type"
        );

        assert!(
            matches!(read_attachment(dir.path(), "dir").await, Err(AppError::Validation(_))),
            "a folder"
        );
        std::fs::remove_file(&small).unwrap();
        assert!(matches!(read_attachment(&small, "small.txt").await, Err(AppError::Validation(_))), "gone");
    }

    #[tokio::test]
    async fn a_large_photo_is_sent_smaller_as_jpg() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("LARGE-PHOTO.JPG");
        std::fs::write(&path, jpeg(&noisy(1600, 1000), 95)).unwrap();
        assert!(std::fs::metadata(&path).unwrap().len() > MAX_ATTACHMENT_BYTES);
        let read = read_attachment(&path, "LARGE-PHOTO.JPG").await.expect("made smaller");
        assert_eq!(read.name, "LARGE-PHOTO.jpg");
        assert!(read.bytes.len() as u64 <= PHOTO_TARGET_BYTES);

        let small = dir.path().join("small-photo.jpg");
        let bytes = jpeg(&noisy(200, 100), 80);
        std::fs::write(&small, &bytes).unwrap();
        let read = read_attachment(&small, "small-photo.jpg").await.unwrap();
        assert_eq!(read.bytes, bytes, "a photo within the limit is sent untouched");
        assert_eq!(read.name, "small-photo.jpg");
    }
}
