//! The one-time notice after the first close that hides the window.
//!
//! Without it the window simply disappears and nothing says the app is still
//! syncing, or how to quit it for real. It is a system notification because
//! the window it would otherwise appear in has just gone. Shown once per
//! computer: the shown flag is kept in `user_preferences` (device-wide, kept
//! on sign-out) and is written before the notification is sent, so a
//! notification the system refuses is not retried on every close.

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{AppHandle, Manager, Wry};
use tracing::{debug, warn};

/// The `user_preferences` key that records the notice was shown.
pub const SHOWN_KEY: &str = "close_to_tray_notice_shown";

/// The notification's title.
pub const TITLE: &str = "Hippius Drive is still running";

/// Claims the notice once per run, so two quick closes before the database
/// answers cannot send it twice.
#[derive(Debug, Default)]
pub struct CloseNoticeLatch(AtomicBool);

impl CloseNoticeLatch {
    /// True the first time only.
    pub fn claim(&self) -> bool {
        !self.0.swap(true, Ordering::Relaxed)
    }
}

/// Where the tray icon is, which decides how to say where Quit is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Desktop {
    MacOs,
    Windows,
    Linux,
}

impl Desktop {
    /// The platform this build runs on.
    pub const CURRENT: Self = if cfg!(target_os = "macos") {
        Self::MacOs
    } else if cfg!(windows) {
        Self::Windows
    } else {
        Self::Linux
    };
}

/// The notification's text: still syncing, and how to quit.
pub fn body(desktop: Desktop) -> &'static str {
    match desktop {
        Desktop::MacOs => "Your files keep syncing. To quit, press \u{2318}Q, or choose Quit Hippius Drive from the Hippius icon in the menu bar.",
        Desktop::Windows => "Your files keep syncing. To quit, right-click the Hippius icon by the clock and choose Quit Hippius Drive.",
        Desktop::Linux => "Your files keep syncing. To quit, open the Hippius icon's menu in the top bar and choose Quit Hippius Drive.",
    }
}

/// The main window was just hidden by its close button: tell the user once.
/// Not during a capture, where the close is the desktop's and the
/// notification could end up in the recording. Returns at once; the database
/// and the notification are handled on the async runtime (this is called
/// from the close handler, on the main thread).
pub fn on_window_hidden(app: &AppHandle<Wry>) {
    let (Some(lifecycle), Some(state)) = (app.try_state::<super::Lifecycle>(), app.try_state::<crate::app_state::AppState>()) else {
        return;
    };
    if !crate::capture::own_windows::closing_main_quits(state.capture.current()) {
        return;
    }
    if !lifecycle.close_notice.claim() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move { show_once(&app).await });
}

async fn show_once(app: &AppHandle<Wry>) {
    use crate::utils::preferences::{get_user_preference_internal, save_user_preference_internal};

    let Some(state) = app.try_state::<crate::app_state::AppState>() else {
        return;
    };
    let Ok(pool) = state.pool() else {
        debug!("close notice: no database yet, not shown");
        return;
    };
    match get_user_preference_internal(pool, SHOWN_KEY).await {
        Ok(Some(_)) => return,
        Ok(None) => {}
        Err(e) => {
            warn!(error = %e, "close notice: could not read whether it was shown");
            return;
        }
    }
    if let Err(e) = save_user_preference_internal(pool, SHOWN_KEY, "1").await {
        warn!(error = %e, "close notice: could not record it, not shown");
        return;
    }
    use tauri_plugin_notification::NotificationExt;
    if let Err(e) = app.notification().builder().title(TITLE).body(body(Desktop::CURRENT)).show() {
        warn!(error = %e, "close notice: notification not shown");
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_notice_is_claimed_once() {
        let latch = CloseNoticeLatch::default();
        assert!(latch.claim());
        assert!(!latch.claim());
    }

    /// Every platform says that syncing goes on and names the one way out.
    #[test]
    fn every_platform_says_where_quit_is() {
        for desktop in [Desktop::MacOs, Desktop::Windows, Desktop::Linux] {
            let text = body(desktop);
            assert!(text.starts_with("Your files keep syncing."), "{text}");
            assert!(text.contains("Quit Hippius Drive"), "{text}");
            assert!(!text.contains('\u{2014}') && !text.contains('\u{2013}'), "no dashes: {text}");
        }
        assert!(body(Desktop::MacOs).contains("menu bar"));
        assert!(body(Desktop::Windows).contains("right-click"));
    }

    /// The tray menus' own Quit item, so the notice names what the user sees.
    #[test]
    fn the_quit_item_named_is_the_tray_menus() {
        let tray = include_str!("../../../app/lib/hooks/useTraySync.ts");
        assert!(tray.contains("text: \"Quit Hippius Drive\""), "the tray menu's Quit item was renamed");
    }
}
