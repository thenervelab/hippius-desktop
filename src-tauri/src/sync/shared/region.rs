//! Region choice for HCFS calls the desktop sends itself.
//!
//! `get_server_url` returns the empty string in auto-detect mode: the
//! sentinel hcfs-client reads as "race the regional endpoints and use the
//! fastest". hcfs-client does that for every request it issues, but the
//! desktop also sends some calls through `reqwest` directly (search, browse,
//! favorites, share insights, ...), and `reqwest` rejects a schemeless URL.
//!
//! [`RegionCache`] gives those calls the same race, run once and shared.
//! The drift test below pins the local URL list to the upstream values.

use std::future::Future;
use std::time::{Duration, Instant};

/// Mirrors `hcfs_client::client::region::REGIONAL_BASE_URLS` (its module is
/// `pub(crate)` upstream, so it cannot be imported).
const REGIONAL_BASE_URLS: &[&str] = &["https://eu-central-1-arion.hippius.com", "https://us-east-1-arion.hippius.com"];

/// How long one race result is used before the regions are raced again.
///
/// These calls have no failover of their own, so this bounds how long they
/// keep using a region that went down, or one that a lost packet or an
/// earlier network made look fastest.
const REGION_TTL: Duration = Duration::from_mins(5);

/// All regional URLs, in the same order as hcfs-client's race list.
pub(crate) fn regional_base_urls() -> &'static [&'static str] {
    REGIONAL_BASE_URLS
}

/// Whether `url` is one of the regional endpoints, i.e. a race result rather
/// than a server somebody chose.
pub(crate) fn is_regional(url: &str) -> bool {
    REGIONAL_BASE_URLS.contains(&url.trim_end_matches('/'))
}

/// The region the desktop's own HCFS calls use, shared by the process.
#[derive(Default)]
pub struct RegionCache {
    /// Held across the race, so calls that arrive together run one race.
    choice: tokio::sync::Mutex<Option<(String, Instant)>>,
}

impl RegionCache {
    /// The base URL for a call: `configured` verbatim when set, otherwise
    /// the fastest region.
    pub(crate) async fn base_url(&self, http: &reqwest::Client, configured: &str) -> String {
        if !configured.is_empty() {
            return configured.to_string();
        }
        self.get_or_race(REGION_TTL, || async {
            // Falls back to the first region itself when no probe answers;
            // it errors only on an empty region list.
            hcfs_client::client::pick_fastest(http)
                .await
                .unwrap_or_else(|_| REGIONAL_BASE_URLS[0].to_string())
        })
        .await
    }

    async fn get_or_race<F, Fut>(&self, ttl: Duration, race: F) -> String
    where
        F: FnOnce() -> Fut,
        Fut: Future<Output = String>,
    {
        let mut choice = self.choice.lock().await;
        if let Some((url, raced_at)) = choice.as_ref()
            && raced_at.elapsed() < ttl
        {
            return url.clone();
        }
        let url = race().await;
        *choice = Some((url.clone(), Instant::now()));
        url
    }

    /// A cache that already holds `url`, so a test never probes the network.
    #[cfg(test)]
    pub(crate) fn holding(url: &str) -> Self {
        Self {
            choice: tokio::sync::Mutex::new(Some((url.to_string(), Instant::now()))),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const EU: &str = "https://eu-central-1-arion.hippius.com";
    const US: &str = "https://us-east-1-arion.hippius.com";

    /// Snapshot of `hcfs_client::client::region::REGIONAL_BASE_URLS` at rev
    /// da0b0758. Check it on every hcfs bump.
    #[test]
    fn regional_urls_match_hcfs_client_known_set() {
        assert_eq!(REGIONAL_BASE_URLS, &[EU, US], "regional URL drift between desktop and hcfs-client");
    }

    #[test]
    fn only_the_regional_endpoints_are_regional() {
        assert!(is_regional(EU));
        assert!(is_regional("https://us-east-1-arion.hippius.com/"));
        assert!(!is_regional(""));
        assert!(!is_regional("https://my-self-hosted.example"));
        assert!(!is_regional("https://eu-central-1-arion.hippius.com.example.org"));
    }

    #[tokio::test]
    async fn a_configured_server_is_used_verbatim() {
        let cache = RegionCache::holding(US);
        assert_eq!(
            cache.base_url(&reqwest::Client::new(), "https://example.test").await,
            "https://example.test"
        );
    }

    /// Auto-detect uses the race's winner, not the first region in the list.
    #[tokio::test]
    async fn auto_detect_uses_the_winning_region() {
        let cache = RegionCache::holding(US);
        assert_eq!(cache.base_url(&reqwest::Client::new(), "").await, US);
    }

    #[tokio::test]
    async fn calls_that_arrive_together_share_one_race() {
        let cache = RegionCache::default();
        let races = AtomicUsize::new(0);
        let call = || {
            cache.get_or_race(REGION_TTL, || async {
                races.fetch_add(1, Ordering::SeqCst);
                tokio::task::yield_now().await;
                US.to_string()
            })
        };
        let (a, b, c) = tokio::join!(call(), call(), call());
        assert_eq!([a, b, c], [US, US, US]);
        assert_eq!(races.load(Ordering::SeqCst), 1);
    }

    /// An expired choice is raced again, so a bad pick or a region that went
    /// down does not last for the life of the process.
    #[tokio::test]
    async fn an_expired_choice_is_raced_again() {
        let cache = RegionCache::holding(EU);
        assert_eq!(cache.get_or_race(Duration::ZERO, || async { US.to_string() }).await, US);
        assert_eq!(
            cache.get_or_race(REGION_TTL, || async { EU.to_string() }).await,
            US,
            "the new choice is kept"
        );
    }
}
