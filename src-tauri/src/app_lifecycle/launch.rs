//! Starting hidden: a launch at login opens no window.
//!
//! Open at login starts the app with [`HIDDEN_FLAG`] (`open_at_login`
//! registers it). Such a launch keeps the main window hidden: the app syncs
//! from the tray, and the tray icon, the Dock (macOS) or opening the app again
//! brings the window. It is decided once, in `main()` before the builder runs,
//! so the window is created hidden rather than flashing up and going away.
//!
//! Two cases still show the window:
//!
//! - **A restart.** Tauri restarts with the arguments the process started
//!   with, so an update installed from the window of an app that had started
//!   at login would come back hidden. On a restart request
//!   ([`note_restart`]), while the window is on screen, a marker file is
//!   written, and the next start that finds it fresh ([`MARKER_FRESH_FOR`])
//!   shows the window and deletes it.
//! - **No tray to come back from** (a Linux desktop without a tray host). The
//!   window shows once the tray check has had a few seconds to answer
//!   ([`reveal_main`]).

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager, Wry};
use tracing::{info, warn};

/// The argument a launch at login carries.
pub const HIDDEN_FLAG: &str = "--hidden";

/// The marker an in-app restart leaves, in `~/.hippius`.
pub const RESTART_MARKER: &str = "show-window-after-restart";

/// How long a restart marker counts. A restart takes seconds; a marker older
/// than this was left by a restart that never came back, and must not make a
/// later login launch show its window.
pub const MARKER_FRESH_FOR: Duration = Duration::from_secs(10 * 60);

/// True when argv carries [`HIDDEN_FLAG`]. `skip(1)` is the caller's.
pub fn argv_requests_hidden<I, S>(args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter().any(|a| a.as_ref() == HIDDEN_FLAG)
}

/// Whether this start keeps the window hidden: asked to, and not coming back
/// from a restart of a window that was on screen.
pub fn starts_hidden(flag: bool, restart_marker_fresh: bool) -> bool {
    flag && !restart_marker_fresh
}

/// Whether a marker written at `written_at` (Unix seconds) still counts at `now`.
pub fn marker_is_fresh(written_at: u64, now: u64) -> bool {
    now >= written_at && now - written_at <= MARKER_FRESH_FOR.as_secs()
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

fn marker_path() -> Option<PathBuf> {
    dirs::home_dir().map(|home| home.join(".hippius").join(RESTART_MARKER))
}

/// Read and delete the marker at `path`; true when it was there and fresh.
pub fn take_marker_at(path: &Path, now: u64) -> bool {
    let Ok(text) = std::fs::read_to_string(path) else {
        return false;
    };
    let _ = std::fs::remove_file(path);
    text.trim().parse::<u64>().is_ok_and(|written_at| marker_is_fresh(written_at, now))
}

/// Decide, before the builder runs, whether this start keeps the window
/// hidden. Always takes the restart marker away, so it counts for one start.
pub fn decide_at_start() -> bool {
    let flag = argv_requests_hidden(std::env::args().skip(1));
    let fresh = marker_path().is_some_and(|p| take_marker_at(&p, now_secs()));
    starts_hidden(flag, fresh)
}

/// A restart was requested: when the main window is on screen, leave the
/// marker that shows it again after the restart. Called from the run loop's
/// `ExitRequested` with Tauri's restart code (an update, the release channel
/// switch, the network settings, the screen recording permission, the
/// runtime watchdog). Best effort: without it a restart of an app that
/// started at login only comes back in the tray.
pub fn note_restart(app: &AppHandle<Wry>) {
    let visible = app.get_webview_window("main").is_some_and(|w| w.is_visible().unwrap_or(false));
    if !visible {
        return;
    }
    let Some(path) = marker_path() else {
        return;
    };
    if let Err(e) = std::fs::write(&path, now_secs().to_string()) {
        warn!(error = %e, "could not leave the show-window marker for the restart");
    }
}

/// Whether this process started hidden.
pub fn launched_hidden(app: &AppHandle<Wry>) -> bool {
    app.try_state::<super::Lifecycle>().is_some_and(|l| l.launched_hidden)
}

/// How long a hidden start on Linux waits for a tray host before it shows
/// the window anyway. At login the panel can come up a moment after the app.
#[cfg(target_os = "linux")]
pub const TRAY_WAIT: Duration = Duration::from_secs(6);

/// Show the main window once the app is ready, unless this start is hidden.
/// Replaces the plain `show()` at the end of start-up (`main.rs` setup).
pub fn reveal_main(app: &AppHandle<Wry>) {
    let show = |app: &AppHandle<Wry>| {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.show();
        }
    };
    if !launched_hidden(app) {
        show(app);
        return;
    }
    #[cfg(target_os = "linux")]
    {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let deadline = tokio::time::Instant::now() + TRAY_WAIT;
            loop {
                if super::tray_host::watcher_present().await {
                    if let Some(lifecycle) = app.try_state::<super::Lifecycle>() {
                        lifecycle.tray.set(true);
                    }
                    info!("started hidden at login: the window stays in the tray");
                    return;
                }
                if tokio::time::Instant::now() >= deadline {
                    break;
                }
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
            info!("started at login, but this desktop shows no tray icons: showing the window");
            show(&app);
        });
    }
    #[cfg(not(target_os = "linux"))]
    info!("started hidden at login: the window stays in the tray");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_exact_flag_asks_for_a_hidden_start() {
        assert!(argv_requests_hidden(["--hidden"]));
        assert!(argv_requests_hidden(["--capture", "--hidden"]));
        assert!(!argv_requests_hidden(["--hidden-files"]));
        assert!(!argv_requests_hidden(["-h"]));
        assert!(!argv_requests_hidden(Vec::<&str>::new()));
    }

    #[test]
    fn a_restart_of_a_window_on_screen_shows_it_again() {
        assert!(starts_hidden(true, false), "a login launch stays in the tray");
        assert!(!starts_hidden(true, true), "an update restart from the window comes back to it");
        assert!(!starts_hidden(false, false));
        assert!(!starts_hidden(false, true));
    }

    #[test]
    fn an_old_marker_does_not_count() {
        assert!(marker_is_fresh(1_000, 1_000));
        assert!(marker_is_fresh(1_000, 1_000 + MARKER_FRESH_FOR.as_secs()));
        assert!(!marker_is_fresh(1_000, 1_001 + MARKER_FRESH_FOR.as_secs()));
        assert!(!marker_is_fresh(2_000, 1_000), "a marker from the future (clock set back) does not count");
    }

    #[test]
    fn the_marker_counts_once() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join(RESTART_MARKER);
        std::fs::write(&path, "5000").expect("write marker");
        assert!(take_marker_at(&path, 5_010));
        assert!(!path.exists(), "taken away");
        assert!(!take_marker_at(&path, 5_010), "a second start finds nothing");
    }

    #[test]
    fn a_stale_or_garbled_marker_is_removed_and_ignored() {
        let dir = tempfile::tempdir().expect("temp dir");
        let path = dir.path().join(RESTART_MARKER);
        std::fs::write(&path, "1").expect("write marker");
        assert!(!take_marker_at(&path, 1 + MARKER_FRESH_FOR.as_secs() + 1));
        assert!(!path.exists());
        std::fs::write(&path, "not a time").expect("write marker");
        assert!(!take_marker_at(&path, 10));
        assert!(!path.exists());
    }

    /// Every restart path ends in `request_restart`, which raises
    /// `ExitRequested` with Tauri's restart code: the run loop must leave the
    /// marker there, or an update installed from the window of an app that
    /// started at login comes back hidden.
    #[test]
    fn the_run_loop_leaves_the_marker_on_a_restart() {
        let main = include_str!("../main.rs");
        let arm = main.find("tauri::RunEvent::ExitRequested { api, code, .. } =>").expect("exit arm");
        let rest = &main[arm..];
        let note = rest.find("app_lifecycle::launch::note_restart(").expect("the restart leaves the marker");
        let restart_code = rest.find("tauri::RESTART_EXIT_CODE").expect("keyed on the restart code");
        let hold = rest.find("on_exit_requested(").expect("the Finder share hold");
        assert!(restart_code < note && note < hold, "noted before an exit can be held");
    }

    /// The window's visibility is decided before the builder runs and the
    /// app's own start-up reveal goes through `reveal_main`, so a hidden start
    /// never flashes a window.
    #[test]
    fn the_hidden_start_is_decided_before_the_window_exists() {
        let main = include_str!("../main.rs");
        let decide = main.find("app_lifecycle::launch::decide_at_start()").expect("decided in main()");
        let build = main.find("builder.build(context)").expect("the builder gets the edited context");
        assert!(decide < build);
        assert!(main.contains("crate::app_lifecycle::launch::reveal_main(&app_handle)"), "start-up reveal");
    }

    /// A second launch carrying the flag (the login entry firing while the
    /// app already runs) must not bring the window forward.
    #[test]
    fn a_second_hidden_launch_leaves_the_window_alone() {
        let main = include_str!("../main.rs");
        let handler = main.find("tauri_plugin_single_instance::init(").expect("single instance");
        let rest = &main[handler..];
        let hidden = rest.find("argv_requests_hidden(").expect("checks the flag");
        let show = rest.find("window.show()").expect("shows the window");
        assert!(hidden < show);
    }
}
