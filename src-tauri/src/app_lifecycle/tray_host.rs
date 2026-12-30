//! Whether this desktop shows the app's tray icon.
//!
//! Hiding the main window is only safe where the tray icon can bring it back.
//! Windows always has a notification area and macOS a menu bar, so both
//! answer yes without asking. On Linux the icon is a StatusNotifierItem
//! (libayatana-appindicator), which appears only while a host owns
//! `org.kde.StatusNotifierWatcher` on the session bus: KDE Plasma, Ubuntu's
//! GNOME (its AppIndicator extension), XFCE, Cinnamon and most panels do;
//! plain GNOME without the extension does not. There the window's close
//! button keeps quitting the app, as before.
//!
//! The answer is cached here because the close handler runs on the main
//! thread and cannot wait for D-Bus. It is asked at start-up and again,
//! throttled, whenever the main window gets focus, so turning a tray
//! extension on is picked up the next time the user comes back to the app.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use tauri::{AppHandle, Manager, Runtime};

/// The D-Bus name a StatusNotifierItem host owns while it shows tray icons.
#[cfg(target_os = "linux")]
pub const STATUS_NOTIFIER_WATCHER: &str = "org.kde.StatusNotifierWatcher";

/// The least time between two Linux checks (window focus can change often).
#[cfg_attr(not(target_os = "linux"), allow(dead_code, reason = "only Linux asks the session bus"))]
pub const REFRESH_EVERY_MS: u64 = 10_000;

/// The cached answer. Off Linux it is always `true`.
#[derive(Debug)]
pub struct TrayHost {
    shown: AtomicBool,
    /// When the last Linux check started, Unix ms; `0` before the first.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code, reason = "only Linux asks the session bus"))]
    checked_at_ms: AtomicU64,
}

impl Default for TrayHost {
    /// Linux starts at `false` until the first check answers: closing the
    /// window in the first moments after launch then quits, as it always did,
    /// rather than hiding a window nothing could bring back.
    fn default() -> Self {
        Self {
            shown: AtomicBool::new(!cfg!(target_os = "linux")),
            checked_at_ms: AtomicU64::new(0),
        }
    }
}

impl TrayHost {
    /// Whether the tray icon is on screen, as last checked.
    pub fn is_shown(&self) -> bool {
        self.shown.load(Ordering::Relaxed)
    }

    /// Record a check's answer; true when it changed.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code, reason = "only Linux asks the session bus"))]
    pub fn set(&self, shown: bool) -> bool {
        self.shown.swap(shown, Ordering::Relaxed) != shown
    }

    /// Whether a check should run at `now_ms`, claiming the slot when it should.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code, reason = "only Linux asks the session bus"))]
    pub fn due(&self, now_ms: u64) -> bool {
        let last = self.checked_at_ms.load(Ordering::Relaxed);
        if last != 0 && now_ms.saturating_sub(last) < REFRESH_EVERY_MS {
            return false;
        }
        self.checked_at_ms
            .compare_exchange(last, now_ms.max(1), Ordering::Relaxed, Ordering::Relaxed)
            .is_ok()
    }
}

/// Whether closing the main window may hide it rather than quit: the tray
/// icon is on screen. Reads the cache; never blocks.
pub fn is_shown<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.try_state::<super::Lifecycle>().is_some_and(|l| l.tray.is_shown())
}

/// Ask again in the background (Linux only; a no-op elsewhere), unless a
/// check ran in the last [`REFRESH_EVERY_MS`].
pub fn refresh<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "linux")]
    {
        let Some(lifecycle) = app.try_state::<super::Lifecycle>() else {
            return;
        };
        if !lifecycle.tray.due(now_ms()) {
            return;
        }
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let shown = watcher_present().await;
            if let Some(lifecycle) = app.try_state::<super::Lifecycle>()
                && lifecycle.tray.set(shown)
            {
                tracing::info!(shown, "tray host: tray icons {}", if shown { "shown" } else { "not shown" });
            }
        });
    }
    #[cfg(not(target_os = "linux"))]
    let _ = app;
}

#[cfg(target_os = "linux")]
fn now_ms() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64)
}

/// Whether a StatusNotifierItem host owns its name on the session bus. Any
/// failure (no session bus, a refused call) reads as "no tray": the safe
/// answer, since it keeps the close button quitting.
#[cfg(target_os = "linux")]
pub async fn watcher_present() -> bool {
    use ashpd::zbus;

    let connection = match zbus::Connection::session().await {
        Ok(c) => c,
        Err(e) => {
            tracing::debug!(error = %e, "tray host: no session bus");
            return false;
        }
    };
    let reply = connection
        .call_method(
            Some("org.freedesktop.DBus"),
            "/org/freedesktop/DBus",
            Some("org.freedesktop.DBus"),
            "NameHasOwner",
            &(STATUS_NOTIFIER_WATCHER,),
        )
        .await;
    match reply {
        Ok(message) => message.body().deserialize::<bool>().unwrap_or(false),
        Err(e) => {
            tracing::debug!(error = %e, "tray host: NameHasOwner failed");
            false
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_linux_has_to_ask_before_it_hides() {
        assert_eq!(TrayHost::default().is_shown(), !cfg!(target_os = "linux"));
    }

    #[test]
    fn set_reports_a_change_only() {
        let host = TrayHost::default();
        let start = host.is_shown();
        assert!(!host.set(start));
        assert!(host.set(!start));
        assert_eq!(host.is_shown(), !start);
    }

    #[test]
    fn checks_are_throttled() {
        let host = TrayHost::default();
        assert!(host.due(50_000), "the first check always runs");
        assert!(!host.due(50_000 + REFRESH_EVERY_MS - 1));
        assert!(host.due(50_000 + REFRESH_EVERY_MS));
        assert!(!host.due(50_000 + REFRESH_EVERY_MS));
    }

    #[test]
    fn a_clock_that_reads_zero_still_counts_as_checked() {
        let host = TrayHost::default();
        assert!(host.due(0));
        assert!(!host.due(1), "the slot was claimed even at time zero");
    }
}
