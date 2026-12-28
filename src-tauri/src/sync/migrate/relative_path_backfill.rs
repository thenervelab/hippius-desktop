//! One-shot `relative_path` backfill for drives that were created before the
//! `relative_path` column existed on hcfs-server.
//!
//! PR 7 Task 7.3 of the hcfs nested-folder-browsing plan.
//!
//! # Why this exists
//!
//! Older clients uploaded file rows with `relative_path = NULL`. The
//! server-side browse endpoint (PR 4) now needs plaintext `relative_path` to
//! render nested folder listings, so every legacy row needs a one-shot
//! backfill. Rather than a mass server-side migration (which would require
//! decrypting per-user ciphertext server-side — impossible by design), the
//! desktop walks its own persisted `SyncState.path_index` (which is the
//! authoritative `path_hash → relative_path` map, kept locally and never
//! synced to server) and posts it to the `register_relative_paths` endpoint.
//! The server upserts the rows; entries for paths the server doesn't know
//! about are silently dropped.
//!
//! # State machine
//!
//! The backfill state lives in `sync_paths.relative_paths_backfilled_at`:
//!
//! - `NULL` → pending. Will retry on next launch.
//! - `Some(unix_epoch_seconds)` → done. Never retries again.
//!
//! A single successful pass sets the timestamp. Any transient failure
//! (network, server error, drive not yet unlocked) leaves the row NULL so
//! the next launch picks it up.
//!
//! # Why it runs on a detached task
//!
//! Drive init must not block on a potentially slow HTTP round-trip. We spawn
//! a background task from [`crate::sync::lifecycle::initialize_sync_inner`]
//! after the drive has transitioned to Active; any failure is logged and
//! forgotten — the next launch gets another chance.

use crate::app_state::AppState;
use crate::auth::account_key::account_key;
use crate::auth::tokens::get_api_token;
use crate::error::{AppError, Result};
use crate::sync::config::build_hcfs_config;
use crate::sync::mnemonic::folder_hash;
use crate::sync::remote::get_server_url;
use hcfs_client::client::HcfsClient;
use hcfs_client::engine::lock_drive;
use hcfs_shared::network::{MAX_REGISTER_RELATIVE_PATHS_BATCH, RegisterRelativePathEntry};
use sqlx::sqlite::SqlitePool;
use std::path::PathBuf;
use tracing::{debug, info, warn};

/// Outcome of a single backfill attempt for one drive.
///
/// Using a rich enum rather than `Result<(), AppError>` keeps the startup
/// dispatcher in `lifecycle.rs` honest: network-flavoured failures are
/// retryable and map to `RetryLater`, while truly unexpected conditions
/// (DB corruption, locked-out mutex) surface via the outer `Result::Err`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BackfillOutcome {
    /// The flag was already set — this drive is done and will never retry.
    AlreadyDone,
    /// The drive wasn't unlocked or registered yet. Harmless — next launch
    /// or next `initialize_sync_inner` will trigger another attempt.
    NotReady,
    /// The label names a MEMBER drive (shared-drives phase 2). Its server
    /// rows live under the OWNER's namespace and must not be rewritten from
    /// a member device, and there is no legacy state to repair — member
    /// drives postdate the `relative_path` column. The flag is stamped so
    /// the FE's "Indexing folders…" banner (keyed on a NULL flag) never
    /// shows for a state that will never change.
    SkippedMemberDrive,
    /// A transient failure (network error, server error, missing client
    /// config). Flag stays NULL so the next launch retries.
    RetryLater,
    /// Backfill posted every entry and the flag has been set. Never runs
    /// again for this drive.
    Completed { total_entries: u64, updated: u64, skipped: u64 },
}

/// Run a one-shot backfill for the drive with the given label.
///
/// See [module docs][self] for the full state machine.
///
/// Network and server errors become `Ok(RetryLater)` — only programmer
/// errors (DB corruption, poisoned mutexes, account key lookup failures)
/// surface as `Err(AppError)`. The caller-side spawn in
/// [`crate::sync::lifecycle::initialize_sync_inner`] relies on this so one
/// drive's flakiness doesn't take down the whole startup sweep.
pub async fn run_backfill_for_drive(state: &AppState, account_id: &str, label: &str) -> Result<BackfillOutcome> {
    let pool = state.pool()?.clone();
    let owner = account_key(account_id);

    // 1. Skip if the flag is already set. Cheap read so the detached task
    //    collapses into a no-op when an older invocation already won.
    if is_backfilled(&pool, &owner, label).await? {
        return Ok(BackfillOutcome::AlreadyDone);
    }

    // 1.5. Member drives have nothing to backfill: this job repairs LEGACY
    //      rows, and a member drive postdates the feature; its server rows
    //      belong to the OWNER's namespace besides. Stamp the flag (this is
    //      final, not transient) so pre-backfill consumers — the FE's
    //      "Indexing folders…" banner — don't wait forever on a state that
    //      never changes.
    // A vanished row (`None`) means a remove_drive / logout race between the
    // flag check and here — the same transient state the later drive lookup
    // reported as NotReady before this gate existed.
    let Some(identity) = crate::sync::identity::lookup_drive_identity(&pool, account_id, label).await? else {
        return Ok(BackfillOutcome::NotReady);
    };
    if identity.is_member {
        info!(label = %label, "backfill: member drive; nothing to backfill — marking done");
        mark_backfilled(&pool, &owner, label).await?;
        return Ok(BackfillOutcome::SkippedMemberDrive);
    }

    // 2. Snapshot the drive's `path_index` off the in-memory registry. The
    //    per-drive lock is held only long enough to call `load_sync_state`,
    //    which spawns its own blocking task for the disk read — we don't
    //    block the sync engine on this.
    let Some(path_index) = snapshot_path_index(state, label).await else {
        debug!(label = %label, "backfill: drive not ready (no unlocked entry in registry)");
        return Ok(BackfillOutcome::NotReady);
    };

    if path_index.is_empty() {
        // An empty index is a legitimate "nothing to backfill" case — mark
        // the flag so we don't retry a no-op forever.
        info!(label = %label, "backfill: path_index empty; marking drive as backfilled");
        mark_backfilled(&pool, &owner, label).await?;
        return Ok(BackfillOutcome::Completed {
            total_entries: 0,
            updated: 0,
            skipped: 0,
        });
    }

    // 3. Build the one-shot HTTP client. If we can't (missing token, bad
    //    config, etc.) treat it as retryable — nothing about the drive
    //    itself is corrupt, the user just needs to log in again or wait.
    let client = match build_one_shot_client(&pool, account_id, label).await {
        Ok(c) => c,
        Err(e) => {
            warn!(label = %label, error = %e, "backfill: could not build HCFS client; will retry next launch");
            return Ok(BackfillOutcome::RetryLater);
        }
    };

    let folder_hash = folder_hash(label);

    // 4. Convert + chunk + POST.
    let entries = path_index_to_entries(&path_index, label);
    let total_entries = entries.len() as u64;
    let Ok((updated, skipped, errors)) = submit_batches(&client, account_id, &folder_hash, entries, label).await else {
        return Ok(BackfillOutcome::RetryLater);
    };

    // 5. If the server rejected any entries, keep the flag NULL so the next
    //    launch retries. This is what originally bit us in production: the
    //    original code marked the drive done as long as the HTTP call
    //    succeeded, even when every non-NFC entry landed in the server's
    //    per-entry `errors` bucket. When the NFC normalisation fix shipped
    //    on the client, the retry never happened because the flag was
    //    already sticky — 402 of 402 non-ASCII filenames stayed NULL
    //    server-side. Retrying here is safe: `register_relative_paths` is
    //    idempotent (see hcfs-server `register_relative_path`), so
    //    re-posting already-registered paths is a no-op and newly-normalised
    //    entries succeed on the retry.
    if errors > 0 {
        warn!(
            label = %label,
            total = total_entries,
            updated,
            skipped,
            errors,
            "backfill: server rejected some entries; not marking drive done, will retry next launch"
        );
        return Ok(BackfillOutcome::RetryLater);
    }

    // 6. All entries accepted — set the flag so we never retry.
    mark_backfilled(&pool, &owner, label).await?;

    info!(
        label = %label,
        total = total_entries,
        updated,
        skipped,
        "backfill: completed relative_paths registration"
    );

    Ok(BackfillOutcome::Completed {
        total_entries,
        updated,
        skipped,
    })
}

/// Cheap read of the backfill timestamp column. `true` iff the row exists
/// AND the column is non-NULL. A missing row also returns `false` — the
/// caller will bail via `NotReady` on the subsequent drive lookup step.
pub async fn is_backfilled(pool: &SqlitePool, owner: &str, label: &str) -> Result<bool> {
    let row: Option<(Option<i64>,)> = sqlx::query_as("SELECT relative_paths_backfilled_at FROM sync_paths WHERE owner = ? AND label = ?")
        .bind(owner)
        .bind(label)
        .fetch_optional(pool)
        .await?;
    Ok(matches!(row, Some((Some(_),))))
}

/// Pull the `path_index` off the drive registered under `label`.
///
/// Returns `None` when the drive isn't in the map yet, isn't unlocked, or
/// its mutex is held by a sync in progress — all of which are expected
/// transient states that map to [`BackfillOutcome::NotReady`].
///
/// The returned map is a point-in-time snapshot. A concurrent sync may
/// rename or delete files after we take it; server-side the new
/// `path_hash` is unknown and the register call skips it, so such files
/// keep a stale `relative_path` until their next normal sync overwrites
/// it. That's acceptable because the one-shot backfill is strictly a
/// bootstrapping pass for pre-existing legacy rows — steady-state writes
/// are handled by `sync_async`.
async fn snapshot_path_index(state: &AppState, label: &str) -> Option<std::collections::HashMap<hcfs_shared::path_hash::PathHash, PathBuf>> {
    let drive_arc = state.sync.drive_manager(label).await?;
    // Short lock: only while `load_sync_state` reads the persisted state
    // (disk I/O runs on a blocking task inside hcfs-client). Dropping the
    // guard immediately after keeps upload/download on this drive
    // responsive during the HTTP round-trips that follow.
    let state_snapshot = {
        let manager = lock_drive(&drive_arc, label, "relative_path_backfill").await;
        if !manager.is_unlocked() {
            return None;
        }
        manager.load_sync_state().await.ok()?
    };
    Some(state_snapshot.path_index)
}

/// Convert the raw `FileId → PathBuf` map into the wire format hcfs-client
/// expects. Non-UTF-8 paths are skipped with a warning — they would have
/// failed anywhere downstream anyway.
///
/// Paths are NFC-normalised before being pushed. macOS APFS/HFS+ return
/// filenames in NFD (decomposed — `é` as `e` + combining-acute), and the
/// server's `path_validator::validate` hard-rejects any non-NFC path. Without
/// this normalisation every accented-filename entry in every backfill batch
/// would land in the server's per-entry `errors` bucket, leaving
/// `relative_path` NULL and the file hidden from `/browse` forever (the
/// backfill flag only retries while it's still NULL on the desktop, but the
/// server-side NULL is what `/browse` filters on — so the two NULLs are
/// unrelated and the row never recovers). hcfs-client does the same
/// normalisation in `path_to_posix_relative` for the upload + rename manifest
/// paths; this is the matching chokepoint for backfill.
fn path_index_to_entries(
    path_index: &std::collections::HashMap<hcfs_shared::path_hash::PathHash, PathBuf>,
    label: &str,
) -> Vec<RegisterRelativePathEntry> {
    use unicode_normalization::UnicodeNormalization;

    let mut out = Vec::with_capacity(path_index.len());
    for (path_hash, rel_path) in path_index {
        match rel_path.to_str() {
            Some(s) if !s.is_empty() => {
                // NFC recomposition is segment-local (never crosses `/`), so
                // normalising the whole joined string is byte-equivalent to
                // per-segment normalisation and a single allocation cheaper.
                let normalized: String = s.nfc().collect();
                out.push(RegisterRelativePathEntry {
                    path_hash: *path_hash,
                    relative_path: normalized,
                });
            }
            Some(_) => {
                // Empty relative_path — not something hcfs-client would
                // have produced, but guard anyway so the server isn't
                // handed an unbounded-length empty string.
                warn!(label = %label, "backfill: skipping entry with empty relative_path");
            }
            None => {
                warn!(label = %label, path = ?rel_path, "backfill: skipping non-UTF8 relative_path entry");
            }
        }
    }
    out
}

/// Post `entries` to the server in chunks of
/// [`MAX_REGISTER_RELATIVE_PATHS_BATCH`] and return the aggregate
/// `(updated, skipped, errors)` totals. Per-entry errors are accumulated
/// rather than aborting — the caller uses the aggregate to decide whether
/// to mark the drive done (errors == 0) or retry next launch (errors > 0).
/// Network failures abort the sweep and propagate `Err`.
async fn submit_batches(
    client: &HcfsClient,
    account_id: &str,
    folder_hash: &str,
    entries: Vec<RegisterRelativePathEntry>,
    label: &str,
) -> std::result::Result<(u64, u64, u64), hcfs_client::sync::SyncError> {
    let mut updated_total = 0u64;
    let mut skipped_total = 0u64;
    let mut errors_total = 0u64;

    for chunk in entries.chunks(MAX_REGISTER_RELATIVE_PATHS_BATCH) {
        let batch: Vec<RegisterRelativePathEntry> = chunk.to_vec();
        let result = client.register_relative_paths(account_id, folder_hash, batch).await.inspect_err(|e| {
            warn!(label = %label, error = %e, "backfill: register_relative_paths failed; will retry next launch");
        })?;
        if !result.errors.is_empty() {
            warn!(
                label = %label,
                batch_updated = result.updated,
                batch_skipped = result.skipped,
                batch_errors = result.errors.len(),
                "backfill: server reported per-entry errors"
            );
        }
        updated_total += u64::from(result.updated);
        skipped_total += u64::from(result.skipped);
        errors_total = errors_total.saturating_add(result.errors.len() as u64);
    }

    Ok((updated_total, skipped_total, errors_total))
}

/// Stand up a fresh `HcfsClient` for the one-shot POST, sharing the same
/// connection parameters the sync engine would use. We do NOT reuse the
/// drive's own client because it lives behind the per-drive mutex —
/// grabbing it for the duration of the backfill would serialize against
/// in-progress syncs for no reason.
///
/// Server URL lookup and `HcfsClientConfig` construction are delegated to
/// the canonical helpers (`sync::remote::get_server_url`,
/// `sync::config::build_hcfs_config`) so this one-shot path can't silently
/// drift from the main sync engine's TLS/auth/billing-bypass behaviour.
async fn build_one_shot_client(pool: &SqlitePool, account_id: &str, label: &str) -> Result<HcfsClient> {
    let server_url = get_server_url(pool, account_id).await?;
    let bearer_token = get_api_token(pool, account_id)
        .await?
        .ok_or_else(|| AppError::Auth("No authentication token found. Please log in again.".into()))?;
    // Structurally own-drive: `run_backfill_for_drive` skips member drives
    // outright (their server rows are the OWNER's and must not be rewritten
    // from a member device), so by the time this client is built the label is
    // known to be an own drive and the label-derived hash is correct.
    let config = build_hcfs_config(
        &server_url,
        &bearer_token,
        &crate::sync::identity::DriveIdentity::own(account_id, &folder_hash(label)),
    );
    HcfsClient::new(config).map_err(|e| AppError::Hcfs(format!("Failed to create HCFS client for backfill: {e}")))
}

/// Set `relative_paths_backfilled_at` to the current Unix epoch. Idempotent
/// if the caller runs after another successful backfill — SQLite will just
/// overwrite the (older) timestamp, which is fine.
async fn mark_backfilled(pool: &SqlitePool, owner: &str, label: &str) -> Result<()> {
    let now = chrono::Utc::now().timestamp();
    let affected = sqlx::query("UPDATE sync_paths SET relative_paths_backfilled_at = ? WHERE owner = ? AND label = ?")
        .bind(now)
        .bind(owner)
        .bind(label)
        .execute(pool)
        .await?
        .rows_affected();
    if affected == 0 {
        // The row vanished between the flag-check and here — a logout or
        // remove_drive mid-backfill could do this. Log + move on; the
        // drive no longer exists so there's nothing to mark.
        debug!(label = %label, "backfill: row missing when marking; drive was removed concurrently");
    }
    Ok(())
}

/// Spawn the backfill as a detached tokio task.
///
/// Called from [`crate::sync::lifecycle::initialize_sync_inner`] at the end
/// of a successful drive init. We don't pre-check the `is_backfilled` flag
/// here — `run_backfill_for_drive` does it as its first step, and spawning
/// a tokio task + running one SELECT against an in-process SQLite pool is
/// sub-millisecond. Paying that for simpler wiring (no double gate, no
/// pre-check error-swallow branch) is a trade we take deliberately.
///
/// All failure modes are logged inside the task — the caller never awaits
/// it and never sees errors.
pub(crate) fn spawn_backfill(app: tauri::AppHandle, account_id: String, label: String) {
    tokio::spawn(async move {
        use tauri::Manager;
        let state = app.state::<AppState>();
        match run_backfill_for_drive(&state, &account_id, &label).await {
            Ok(BackfillOutcome::Completed {
                total_entries,
                updated,
                skipped,
            }) => {
                info!(
                    label = %label,
                    total = total_entries,
                    updated,
                    skipped,
                    "relative_paths backfill task finished"
                );
            }
            Ok(BackfillOutcome::AlreadyDone) => {
                debug!(label = %label, "relative_paths backfill: already done; skipping");
            }
            Ok(BackfillOutcome::NotReady) => {
                debug!(label = %label, "relative_paths backfill: drive not ready; will retry next launch");
            }
            Ok(BackfillOutcome::SkippedMemberDrive) => {
                debug!(label = %label, "relative_paths backfill: member drive; nothing to backfill");
            }
            Ok(BackfillOutcome::RetryLater) => {
                debug!(label = %label, "relative_paths backfill: transient failure; will retry next launch");
            }
            Err(e) => {
                warn!(label = %label, error = ?e, "relative_paths backfill: unexpected error");
            }
        }
    });
}

// =============================================================================
// Tests
// =============================================================================

#[cfg(test)]
mod tests {
    use super::*;
    use hcfs_shared::network::MAX_REGISTER_RELATIVE_PATHS_BATCH;
    use sqlx::sqlite::SqlitePoolOptions;

    /// Create a throwaway in-memory SQLite pool with the production schema
    /// applied, matching how real tests bootstrap the DB.
    async fn temp_pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("connect sqlite::memory:");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        pool
    }

    /// Insert a sync_paths row with the given backfill-timestamp state.
    async fn insert_row(pool: &SqlitePool, owner: &str, label: &str, backfilled: Option<i64>) {
        sqlx::query(
            "INSERT INTO sync_paths (owner, path, type, label, timestamp, relative_paths_backfilled_at)
             VALUES (?, ?, 'private', ?, ?, ?)",
        )
        .bind(owner)
        .bind("/tmp/test-path")
        .bind(label)
        .bind(0i64)
        .bind(backfilled)
        .execute(pool)
        .await
        .expect("insert");
    }

    #[tokio::test]
    async fn is_backfilled_returns_true_when_timestamp_set() {
        let pool = temp_pool().await;
        insert_row(&pool, "owner-a", "default", Some(1_700_000_000)).await;
        assert!(is_backfilled(&pool, "owner-a", "default").await.unwrap());
    }

    #[tokio::test]
    async fn is_backfilled_returns_false_when_null() {
        let pool = temp_pool().await;
        insert_row(&pool, "owner-b", "default", None).await;
        assert!(!is_backfilled(&pool, "owner-b", "default").await.unwrap());
    }

    #[tokio::test]
    async fn is_backfilled_returns_false_when_row_missing() {
        let pool = temp_pool().await;
        // No row inserted.
        assert!(!is_backfilled(&pool, "ghost-owner", "ghost-label").await.unwrap());
    }

    #[tokio::test]
    async fn mark_backfilled_sets_non_null_timestamp() {
        let pool = temp_pool().await;
        insert_row(&pool, "owner-c", "default", None).await;

        assert!(!is_backfilled(&pool, "owner-c", "default").await.unwrap());
        mark_backfilled(&pool, "owner-c", "default").await.unwrap();
        assert!(is_backfilled(&pool, "owner-c", "default").await.unwrap());
    }

    #[tokio::test]
    async fn mark_backfilled_is_noop_when_row_missing() {
        let pool = temp_pool().await;
        // Must not error — the spawn-after-init task can race against
        // drive removal, and silently succeeding is the right behaviour.
        mark_backfilled(&pool, "nobody", "nowhere").await.unwrap();
    }

    #[test]
    fn path_index_to_entries_skips_empty_and_keeps_unicode() {
        let mut idx = std::collections::HashMap::new();
        idx.insert(hcfs_shared::path_hash::PathHash::from_bytes([1u8; 32]), PathBuf::from("docs/readme.md"));
        idx.insert(hcfs_shared::path_hash::PathHash::from_bytes([2u8; 32]), PathBuf::from(""));
        idx.insert(hcfs_shared::path_hash::PathHash::from_bytes([3u8; 32]), PathBuf::from("café/résumé.txt"));

        let out = path_index_to_entries(&idx, "test-label");

        // Empty skipped; two valid entries survive.
        assert_eq!(out.len(), 2);
        let paths: std::collections::HashSet<&str> = out.iter().map(|e| e.relative_path.as_str()).collect();
        assert!(paths.contains("docs/readme.md"));
        assert!(paths.contains("café/résumé.txt"));
    }

    /// Regression guard for the 409/436 NULL-rel-path incident: when the
    /// path_index holds NFD strings (as macOS APFS produces — `é` stored as
    /// `e` + combining acute `U+0301`, `à` as `a` + combining grave `U+0300`),
    /// the entries posted to the server MUST be in NFC. Without this, the
    /// server's `path_validator` rejects every entry with `NotNfc`, the row
    /// stays NULL, and `/browse` silently hides the file from the user.
    #[test]
    fn path_index_to_entries_normalizes_nfd_to_nfc() {
        use unicode_normalization::is_nfc;

        let mut idx = std::collections::HashMap::new();
        // NFD forms of the real-world filename that surfaced the bug:
        // "Capture d'écran … à ….png". `\u{2019}` (RIGHT SINGLE QUOTATION
        // MARK) is already NFC; `e\u{0301}` decomposes to `\u{00E9}` (é),
        // `a\u{0300}` decomposes to `\u{00E0}` (à).
        let nfd = "Capture d\u{2019}e\u{0301}cran a\u{0300} 17.40.png";
        idx.insert(hcfs_shared::path_hash::PathHash::from_bytes([1u8; 32]), PathBuf::from(nfd));
        // Nested: both parent dir and filename in NFD.
        let nfd_nested = "cafe\u{0301}/re\u{0301}sume\u{0301}.txt";
        idx.insert(hcfs_shared::path_hash::PathHash::from_bytes([2u8; 32]), PathBuf::from(nfd_nested));

        let out = path_index_to_entries(&idx, "test-label");

        assert_eq!(out.len(), 2);
        for entry in &out {
            assert!(is_nfc(&entry.relative_path), "entry relative_path not NFC: {:?}", entry.relative_path);
        }

        // Tight assertion on the exact NFC output so a regression where the
        // normalisation silently degrades (e.g. `to_lowercase` bug) surfaces.
        let paths: std::collections::HashSet<&str> = out.iter().map(|e| e.relative_path.as_str()).collect();
        assert!(paths.contains("Capture d\u{2019}\u{00E9}cran \u{00E0} 17.40.png"));
        assert!(paths.contains("caf\u{00E9}/r\u{00E9}sum\u{00E9}.txt"));
    }

    /// Regression guard for the chunking math: 501 entries must produce
    /// exactly two chunks, since `MAX_REGISTER_RELATIVE_PATHS_BATCH` is
    /// the server-enforced hard cap. A chunking off-by-one here would
    /// cause the server to reject the oversized batch and leave the
    /// backfill flag unset forever.
    #[test]
    fn chunking_respects_max_batch_size() {
        let entries: Vec<RegisterRelativePathEntry> = (0..501u32)
            .map(|i| RegisterRelativePathEntry {
                path_hash: hcfs_shared::path_hash::PathHash::from_bytes([i as u8; 32]),
                relative_path: format!("file_{i}.txt"),
            })
            .collect();

        let chunks: Vec<&[RegisterRelativePathEntry]> = entries.chunks(MAX_REGISTER_RELATIVE_PATHS_BATCH).collect();

        assert_eq!(
            chunks.len(),
            2,
            "501 entries should split into 2 chunks at cap {MAX_REGISTER_RELATIVE_PATHS_BATCH}"
        );
        assert_eq!(chunks[0].len(), MAX_REGISTER_RELATIVE_PATHS_BATCH);
        assert_eq!(chunks[1].len(), 1);
    }

    /// 1000 entries → exactly 2 full chunks (boundary check on the
    /// exact-multiple case that's a common off-by-one).
    #[test]
    fn chunking_produces_two_full_chunks_at_exact_double() {
        let entries: Vec<RegisterRelativePathEntry> = (0..1000u32)
            .map(|i| RegisterRelativePathEntry {
                path_hash: hcfs_shared::path_hash::PathHash::from_bytes([0u8; 32]),
                relative_path: format!("file_{i}"),
            })
            .collect();

        let chunks: Vec<_> = entries.chunks(MAX_REGISTER_RELATIVE_PATHS_BATCH).collect();
        assert_eq!(chunks.len(), 2);
        assert_eq!(chunks[0].len(), MAX_REGISTER_RELATIVE_PATHS_BATCH);
        assert_eq!(chunks[1].len(), MAX_REGISTER_RELATIVE_PATHS_BATCH);
    }
}
