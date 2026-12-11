//! The main window kept out of screenshots and screen sharing while it shows
//! the recovery phrase or a revealed password (F-26).
//!
//! Same mechanism as the capture windows ([`super::own_windows`]): Tauri's
//! content protection, `NSWindow.sharingType = .none` on macOS and
//! `WDA_EXCLUDEFROMCAPTURE` on Windows. Linux has no equivalent, so there the
//! request is a logged no-op and the answer says so.
//!
//! Each surface that reveals a secret is a *holder*: protection is on while
//! any holder wants it, so one surface closing never uncovers another that is
//! still open. Holders are scoped to a *page* (one load of the main window's
//! webview): a reload drops every holder of the old page without their
//! cleanup ever running, so the first call from a new page clears them
//! rather than leaving the main window missing from every screen share.

use std::collections::HashSet;
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tracing::{info, warn};

use super::rollout::Platform;
use crate::app_state::AppState;
use crate::error::AppError;
/// Label of the main window (`tauri.conf.json`).
const MAIN_WINDOW: &str = "main";

/// Longest page or holder id accepted; ids are short random strings.
const MAX_ID_LEN: usize = 128;
/// Most holders kept at once. The app has a handful of reveal surfaces; a
/// caller that leaks ids cannot grow the set without bound.
const MAX_HOLDERS: usize = 64;

/// Which surfaces of which page want the main window protected.
#[derive(Debug, Default)]
pub struct MainWindowProtection {
    page: Option<String>,
    holders: HashSet<String>,
}

impl MainWindowProtection {
    /// Records that `holder` on `page` wants protection on or off, and returns
    /// whether the main window should now be protected. A call from a page
    /// other than the last one drops the old page's holders first.
    pub fn set(&mut self, page: &str, holder: &str, protected: bool) -> Result<bool, AppError> {
        for (name, id) in [("page", page), ("holder", holder)] {
            if id.is_empty() || id.len() > MAX_ID_LEN {
                return Err(AppError::Validation(format!("invalid capture-protection {name} id")));
            }
        }
        if self.page.as_deref() != Some(page) {
            self.holders.clear();
            self.page = Some(page.to_owned());
        }
        if protected {
            if !self.holders.contains(holder) && self.holders.len() >= MAX_HOLDERS {
                return Err(AppError::Validation("too many capture-protection holders".into()));
            }
            self.holders.insert(holder.to_owned());
        } else {
            self.holders.remove(holder);
        }
        Ok(self.wanted())
    }

    /// Whether any holder wants the main window protected.
    #[must_use]
    pub fn wanted(&self) -> bool {
        !self.holders.is_empty()
    }
}

/// Whether `platform` can keep a window out of captures at all.
#[must_use]
pub const fn supported(platform: Platform) -> bool {
    matches!(platform, Platform::MacOs | Platform::Windows)
}

/// The answer to [`set_main_window_capture_protected`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CaptureProtectionStatus {
    /// Whether the main window is now asked to stay out of captures.
    pub protected: bool,
    /// False where the platform has no way to do it (Linux).
    pub supported: bool,
}

/// State for [`set_main_window_capture_protected`], held in `AppState`.
#[derive(Debug, Default)]
pub struct MainWindowProtectionState(Mutex<MainWindowProtection>);

/// Turns screen-capture exclusion of the main window on or off for one
/// reveal surface (`holder`) of the current page load (`page`). The window
/// stays protected while any holder of the current page wants it.
#[tauri::command]
pub async fn set_main_window_capture_protected(
    app: AppHandle,
    state: State<'_, AppState>,
    page: String,
    holder: String,
    protected: bool,
) -> Result<CaptureProtectionStatus, AppError> {
    let platform = super::rollout::current_platform();
    let supported = supported(platform);
    // The lock is held while the window is updated so two calls cannot apply
    // their answers in the opposite order to the one they computed them in.
    let mut guard = state
        .main_window_protection
        .0
        .lock()
        .map_err(|_| AppError::Lock("main window capture protection".into()))?;
    let wanted = guard.set(&page, &holder, protected)?;
    if !supported {
        info!("main window capture protection: not available on this platform (wanted = {wanted})");
        return Ok(CaptureProtectionStatus { protected: false, supported });
    }
    let window = app
        .get_webview_window(MAIN_WINDOW)
        .ok_or_else(|| AppError::NotFound("main window".into()))?;
    // Applied on every call, not only on a change, so a failed earlier
    // attempt is retried by the next one.
    window.set_content_protected(wanted).map_err(|e| {
        warn!("main window capture protection ({wanted}): {e}");
        AppError::Other(format!("failed to set main window capture protection: {e}"))
    })?;
    drop(guard);
    info!("main window capture protection: {wanted}");
    Ok(CaptureProtectionStatus {
        protected: wanted,
        supported,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_holder_turns_it_on_and_off() {
        let mut p = MainWindowProtection::default();
        assert!(p.set("page", "a", true).unwrap());
        assert!(!p.set("page", "a", false).unwrap());
    }

    /// Two surfaces open at once: closing one must not uncover the other.
    #[test]
    fn closing_one_surface_keeps_the_other_protected() {
        let mut p = MainWindowProtection::default();
        assert!(p.set("page", "backup", true).unwrap());
        assert!(p.set("page", "password", true).unwrap());
        assert!(p.set("page", "backup", false).unwrap());
        assert!(!p.set("page", "password", false).unwrap());
    }

    /// A repeated "on" from the same holder is one holder, not two, so one
    /// "off" releases it; a stray "off" from a holder that never asked
    /// changes nothing.
    #[test]
    fn holders_are_idempotent() {
        let mut p = MainWindowProtection::default();
        assert!(p.set("page", "a", true).unwrap());
        assert!(p.set("page", "a", true).unwrap());
        assert!(p.set("page", "b", false).unwrap());
        assert!(!p.set("page", "a", false).unwrap());
        assert!(!p.set("page", "a", false).unwrap());
    }

    /// A reload loses the old page's cleanup: its holders are dropped by the
    /// new page's first call, even a plain "off".
    #[test]
    fn a_new_page_drops_the_old_pages_holders() {
        let mut p = MainWindowProtection::default();
        assert!(p.set("old", "backup", true).unwrap());
        assert!(!p.set("new", "boot", false).unwrap());
        assert!(!p.wanted());
        // A late "off" from the old page does not resurrect anything either.
        assert!(!p.set("old", "backup", false).unwrap());
    }

    #[test]
    fn bad_ids_are_refused_without_changing_state() {
        let mut p = MainWindowProtection::default();
        assert!(p.set("page", "a", true).unwrap());
        assert!(p.set("page", "", true).is_err());
        assert!(p.set("", "a", false).is_err());
        assert!(p.set("page", &"x".repeat(MAX_ID_LEN + 1), true).is_err());
        assert!(p.wanted());
    }

    #[test]
    fn the_holder_set_is_bounded() {
        let mut p = MainWindowProtection::default();
        for i in 0..MAX_HOLDERS {
            assert!(p.set("page", &i.to_string(), true).unwrap());
        }
        assert!(p.set("page", "one-more", true).is_err());
        // An existing holder can still re-assert and release.
        assert!(p.set("page", "0", true).unwrap());
        assert!(p.set("page", "0", false).unwrap());
        assert!(p.set("page", "one-more", true).unwrap());
    }

    #[test]
    fn only_macos_and_windows_can_protect() {
        assert!(supported(Platform::MacOs));
        assert!(supported(Platform::Windows));
        assert!(!supported(Platform::LinuxX11));
        assert!(!supported(Platform::LinuxWayland));
    }
}
