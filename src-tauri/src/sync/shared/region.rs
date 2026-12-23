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
use std::sync::Arc;
use std::time::{Duration, Instant};

/// Mirrors `hcfs_client::client::region::REGIONAL_BASE_URLS` (its module is
/// `pub(crate)` upstream, so it cannot be imported).
const REGIONAL_BASE_URLS: &[&str] = &["https://eu-central-1-arion.hippius.com", "https://us-east-1-arion.hippius.com"];

/// How long one race result is used before the regions are raced again, so a
/// pick made slow by a lost packet or an earlier network does not last.
const REGION_TTL: Duration = Duration::from_mins(5);

/// How often, while calls are being made, the chosen region is checked. These
/// calls have no failover of their own, so this is what lets a retry reach
/// the other region soon after the chosen one goes down.
const RECHECK_AFTER: Duration = Duration::from_secs(10);

/// Shorter than the API client's connect timeout, so a call that finds the
/// region unreachable fails after the check has already dropped the region.
const CHECK_TIMEOUT: Duration = Duration::from_secs(5);

/// All regional URLs, in the same order as hcfs-client's race list.
pub(crate) fn regional_base_urls() -> &'static [&'static str] {
    REGIONAL_BASE_URLS
}

/// Whether `url` is one of the regional endpoints, i.e. a race result rather
/// than a server somebody chose.
pub(crate) fn is_regional(url: &str) -> bool {
    REGIONAL_BASE_URLS.contains(&url.trim_end_matches('/'))
}

struct Choice {
    url: String,
    raced_at: Instant,
    /// When the last check of `url` started; `None` right after a race.
    checked_at: Option<Instant>,
}

/// The region the desktop's own HCFS calls use, shared by the process.
pub struct RegionCache {
    /// Held across the race, so calls that arrive together run one race.
    choice: Arc<tokio::sync::Mutex<Option<Choice>>>,
    /// HTTP/1.1 like hcfs-client's own: over HTTP/2, which only the EU edge
    /// offers, a race's repeated attempts would share one connection and
    /// stall together.
    http: reqwest::Client,
}

impl Default for RegionCache {
    fn default() -> Self {
        Self {
            choice: Arc::default(),
            http: reqwest::Client::builder()
                .user_agent(concat!("Hippius-Desktop/", env!("CARGO_PKG_VERSION")))
                .http1_only()
                .build()
                .expect("Failed to build region HTTP client"),
        }
    }
}

impl RegionCache {
    /// The base URL for a call: `configured` verbatim when set, otherwise
    /// the fastest region.
    pub(crate) async fn base_url(&self, configured: &str) -> String {
        if !configured.is_empty() {
            return configured.to_string();
        }
        self.get_or_race(REGION_TTL, || async {
            // Falls back to the first region itself when no probe answers;
            // it errors only on an empty region list.
            hcfs_client::client::pick_fastest(&self.http)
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
        let mut slot = self.choice.lock().await;
        let current = slot.take().filter(|choice| choice.raced_at.elapsed() < ttl);
        let mut choice = match current {
            Some(choice) => choice,
            None => Choice {
                url: race().await,
                raced_at: Instant::now(),
                checked_at: None,
            },
        };
        // Also right after a race: `pick_fastest` returns the first region
        // when nothing answered, and such a guess must not be kept.
        if choice.checked_at.is_none_or(|at| at.elapsed() >= RECHECK_AFTER) {
            choice.checked_at = Some(Instant::now());
            self.spawn_check(&choice);
        }
        let url = choice.url.clone();
        *slot = Some(choice);
        url
    }

    /// Ask the chosen region for `/health` in the background and forget the
    /// choice when it does not answer, so the next call races again.
    fn spawn_check(&self, choice: &Choice) {
        let (slot, http) = (Arc::clone(&self.choice), self.http.clone());
        let (url, raced_at) = (choice.url.clone(), choice.raced_at);
        tokio::spawn(async move {
            let answer = http.get(format!("{url}/health")).timeout(CHECK_TIMEOUT).send().await;
            if answer.is_ok_and(|response| response.status().is_success()) {
                return;
            }
            let mut slot = slot.lock().await;
            // A newer race may have replaced the choice while this ran.
            if slot.as_ref().is_some_and(|current| current.raced_at == raced_at) {
                *slot = None;
                tracing::warn!(region = %url, "Drive region stopped answering; racing the regions on the next call");
            }
        });
    }

    /// A cache that already holds `url`, so a test never probes the network.
    #[cfg(test)]
    pub(crate) fn holding(url: &str) -> Self {
        let now = Instant::now();
        Self {
            choice: Arc::new(tokio::sync::Mutex::new(Some(Choice {
                url: url.to_string(),
                raced_at: now,
                checked_at: Some(now),
            }))),
            ..Self::default()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const EU: &str = "https://eu-central-1-arion.hippius.com";
    const US: &str = "https://us-east-1-arion.hippius.com";

    /// A region on loopback that answers every request with `status`.
    async fn region_answering(status: u16) -> String {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        tokio::spawn(async move {
            while let Ok((mut sock, _)) = listener.accept().await {
                let _ = sock.read(&mut [0u8; 1024]).await;
                let answer = format!("HTTP/1.1 {status} X\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                let _ = sock.write_all(answer.as_bytes()).await;
            }
        });
        url
    }

    /// Whether `cache` forgets its choice within a few seconds.
    async fn forgets_its_choice(cache: &RegionCache) -> bool {
        for _ in 0..100 {
            if cache.choice.lock().await.is_none() {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(30)).await;
        }
        false
    }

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
        assert_eq!(cache.base_url("https://example.test").await, "https://example.test");
    }

    /// Auto-detect uses the race's winner, not the first region in the list.
    #[tokio::test]
    async fn auto_detect_uses_the_winning_region() {
        let cache = RegionCache::holding(US);
        assert_eq!(cache.base_url("").await, US);
    }

    #[tokio::test]
    async fn calls_that_arrive_together_share_one_race() {
        let cache = RegionCache::default();
        let region = region_answering(200).await;
        let races = AtomicUsize::new(0);
        let call = || {
            cache.get_or_race(REGION_TTL, || async {
                races.fetch_add(1, Ordering::SeqCst);
                tokio::task::yield_now().await;
                region.clone()
            })
        };
        let (a, b, c) = tokio::join!(call(), call(), call());
        assert_eq!([&a, &b, &c], [&region; 3]);
        assert_eq!(races.load(Ordering::SeqCst), 1);
    }

    /// An expired choice is raced again, so a slow pick does not last for the
    /// life of the process.
    #[tokio::test]
    async fn an_expired_choice_is_raced_again() {
        let cache = RegionCache::holding(EU);
        let region = region_answering(200).await;
        assert_eq!(cache.get_or_race(Duration::ZERO, || async { region.clone() }).await, region);
        assert_eq!(
            cache.get_or_race(REGION_TTL, || async { EU.to_string() }).await,
            region,
            "the new choice is kept"
        );
    }

    /// When no region answers, the race returns the first one as a guess.
    /// Keeping it would hold every call there after the network came back.
    #[tokio::test]
    async fn a_guess_made_while_nothing_answers_is_not_kept() {
        let cache = RegionCache::default();
        let unreachable = "http://127.0.0.1:1";
        assert_eq!(cache.get_or_race(REGION_TTL, || async { unreachable.to_string() }).await, unreachable);
        assert!(forgets_its_choice(&cache).await);
    }

    /// A chosen region that goes down is dropped after the next call, so a
    /// retry can reach the other one; a healthy region stays.
    #[tokio::test]
    async fn a_region_that_goes_down_is_dropped_and_a_healthy_one_is_kept() {
        for (status, dropped) in [(503, true), (200, false)] {
            let region = region_answering(status).await;
            let cache = RegionCache::holding(&region);
            cache.choice.lock().await.as_mut().unwrap().checked_at = None;

            assert_eq!(cache.base_url("").await, region);
            assert_eq!(forgets_its_choice(&cache).await, dropped, "/health answers {status}");
        }
    }
}
