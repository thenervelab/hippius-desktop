//! Keeps every app window on the app's own pages.
//!
//! A window has no reason to load anything else: links open in the browser
//! through the opener plugin, sign-in comes back as a `hippiusapp://` deep
//! link, and checkout runs in the browser. So a navigation to any other
//! address is refused, whoever asked for it: a stray link, a script, or a
//! document shown in a frame. Every window is covered, the small ones too,
//! since they all load app routes (`WebviewUrl::App`).
//!
//! What the webviews report differs, and the rule follows it:
//! - WebView2 (Windows) asks only about the window itself, so only app pages
//!   are allowed.
//! - WKWebView and WebKitGTK also ask about frames and do not say which of
//!   the two it is. The addresses the app's own frames use are therefore
//!   allowed as well: `about:srcdoc` for the sandboxed document previews and
//!   `asset://localhost` for a PDF. Tauri does not treat `asset:` pages as
//!   local, so even there no app command answers them.

use tauri::plugin::{Builder, TauriPlugin};
use tauri::{Manager, Runtime, Url};

/// How this platform addresses the app and what its webview asks about.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
struct Webview {
    /// Custom schemes are served as `http://<scheme>.localhost` (WebView2).
    schemes_as_hosts: bool,
    /// Frame navigations are reported too, indistinguishable from the window's.
    reports_frames: bool,
}

const WEBVIEW: Webview = Webview {
    schemes_as_hosts: cfg!(windows),
    reports_frames: cfg!(not(windows)),
};

/// Whether `url` is a page of the app itself: the bundled front end, or the
/// dev server in a dev build.
fn is_app_page(url: &Url, webview: Webview, dev_server: Option<&Url>) -> bool {
    let bundled = if webview.schemes_as_hosts {
        ("http", "tauri.localhost")
    } else {
        ("tauri", "localhost")
    };
    let is_bundled = url.scheme() == bundled.0 && url.host_str() == Some(bundled.1) && url.port().is_none();
    let is_dev_server = dev_server.is_some_and(|dev| {
        url.scheme() == dev.scheme() && url.host_str() == dev.host_str() && url.port_or_known_default() == dev.port_or_known_default()
    });
    is_bundled || is_dev_server
}

/// Whether a window may load `url`.
fn allowed(url: &Url, webview: Webview, dev_server: Option<&Url>) -> bool {
    if is_app_page(url, webview, dev_server) {
        return true;
    }
    match url.scheme() {
        // An empty page, which a webview may start on. `about:srcdoc` only
        // ever names a frame.
        "about" => url.path() == "blank" || (webview.reports_frames && url.path() == "srcdoc"),
        "asset" => webview.reports_frames && url.host_str() == Some("localhost"),
        _ => false,
    }
}

/// The guard, as a plugin: its navigation hook runs for every window, the one
/// declared in `tauri.conf.json` included.
pub fn plugin<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("navigation-guard")
        .on_navigation(|webview, url| {
            let dev_server = webview.config().build.dev_url.as_ref().filter(|_| tauri::is_dev());
            let allow = allowed(url, WEBVIEW, dev_server);
            if !allow {
                // Never the path or query: they can carry a file name or a token.
                tracing::warn!(
                    window = webview.label(),
                    scheme = url.scheme(),
                    host = url.host_str().unwrap_or_default(),
                    "refused to leave the app's own pages"
                );
            }
            allow
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    const WINDOWS: Webview = Webview {
        schemes_as_hosts: true,
        reports_frames: false,
    };
    const WEBKIT: Webview = Webview {
        schemes_as_hosts: false,
        reports_frames: true,
    };

    fn ok(url: &str, webview: Webview, dev_server: Option<&str>) -> bool {
        let dev_server = dev_server.map(|dev| Url::parse(dev).unwrap());
        allowed(&Url::parse(url).unwrap(), webview, dev_server.as_ref())
    }

    #[test]
    fn the_bundled_pages_load() {
        for route in [
            "",
            "/",
            "/files/?folder=a%20b#top",
            "/auth/callback?code=x&state=y",
            "/tray-panel",
            "/capture-overlay?display=1",
        ] {
            assert!(ok(&format!("tauri://localhost{route}"), WEBKIT, None), "{route}");
            assert!(ok(&format!("http://tauri.localhost{route}"), WINDOWS, None), "{route}");
        }
        assert!(ok("about:blank", WEBKIT, None));
        assert!(ok("about:blank", WINDOWS, None));
    }

    #[test]
    fn the_dev_server_loads_only_in_a_dev_build() {
        for webview in [WEBKIT, WINDOWS] {
            assert!(ok("http://localhost:3000/files", webview, Some("http://localhost:3000")));
            assert!(!ok("http://localhost:3000/files", webview, None));
            assert!(!ok("http://localhost:3001/", webview, Some("http://localhost:3000")));
            assert!(!ok("https://localhost:3000/", webview, Some("http://localhost:3000")));
        }
    }

    #[test]
    fn the_previews_frames_load_where_frames_are_reported() {
        for url in ["about:srcdoc", "asset://localhost/%2FUsers%2Fme%2Freport.pdf"] {
            assert!(ok(url, WEBKIT, None), "{url}");
        }
    }

    #[test]
    fn a_windows_window_never_leaves_for_a_file() {
        for url in [
            "http://asset.localhost/C%3A%5Cme%5Creport.pdf",
            "asset://localhost/report.pdf",
            "about:srcdoc",
        ] {
            assert!(!ok(url, WINDOWS, None), "{url}");
        }
    }

    #[test]
    fn everything_else_is_refused() {
        for url in [
            "https://hippius.com/",
            "https://drive.hippius.com/auth/callback",
            "http://127.0.0.1:8080/",
            "http://localhost/",
            "https://tauri.localhost/",
            "http://tauri.localhost.example.com/",
            "http://tauri.localhost:8080/",
            "http://ipc.localhost/",
            "https://asset.localhost.example.com/",
            "tauri://example.com/",
            "asset://example.com/report.pdf",
            "hippiusapp://auth/callback?code=x",
            "matrix:u/someone:example.com",
            "mailto:someone@example.com",
            "data:text/html,hello",
            "file:///etc/hosts",
            "blob:https://example.com/0a1b",
            "javascript:void(0)",
        ] {
            for webview in [WEBKIT, WINDOWS] {
                assert!(!ok(url, webview, None), "{url} on {webview:?}");
            }
        }
    }

    #[test]
    fn each_platforms_address_is_not_taken_on_the_other() {
        assert!(!ok("http://tauri.localhost/", WEBKIT, None));
        assert!(!ok("tauri://localhost/", WINDOWS, None));
    }

    /// The bundled address above is Tauri's default for Windows; the
    /// `useHttpsScheme` setting would change it to `https`.
    #[test]
    fn no_window_asks_for_the_https_scheme() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for window in conf["app"]["windows"].as_array().unwrap() {
            assert!(window.get("useHttpsScheme").is_none());
        }
    }

    #[test]
    fn main_rs_registers_the_guard() {
        assert!(include_str!("main.rs").contains(".plugin(crate::navigation_guard::plugin())"));
    }
}
