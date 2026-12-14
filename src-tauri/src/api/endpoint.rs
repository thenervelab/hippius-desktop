//! Runtime overrides of backend base URLs (`HIPPIUS_API_BASE_URL`,
//! `HIPPIUS_INDEXER_URL`), gated by release channel, scheme, URL hygiene, and
//! host allowlist.
//!
//! These clients send the signed-in account's API token, so the URL they talk
//! to decides where that credential goes. Both variables can arrive from the
//! process env or from the bundled `.env`, which is a file and can be copied
//! between lanes. The gate therefore keys off what the BINARY is:
//!
//! - **Channel**: only dev builds and STAGING builds honor an override — the
//!   same rule as `HIPPIUS_DRIVE_BASE_URL` in `shares/commands.rs`. Production
//!   and beta always use the compiled-in default.
//! - **URL hygiene**: overrides must be bare base URLs — no `user:pass@`
//!   userinfo, no `?query`, and no `#fragment`.
//! - **Scheme**: an honored override must be `https://`. Plain `http://` is
//!   accepted only for a loopback host in a debug build (local mock servers and
//!   the integration tests), never in a staging binary.
//! - **Host allowlist (non-debug staging)**: a staging release binary carries
//!   real `api.hippius.com` session tokens, so its overrides are restricted to
//!   trusted Hippius host suffixes (`hippius.com`, `hippius.network`,
//!   `hippicode.com` and their subdomains). Debug builds stay flexible for
//!   local development and tests.
//!
//! Anything rejected falls back to the default with a `warn!`, logged once per
//! variable so a per-request call site does not repeat it.

use crate::release_channel::ReleaseChannel;
use std::collections::HashSet;
use std::net::IpAddr;
use std::sync::{Mutex, OnceLock};
use tracing::warn;

/// Trusted Hippius host suffixes accepted for runtime endpoint overrides in
/// non-debug staging binaries. Exact matches and subdomains (`*.<suffix>`) are
/// permitted; third-party hosts are rejected so staging tokens cannot be
/// redirected to an arbitrary origin.
const TRUSTED_STAGING_HOST_SUFFIXES: &[&str] = &["hippius.com", "hippius.network", "hippicode.com"];

/// Why an override was not used. Only the reason is logged, never the value.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum OverrideRejection {
    /// This build's channel does not honor overrides (production / beta).
    ChannelIgnoresOverride,
    /// Not `https://`, and not the debug-build loopback `http://` exception.
    InsecureScheme,
    /// Contains userinfo, a query string, or a fragment.
    DisallowedComponents,
    /// Non-debug staging override points outside the trusted Hippius domains.
    UntrustedHost,
    /// Not a parseable absolute URL with a host.
    Unparseable,
}

impl OverrideRejection {
    fn reason(self) -> &'static str {
        match self {
            OverrideRejection::ChannelIgnoresOverride => "this release channel always uses the built-in endpoint",
            OverrideRejection::InsecureScheme => "the override must use https:// (http:// only for loopback in debug builds)",
            OverrideRejection::DisallowedComponents => "the override must not include credentials, a query string, or a fragment",
            OverrideRejection::UntrustedHost => "non-debug staging overrides must target a trusted Hippius host",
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

fn is_trusted_hippius_host(host: &str) -> bool {
    if host.starts_with('.') {
        return false;
    }
    TRUSTED_STAGING_HOST_SUFFIXES.iter().any(|suffix| {
        host.eq_ignore_ascii_case(suffix)
            || (host.len() > suffix.len() + 1
                && host.as_bytes()[host.len() - suffix.len() - 1] == b'.'
                && host[host.len() - suffix.len()..].eq_ignore_ascii_case(suffix))
    })
}

/// Validate one override value. Returns the normalized base (trailing `/`
/// trimmed, so callers can append `/path`) or why it was rejected.
fn validate_override(value: &str, dev_build: bool) -> Result<String, OverrideRejection> {
    let trimmed = value.trim_start().trim_end_matches(|c: char| c.is_whitespace() || c == '/');
    let parsed = reqwest::Url::parse(trimmed).map_err(|_| OverrideRejection::Unparseable)?;
    let Some(host) = parsed.host_str().filter(|h| !h.is_empty()) else {
        return Err(OverrideRejection::Unparseable);
    };
    if !parsed.username().is_empty() || parsed.password().is_some() || parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(OverrideRejection::DisallowedComponents);
    }
    match parsed.scheme() {
        "https" => {}
        "http" if dev_build && is_loopback_host(host) => {}
        _ => return Err(OverrideRejection::InsecureScheme),
    }
    if !dev_build && !is_trusted_hippius_host(host) {
        return Err(OverrideRejection::UntrustedHost);
    }
    Ok(parsed.as_str().trim_end_matches('/').to_string())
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
            resolve_base_url(
                DEFAULT,
                ReleaseChannel::Staging,
                false,
                Some(" https://staging-indexer.hippius.network/ ")
            ),
            ("https://staging-indexer.hippius.network".to_string(), None)
        );
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Production, true, Some("https://indexer.example.dev/api")),
            ("https://indexer.example.dev/api".to_string(), None)
        );
    }

    #[test]
    fn staging_allows_trusted_hippius_hosts_and_rejects_third_party_hosts() {
        for allowed in [
            "https://hippius.com",
            "https://api.hippius.com/api",
            "https://hippius.network",
            "https://staging-indexer.hippius.network",
            "https://hippicode.com",
            "https://console.hippicode.com",
            "https://drive.hippicode.com",
        ] {
            assert_eq!(
                resolve_base_url(DEFAULT, ReleaseChannel::Staging, false, Some(allowed)),
                (allowed.to_string(), None),
                "staging must allow trusted host: {allowed}"
            );
        }
        for untrusted in [
            "https://third-party.example",
            "https://hippiuslookalike.com",
            "https://hippius.com.third-party.example",
            "https://127.0.0.1:8443",
        ] {
            assert_eq!(
                resolve_base_url(DEFAULT, ReleaseChannel::Staging, false, Some(untrusted)),
                (DEFAULT.to_string(), Some(OverrideRejection::UntrustedHost)),
                "staging must reject third-party host: {untrusted}"
            );
        }
        // Debug builds remain flexible for arbitrary HTTPS endpoints.
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Staging, true, Some("https://third-party.example")),
            ("https://third-party.example".to_string(), None)
        );
    }

    #[test]
    fn rejects_userinfo_query_and_fragment_components() {
        for bad in [
            "https://user:pass@staging.hippius.network",
            "https://user@staging.hippius.network",
            "https://staging.hippius.network?foo=bar",
            "https://staging.hippius.network#section",
            "https://indexer.example.dev?k=v",
            "https://indexer.example.dev#frag",
        ] {
            for dev in [false, true] {
                assert_eq!(
                    resolve_base_url(DEFAULT, ReleaseChannel::Staging, dev, Some(bad)),
                    (DEFAULT.to_string(), Some(OverrideRejection::DisallowedComponents)),
                    "dev={dev} must reject {bad}"
                );
            }
        }
    }

    #[test]
    fn trailing_whitespace_before_slash_normalizes_idempotently() {
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Production, true, Some("https://indexer.example.dev /")),
            ("https://indexer.example.dev".to_string(), None)
        );
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Staging, false, Some("https://staging.hippius.network /")),
            ("https://staging.hippius.network".to_string(), None)
        );
        assert_eq!(
            resolve_base_url(DEFAULT, ReleaseChannel::Production, true, Some("  https://indexer.example.dev/api /  ")),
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
