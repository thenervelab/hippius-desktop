//! What closing the main window does, on every platform.
//!
//! Note: closing the window used to quit the app on Linux and Windows. It now
//! hides to the tray there too, as it always did on macOS, wherever a tray
//! icon is shown to bring it back (Windows always; Linux while a
//! StatusNotifierItem host runs, `app_lifecycle::tray_host`), so syncing goes
//! on. Only a Linux desktop with no tray still quits on close.
//!
//! What must never come back is cancelling the close and THEN exiting:
//! staging once called `prevent_close()` on every platform, then `exit(0)`
//! from inside the GTK/WebKit `CloseRequested` handler. That is a known
//! re-entrancy trap: the chrome vanishes and `/usr/bin/Hippius` stays in
//! state S at 0% CPU (H-003). So a cancelled close only hides the window and
//! returns, and the quit path (no tray) never cancels. The hidden
//! `tray-panel` webview (prewarmed even on Linux, where the popover is
//! unused) can keep the event loop alive if `exit(0)` never finishes, so the
//! quit path destroys it first.

/// Brace-matched body of the item whose signature contains `sig`.
fn fn_body<'a>(src: &'a str, sig: &str) -> &'a str {
    let sig_idx = src.find(sig).unwrap_or_else(|| panic!("`{sig}` declaration present"));
    let body_start = src[sig_idx..].find('{').expect("fn body opens") + sig_idx;
    let mut depth = 0usize;
    for (i, ch) in src[body_start..].char_indices() {
        match ch {
            '{' => depth += 1,
            '}' => {
                depth -= 1;
                if depth == 0 {
                    return &src[body_start..=body_start + i];
                }
            }
            _ => {}
        }
    }
    panic!("`{sig}` body never closes");
}

fn main_src() -> String {
    std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/main.rs")).expect("read main.rs")
}

/// The handler must act only on the `main` window. Dropping the label guard
/// would make dismissing the tray popover (its own `CloseRequested`) hide or,
/// with no tray, kill the app.
#[test]
fn close_handler_only_acts_on_the_main_window() {
    let src = main_src();
    let body = fn_body(&src, "pub fn on_window_event(");

    let close_at = body.find("WindowEvent::CloseRequested").expect("handles CloseRequested");
    let rest = &body[close_at..];

    let guard_at = rest.find("window.label() != \"main\"").expect("close handler guards on the window label");
    let macos_at = rest.find("#[cfg(target_os = \"macos\")]").expect("close handler has a macOS arm");

    assert!(guard_at < macos_at, "the label guard must run before either platform arm");
    assert!(
        rest[guard_at..macos_at].contains("return"),
        "a non-main window must return early, or closing the tray popover quits the app",
    );
}

/// `prevent_close` then exit on Linux/Windows is the H-003 trap. Outside the
/// macOS arm, a cancelled close may only hide the window (to the tray, or
/// during a capture) and return: it must never reach the quit path.
#[test]
fn prevent_close_never_leads_to_exit_off_macos() {
    let src = main_src();
    let body = fn_body(&src, "pub fn on_window_event(");

    let macos_at = body.find("#[cfg(target_os = \"macos\")]").expect("on_window_event has a macOS arm");
    let not_macos_at = body
        .find("#[cfg(not(target_os = \"macos\"))]")
        .expect("on_window_event has a non-macOS arm");
    assert!(macos_at < not_macos_at, "macOS hide-to-tray arm must come first");

    let macos_arm = &body[macos_at..not_macos_at];
    let rest = &body[not_macos_at..];

    assert!(
        macos_arm.contains("prevent_close()"),
        "macOS red-X must prevent_close so hide-to-tray can run",
    );
    let quit_at = rest.find("quit_desktop").expect("non-macOS arm quits");
    let mut from = 0;
    while let Some(i) = rest[from..].find("prevent_close()") {
        let cancel_at = from + i;
        let return_at = rest[cancel_at..]
            .find("return;")
            .map(|r| cancel_at + r)
            .expect("a cancelled close returns before the quit path");
        assert!(
            return_at < quit_at,
            "Linux/Windows must not cancel the close and then exit: \
             exit(0) from inside the GTK handler orphans the process",
        );
        assert!(
            !rest[cancel_at..return_at].contains("exit(") && rest[cancel_at..return_at].contains(".hide()"),
            "a cancelled close off macOS only hides the window",
        );
        from = cancel_at + 1;
    }
}

/// The non-macOS quit path (a Linux desktop with no tray) must destroy the
/// tray panel *before* exit so a prewarmed hidden webview cannot keep the
/// event loop alive.
#[test]
fn linux_windows_close_destroys_the_tray_panel_then_exits() {
    let src = main_src();
    let body = fn_body(&src, "pub fn on_window_event(");
    let not_macos_at = body
        .find("#[cfg(not(target_os = \"macos\"))]")
        .expect("on_window_event has a non-macOS arm");
    let rest = &body[not_macos_at..];

    assert!(
        rest.contains("quit_desktop") || (rest.contains("PANEL_LABEL") && rest.contains("destroy")),
        "non-macOS close must tear down tray-panel before exit",
    );
}

/// Tray Quit and the window X must share teardown, or one path still orphans.
#[test]
fn app_close_shares_quit_desktop() {
    let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/sync/projection/status.rs")).expect("read status.rs");
    let body = fn_body(&src, "pub fn app_close(");
    assert!(
        body.contains("quit_desktop"),
        "tray Quit (app_close) must use the same teardown as the window X",
    );
}

/// `quit_desktop` itself must destroy the panel, then exit — order is the
/// property that keeps a hidden webview from outliving the main window.
#[test]
fn quit_desktop_destroys_panel_before_exit() {
    let src = std::fs::read_to_string(concat!(env!("CARGO_MANIFEST_DIR"), "/src/tray/panel.rs")).expect("read panel.rs");
    let body = fn_body(&src, "pub fn quit_desktop(");

    let panel_at = body.find("PANEL_LABEL").expect("quit_desktop looks up the tray panel");
    let destroy_at = body.find("destroy").expect("quit_desktop destroys the tray panel");
    let exit_at = body.find("exit(0)").expect("quit_desktop exits the app");

    assert!(
        panel_at < destroy_at && destroy_at < exit_at,
        "destroy the tray panel BEFORE exit(0), or the hidden webview can \
         keep the process in state S after the main window is gone",
    );
}

/// Off macOS the close hides only where a tray icon can bring the window
/// back: the hide is gated on `tray_host::is_shown` (or a capture), and the
/// quit path is what is left when neither holds.
#[test]
fn off_macos_a_close_hides_to_the_tray_only_where_one_is_shown() {
    let src = main_src();
    let body = fn_body(&src, "pub fn on_window_event(");
    let not_macos_at = body
        .find("#[cfg(not(target_os = \"macos\"))]")
        .expect("on_window_event has a non-macOS arm");
    let rest = &body[not_macos_at..];

    let tray_at = rest.find("tray_host::is_shown(").expect("the hide asks whether a tray icon is shown");
    let cancel_at = rest.find("prevent_close()").expect("the hide cancels the close");
    let quit_at = rest.find("quit_desktop").expect("no tray still quits");
    assert!(tray_at < cancel_at && cancel_at < quit_at, "decide, hide, and only then the quit");
    assert!(
        rest[..cancel_at].contains("mid_capture ||"),
        "a capture still hides the window whether or not a tray is shown",
    );
}

/// Every close that hides the window gives the one-time "still running"
/// notice, on macOS too, and it comes after the hide.
#[test]
fn every_hide_gives_the_one_time_notice() {
    let src = main_src();
    let body = fn_body(&src, "pub fn on_window_event(");
    let macos_at = body.find("#[cfg(target_os = \"macos\")]").expect("macOS arm");
    let not_macos_at = body.find("#[cfg(not(target_os = \"macos\"))]").expect("non-macOS arm");
    for arm in [&body[macos_at..not_macos_at], &body[not_macos_at..]] {
        let hide_at = arm.find(".hide()").expect("the arm hides the window");
        let notice_at = arm.find("close_notice::on_window_hidden(").expect("the arm gives the notice");
        assert!(hide_at < notice_at, "the notice follows the hide");
    }
}

/// The window lifecycle state is managed on the builder, before any window
/// exists: the close handler reads it, and a missing state would read as "no
/// tray" (quit) on every platform.
#[test]
fn the_lifecycle_state_is_managed_on_the_builder() {
    let src = main_src();
    let builder = src.find("let builder = Builder::default()").expect("builder");
    let manage = src.find(".manage(crate::app_lifecycle::Lifecycle::default())").expect("managed");
    let plugins = src[builder..].find(".plugin(").expect("plugins") + builder;
    assert!(builder < manage && manage < plugins, "managed at the top of the builder chain");
}
