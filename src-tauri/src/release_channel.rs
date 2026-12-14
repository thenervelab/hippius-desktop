//! Which release lane produced this binary, and where that lane publishes updates.
//!
//! Three lanes, promoted by squash at each hop:
//!
//! ```text
//! staging (internal) -> beta (public opt-in) -> main (production)
//! ```
//!
//! The channel is baked in AT COMPILE TIME by the workflow that builds the lane,
//! which is what makes it trustworthy: the channel is a property of the BINARY,
//! so nothing in a bundled `.env` — a file that can be copied between lanes —
//! can claim a build is something it is not. The same reasoning previously kept
//! the share-link console origin honest, which is where this const lived until
//! the channel gained consumers beyond that one decision.
//!
//! **There is deliberately no persisted "preferred channel".** Switching channel
//! installs the other lane's build, and that build reports its own channel from
//! the constant below. There is no second copy of the answer to drift out of
//! sync with the binary that is actually running.

use serde::Serialize;

/// Release channel baked in at compile time. `tauri-staging.yml` exports
/// `HIPPIUS_RELEASE_CHANNEL=staging` and `tauri-beta.yml` exports `beta`; the
/// production workflow and every local `cargo build` leave it unset.
const RELEASE_CHANNEL: Option<&str> = option_env!("HIPPIUS_RELEASE_CHANNEL");

/// Update manifest for the production lane.
///
/// GitHub resolves `releases/latest` to the newest NON-prerelease, which is
/// exactly the production release and never a beta or staging one.
const PRODUCTION_MANIFEST_URL: &str = "https://github.com/thenervelab/hippius-desktop/releases/latest/download/latest.json";

/// Update manifest for the beta lane.
///
/// A fixed tag rather than a per-version one: every beta release carries its own
/// tag (`v0.5.0-beta.3`), and `releases/latest` cannot point at a prerelease, so
/// neither gives a stable URL to check. `tauri-beta.yml` overwrites this one
/// asset on every build; the manifest's own `url` fields address the real
/// versioned release assets.
///
/// The tag is `beta-channel`, NOT `beta`: a tag sharing the branch name makes
/// `git push origin beta` fail with "src refspec beta matches more than one"
/// and every `git checkout beta` ambiguous, breaking the promotion flow this
/// lane exists for.
const BETA_MANIFEST_URL: &str = "https://github.com/thenervelab/hippius-desktop/releases/download/beta-channel/latest.json";

/// The Drive web app (`hippius-drive`) for production and beta builds. Share
/// links, invites, sign-in, billing and referrals open here.
pub const PRODUCTION_DRIVE_ORIGIN: &str = "https://drive.hippius.com";

/// The Drive web app's staging deployment, for staging builds. It talks to the
/// same API and HCFS server as production, so a link a staging build mints
/// opens for anyone, signed in or not.
pub const STAGING_DRIVE_ORIGIN: &str = "https://drive.hippicode.com";

/// The release lane a build came from.
///
/// Serialized lowercase for the frontend, matching the tagged-state convention
/// the other FE-facing enums use.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ReleaseChannel {
    Production,
    Beta,
    Staging,
}

impl ReleaseChannel {
    /// Where this channel publishes its update manifest, if it publishes one.
    ///
    /// `Staging` is `None` on purpose. Nothing switches into staging — it is the
    /// internal gate, installed by hand — so it has no auto-update story, and
    /// saying so in the type stops a caller from inventing one. This also
    /// retires a live defect: staging builds used to be given the staging
    /// updater *pubkey* while keeping the production *endpoint*, so every check
    /// fetched the production manifest and failed signature verification, which
    /// surfaces as "no update available" rather than as a misconfiguration.
    pub fn manifest_url(self) -> Option<&'static str> {
        match self {
            ReleaseChannel::Production => Some(PRODUCTION_MANIFEST_URL),
            ReleaseChannel::Beta => Some(BETA_MANIFEST_URL),
            ReleaseChannel::Staging => None,
        }
    }

    /// The Drive web app this channel sends people to, with no trailing `/`.
    ///
    /// Staging gets the staging deployment and every public lane (production,
    /// beta) the production one. The frontend mirrors this in
    /// `app/lib/driveOrigin.ts`, keyed on the same compile-time channel.
    pub fn drive_origin(self) -> &'static str {
        match self {
            ReleaseChannel::Production | ReleaseChannel::Beta => PRODUCTION_DRIVE_ORIGIN,
            ReleaseChannel::Staging => STAGING_DRIVE_ORIGIN,
        }
    }
}

/// Lowercase lane name, identical to the serde wire form, so a log line
/// and the frontend name the same channel the same way.
impl std::fmt::Display for ReleaseChannel {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            ReleaseChannel::Production => "production",
            ReleaseChannel::Beta => "beta",
            ReleaseChannel::Staging => "staging",
        })
    }
}

/// Parse the baked channel string.
///
/// Anything unrecognized — unset, empty, or a typo — is Production, the
/// fail-safe direction: a mis-set channel behaves like a release build rather
/// than exposing a user to a prerelease lane's behaviour.
pub fn parse_release_channel(raw: Option<&str>) -> ReleaseChannel {
    match raw.map(str::trim) {
        Some(value) if value.eq_ignore_ascii_case("staging") => ReleaseChannel::Staging,
        Some(value) if value.eq_ignore_ascii_case("beta") => ReleaseChannel::Beta,
        _ => ReleaseChannel::Production,
    }
}

/// The channel this binary was built as.
pub fn current() -> ReleaseChannel {
    parse_release_channel(RELEASE_CHANNEL)
}

/// Whether a build honours the developer switches read from the environment
/// (`HIPPIUS_DISABLE_*_KEYCHAIN`, `HIPPIUS_CHAT_ENABLED`): debug builds and
/// staging only. A release build loads the bundled `.env` into its
/// environment, and that file is plain text (user-writable on a Windows
/// per-user install), so on beta and production a line in it must not move
/// the bearer token out of the keychain or turn on a feature the lane ships
/// off. Same lanes as the endpoint overrides in `api::endpoint`.
pub fn honors_dev_switches(channel: ReleaseChannel, debug_build: bool) -> bool {
    debug_build || channel == ReleaseChannel::Staging
}

/// [`honors_dev_switches`] for this binary.
pub fn this_build_honors_dev_switches() -> bool {
    honors_dev_switches(current(), cfg!(debug_assertions))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_each_channel() {
        assert_eq!(parse_release_channel(Some("staging")), ReleaseChannel::Staging);
        assert_eq!(parse_release_channel(Some("beta")), ReleaseChannel::Beta);
        // Whitespace and casing are tolerated: the value comes from a workflow
        // env line, where both are easy to introduce and neither is meaningful.
        assert_eq!(parse_release_channel(Some("  Staging ")), ReleaseChannel::Staging);
        assert_eq!(parse_release_channel(Some("BETA")), ReleaseChannel::Beta);
    }

    #[test]
    fn only_debug_and_staging_builds_honor_dev_switches() {
        assert!(honors_dev_switches(ReleaseChannel::Staging, false));
        assert!(!honors_dev_switches(ReleaseChannel::Beta, false));
        assert!(!honors_dev_switches(ReleaseChannel::Production, false));
        for channel in [ReleaseChannel::Production, ReleaseChannel::Beta, ReleaseChannel::Staging] {
            assert!(honors_dev_switches(channel, true), "{channel}");
        }
    }

    /// Every environment switch that weakens storage or opens a gate asks
    /// the rule above first. A new one that reads the environment directly
    /// would work on a production build again.
    #[test]
    fn every_dev_switch_asks_the_build_first() {
        for (file, src) in [
            ("auth/token_keychain.rs", include_str!("auth/token_keychain.rs")),
            ("auth/keychain.rs", include_str!("auth/keychain.rs")),
            ("chat/session.rs", include_str!("chat/session.rs")),
        ] {
            let start = src
                .find("fn keychain_disabled() -> bool {")
                .unwrap_or_else(|| panic!("{file}: keychain_disabled"));
            let body = &src[start..start + src[start..].find("\n}").expect("fn ends")];
            assert!(body.contains("this_build_honors_dev_switches()"), "{file}: {body}");
        }
        let chat = include_str!("chat/config.rs");
        let start = chat.find("pub fn chat_enabled() -> bool {").expect("chat_enabled");
        let body = &chat[start..start + chat[start..].find("\n}").expect("fn ends")];
        assert!(body.contains("this_build_honors_dev_switches()"), "chat_enabled: {body}");
    }

    #[test]
    fn parses_fail_safe_to_production() {
        // Unset, empty, or a typo all land on Production — the direction that
        // can never hand a real user a prerelease lane's behaviour.
        assert_eq!(parse_release_channel(None), ReleaseChannel::Production);
        assert_eq!(parse_release_channel(Some("")), ReleaseChannel::Production);
        assert_eq!(parse_release_channel(Some("   ")), ReleaseChannel::Production);
        assert_eq!(parse_release_channel(Some("stagging")), ReleaseChannel::Production);
        assert_eq!(parse_release_channel(Some("bета")), ReleaseChannel::Production);
        assert_eq!(parse_release_channel(Some("production")), ReleaseChannel::Production);
    }

    /// The two public lanes must not share a manifest: pointing beta at the
    /// production URL is how a channel switch silently becomes a no-op, and
    /// pointing production at beta would push prereleases to everyone.
    #[test]
    fn the_public_channels_have_distinct_manifests() {
        let production = ReleaseChannel::Production.manifest_url().expect("production publishes a manifest");
        let beta = ReleaseChannel::Beta.manifest_url().expect("beta publishes a manifest");

        assert_ne!(production, beta);
        assert!(production.starts_with("https://"), "manifests are fetched over TLS");
        assert!(beta.starts_with("https://"), "manifests are fetched over TLS");
    }

    /// `releases/latest` resolves only to a non-prerelease, so the beta manifest
    /// cannot use it — a beta build checking that URL would be offered the
    /// production release instead of the newest beta.
    #[test]
    fn the_beta_manifest_does_not_use_the_latest_alias() {
        let beta = ReleaseChannel::Beta.manifest_url().expect("beta publishes a manifest");

        assert!(
            !beta.contains("/releases/latest/"),
            "beta releases are prereleases, which /releases/latest never resolves to"
        );
    }

    /// Staging is installed by hand and never switched into, so it has no
    /// manifest. A `Some` here would resurrect the endpoint/pubkey mismatch
    /// that made staging update checks fail silently.
    #[test]
    fn staging_publishes_no_manifest() {
        assert_eq!(ReleaseChannel::Staging.manifest_url(), None);
    }

    /// Public lanes send people to production Drive; only staging uses the
    /// staging deployment. Pinned with `app/lib/__tests__/driveOrigin.test.ts`.
    #[test]
    fn drive_origin_per_channel() {
        assert_eq!(ReleaseChannel::Production.drive_origin(), "https://drive.hippius.com");
        assert_eq!(ReleaseChannel::Beta.drive_origin(), "https://drive.hippius.com");
        assert_eq!(ReleaseChannel::Staging.drive_origin(), "https://drive.hippicode.com");
    }

    /// `Display` must stay in lockstep with the serde wire name: log lines
    /// (the startup banner, `system-info.txt`) and the frontend both name
    /// channels, and two spellings of one lane would break support's grep.
    #[test]
    fn display_matches_the_wire_name() {
        for channel in [ReleaseChannel::Production, ReleaseChannel::Beta, ReleaseChannel::Staging] {
            let wire = serde_json::to_value(channel).expect("serialize");
            assert_eq!(wire, serde_json::json!(channel.to_string()));
        }
    }

    /// Wire-shape pin: the frontend switches on these strings, and there is no
    /// codegen to catch a rename.
    #[test]
    fn serializes_to_lowercase_names() {
        let json = |channel: ReleaseChannel| serde_json::to_value(channel).expect("serialize");

        assert_eq!(json(ReleaseChannel::Production), serde_json::json!("production"));
        assert_eq!(json(ReleaseChannel::Beta), serde_json::json!("beta"));
        assert_eq!(json(ReleaseChannel::Staging), serde_json::json!("staging"));
    }
}
