//! How the app keeps running when its window is closed.
//!
//! Closing the main window hides it and the app keeps syncing from its tray
//! (menu bar) icon, on every platform, as other sync apps do. Quit is in the
//! tray icon's menu, the popover's menu and, on macOS, Cmd+Q and the app menu.
//!
//! - [`tray_host`]: whether this desktop shows tray icons at all. Windows and
//!   macOS always do. A Linux desktop shows them only while a
//!   StatusNotifierItem host runs (KDE, Ubuntu's GNOME, XFCE...; plain GNOME
//!   needs the AppIndicator extension). Without one, hiding the window would
//!   leave the app running with nothing on screen to bring it back, so there
//!   closing the window still quits.
//! - [`close_notice`]: the one-time system notification the first time the
//!   window is hidden, saying the app is still running and how to quit.
//! - [`open_at_login`]: the app starts with the computer (on by default),
//!   and [`launch`]: such a start keeps the window hidden in the tray.
//!
//! The close handler itself is `main.rs`'s `on_window_event`; pinned by
//! `tests/window_close_wiring.rs`.

pub mod close_notice;
pub mod launch;
pub mod open_at_login;
pub mod tray_host;

/// State for the window lifecycle, managed beside `AppState` (it is read in
/// the window-event handler, which may run before `AppState` is managed).
#[derive(Debug, Default)]
pub struct Lifecycle {
    pub tray: tray_host::TrayHost,
    pub close_notice: close_notice::CloseNoticeLatch,
    /// This process started hidden (a launch at login, [`launch`]).
    pub launched_hidden: bool,
}

impl Lifecycle {
    pub fn new(launched_hidden: bool) -> Self {
        Self {
            launched_hidden,
            ..Self::default()
        }
    }
}
