//! Runtime overrides of backend base URLs (`HIPPIUS_API_BASE_URL`,
//! `HIPPIUS_INDEXER_URL`), gated by release channel and scheme.
//!
//! These clients send the signed-in account's API token, so the URL they talk
//! to decides where that credential goes. Both variables can arrive from the
//! process env or from the bundled `.env`, which is a file and can be copied
//! between lanes. The gate therefore keys off what the BINARY is:
//!
//! - **Channel**: only dev builds and STAGING builds honor an override — the
//!   same rule as `HIPPIUS_CONSOLE_BASE_URL` in `shares/commands.rs`. Production
//!   and beta always use the compiled-in default.
//! - **Scheme**: an honored override must be `https://`. Plain `http://` is
//!   accepted only for a loopback host in a debug build (local mock servers and
//!   the integration tests), never in a staging binary.
//!
//! Anything rejected falls back to the default with a `warn!`, logged once per
//! variable so a per-request call site does not repeat it.

use crate::release_channel::ReleaseChannel;
use std::collections::HashSet;
use std::net::IpAddr;
use std::sync::{Mutex, OnceLock};
use tracing::warn;

/// Why an override was not used. Only the reason is logged, never the value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OverrideRejection {
    /// This build's channel does not honor overrides (production / beta).
    ChannelIgnoresOverride,
    /// Not `https://`, and not the debug-build loopback `http://` exception.
    InsecureScheme,
    /// Not a parseable absolute URL with a host.
    Unparseable,
}

impl OverrideRejection {
    fn reason(self) -> &'static str {
        match self {
            OverrideRejection::ChannelIgnoresOverride => "this release channel always uses the built-in endpoint",
            OverrideRejection::InsecureScheme => "the override must use https:// (http:// only for loopback in debug builds)",
            OverrideRejection::Unparseable => "the override is not an absolute URL with a host",
        }
    }
}

/// Whether a build honors backend URL overrides at all. Mirrors
/// `honors_console_override`: dev builds and the internal staging lane do;
/// the public lanes (production, beta) do not.
pub(crate) fn honors_endpoint_override(channel: ReleaseChannel, dev_build: bool) -> bool {
    dev_build || channel == ReleaseChannel::Staging
}

fn is_loopback_host(host: &str) -> bool {
    if host.eq_ignore_ascii_case("localhost") {
        return true;
    }
    // `Url::host_str` keeps the brackets around an IPv6 literal.
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    bare.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
}

/// Validate one override value. Returns the normalized base (trailing `/`
/// trimmed, so callers can append `/path`) or why it was rejected.
fn validate_override(value: &str, dev_build: bool) -> Result<String, OverrideRejection> {
    let trimmed = value.trim().trim_end_matches('/');
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| OverrideRejection::Unparseable)?;
    let Some(host) = parsed.host_str().filter(|h| !h.is_empty()) else {
        return Err(OverrideRejection::Unparseable);
    };
    match parsed.scheme() {
        "https" => Ok(trimmed.to_string()),
        "http" if dev_build && is_loopback_host(host) => Ok(trimmed.to_string()),
        _ => Err(OverrideRejection::InsecureScheme),
    }
}

/// Pure resolver: the base URL to use, plus the rejection (if any) to log.
///
/// A missing or blank override is not a rejection — it is the normal case.
pub(crate) fn resolve_base_url(
    default: &str,
    channel: ReleaseChannel,
    dev_build: bool,
    override_value: Option<&str>,
) -> (String, Option<OverrideRejection>) {
    let Some(value) = override_value.filter(|v| !v.trim().is_empty()) else {
        return (default.to_string(), None);
    };
    if !honors_endpoint_override(channel, dev_build) {
        return (default.to_string(), Some(OverrideRejection::ChannelIgnoresOverride));
    }
    match validate_override(value, dev_build) {
        Ok(base) => (base, None),
        Err(rejection) => (default.to_string(), Some(rejection)),
    }
}

/// Resolve `var` from the process env against this binary's channel and
/// build type, falling back to `default`. Warns once per variable when an
/// override is present but not used.
pub(crate) fn base_url_from_env(var: &'static str, default: &str) -> String {
    let override_value = std::env::var(var).ok();
    let (base, rejection) = resolve_base_url(
        default,
        crate::release_channel::current(),
        cfg!(debug_assertions),
        override_value.as_deref(),
    );
    if let Some(rejection) = rejection {
        static WARNED: OnceLock<Mutex<HashSet<&'static str>>> = OnceLock::new();
        let first = WARNED
            .get_or_init(|| Mutex::new(HashSet::new()))
            .lock()
            .map_or(true, |mut seen| seen.insert(var));
        if first {
            warn!(
                variable = var,
                reason = rejection.reason(),
                "Endpoint override ignored; using the built-in endpoint"
            );
        }
    }
    base
}

#[cfg(test)]
mod tests {
    use super::*;

    const DEFAULT: &str = "https://indexer.hippius.network";

    #[test]
    fn no_override_uses_the_default_without_a_rejection() {
        for channel in [ReleaseChannel::Production, ReleaseChannel::Beta, ReleaseChannel::Staging] {
            for dev in [false, true] {
                assert_eq!(resolve_base_url(DEFAULT, channel, dev, None), (DEFAULT.to_string(), None));
                assert_eq!(resolve_base_url(DEFAULT, channel, dev, Some("  ")), (DEFAULT.to_string(), None));
            }
        }
    }

    /// Production and beta binaries send the user's token to the compiled-in
    /// endpoint whatever a bundled `.env` says.
    #[test]
    fn public_release_lanes_ignore_the_override() {
        for channel in [ReleaseChannel::Production, ReleaseChannel::Beta] {
            assert_eq!(
                resolve_base_url(DEFAULT, channel, false, Some("https://indexer.example.dev")),
                (DEFAULT.to_string(), Some(OverrideRejection::ChannelIgnoresOverride)),
                "{channel:?} must ignore the override"
            );
        }
    }

    #[test]
    fn staging_and_dev_builds_honor_an_https_override() {
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Staging, false, Some(" https://indexer.example.dev/ ")),
            ("https://indexer.example.dev".to_string(), None)
        );
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Production, true, Some("https://indexer.example.dev/api")),
            ("https://indexer.example.dev/api".to_string(), None)
        );
    }

    #[test]
    fn plain_http_is_refused_outside_debug_loopback() {
        // Staging release binary: no http at all, loopback included.
        for url in ["http://indexer.example.dev", "http://127.0.0.1:8080"] {
            assert_eq!(
                resolve_base_url(DEFAULT, ReleaseChannel::Staging, false, Some(url)),
                (DEFAULT.to_string(), Some(OverrideRejection::InsecureScheme)),
                "{url}"
            );
        }
        // Debug build: a remote http host is still refused.
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Production, true, Some("http://indexer.example.dev")),
            (DEFAULT.to_string(), Some(OverrideRejection::InsecureScheme))
        );
        // A host that merely starts with a loopback-looking label is not loopback.
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Production, true, Some("http://localhost.example.dev")),
            (DEFAULT.to_string(), Some(OverrideRejection::InsecureScheme))
        );
    }

    #[test]
    fn debug_builds_accept_http_loopback() {
        for url in ["http://127.0.0.1:4010", "http://localhost:4010", "http://[::1]:4010"] {
            assert_eq!(
                resolve_base_url(DEFAULT, ReleaseChannel::Production, true, Some(url)),
                (url.to_string(), None),
                "{url}"
            );
        }
    }

    #[test]
    fn other_schemes_and_garbage_fall_back() {
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Staging, false, Some("ftp://indexer.example.dev")),
            (DEFAULT.to_string(), Some(OverrideRejection::InsecureScheme))
        );
        for junk in ["indexer.example.dev", "not a url", "https://"] {
            assert_eq!(
                resolve_base_url(DEFAULT, ReleaseChannel::Staging, false, Some(junk)),
                (DEFAULT.to_string(), Some(OverrideRejection::Unparseable)),
                "{junk}"
            );
        }
    }
}
