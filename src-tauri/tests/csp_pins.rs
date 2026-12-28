//! Pins for the webview's content policy (`app.security.csp` in
//! `tauri.conf.json`). Each entry is there because the app loads from it;
//! a wider entry is never noticed, since nothing fails.
//!
//! - Pictures come from the app, the asset protocol, `data:`/`blob:` URLs
//!   (decrypted previews, chat media fetched with its token) and Hippius
//!   hosts (support ticket attachments). Never any https host.
//! - The page fetches only from Rust (IPC), the asset protocol and the chat
//!   homeserver (the Matrix client runs in the webview). Every other network
//!   call is Rust's.
//! - No plugins, no `<base>`, and forms submit nowhere but the app.

fn csp() -> String {
    let raw = std::fs::read_to_string(format!("{}/tauri.conf.json", env!("CARGO_MANIFEST_DIR"))).expect("read tauri.conf.json");
    let conf: serde_json::Value = serde_json::from_str(&raw).expect("tauri.conf.json parses");
    conf["app"]["security"]["csp"].as_str().expect("a CSP string").to_string()
}

fn sources(name: &str) -> Vec<String> {
    let csp = csp();
    let directive = csp
        .split(';')
        .map(str::trim)
        .find(|d| d.split_whitespace().next() == Some(name))
        .unwrap_or_else(|| panic!("CSP has no {name}"));
    directive.split_whitespace().skip(1).map(str::to_string).collect()
}

#[test]
fn pictures_never_come_from_any_https_host() {
    let img = sources("img-src");
    for wide in ["https:", "http:", "*", "https://*"] {
        assert!(!img.iter().any(|s| s == wide), "img-src must not allow {wide}");
    }
    for source in img.iter().filter(|s| s.starts_with("https://")) {
        assert_eq!(source, "https://*.hippius.com", "img-src may name only Hippius hosts, not {source}");
    }
    for needed in ["'self'", "asset:", "http://asset.localhost", "data:", "blob:"] {
        assert!(img.iter().any(|s| s == needed), "img-src needs {needed}");
    }
}

#[test]
fn the_page_connects_only_to_rust_the_assets_and_the_chat_homeserver() {
    let connect = sources("connect-src");
    let allowed = [
        "'self'",
        "ipc:",
        "http://ipc.localhost",
        "asset:",
        "http://asset.localhost",
        "https://chat.hippius.com",
    ];
    for source in &connect {
        assert!(allowed.contains(&source.as_str()), "connect-src has {source}, which the page never calls");
    }
    assert!(
        connect.iter().any(|s| s == "https://chat.hippius.com"),
        "chat talks to its homeserver from the page"
    );
    assert!(connect.iter().any(|s| s == "ipc:"), "every command goes through ipc:");
}

#[test]
fn no_plugins_no_base_and_forms_stay_in_the_app() {
    assert_eq!(sources("object-src"), ["'none'"]);
    assert_eq!(sources("base-uri"), ["'none'"]);
    assert_eq!(sources("form-action"), ["'self'"]);
}
