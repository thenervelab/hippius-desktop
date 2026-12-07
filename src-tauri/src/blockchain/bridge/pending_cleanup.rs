//! Persisted record of bridge proxy grants still waiting to be removed.
//!
//! A deposit grants the bridge contract a temporary proxy and removes it in a
//! background task (`deposit.rs`). Those tasks live in memory, so signing out
//! or quitting before they finish would otherwise leave the grant on-chain
//! with nothing to retry it. A row here is written before a deposit signs its
//! `add_proxy`, and deleted once the grant is confirmed gone (removed, or found
//! absent). Sign-in replays the rows of the account whose key it loads.
//!
//! Owner-scoped by `account_key`, like `bridge_transactions`. No secrets: the
//! row names two public addresses and a block height.

use sqlx::SqlitePool;

use crate::auth::account_key::account_key;
use crate::error::Result;

/// One grant awaiting removal.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct PendingCleanup {
    /// SS58 of the wallet that granted the proxy (the one that must sign the removal).
    pub signer: String,
    /// SS58 of the bridge contract holding the grant.
    pub contract: String,
    /// Finalized height after which no extrinsic this grant's deposit signed
    /// can still land; `None` when the deposit stopped before it knew one.
    pub not_before_block: Option<u64>,
    /// Wall-clock ms when the latest extrinsic relying on the grant was signed.
    pub recorded_at_ms: i64,
}

fn block_to_db(b: Option<u64>) -> Option<i64> {
    b.map(|b| i64::try_from(b).unwrap_or(i64::MAX))
}

/// Record (or extend) a pending removal. A later write never moves the block
/// height or timestamp backwards, so the most recent extrinsic always wins.
///
/// # Errors
/// Propagates a SQLite failure; callers log it, since a missing record only
/// loses the retry, never the deposit.
pub(crate) async fn record(pool: &SqlitePool, account_id: &str, entry: &PendingCleanup) -> Result<()> {
    sqlx::query(
        "INSERT INTO bridge_proxy_cleanups (owner, signer, contract, not_before_block, recorded_at_ms) \
         VALUES (?, ?, ?, ?, ?) \
         ON CONFLICT(owner, signer, contract) DO UPDATE SET \
           not_before_block = CASE \
             WHEN bridge_proxy_cleanups.not_before_block IS NULL THEN excluded.not_before_block \
             WHEN excluded.not_before_block IS NULL THEN bridge_proxy_cleanups.not_before_block \
             ELSE MAX(bridge_proxy_cleanups.not_before_block, excluded.not_before_block) END, \
           recorded_at_ms = MAX(bridge_proxy_cleanups.recorded_at_ms, excluded.recorded_at_ms)",
    )
    .bind(account_key(account_id))
    .bind(&entry.signer)
    .bind(&entry.contract)
    .bind(block_to_db(entry.not_before_block))
    .bind(entry.recorded_at_ms)
    .execute(pool)
    .await?;
    Ok(())
}

/// Delete the record once the grant is confirmed gone.
///
/// # Errors
/// Propagates a SQLite failure.
pub(crate) async fn clear(pool: &SqlitePool, account_id: &str, signer: &str, contract: &str) -> Result<()> {
    sqlx::query("DELETE FROM bridge_proxy_cleanups WHERE owner = ? AND signer = ? AND contract = ?")
        .bind(account_key(account_id))
        .bind(signer)
        .bind(contract)
        .execute(pool)
        .await?;
    Ok(())
}

/// Whether a pending removal is recorded under `account_id` for `signer`'s
/// grant to `contract`, i.e. whether this app created that grant.
///
/// # Errors
/// Propagates a SQLite failure.
pub(crate) async fn exists(pool: &SqlitePool, account_id: &str, signer: &str, contract: &str) -> Result<bool> {
    let row = sqlx::query_scalar::<_, i64>("SELECT 1 FROM bridge_proxy_cleanups WHERE owner = ? AND signer = ? AND contract = ? LIMIT 1")
        .bind(account_key(account_id))
        .bind(signer)
        .bind(contract)
        .fetch_optional(pool)
        .await?;
    Ok(row.is_some())
}

/// Every pending removal recorded under `account_id`.
///
/// # Errors
/// Propagates a SQLite failure.
pub(crate) async fn list(pool: &SqlitePool, account_id: &str) -> Result<Vec<PendingCleanup>> {
    let rows = sqlx::query_as::<_, (String, String, Option<i64>, i64)>(
        "SELECT signer, contract, not_before_block, recorded_at_ms FROM bridge_proxy_cleanups WHERE owner = ?",
    )
    .bind(account_key(account_id))
    .fetch_all(pool)
    .await?;
    Ok(rows
        .into_iter()
        .map(|(signer, contract, block, recorded_at_ms)| PendingCleanup {
            signer,
            contract,
            not_before_block: block.and_then(|b| u64::try_from(b).ok()),
            recorded_at_ms,
        })
        .collect())
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use sqlx::sqlite::SqlitePoolOptions;

    /// In-memory pool carrying the real schema (one connection, so every
    /// query sees the same in-memory database).
    pub(crate) async fn pool() -> SqlitePool {
        let pool = SqlitePoolOptions::new()
            .max_connections(1)
            .connect("sqlite::memory:")
            .await
            .expect("pool");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        pool
    }

    fn entry(signer: &str, block: Option<u64>, at: i64) -> PendingCleanup {
        PendingCleanup {
            signer: signer.into(),
            contract: "5Contract".into(),
            not_before_block: block,
            recorded_at_ms: at,
        }
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn records_extend_never_shrink_and_are_owner_scoped() {
        let pool = pool().await;
        record(&pool, "5AccountA", &entry("5Signer", None, 1_000)).await.unwrap();
        record(&pool, "5AccountA", &entry("5Signer", Some(200), 2_000)).await.unwrap();
        // An older write must not pull the height or time back.
        record(&pool, "5AccountA", &entry("5Signer", Some(150), 1_500)).await.unwrap();
        record(&pool, "5AccountA", &entry("5Signer", None, 1_600)).await.unwrap();

        assert_eq!(list(&pool, "5AccountA").await.unwrap(), vec![entry("5Signer", Some(200), 2_000)]);
        assert!(list(&pool, "5AccountB").await.unwrap().is_empty(), "another account never sees the row");

        assert!(exists(&pool, "5AccountA", "5Signer", "5Contract").await.unwrap());
        assert!(
            !exists(&pool, "5AccountB", "5Signer", "5Contract").await.unwrap(),
            "lookup is owner-scoped"
        );
        assert!(!exists(&pool, "5AccountA", "5Other", "5Contract").await.unwrap(), "and wallet-scoped");

        clear(&pool, "5AccountB", "5Signer", "5Contract").await.unwrap();
        assert_eq!(list(&pool, "5AccountA").await.unwrap().len(), 1, "clearing is owner-scoped too");
        clear(&pool, "5AccountA", "5Signer", "5Contract").await.unwrap();
        assert!(list(&pool, "5AccountA").await.unwrap().is_empty());
        assert!(!exists(&pool, "5AccountA", "5Signer", "5Contract").await.unwrap());
    }
}
