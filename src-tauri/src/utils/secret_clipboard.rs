//! Copying the recovery phrase: it goes on the clipboard marked as a secret
//! (clipboard managers and the system's clipboard history leave it out), and
//! comes off again after [`SECRET_CLIPBOARD_TTL`], but only while the
//! clipboard still holds it. Whatever the user copied since stays.
//!
//! Only a fingerprint of what was copied is kept, never the text. On macOS
//! the fingerprint is the pasteboard's change count, so the check reads
//! nothing from the clipboard: a read there can ask the user for permission.
//! Elsewhere it is a SHA-256 digest, compared with the clipboard's text.
//!
//! Rust holds the wait, not the page: the clear still happens when the
//! dialog is closed, the page reloads or the window is in the background.

use std::sync::Mutex;
use std::time::Duration;

use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
use tauri_plugin_clipboard_manager::ClipboardExt;
use zeroize::Zeroizing;

use crate::error::{AppError, Result};

/// How long a copied secret stays on the clipboard.
pub const SECRET_CLIPBOARD_TTL: Duration = Duration::from_secs(30);

/// What tells the copied secret apart from anything copied after it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Copied {
    /// Which copy this is: a newer copy takes over the wait.
    generation: u64,
    digest: [u8; 32],
    /// macOS: the pasteboard's change count right after the copy.
    change_count: Option<i64>,
}

/// What the clipboard holds when the wait is over.
#[derive(Debug)]
enum Now {
    /// macOS: the pasteboard's change count.
    ChangeCount(i64),
    /// The clipboard's text.
    Text(Zeroizing<String>),
    /// No text: empty, or something else (a picture, a file).
    NoText,
}

/// The copy waiting to be cleared, managed on the app on first use (no
/// module-level statics: state lives on the app).
#[derive(Default)]
pub struct SecretClipboard {
    copied: Mutex<Option<Copied>>,
}

fn digest_of(text: &str) -> [u8; 32] {
    Sha256::digest(text.as_bytes()).into()
}

/// Whether the clipboard still holds the copied secret. Anything it cannot
/// match counts as something else, which is left alone.
fn still_holds(copied: &Copied, now: &Now) -> bool {
    match now {
        Now::ChangeCount(count) => copied.change_count == Some(*count),
        Now::Text(text) => digest_of(text) == copied.digest,
        Now::NoText => false,
    }
}

impl SecretClipboard {
    /// Remember a new copy; it replaces any earlier one still waiting.
    fn remember(&self, digest: [u8; 32], change_count: Option<i64>) -> Copied {
        let mut slot = self.copied.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        let generation = slot.map_or(1, |c| c.generation.wrapping_add(1));
        let copied = Copied {
            generation,
            digest,
            change_count,
        };
        *slot = Some(copied);
        copied
    }

    /// Take the copy whose wait is over, unless a newer copy replaced it.
    fn take_if_current(&self, generation: u64) -> Option<Copied> {
        let mut slot = self.copied.lock().unwrap_or_else(std::sync::PoisonError::into_inner);
        match *slot {
            Some(c) if c.generation == generation => slot.take(),
            _ => None,
        }
    }
}

#[cfg(target_os = "macos")]
fn change_count() -> Option<i64> {
    use cocoa::appkit::NSPasteboard;
    use cocoa::base::{id, nil};
    // SAFETY: `generalPasteboard` returns the shared pasteboard (or nil),
    // and `changeCount` only reads an integer from it.
    unsafe {
        let pasteboard: id = NSPasteboard::generalPasteboard(nil);
        if pasteboard == nil {
            return None;
        }
        Some(pasteboard.changeCount() as i64)
    }
}

#[cfg(not(target_os = "macos"))]
fn change_count() -> Option<i64> {
    None
}

/// What the clipboard holds now, read the way `copied` can be matched.
fn read_now(app: &AppHandle, copied: &Copied) -> Now {
    if copied.change_count.is_some()
        && let Some(count) = change_count()
    {
        return Now::ChangeCount(count);
    }
    match app.clipboard().read_text() {
        Ok(text) => Now::Text(Zeroizing::new(text)),
        Err(_) => Now::NoText,
    }
}

/// Copy `secret` to the clipboard, and take it off again after
/// [`SECRET_CLIPBOARD_TTL`] if nothing else was copied meanwhile.
#[tauri::command]
pub async fn copy_secret_to_clipboard(app: AppHandle, secret: String) -> Result<()> {
    let secret = Zeroizing::new(secret);
    let digest = digest_of(&secret);
    let writer = app.clone();
    // The clipboard calls block, and must not run on the main thread.
    let change_count = tauri::async_runtime::spawn_blocking(move || {
        writer
            .clipboard()
            .write_secret(secret.as_str())
            .map(|()| change_count())
            .map_err(|e| AppError::Other(format!("Could not copy: {e}")))
    })
    .await
    .map_err(|e| AppError::Other(format!("Could not copy: {e}")))??;

    // `manage` keeps the first value, so a second call is harmless.
    app.manage(SecretClipboard::default());
    let copied = app.state::<SecretClipboard>().remember(digest, change_count);
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(SECRET_CLIPBOARD_TTL).await;
        let Some(copied) = app.state::<SecretClipboard>().take_if_current(copied.generation) else {
            return;
        };
        let result = tauri::async_runtime::spawn_blocking(move || {
            if !still_holds(&copied, &read_now(&app, &copied)) {
                return Ok(false);
            }
            app.clipboard().clear().map(|()| true)
        })
        .await;
        match result {
            Ok(Ok(cleared)) => tracing::debug!(cleared, "copied secret: wait over"),
            Ok(Err(e)) => tracing::warn!("Could not clear the copied secret from the clipboard: {e}"),
            Err(e) => tracing::warn!("Could not clear the copied secret from the clipboard: {e}"),
        }
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const SEED: &str = "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima";

    fn copied(change_count: Option<i64>) -> Copied {
        Copied {
            generation: 1,
            digest: digest_of(SEED),
            change_count,
        }
    }

    #[test]
    fn the_same_text_is_still_the_secret() {
        assert!(still_holds(&copied(None), &Now::Text(Zeroizing::new(SEED.to_string()))));
    }

    #[test]
    fn other_text_is_left_alone() {
        assert!(!still_holds(&copied(None), &Now::Text(Zeroizing::new("a shopping list".into()))));
        assert!(!still_holds(&copied(None), &Now::Text(Zeroizing::new(String::new()))));
        assert!(!still_holds(&copied(None), &Now::Text(Zeroizing::new(format!("{SEED} ")))));
    }

    #[test]
    fn no_text_is_left_alone() {
        assert!(!still_holds(&copied(None), &Now::NoText));
        assert!(!still_holds(&copied(Some(7)), &Now::NoText));
    }

    #[test]
    fn the_change_count_decides_without_reading() {
        assert!(still_holds(&copied(Some(7)), &Now::ChangeCount(7)));
        assert!(!still_holds(&copied(Some(7)), &Now::ChangeCount(8)));
        // A count with nothing recorded to match it is never a match.
        assert!(!still_holds(&copied(None), &Now::ChangeCount(7)));
    }

    #[test]
    fn a_newer_copy_takes_over_the_wait() {
        let clipboard = SecretClipboard::default();
        let first = clipboard.remember(digest_of("one"), None);
        let second = clipboard.remember(digest_of("two"), None);
        assert_ne!(first.generation, second.generation);
        assert_eq!(clipboard.take_if_current(first.generation), None, "the older wait does nothing");
        assert_eq!(clipboard.take_if_current(second.generation), Some(second));
        assert_eq!(clipboard.take_if_current(second.generation), None, "taken once");
    }
}
