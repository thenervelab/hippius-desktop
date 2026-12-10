//! Short-lived cache of a drive's remote listing, for one-off downloads.
//!
//! hcfs verifies every download against the file's server row
//! (`ExpectedContent`: salted hash, size, revision). Its plain
//! `download_remote_file` finds that row by paging the drive's WHOLE listing,
//! once per download. A screen of thumbnails, a preview, then another preview
//! is one full listing each, so a large drive pays for its listing dozens of
//! times a minute. This cache keeps the rows from one listing per drive for a
//! short while and hands `download_remote_file_expecting` the row instead.
//!
//! Staleness is safe, not just tolerable: when the server serves a newer
//! revision than a cached row describes, hcfs looks the row up again and
//! retries once (`download_remote_file_expecting`). A file uploaded after
//! the cached listing is a miss here, which refetches once. The TTL and the
//! invalidation on each completed sync of the drive only bound how often
//! that slower path is taken.
//!
//! A file still missing from the refetched listing (one not uploaded yet,
//! whose thumbnail the screen keeps asking for) is remembered as a miss for
//! [`MISS_TTL`], so those repeats do not page the whole listing each time.
//! Up to [`MAX_MISSES`] per drive; past that a miss costs a fetch, as
//! before. A completed sync forgets them with the listing.
//!
//! Concurrent lookups for one drive share a single fetch: the per-drive slot
//! is an async mutex held across the fetch, so the second caller waits and
//! then reads what the first fetched rather than paging the listing again.
//! A failed fetch is shared the same way: for [`FAILURE_TTL`] the drive's
//! lookups get that failure instead of fetching again, so during an outage
//! a queue of waiters does not run into the full timeout one after another.

use std::collections::HashMap;
use std::future::Future;
use std::sync::Arc;
use std::time::{Duration, Instant};

use hcfs_client::drive::remote::ExpectedContent;
use hcfs_shared::network::RemoteFileEntry;

/// How long a fetched listing serves lookups. Long enough to cover a screen
/// of thumbnails and the preview opened from it; short enough that a change
/// made elsewhere is picked up without a sync.
const LISTING_TTL: Duration = Duration::from_secs(45);

/// Drives whose listing is kept at once. The cache serves what the user is
/// looking at, which is one drive or two; the bound keeps a session that
/// browses many drives from holding every listing it ever fetched.
const MAX_DRIVES: usize = 4;

/// How long a file absent from a freshly fetched listing is answered as
/// absent without fetching again. Short: the file may be uploading, and its
/// download should work soon after it lands.
const MISS_TTL: Duration = Duration::from_secs(5);

/// How long a failed fetch answers the drive's lookups with its failure.
/// Covers the lookups queued behind it (a screen of thumbnails), and is
/// short enough that the next action after the outage fetches again.
const FAILURE_TTL: Duration = Duration::from_secs(3);

/// Misses remembered per drive. A screen of thumbnails is tens of files;
/// the bound only stops a long browse from growing the map.
const MAX_MISSES: usize = 512;

/// One drive's listing as the server names it. The label alone is not
/// enough: a shared drive's rows live under its owner's namespace, and a
/// label can be reused by another account after a switch.
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
struct ListingKey {
    /// The drive's local label, the unit sync completion invalidates.
    label: String,
    /// The namespace owner the listing was fetched under.
    ss58: String,
    /// The drive's server folder hash.
    folder_hash: String,
}

/// The rows of one fetched listing, by path hash (the file id's bytes).
struct Listing {
    /// When the listing was fetched; it serves lookups for [`LISTING_TTL`].
    fetched_at: Instant,
    /// Each file's verification row.
    rows: HashMap<[u8; 32], ExpectedContent>,
}

/// What a drive's slot holds.
#[derive(Default)]
struct SlotData {
    /// The latest listing; `None` until fetched.
    listing: Option<Listing>,
    /// Files a fetched listing lacked, and when that fetch was. Kept across
    /// refetches (another miss refetches too), dropped with the slot.
    misses: HashMap<[u8; 32], Instant>,
    /// The latest fetch failed: when, and why. Cleared by a successful one.
    failed: Option<(Instant, String)>,
}

/// A drive's listing could not be fetched (now, or within [`FAILURE_TTL`]
/// by the fetch the caller queued behind). Carries the fetch's message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListingFetchError(String);

impl std::fmt::Display for ListingFetchError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for ListingFetchError {}

/// A drive's slot. Async so a fetch in progress holds it and concurrent
/// lookups wait for that fetch instead of starting theirs.
type Slot = Arc<tokio::sync::Mutex<SlotData>>;

/// Per-drive cache of remote listing rows; see the module docs.
pub struct RemoteListingCache {
    /// Each drive's slot and when it was last used, for eviction.
    slots: std::sync::Mutex<HashMap<ListingKey, (Instant, Slot)>>,
    /// How long a fetched listing is served.
    ttl: Duration,
    /// How many drives keep a slot.
    max_drives: usize,
    /// How long a miss is answered without fetching.
    miss_ttl: Duration,
    /// How long a failed fetch is answered without fetching.
    failure_ttl: Duration,
    /// How many misses a drive remembers.
    max_misses: usize,
}

impl std::fmt::Debug for RemoteListingCache {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("RemoteListingCache")
            .field("ttl", &self.ttl)
            .field("max_drives", &self.max_drives)
            .finish_non_exhaustive()
    }
}

impl Default for RemoteListingCache {
    fn default() -> Self {
        Self::with_limits(LISTING_TTL, MAX_DRIVES)
    }
}

impl RemoteListingCache {
    fn with_limits(ttl: Duration, max_drives: usize) -> Self {
        Self {
            slots: std::sync::Mutex::new(HashMap::new()),
            ttl,
            max_drives,
            miss_ttl: MISS_TTL,
            failure_ttl: FAILURE_TTL,
            max_misses: MAX_MISSES,
        }
    }

    /// Test-only: another failure TTL.
    #[cfg(test)]
    fn with_failure_ttl(mut self, failure_ttl: Duration) -> Self {
        self.failure_ttl = failure_ttl;
        self
    }

    /// Test-only: other miss limits.
    #[cfg(test)]
    fn with_miss_limits(mut self, miss_ttl: Duration, max_misses: usize) -> Self {
        self.miss_ttl = miss_ttl;
        self.max_misses = max_misses;
        self
    }

    /// Returns the verification row for `path_hash` in the drive's listing,
    /// fetching the listing with `fetch` only when no fresh one is held, or
    /// when a held one lacks the file (it may be newer than the listing)
    /// and no fetch in the last [`MISS_TTL`] lacked it too. `None` when the
    /// file is not on the server, as far as that tells.
    ///
    /// # Errors
    ///
    /// [`ListingFetchError`] with `fetch`'s message when it fails, or when
    /// the drive's latest fetch failed within [`FAILURE_TTL`] (no fetch is
    /// made then). No listing or miss is cached from a failure.
    pub async fn expected<F, Fut, E>(
        &self,
        label: &str,
        ss58: &str,
        folder_hash: &str,
        path_hash: [u8; 32],
        fetch: F,
    ) -> Result<Option<ExpectedContent>, ListingFetchError>
    where
        F: Fn() -> Fut,
        Fut: Future<Output = Result<Vec<RemoteFileEntry>, E>>,
        E: std::fmt::Display,
    {
        let key = ListingKey {
            label: label.to_string(),
            ss58: ss58.to_string(),
            folder_hash: folder_hash.to_string(),
        };
        let slot = self.slot(key);
        let mut held = slot.lock().await;

        if let Some(listing) = held.listing.as_ref().filter(|listing| listing.fetched_at.elapsed() < self.ttl)
            && let Some(row) = listing.rows.get(&path_hash)
        {
            return Ok(Some(*row));
        }
        if held.misses.get(&path_hash).is_some_and(|at| at.elapsed() < self.miss_ttl) {
            return Ok(None);
        }
        if let Some((_, message)) = held.failed.as_ref().filter(|(at, _)| at.elapsed() < self.failure_ttl) {
            return Err(ListingFetchError(message.clone()));
        }

        let entries = match fetch().await {
            Ok(entries) => entries,
            Err(e) => {
                let message = e.to_string();
                held.failed = Some((Instant::now(), message.clone()));
                return Err(ListingFetchError(message));
            }
        };
        held.failed = None;
        let listing = listing_from(entries);
        let row = listing.rows.get(&path_hash).copied();
        if row.is_none() {
            self.remember_miss(&mut held.misses, path_hash, listing.fetched_at);
        }
        held.listing = Some(listing);
        Ok(row)
    }

    /// Remember that the listing fetched at `at` lacked `path_hash`, unless
    /// the bound is reached even after dropping expired misses.
    fn remember_miss(&self, misses: &mut HashMap<[u8; 32], Instant>, path_hash: [u8; 32], at: Instant) {
        if misses.len() >= self.max_misses {
            misses.retain(|_, missed_at| missed_at.elapsed() < self.miss_ttl);
        }
        if misses.len() < self.max_misses {
            misses.insert(path_hash, at);
        }
    }

    /// Drops every listing held for `label`. Called when a sync of the drive
    /// completes, since that cycle may have changed its rows, and when the
    /// drive stops (pause, remove).
    pub fn invalidate(&self, label: &str) {
        self.lock_slots().retain(|key, _| key.label != label);
    }

    /// Drops every listing. Called on logout and account reset: the rows
    /// belong to the signed-out account, and labels may be reused by the
    /// next one.
    pub fn clear_all(&self) {
        self.lock_slots().clear();
    }

    /// The drive's slot, created if absent. First drops every other slot
    /// unused for the TTL (its listing would be refetched anyway, so keeping
    /// it only holds a past drive's rows in memory), then evicts the least
    /// recently used drive when the bound is still reached.
    ///
    /// A dropped slot's fetch still in flight completes for the callers
    /// already waiting on it; a later caller starts a new slot. Slots are
    /// stamped on each use, so that takes a fetch slower than the TTL.
    fn slot(&self, key: ListingKey) -> Slot {
        let mut slots = self.lock_slots();
        slots.retain(|held, (used, _)| *held == key || used.elapsed() < self.ttl);
        if !slots.contains_key(&key) && slots.len() >= self.max_drives {
            let oldest = slots.iter().min_by_key(|(_, (used, _))| *used).map(|(key, _)| key.clone());
            if let Some(oldest) = oldest {
                slots.remove(&oldest);
            }
        }
        let entry = slots.entry(key).or_insert_with(|| (Instant::now(), Slot::default()));
        entry.0 = Instant::now();
        Arc::clone(&entry.1)
    }

    fn lock_slots(&self) -> std::sync::MutexGuard<'_, HashMap<ListingKey, (Instant, Slot)>> {
        // A poisoned map only loses cached rows, which the next lookup refetches.
        self.slots.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }
}

/// The verification rows of a fetched listing, the same fields hcfs's own
/// lookup reads.
fn listing_from(entries: Vec<RemoteFileEntry>) -> Listing {
    let rows = entries
        .into_iter()
        .map(|entry| {
            let expected = ExpectedContent {
                salted_hash: entry.salted_hash,
                size_bytes: entry.size_bytes,
                revision_id: entry.revision_id,
            };
            (*entry.path_hash.as_bytes(), expected)
        })
        .collect();
    Listing {
        fetched_at: Instant::now(),
        rows,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    /// A server row built from its wire form, so the fixture follows the
    /// upstream struct's optional fields instead of listing each one.
    fn entry(byte: u8) -> RemoteFileEntry {
        serde_json::from_value(serde_json::json!({
            "path_hash": vec![byte; 32],
            "salted_hash": vec![byte.wrapping_add(1); 32],
            "size_bytes": u64::from(byte),
            "revision_seq": 1,
            "revision_id": vec![byte.wrapping_add(2); 32],
            "created_at": 0,
            "updated_at": 0,
        }))
        .unwrap()
    }

    /// A fake server listing that counts how often it is paged.
    struct FakeServer {
        listings: AtomicUsize,
        rows: std::sync::Mutex<Vec<u8>>,
    }

    impl FakeServer {
        fn with(rows: &[u8]) -> Self {
            Self {
                listings: AtomicUsize::new(0),
                rows: std::sync::Mutex::new(rows.to_vec()),
            }
        }

        async fn list(&self) -> Result<Vec<RemoteFileEntry>, String> {
            self.listings.fetch_add(1, Ordering::SeqCst);
            // Yield so concurrent lookups overlap with the fetch in progress.
            tokio::task::yield_now().await;
            Ok(self.rows.lock().unwrap().iter().copied().map(entry).collect())
        }

        fn listings(&self) -> usize {
            self.listings.load(Ordering::SeqCst)
        }
    }

    async fn lookup(cache: &RemoteListingCache, server: &FakeServer, label: &str, byte: u8) -> Option<ExpectedContent> {
        cache.expected(label, "owner", "folder", [byte; 32], || server.list()).await.unwrap()
    }

    #[tokio::test]
    async fn the_row_comes_from_the_listing() {
        let cache = RemoteListingCache::default();
        let server = FakeServer::with(&[7]);

        let row = lookup(&cache, &server, "photos", 7).await.expect("listed");

        assert_eq!(row.salted_hash.as_bytes(), &[8; 32]);
        assert_eq!(row.size_bytes, 7);
        assert_eq!(row.revision_id.as_bytes(), &[9; 32]);
    }

    /// The regression this exists for: a screen of thumbnails is one listing,
    /// not one per thumbnail, even when they all start at once.
    #[tokio::test]
    async fn concurrent_downloads_from_one_drive_share_one_listing() {
        let cache = RemoteListingCache::default();
        let server = FakeServer::with(&(0..20).collect::<Vec<_>>());

        let lookups = (0..20).map(|byte| lookup(&cache, &server, "photos", byte));
        let rows = futures_util::future::join_all(lookups).await;

        assert!(rows.iter().all(Option::is_some));
        assert_eq!(server.listings(), 1);
    }

    #[tokio::test]
    async fn a_completed_sync_invalidates_that_drive_only() {
        let cache = RemoteListingCache::default();
        let server = FakeServer::with(&[1]);
        lookup(&cache, &server, "photos", 1).await;
        lookup(&cache, &server, "docs", 1).await;

        cache.invalidate("photos");
        lookup(&cache, &server, "photos", 1).await;
        lookup(&cache, &server, "docs", 1).await;

        assert_eq!(server.listings(), 3, "photos refetched, docs still cached");
    }

    #[tokio::test]
    async fn an_expired_listing_is_fetched_again() {
        let cache = RemoteListingCache::with_limits(Duration::ZERO, MAX_DRIVES);
        let server = FakeServer::with(&[1]);

        lookup(&cache, &server, "photos", 1).await;
        lookup(&cache, &server, "photos", 1).await;

        assert_eq!(server.listings(), 2);
    }

    /// A file uploaded after the cached listing is not in it: refetch once
    /// rather than failing the download.
    #[tokio::test]
    async fn a_file_newer_than_the_listing_refetches_once() {
        let cache = RemoteListingCache::default();
        let server = FakeServer::with(&[1]);
        lookup(&cache, &server, "photos", 1).await;

        server.rows.lock().unwrap().push(2);
        assert!(lookup(&cache, &server, "photos", 2).await.is_some());
        assert_eq!(server.listings(), 2);

        assert!(lookup(&cache, &server, "photos", 3).await.is_none(), "not on the server at all");
        assert_eq!(server.listings(), 3, "one fetch per miss, no loop");
    }

    /// A row for a file not uploaded yet (a thumbnail of a new photo) is
    /// asked for again and again while the screen redraws. A miss is
    /// trusted for a few seconds, so those lookups do not page the whole
    /// listing each time; after that the file may have arrived, and the
    /// listing is fetched again.
    #[tokio::test]
    async fn a_miss_is_trusted_for_a_few_seconds() {
        let cache = RemoteListingCache::default();
        let server = FakeServer::with(&[1]);

        assert!(lookup(&cache, &server, "photos", 9).await.is_none());
        assert!(lookup(&cache, &server, "photos", 9).await.is_none());
        assert!(lookup(&cache, &server, "photos", 9).await.is_none());
        assert_eq!(server.listings(), 1, "one listing for the repeated miss");

        assert!(lookup(&cache, &server, "photos", 1).await.is_some(), "hits still served");
        assert_eq!(server.listings(), 1);

        cache.invalidate("photos");
        server.rows.lock().unwrap().push(9);
        assert!(lookup(&cache, &server, "photos", 9).await.is_some(), "a completed sync forgets the miss");
        assert_eq!(server.listings(), 2);
    }

    #[tokio::test]
    async fn an_expired_miss_is_looked_up_again() {
        let cache = RemoteListingCache::with_limits(LISTING_TTL, MAX_DRIVES).with_miss_limits(Duration::ZERO, MAX_MISSES);
        let server = FakeServer::with(&[1]);

        lookup(&cache, &server, "photos", 9).await;
        server.rows.lock().unwrap().push(9);
        assert!(lookup(&cache, &server, "photos", 9).await.is_some(), "uploaded since");
        assert_eq!(server.listings(), 2);
    }

    /// The misses a listing remembers are bounded: past the bound a miss is
    /// simply not remembered, and costs a fetch as before.
    #[tokio::test]
    async fn remembered_misses_are_bounded() {
        let cache = RemoteListingCache::with_limits(LISTING_TTL, MAX_DRIVES).with_miss_limits(MISS_TTL, 2);
        let server = FakeServer::with(&[1]);

        for byte in [7, 8, 9] {
            lookup(&cache, &server, "photos", byte).await;
        }
        assert_eq!(server.listings(), 3);
        lookup(&cache, &server, "photos", 7).await;
        lookup(&cache, &server, "photos", 8).await;
        assert_eq!(server.listings(), 3, "the first two are remembered");
        lookup(&cache, &server, "photos", 9).await;
        assert_eq!(server.listings(), 4, "the third was not");
    }

    /// During an outage every fetch runs into its full timeout. Lookups
    /// queued behind a failing fetch must not each pay that again in turn:
    /// they get the failure the drive's fetch just had.
    #[tokio::test]
    async fn lookups_waiting_on_a_failed_fetch_share_its_failure() {
        let cache = RemoteListingCache::default();
        let fetches = AtomicUsize::new(0);
        let failing = || async {
            fetches.fetch_add(1, Ordering::SeqCst);
            tokio::task::yield_now().await;
            Err::<Vec<RemoteFileEntry>, String>("offline".to_string())
        };

        let lookups = (0..5).map(|byte| cache.expected("photos", "owner", "folder", [byte; 32], failing));
        let results = futures_util::future::join_all(lookups).await;

        assert!(results.iter().all(Result::is_err));
        assert_eq!(fetches.load(Ordering::SeqCst), 1, "one fetch for the whole queue");
        assert!(
            results.iter().all(|r| r.as_ref().is_err_and(|e| e.to_string().contains("offline"))),
            "each waiter is told why"
        );
    }

    /// The failure is remembered only briefly: once it is older than the
    /// TTL, the next lookup fetches again and a recovered server answers.
    #[tokio::test]
    async fn a_remembered_failure_expires() {
        let cache = RemoteListingCache::default().with_failure_ttl(Duration::ZERO);
        let failed = cache
            .expected("photos", "owner", "folder", [1; 32], || async {
                Err::<Vec<RemoteFileEntry>, _>("offline".to_string())
            })
            .await;
        assert!(failed.is_err());

        let server = FakeServer::with(&[1]);
        assert!(lookup(&cache, &server, "photos", 1).await.is_some());
        assert_eq!(server.listings(), 1);
    }

    #[tokio::test]
    async fn a_failed_fetch_caches_nothing() {
        let cache = RemoteListingCache::default().with_failure_ttl(Duration::ZERO);
        let failed = cache
            .expected("photos", "owner", "folder", [1; 32], || async {
                Err::<Vec<RemoteFileEntry>, _>("offline".to_string())
            })
            .await;
        assert!(failed.is_err());

        let server = FakeServer::with(&[1]);
        assert!(lookup(&cache, &server, "photos", 1).await.is_some());
        assert_eq!(server.listings(), 1);
    }

    #[tokio::test]
    async fn the_least_recently_used_drive_is_evicted_at_the_bound() {
        let cache = RemoteListingCache::with_limits(LISTING_TTL, 2);
        let server = FakeServer::with(&[1]);
        lookup(&cache, &server, "a", 1).await;
        lookup(&cache, &server, "b", 1).await;
        lookup(&cache, &server, "a", 1).await;
        lookup(&cache, &server, "c", 1).await;

        lookup(&cache, &server, "a", 1).await;
        assert_eq!(server.listings(), 3, "a was used last, so b went");
        lookup(&cache, &server, "b", 1).await;
        assert_eq!(server.listings(), 4);
    }

    /// A drive the user stopped browsing must not keep its rows until three
    /// other drives push it out: a slot unused for the TTL serves nothing,
    /// so the next lookup of any drive drops it.
    #[tokio::test]
    async fn a_slot_unused_for_the_ttl_is_dropped_by_the_next_lookup() {
        let cache = RemoteListingCache::with_limits(Duration::ZERO, MAX_DRIVES);
        let server = FakeServer::with(&[1]);
        lookup(&cache, &server, "a", 1).await;
        lookup(&cache, &server, "b", 1).await;

        lookup(&cache, &server, "c", 1).await;

        let held: Vec<String> = cache.lock_slots().keys().map(|key| key.label.clone()).collect();
        assert_eq!(held, vec!["c".to_string()]);
    }

    /// Within the TTL a slot stays, so a drive's listing is still shared.
    #[tokio::test]
    async fn a_slot_used_within_the_ttl_stays() {
        let cache = RemoteListingCache::default();
        let server = FakeServer::with(&[1]);
        lookup(&cache, &server, "a", 1).await;
        lookup(&cache, &server, "b", 1).await;

        assert_eq!(cache.lock_slots().len(), 2);
    }

    #[tokio::test]
    async fn an_account_reset_drops_every_listing() {
        let cache = RemoteListingCache::default();
        let server = FakeServer::with(&[1]);
        lookup(&cache, &server, "photos", 1).await;

        cache.clear_all();
        lookup(&cache, &server, "photos", 1).await;

        assert_eq!(server.listings(), 2);
    }
}
