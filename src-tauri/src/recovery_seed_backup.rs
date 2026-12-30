//! Whether the person has saved their recovery seed, and when.
//!
//! A Google, Apple or GitHub account never typed its seed: the app minted it
//! at the first unlock password. Setup shows it once and asks the person to
//! save it; Settings, Security then says "Saved on <date>" or "Not saved yet".
//! This module is where that answer lives.
//!
//! Only the date is stored, never the seed or anything derived from it. The
//! answer is the person's own word (they ticked "I saved my recovery seed
//! safely" or finished the backup dialog), so it is a reminder, not proof,
//! and nothing may be gated on it.
//!
//! Today the date is kept on this computer only, one `user_preferences` row
//! per account (the per-account key the Skip Trash setting uses). The saved
//! flag belongs on the server, so the web and phone apps agree with this one;
//! once hcfs-server has a field for it, [`load`] and [`record_saved`] are the
//! two places that change (read the server first, keep this row as the
//! offline copy, and send a local date up once), and the IPC shape stays.

use serde::Serialize;
use sqlx::SqlitePool;
use tracing::{info, warn};

use crate::error::Result;
use crate::utils::preferences::{get_user_preference_internal, save_user_preference_internal};

/// The `user_preferences` key, per account.
pub fn saved_at_key(account_id: &str) -> String {
    format!("recovery_seed_saved_at:{account_id}")
}

/// What the webview reads: when the seed was last saved, in Unix
/// milliseconds, or `None` when it never was (on this computer, for now).
#[derive(Serialize, Clone, Copy, Debug, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SeedBackupState {
    pub saved_at: Option<i64>,
}

/// Read a stored value: a positive whole number of milliseconds. Anything
/// else (absent, empty, garbage, zero or negative) reads as never saved, so
/// a damaged row asks the person to back up again rather than claim a save.
pub fn parse_saved_at(stored: Option<&str>) -> Option<i64> {
    stored.and_then(|v| v.trim().parse::<i64>().ok()).filter(|ms| *ms > 0)
}

/// The account's saved state. A read failure is "never saved", for the same
/// reason as [`parse_saved_at`].
pub async fn load(pool: &SqlitePool, account_id: &str) -> SeedBackupState {
    match get_user_preference_internal(pool, &saved_at_key(account_id)).await {
        Ok(value) => SeedBackupState {
            saved_at: parse_saved_at(value.as_deref()),
        },
        Err(e) => {
            warn!(error = %e, "recovery seed: saved state could not be read; showing it as not saved");
            SeedBackupState::default()
        }
    }
}

/// Record that the seed was saved at `now_ms`. A later save moves the date
/// forward: Settings shows the most recent one.
pub async fn record_saved(pool: &SqlitePool, account_id: &str, now_ms: i64) -> Result<SeedBackupState> {
    save_user_preference_internal(pool, &saved_at_key(account_id), &now_ms.to_string()).await?;
    info!("recovery seed: marked as saved");
    Ok(SeedBackupState { saved_at: Some(now_ms) })
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

/// When the active account's recovery seed was last saved.
#[tauri::command]
pub async fn get_recovery_seed_backup(state: tauri::State<'_, crate::app_state::AppState>, account_id: String) -> Result<SeedBackupState> {
    let account_id = state.require_session_account(&account_id)?;
    Ok(load(state.pool()?, &account_id).await)
}

/// The person says they saved their recovery seed (setup's tick box, or the
/// backup dialog's last button). Takes no seed: only the date is kept.
#[tauri::command]
pub async fn mark_recovery_seed_saved(state: tauri::State<'_, crate::app_state::AppState>, account_id: String) -> Result<SeedBackupState> {
    let account_id = state.require_session_account(&account_id)?;
    record_saved(state.pool()?, &account_id, now_ms()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    async fn pool() -> SqlitePool {
        let pool = SqlitePool::connect("sqlite::memory:").await.expect("memory sqlite");
        sqlx::query(
            "CREATE TABLE user_preferences (
                preference_key TEXT PRIMARY KEY,
                preference_value TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )",
        )
        .execute(&pool)
        .await
        .expect("create user_preferences");
        pool
    }

    const ALICE: &str = "5GrwvaEF5zXb26Fz9rcQpDWS57CtERHpNehXCPcNoHGKutQY";
    const BOB: &str = "5FHneW46xGXgs5mUiveU4sbTyGBzmstUspZC92UhjJM694ty";

    #[test]
    fn the_key_is_per_account() {
        assert_eq!(saved_at_key(ALICE), format!("recovery_seed_saved_at:{ALICE}"));
        assert_ne!(saved_at_key(ALICE), saved_at_key(BOB));
    }

    #[test]
    fn only_a_positive_whole_number_reads_as_saved() {
        assert_eq!(parse_saved_at(Some("1767000000000")), Some(1_767_000_000_000));
        assert_eq!(parse_saved_at(Some(" 42 ")), Some(42));
        assert_eq!(parse_saved_at(None), None, "never saved by default");
        assert_eq!(parse_saved_at(Some("")), None);
        assert_eq!(parse_saved_at(Some("true")), None);
        assert_eq!(parse_saved_at(Some("0")), None);
        assert_eq!(parse_saved_at(Some("-5")), None);
        assert_eq!(parse_saved_at(Some("1.5")), None);
    }

    #[test]
    fn the_webview_reads_saved_at_in_camel_case() {
        let json = serde_json::to_value(SeedBackupState { saved_at: Some(7) }).unwrap();
        assert_eq!(json, serde_json::json!({ "savedAt": 7 }));
        let json = serde_json::to_value(SeedBackupState::default()).unwrap();
        assert_eq!(json, serde_json::json!({ "savedAt": null }));
    }

    #[tokio::test]
    async fn an_account_starts_not_saved() {
        let pool = pool().await;
        assert_eq!(load(&pool, ALICE).await, SeedBackupState { saved_at: None });
    }

    #[tokio::test]
    async fn a_save_is_read_back_and_a_later_one_moves_the_date() {
        let pool = pool().await;
        let first = record_saved(&pool, ALICE, 1_000).await.expect("save");
        assert_eq!(first.saved_at, Some(1_000));
        assert_eq!(load(&pool, ALICE).await.saved_at, Some(1_000));

        record_saved(&pool, ALICE, 2_000).await.expect("save again");
        assert_eq!(load(&pool, ALICE).await.saved_at, Some(2_000));
    }

    #[tokio::test]
    async fn one_account_saving_says_nothing_about_another() {
        let pool = pool().await;
        record_saved(&pool, ALICE, 1_000).await.expect("save");
        assert_eq!(load(&pool, BOB).await.saved_at, None);
    }

    #[tokio::test]
    async fn a_damaged_row_reads_as_not_saved() {
        let pool = pool().await;
        save_user_preference_internal(&pool, &saved_at_key(ALICE), "not a date")
            .await
            .expect("write");
        assert_eq!(load(&pool, ALICE).await.saved_at, None);
    }

    #[tokio::test]
    async fn an_unreadable_store_reads_as_not_saved() {
        // No table at all: the read fails, and the answer is "not saved".
        let pool = SqlitePool::connect("sqlite::memory:").await.expect("memory sqlite");
        assert_eq!(load(&pool, ALICE).await.saved_at, None);
    }
}
