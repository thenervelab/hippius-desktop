//! Credit and sync notification helpers.
//!
//! Business logic for determining when to show low-credit warnings,
//! processing credit events, and creating sync completion notifications.

use crate::app_state::AppState;
use crate::auth::account_key::account_key;
use crate::error::AppError;

// ── Per-account low-credit notification flags (audit NOTIF-4) ───────────────
//
// `is_first_time` / `is_above_half_credit` are keyed by `account_key(owner)` in
// the `credit_notification_flags` table, NOT a single global `app_state` row, so
// one account's state can't drive another's credit warnings on a shared device.
// A missing row means defaults: first-time = true, above-half = false.

/// Read `(is_first_time, is_above_half_credit)` for `owner`, defaulting a missing
/// row to `(true, false)`.
async fn read_flags(pool: &sqlx::SqlitePool, owner: &str) -> Result<(bool, bool), AppError> {
    let row = sqlx::query_as::<_, (i32, i32)>("SELECT is_first_time, is_above_half_credit FROM credit_notification_flags WHERE owner = ?")
        .bind(owner)
        .fetch_optional(pool)
        .await?;
    Ok(row.map_or((true, false), |(ft, ah)| (ft != 0, ah != 0)))
}

/// Mark `owner`'s first-time flag seen. The INSERT path leaves `is_above_half`
/// at its column default (0) for a brand-new account, which is correct.
async fn set_first_time_seen(pool: &sqlx::SqlitePool, owner: &str) -> Result<(), AppError> {
    sqlx::query("INSERT INTO credit_notification_flags (owner, is_first_time) VALUES (?, 0) ON CONFLICT(owner) DO UPDATE SET is_first_time = 0")
        .bind(owner)
        .execute(pool)
        .await?;
    Ok(())
}

/// Set `owner`'s above-half-credit flag.
async fn set_above_half(pool: &sqlx::SqlitePool, owner: &str, value: bool) -> Result<(), AppError> {
    sqlx::query("INSERT INTO credit_notification_flags (owner, is_above_half_credit) VALUES (?, ?) ON CONFLICT(owner) DO UPDATE SET is_above_half_credit = excluded.is_above_half_credit")
        .bind(owner)
        .bind(i32::from(value))
        .execute(pool)
        .await?;
    Ok(())
}

#[tauri::command]
pub async fn is_first_time(state: tauri::State<'_, AppState>) -> Result<bool, AppError> {
    let owner = account_key(&state.current_account_id()?);
    Ok(read_flags(state.pool()?, &owner).await?.0)
}

/// Mark the first-time flag as seen for the active account.
#[tauri::command]
pub async fn mark_first_time_seen(state: tauri::State<'_, AppState>) -> Result<(), AppError> {
    let owner = account_key(&state.current_account_id()?);
    set_first_time_seen(state.pool()?, &owner).await
}

/// Get the is_above_half_credit flag for the active account.
#[tauri::command]
pub async fn get_is_above_half_credit(state: tauri::State<'_, AppState>) -> Result<bool, AppError> {
    let owner = account_key(&state.current_account_id()?);
    Ok(read_flags(state.pool()?, &owner).await?.1)
}

/// Update the is_above_half_credit flag for the active account.
#[tauri::command]
pub async fn update_is_above_half_credit(state: tauri::State<'_, AppState>, value: bool) -> Result<(), AppError> {
    let owner = account_key(&state.current_account_id()?);
    set_above_half(state.pool()?, &owner, value).await
}

// ── Credit Notification Logic ───────────────────────────────────────────

const ONE_DAY_MS: i64 = 24 * 60 * 60 * 1000;

/// Result of checking whether a low-credit notification should be shown.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditNotificationCheck {
    /// If true, the frontend should show a low-credit notification.
    pub should_notify: bool,
    /// The credit balance that triggered the notification. Frontend formats the text.
    pub credit_balance: f64,
}

/// Check whether a low-credit notification should be shown and update
/// internal state (first-time flag, above-half-credit tracking).
///
/// All DB queries and decisions happen in Rust. The frontend just calls
/// this on credit balance change and acts on the result.
#[tauri::command]
pub async fn check_low_credit_notification(
    state: tauri::State<'_, AppState>,
    account_id: String,
    credit_balance_planck: String,
) -> Result<CreditNotificationCheck, AppError> {
    // Reads/mutates this account's notification state; authorize against the
    // session account so a caller can't drive another account's flags.
    let account_id = state.require_session_account(&account_id)?;
    let pool = state.pool()?;
    check_low_credit_notification_inner(pool, &account_id, &credit_balance_planck).await
}

/// Pool-scoped implementation of [`check_low_credit_notification`].
///
/// Extracted so integration-style tests can drive the decision against an
/// in-memory pool without constructing `AppState`.
pub(crate) async fn check_low_credit_notification_inner(
    pool: &sqlx::SqlitePool,
    account_id: &str,
    credit_balance_planck: &str,
) -> Result<CreditNotificationCheck, AppError> {
    // Convert planck to credit value for threshold comparison.
    // f64 precision is fine for comparing against 0.5.
    //
    // A malformed planck string must NOT fabricate a low-credit warning:
    // mapping garbage to 0 credits (< 0.5) would fall straight into the notify
    // branch. Mirror `billing::eligibility` — log and skip (no notification)
    // rather than invent a zero balance.
    let Ok(planck) = credit_balance_planck.parse::<u128>() else {
        tracing::warn!(balance = %credit_balance_planck, account_id = %account_id, "unparseable planck in low-credit check; skipping");
        return Ok(CreditNotificationCheck {
            should_notify: false,
            credit_balance: 0.0,
        });
    };
    let credit_balance = planck as f64 / 1e18;

    // Per-account flags (audit NOTIF-4), keyed by the validated session account.
    let owner = account_key(account_id);
    let (first_time, above_half) = read_flags(pool, &owner).await?;

    // Credits >= 0.5: update flags, retire any live warning as *read* on the
    // crossing, and return no notification. Unread-clear (not `is_deleted = 1`) is load-bearing:
    // soft-delete stamps `last_deleted_low_credit_at` and starts the one-per-day
    // throttle, so a later dip today could not warn again.
    if credit_balance >= 0.5 {
        if first_time {
            set_first_time_seen(pool, &owner).await?;
        }
        // Retire the warning on the low -> healthy CROSSING only. Running it on
        // every healthy check would silently undo a user who reopened the
        // warning from the bell ("Mark as unread") to come back to it, and
        // would write on every route change for a perfectly healthy account.
        if !above_half {
            set_above_half(pool, &owner, true).await?;
            mark_low_credit_warnings_read(pool, account_id).await?;
        }
        return Ok(CreditNotificationCheck {
            should_notify: false,
            credit_balance: 0.0,
        });
    }

    // Credits < 0.5: mark first time seen
    if first_time {
        set_first_time_seen(pool, &owner).await?;
    }

    // Check if there's already an active low-credit notification FOR THIS USER.
    // Scoping by user_address keeps account A's active warning from suppressing
    // account B's notification on a shared multi-account device.
    //
    // A top-up retires the warning as read (`is_deleted` stays 0), so
    // `active_count` is still > 0. Let a just-recovered `above_half` crossing
    // through — otherwise a later dip the same day could not notify. Opening
    // the warning while still low has `above_half == false` and still
    // suppresses, so it cannot spam a new row on every route change.
    let active_count = active_low_credit_count(pool, account_id).await?;

    if active_count > 0 && !above_half {
        // Already showing a notification — just update state
        return Ok(CreditNotificationCheck {
            should_notify: false,
            credit_balance: 0.0,
        });
    }

    // No active notification — check the one-per-day rule, also scoped to this
    // user so account A's deletion timestamp can't throttle account B.
    let last_deleted = last_deleted_low_credit_at(pool, account_id).await?;

    let now = chrono::Utc::now().timestamp_millis();
    let can_notify = match last_deleted {
        None => true,
        Some(deleted_at) => (now - deleted_at) > ONE_DAY_MS,
    };

    // Update above-half state
    if above_half {
        set_above_half(pool, &owner, false).await?;
    }

    if !can_notify {
        return Ok(CreditNotificationCheck {
            should_notify: false,
            credit_balance: 0.0,
        });
    }

    // Build notification data — frontend creates the notification via add_notification
    Ok(CreditNotificationCheck {
        should_notify: true,
        credit_balance,
    })
}

/// Low-credit check that fetches the **live** balance server-side and then runs
/// the same decision as [`check_low_credit_notification`].
///
/// The FE used to pass `useUserCredits`'s cached planck, but that query is
/// `staleTime: Infinity` and is never invalidated — so a user who spent below
/// the threshold mid-session was never warned (audit R-08). This command takes
/// no FE-supplied balance: it fetches the balance from the billing API itself,
/// so the warning can never be decided against stale data.
#[tauri::command]
pub async fn check_low_credit_notification_live(state: tauri::State<'_, AppState>, account_id: String) -> Result<CreditNotificationCheck, AppError> {
    let account = state.require_session_account_typed(&account_id)?;
    let planck = crate::billing::credits::fetch_credit_balance_planck(&state, &account).await?;
    // Delegate to the existing decision (it re-validates the session account and
    // owns all the one-per-day / dedup / flag-state logic).
    check_low_credit_notification(state, account_id, planck).await
}

/// Mark live `LowCreditWarning-%` rows for `user_address` as read.
///
/// Used when the balance recovers to >= 0.5 HIP. Must not set `is_deleted`:
/// that is what [`last_deleted_low_credit_at`] reads for the one-per-day
/// throttle.
async fn mark_low_credit_warnings_read(pool: &sqlx::SqlitePool, user_address: &str) -> Result<(), AppError> {
    sqlx::query(
        "UPDATE notifications SET is_unread = 0 \
         WHERE notification_subtype LIKE 'LowCreditWarning-%' \
           AND is_deleted = 0 \
           AND user_address = ?",
    )
    .bind(user_address)
    .execute(pool)
    .await?;
    Ok(())
}

/// Count active (non-deleted) low-credit warnings for a single user.
///
/// Scoped by `user_address` so one account's warning never suppresses another's
/// on a shared multi-account install. `user_address` is the account's ss58
/// address — the same value bound as `user_address` everywhere in this table.
pub(crate) async fn active_low_credit_count(pool: &sqlx::SqlitePool, user_address: &str) -> Result<i64, AppError> {
    let row = sqlx::query_as::<_, (i64,)>(
        "SELECT COUNT(*) FROM notifications \
         WHERE user_address = ? AND notification_type = 'Credits' \
         AND notification_subtype LIKE 'LowCreditWarning-%' AND is_deleted = 0",
    )
    .bind(user_address)
    .fetch_one(pool)
    .await?;
    Ok(row.0)
}

/// `deleted_at` of the most recently deleted low-credit warning for a single
/// user, or `None` if this user has never deleted one. Drives the one-per-day
/// throttle; scoping prevents one account's deletion from throttling another.
pub(crate) async fn last_deleted_low_credit_at(pool: &sqlx::SqlitePool, user_address: &str) -> Result<Option<i64>, AppError> {
    let row = sqlx::query_as::<_, (Option<i64>,)>(
        "SELECT deleted_at FROM notifications \
         WHERE user_address = ? AND notification_type = 'Credits' \
         AND notification_subtype LIKE 'LowCreditWarning-%' AND is_deleted = 1 \
         ORDER BY deleted_at DESC LIMIT 1",
    )
    .bind(user_address)
    .fetch_optional(pool)
    .await?;
    Ok(row.and_then(|(v,)| v))
}

/// A credit event to process for notifications.
#[derive(serde::Deserialize)]
pub struct CreditEventInput {
    pub timestamp: String,
    pub amount: String,
}

/// A notification to create from a credit event.
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditEventNotification {
    pub subtype: String,
    /// Decimal credit amount (e.g., 1.5). Frontend formats the notification text.
    pub amount: f64,
}

/// Parse a credit-event timestamp (RFC3339 or epoch-millis string) to epoch
/// millis.
///
/// Returns `None` for an unparseable value so the caller can warn + skip
/// rather than silently coercing it to `0` — which sorts before every welcome
/// time and so would drop the event without a trace.
fn parse_event_timestamp_ms(timestamp: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(timestamp)
        .map(|d| d.timestamp_millis())
        .ok()
        .or_else(|| timestamp.parse::<i64>().ok())
}

/// Parse a raw planck credit amount (an unsigned integer string) into whole HIP.
///
/// Returns `None` for a value that is empty, signed, fractional, or otherwise
/// non-integer. Stripping non-digit characters would turn `"-5"` into `5` and
/// `"1.5"` into `15` — silently fabricating a wrong positive amount instead of
/// rejecting malformed input. A mint amount is an unsigned integer in planck, so
/// a sign or decimal point is malformed, not a value to coerce. Parsed as `u128`
/// (planck exceeds f64's exact-integer range) before the display divide.
fn parse_credit_amount_planck(raw: &str) -> Option<f64> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.starts_with('-') || trimmed.contains('.') {
        return None;
    }
    let planck: u128 = trimmed.parse().ok()?;
    Some(planck as f64 / 1e18)
}

/// Process credit events and return which ones need notifications.
///
/// Handles: welcome timestamp lookup, event filtering, dedup checking,
/// amount formatting.
#[tauri::command]
pub async fn process_credit_events(
    state: tauri::State<'_, AppState>,
    account_id: String,
    events: Vec<CreditEventInput>,
) -> Result<Vec<CreditEventNotification>, AppError> {
    // Reads/dedups this account's notification rows; authorize against the
    // session account.
    let account_id = state.require_session_account(&account_id)?;
    let pool = state.pool()?;

    // Find welcome notification timestamp
    let welcome_row = sqlx::query_as::<_, (Option<i64>,)>(
        "SELECT creation_time FROM notifications WHERE user_address = ? AND notification_type = 'Hippius' AND notification_subtype LIKE 'Welcome-%' LIMIT 1",
    )
    .bind(&account_id)
    .fetch_optional(pool)
    .await?;

    let Some((Some(welcome_ms),)) = welcome_row else {
        return Ok(Vec::new());
    };

    // Pre-filter events by timestamp (no DB needed)
    let candidates: Vec<(&CreditEventInput, String)> = events
        .iter()
        .filter_map(|event| {
            let Some(event_ms) = parse_event_timestamp_ms(&event.timestamp) else {
                tracing::warn!(timestamp = %event.timestamp, "process_credit_events: skipping event with unparseable timestamp");
                return None;
            };
            if event_ms <= welcome_ms {
                return None;
            }
            let subtype = format!("MintedAccountCredits-{}", event.timestamp);
            Some((event, subtype))
        })
        .collect();

    if candidates.is_empty() {
        return Ok(Vec::new());
    }

    // Batch dedup: single query with IN clause instead of N per-event queries
    let placeholders: String = candidates.iter().map(|_| "?").collect::<Vec<_>>().join(", ");
    // Scope the dedup to THIS user: a `MintedAccountCredits-<timestamp>` subtype
    // can collide across accounts that received a credit in the same block, so
    // without `user_address = ?` account A's row would dedup away account B's
    // legitimate notification. account_id is the user_address (see the welcome
    // lookup above).
    let query_str = format!("SELECT notification_subtype FROM notifications WHERE user_address = ? AND notification_subtype IN ({placeholders})");
    let mut query = sqlx::query_scalar::<_, String>(&query_str).bind(&account_id);
    for (_, subtype) in &candidates {
        query = query.bind(subtype);
    }
    let existing: std::collections::HashSet<String> = query.fetch_all(pool).await?.into_iter().collect();

    // Build notifications, skipping already-existing subtypes
    let mut notifications = Vec::new();
    for (event, subtype) in candidates {
        if existing.contains(&subtype) {
            continue;
        }

        // Parse amount from the raw planck value. A malformed amount (signed,
        // fractional, non-integer) is skipped with a warning rather than
        // emitting a notification asserting a credit value we know is wrong —
        // symmetric with the unparseable-timestamp skip above. This is the rare
        // defensive path; a real mint event carries a clean unsigned integer.
        let Some(amount) = parse_credit_amount_planck(&event.amount) else {
            tracing::warn!(amount = %event.amount, subtype = %subtype, "process_credit_events: skipping event with malformed credit amount");
            continue;
        };

        notifications.push(CreditEventNotification { subtype, amount });
    }

    Ok(notifications)
}

/// Outcome of a sync cycle that is being surfaced as a persisted notification.
///
/// The frontend maps each `hcfs_sync_*` event to one of these so the Rust layer
/// can pick the right title, notification_subtype prefix, and description
/// framing. Adding a new variant is a backend-side change — the frontend only
/// picks from the variants defined here.
// snake_case, not lowercase: the single-word variants serialize identically
// either way, so the FE's existing "success"/"error" are unaffected, while a
// multi-word variant gets "folder_restored" rather than "folderrestored".
#[derive(serde::Deserialize, Clone, Copy)]
#[serde(rename_all = "snake_case")]
pub enum SyncNotificationOutcome {
    /// The sync cycle completed with one or more transfers or deletes. Title:
    /// the file's name or the file count when the row carries a usable file
    /// list (see [`success_list_title`]), otherwise "Sync Complete". A
    /// delete-only cycle is titled as a delete, not "Sync Complete".
    Success,
    /// The sync cycle surfaced a non-cancel error (network, auth, rate limit,
    /// etc.). Title: "Sync Failed". User-initiated cancels and stall-watchdog
    /// self-cancels never reach this variant — they are silenced at the bridge
    /// (see `sync::tauri_bridge::on_event::SyncError`).
    Error,
    /// The drive's folder was missing from the server and the engine
    /// re-registered it from this device, discarding the local baseline — so
    /// the whole drive re-uploads (`hcfs_folder_recovered`). Title: "Folder
    /// Restored".
    ///
    /// Neither existing variant can carry this: nothing failed, so "Sync
    /// Failed" would be a lie, and "Sync Complete" would bury a re-upload of
    /// the entire drive under a routine success. It is its own variant because
    /// the user needs to be able to tell this apart from an ordinary sync —
    /// the usual cause is deleting the folder from the web console, which the
    /// desktop then silently undoes.
    FolderRestored,
    /// hcfs held back a large delete on one side of a drive and is waiting
    /// for the user to restore the files or remove them. Saved by Rust once
    /// per episode ([`create_mass_delete_held_notification`]); the frontend
    /// never sends it. Title: "Large Delete Paused". Not an error (nothing
    /// failed and nothing was deleted) and not a success (the drive is
    /// waiting on the user).
    MassDeleteHeld,
    /// The drive folder's disk or share is not mounted, so hcfs refused the
    /// cycle before planning and nothing synced. Saved by Rust once per
    /// episode (`sync::tauri_bridge`'s unmounted-root arm); the frontend
    /// never sends it. Title: "Drive Disconnected". Not "Sync Failed":
    /// nothing went wrong with the sync, and it resumes once the disk is
    /// back.
    DriveDisconnected,
    /// The server listing for a drive came back empty while this device
    /// still has its files, so hcfs refused it and nothing was deleted; the
    /// drive waits for the owner's answer. Saved by Rust once per episode
    /// ([`create_empty_remote_notification`]); the frontend never sends it.
    /// Title: "Drive Empty on Hippius". Not "Sync Failed": the refusal is
    /// the safety check working, and the user has a decision to make.
    EmptyRemote,
}

impl SyncNotificationOutcome {
    pub fn title(self) -> &'static str {
        match self {
            Self::Success => "Sync Complete",
            Self::Error => "Sync Failed",
            Self::FolderRestored => "Folder Restored",
            Self::MassDeleteHeld => "Large Delete Paused",
            Self::DriveDisconnected => "Drive Disconnected",
            Self::EmptyRemote => "Drive Empty on Hippius",
        }
    }

    /// Title as the bell and the notifications page render it — those surfaces
    /// show `title_text` and nothing else, so this line is the whole of what a
    /// user reads about a row.
    ///
    /// Only a success draws on the file list (see [`success_list_title`]); error
    /// and restored titles stay fixed so a failure can never look like one.
    fn list_title(self, files: &SyncFileSummary<'_>) -> String {
        match self {
            Self::Success => success_list_title(files),
            Self::Error | Self::FolderRestored | Self::MassDeleteHeld | Self::DriveDisconnected | Self::EmptyRemote => self.title().to_string(),
        }
    }

    pub fn subtype_prefix(self) -> &'static str {
        match self {
            Self::Success => "FileSyncComplete",
            Self::Error => "FileSyncError",
            Self::FolderRestored => "FileSyncFolderRestored",
            Self::MassDeleteHeld => "FileSyncMassDeleteHeld",
            Self::DriveDisconnected => "FileSyncDriveDisconnected",
            Self::EmptyRemote => "FileSyncEmptyRemote",
        }
    }
}

/// The cycle's file list as it reached the notification row, plus how many
/// files the cycle actually touched.
///
/// The two are not redundant. `details_json` is capped twice on its way here —
/// `MAX_NOTIFICATION_FILES` in `collect_cycle_files_for_label`, then the
/// notification hook's own 200-entry aggregation buffer — so its length is a
/// floor on the cycle, never its size: a 5 000-file initial sync arrives as 200
/// entries. `file_count` is the hook's uncapped running total, which is what a
/// count in the title has to come from; `None` means the caller had no count to
/// offer and the list length is the best answer available.
pub struct SyncFileSummary<'a> {
    pub details_json: &'a str,
    pub file_count: Option<u32>,
    /// The cycle's counts by kind, when the caller has them (the success
    /// path does). They decide a delete-only title exactly, and which of
    /// its deletes went to Trash; `file_count` is ignored when present.
    pub counts: Option<SyncCycleCounts>,
}

/// What finished sync cycles did, summed over the notification hook's
/// aggregation window: the `hcfs_sync_completed` counts, camelCased.
///
/// `trashed_remotely` is how many of `deleted_remotely` went to the
/// server's Trash rather than being deleted for good. Absent from an older
/// caller, which reads as none.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncCycleCounts {
    pub uploaded: u32,
    pub downloaded: u32,
    pub deleted_locally: u32,
    pub deleted_remotely: u32,
    #[serde(default)]
    pub trashed_remotely: u32,
}

impl SyncCycleCounts {
    /// Remote deletes that went to Trash. Never more than the remote
    /// deletes, whatever the caller sent.
    fn trashed(self) -> u32 {
        self.trashed_remotely.min(self.deleted_remotely)
    }

    /// Remote deletes that are gone for good.
    fn deleted_remotely_for_good(self) -> u32 {
        self.deleted_remotely - self.trashed()
    }

    fn transferred(self) -> u32 {
        self.uploaded.saturating_add(self.downloaded)
    }

    fn deletes(self) -> u32 {
        self.deleted_locally.saturating_add(self.deleted_remotely)
    }

    /// Every file the cycles touched. A trashed file is one of the remote
    /// deletes, so it is not counted twice.
    pub fn total(self) -> u32 {
        self.transferred().saturating_add(self.deletes())
    }

    /// The notification's description: "3 files uploaded, 12 files moved
    /// to Trash." `None` when the cycles touched nothing, which saves no row.
    pub fn description(self) -> Option<String> {
        let parts: Vec<String> = [
            (self.uploaded, "uploaded"),
            (self.downloaded, "downloaded"),
            (self.deleted_locally, "deleted locally"),
            (self.trashed(), "moved to Trash"),
            (self.deleted_remotely_for_good(), "deleted remotely"),
        ]
        .into_iter()
        .filter(|(n, _)| *n > 0)
        .map(|(n, what)| format!("{} {what}", files_word(n)))
        .collect();
        if parts.is_empty() {
            return None;
        }
        Some(format!("{}.", parts.join(", ")))
    }
}

/// "1 file", "12 files".
fn files_word(n: u32) -> String {
    if n == 1 { "1 file".to_string() } else { format!("{n} files") }
}

/// One entry of the `release_notes` file list, reduced to what the title needs.
struct FileDetail {
    /// `None` when the entry carries no readable `fileName`.
    name: Option<String>,
    /// An upload or a download, as opposed to a local/remote delete.
    transferred: bool,
    /// A local or remote delete. Exclusive of `transferred` for known actions.
    deleted: bool,
}

/// Title for a finished cycle.
///
/// Uploads and downloads may lend their name as "Synced {name}". A delete
/// must never be phrased that way — the file is gone, and that line would
/// read as a successful upload of it. A *delete-only* cycle is titled as a
/// delete instead of the generic "Sync Complete" (H-158); a mixed cycle
/// still uses the transfer phrasing and the total count, and the description
/// names the deletes.
///
/// The single-file arm requires the count and the list to agree that there was
/// exactly one file. The list is a capped projection of session state, so one
/// entry alongside a count of five is a truncation rather than a one-file cycle,
/// and naming that entry would bury the other four.
fn success_list_title(files: &SyncFileSummary<'_>) -> String {
    let generic = SyncNotificationOutcome::Success.title().to_string();

    let details = parse_file_details(files.details_json);
    let transferred: Vec<&str> = details.iter().filter(|d| d.transferred).filter_map(|d| d.name.as_deref()).collect();

    if let Some(counts) = files.counts {
        return counted_title(counts, &details, &transferred).unwrap_or(generic);
    }

    let total = files.file_count.map_or(details.len(), |n| n as usize);

    // Delete-only is inferred from the visible list. That list is capped at
    // MAX_NOTIFICATION_FILES, so a truncated mixed cycle whose visible slice
    // happens to be all deletes must not become "Deleted n files" (H-158).
    //
    // The untrustworthy case is exactly "the cycle was bigger than the cap" —
    // only then can entries have been dropped for reasons unrelated to what
    // the cycle did. A short list under the cap is still a faithful sample of
    // the cycle's COMPOSITION, and `total` supplies the count, which is why a
    // cycle of 5 with one visible delete is "Deleted 5 files" rather than the
    // generic title. Gating on `total > details.len()` instead collapsed that
    // case to "Sync Complete" and contradicted this module's own tests.
    if !details.iter().any(|d| d.transferred) {
        if total > crate::sync::progress::MAX_NOTIFICATION_FILES {
            return generic;
        }
        return delete_only_title(total, &details).unwrap_or(generic);
    }

    match (total, transferred.as_slice()) {
        (1, [name]) => format!("Synced {name}"),
        (n, _) if n > 1 => format!("Synced {n} files"),
        _ => generic,
    }
}

/// Title from the cycle's counts. They are exact, so a delete-only cycle is
/// known as one whatever the (capped) list shows, and a delete that went to
/// Trash is never called deleted: "Moved 12 files to Trash", "Deleted 3
/// files", or both named when the cycle did both. `None` keeps the generic
/// "Sync Complete" (nothing counted).
///
/// A single file is named only when the list agrees there was one, as for
/// the list-only title.
fn counted_title(counts: SyncCycleCounts, details: &[FileDetail], transferred: &[&str]) -> Option<String> {
    let total = counts.total();
    if total == 0 {
        return None;
    }
    if counts.transferred() > 0 {
        return Some(match (total, transferred) {
            (1, [name]) => format!("Synced {name}"),
            (1, _) => "Synced 1 file".to_string(),
            (n, _) => format!("Synced {n} files"),
        });
    }
    let trashed = counts.trashed();
    let for_good = total - trashed;
    let named: Vec<&str> = details.iter().filter(|d| d.deleted).filter_map(|d| d.name.as_deref()).collect();
    let only_name = match (total, named.as_slice()) {
        (1, [name]) => Some(*name),
        _ => None,
    };
    Some(match (trashed, for_good) {
        (0, _) => only_name.map_or_else(|| format!("Deleted {}", files_word(for_good)), |name| format!("Deleted {name}")),
        (_, 0) => only_name.map_or_else(
            || format!("Moved {} to Trash", files_word(trashed)),
            |name| format!("Moved {name} to Trash"),
        ),
        (_, _) => format!("Moved {} to Trash and deleted {for_good}", files_word(trashed)),
    })
}

/// Title for a cycle that transferred nothing. `None` keeps the generic
/// "Sync Complete" (no usable delete list — empty, unparseable, or unnamed
/// with a mismatched count).
fn delete_only_title(total: usize, details: &[FileDetail]) -> Option<String> {
    if !details.iter().any(|d| d.deleted) {
        return None;
    }
    let named: Vec<&str> = details.iter().filter(|d| d.deleted).filter_map(|d| d.name.as_deref()).collect();
    Some(match (total, named.as_slice()) {
        (1, [name]) => format!("Deleted {name}"),
        (1, _) => "Deleted 1 file".to_string(),
        (n, _) if n > 1 => format!("Deleted {n} files"),
        _ => return None,
    })
}

/// Parse the `release_notes` array the notification hook sends. A non-array or
/// unparseable payload yields no entries, which keeps the generic title.
///
/// `action` holds hcfs-client's `FileAction` wire string; the exact spellings
/// are pinned by `sync::events::tests` (a drift there degrades every success
/// title to "Sync Complete" rather than mislabelling a delete as a transfer).
fn parse_file_details(details_json: &str) -> Vec<FileDetail> {
    let Ok(values) = serde_json::from_str::<Vec<serde_json::Value>>(details_json) else {
        return Vec::new();
    };
    values
        .iter()
        .map(|v| {
            let action = v.get("action").and_then(serde_json::Value::as_str);
            FileDetail {
                name: v.get("fileName").and_then(serde_json::Value::as_str).map(basename),
                transferred: matches!(action, Some("upload" | "download")),
                deleted: matches!(action, Some("local_delete" | "remote_delete")),
            }
        })
        .collect()
}

/// Last path segment of a drive-relative entry — nested files carry the whole
/// path, not the basename.
///
/// Splits on `\` as well because hcfs-client's own `extract_file_name` splits on
/// `/` first and hands a Windows-shaped path back whole. A POSIX name that
/// genuinely contains a backslash therefore shows only its tail, which is
/// cosmetic in a line the UI already ellipsises.
fn basename(path: &str) -> String {
    path.rsplit(['/', '\\']).next().filter(|s| !s.is_empty()).unwrap_or(path).to_string()
}

/// The renewal warning's title and copy. Rust owns the sentence the user
/// reads, as it does for every other notification here.
const RENEWAL_CREDITS_TITLE: &str = "Your credits won't cover the next renewal";
const RENEWAL_CREDITS_DESCRIPTION: &str = "Top up your credits to keep your storage plan running. Without enough credits the plan will not renew.";

/// Where the renewal warning's "View Billing" goes: the Plans & Billing page.
///
/// Must equal the frontend's `BILLING_ROUTE` (`app/lib/routes.ts`), pinned by
/// `app/lib/__tests__/routes.test.ts`. Rows saved before the page left
/// Settings carry `/settings?section=billing`, which Settings redirects here.
pub const BILLING_LINK: &str = "/billing";

/// Raise the "credits will not cover your renewal" notification, once.
///
/// `renewal_unix_day` — days since the epoch, the drive rail's own unit —
/// is what makes "once" mean once per BILLING CYCLE rather than once ever.
/// Keyed on the days-remaining instead, this would fire on each of the ten
/// days before the charge; keyed on nothing, a user warned this month
/// would never be warned again.
///
/// Returns `Ok(())` on both the inserted and the already-present paths, so
/// the caller can run it on every poll. Failure is the caller's to log and
/// swallow: a missing notification must not fail the storage overview the
/// whole home page renders from.
pub async fn ensure_renewal_credits_notification(pool: &sqlx::SqlitePool, user_address: &str, renewal_unix_day: i64) -> Result<(), AppError> {
    let subtype = format!("RenewalCreditsLow-{renewal_unix_day}");

    let existing: Option<(i64,)> = sqlx::query_as(
        "SELECT 1 FROM notifications \
         WHERE user_address = ? AND notification_subtype = ? \
         LIMIT 1",
    )
    .bind(user_address)
    .bind(&subtype)
    .fetch_optional(pool)
    .await?;

    // Deliberately NOT filtered on `is_deleted`: a user who dismissed this
    // warning has read it, and re-raising it on the next poll would make
    // the notification impossible to get rid of.
    if existing.is_some() {
        return Ok(());
    }

    sqlx::query(
        r"
        INSERT INTO notifications (
            user_address, notification_type, notification_subtype,
            title_text, description, link_text, link,
            is_unread, creation_time, is_deleted, release_notes
        )
        VALUES (?, 'Hippius', ?, ?, ?, 'View Billing', ?, 1, CAST(strftime('%s','now') * 1000 AS INTEGER), 0, NULL)
        ",
    )
    .bind(user_address)
    .bind(&subtype)
    .bind(RENEWAL_CREDITS_TITLE)
    .bind(RENEWAL_CREDITS_DESCRIPTION)
    .bind(BILLING_LINK)
    .execute(pool)
    .await?;

    tracing::info!(user_address = %user_address, renewal_unix_day, "raised the renewal credits warning");
    Ok(())
}

/// The reminder for a payment switch whose step 2 is still to do, in the
/// user's words: the plan ended, and how to get it back.
pub fn payment_switch_notification_text(sw: &crate::billing::payment_switch::PaymentSwitch) -> (String, String) {
    let with = match sw.to {
        crate::billing::payment_switch::Funding::Card => "a card",
        crate::billing::payment_switch::Funding::Credits => "Account Balance",
    };
    (
        format!("Subscribe again to keep {}", sw.plan_name),
        format!(
            "Your {} plan has ended. Subscribe with {with} on Storage & Plan to get it back.",
            sw.plan_name
        ),
    )
}

/// Raise the "step 2 is waiting" reminder once per switch, when the plan
/// cancelled for a payment switch has ended without the new subscription.
///
/// Keyed on the switch's plan and start (`PaymentSwitchStep2-solo-<ms>`), so
/// a later switch reminds again and this one never twice; like the renewal
/// warning, a dismissed row still counts as raised.
pub async fn ensure_payment_switch_notification(
    pool: &sqlx::SqlitePool,
    user_address: &str,
    sw: &crate::billing::payment_switch::PaymentSwitch,
) -> Result<(), AppError> {
    let subtype = format!("PaymentSwitchStep2-{}-{}", sw.plan, sw.started_at);
    let existing: Option<(i64,)> = sqlx::query_as(
        "SELECT 1 FROM notifications \
         WHERE user_address = ? AND notification_subtype = ? \
         LIMIT 1",
    )
    .bind(user_address)
    .bind(&subtype)
    .fetch_optional(pool)
    .await?;
    if existing.is_some() {
        return Ok(());
    }
    let (title, description) = payment_switch_notification_text(sw);
    sqlx::query(
        r"
        INSERT INTO notifications (
            user_address, notification_type, notification_subtype,
            title_text, description, link_text, link,
            is_unread, creation_time, is_deleted, release_notes
        )
        VALUES (?, 'Hippius', ?, ?, ?, 'View Billing', ?, 1, CAST(strftime('%s','now') * 1000 AS INTEGER), 0, NULL)
        ",
    )
    .bind(user_address)
    .bind(&subtype)
    .bind(&title)
    .bind(&description)
    .bind(BILLING_LINK)
    .execute(pool)
    .await?;
    tracing::info!(user_address = %user_address, "raised the payment switch reminder");
    Ok(())
}

/// Insert a sync notification row. Returns the new row's `id`.
///
/// Pure DB helper — no Tauri state dependency so integration tests can drive it
/// with an in-memory pool. The `#[tauri::command]` wrapper below just unwraps
/// the pool from `AppState`.
pub async fn create_sync_notification_inner(
    pool: &sqlx::sqlite::SqlitePool,
    user_address: &str,
    description: &str,
    files: SyncFileSummary<'_>,
    outcome: SyncNotificationOutcome,
) -> Result<i64, AppError> {
    let timestamp = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let subtype = format!("{}-{timestamp}", outcome.subtype_prefix());
    let title = outcome.list_title(&files);

    let id = sqlx::query(
        r"
        INSERT INTO notifications (
            user_address, notification_type, notification_subtype,
            title_text, description, link_text, link,
            is_unread, creation_time, is_deleted, release_notes
        )
        VALUES (?, 'Files', ?, ?, ?, 'View Files', '/files', 1, CAST(strftime('%s','now') * 1000 AS INTEGER), 0, ?)
        ",
    )
    .bind(user_address)
    .bind(&subtype)
    .bind(title)
    .bind(description)
    .bind(files.details_json)
    .execute(pool)
    .await?
    .last_insert_rowid();

    Ok(id)
}

/// The label of the preference category every `Files` row belongs to, as
/// `notifications::crud` seeds it.
const FILES_CATEGORY: &str = "Files";

/// Save a Files notification Rust raises itself (not the UI) for `owner`,
/// unless that account turned Files notifications off. Returns the new
/// row's id, or `None` when off.
///
/// For notifications raised from the sync engine's events, often before
/// the UI has restored the session: saved under the account the drive
/// belongs to, never whoever is signed in when the write lands.
///
/// # Errors
///
/// A database error reading the preference or writing the row.
pub async fn create_files_notification(
    pool: &sqlx::sqlite::SqlitePool,
    owner: &str,
    description: &str,
    outcome: SyncNotificationOutcome,
) -> Result<Option<i64>, AppError> {
    if !files_notifications_enabled(pool, owner).await? {
        return Ok(None);
    }
    let files = SyncFileSummary {
        details_json: "",
        file_count: None,
        counts: None,
    };
    create_sync_notification_inner(pool, owner, description, files, outcome).await.map(Some)
}

/// Save a held mass delete's notification ("Large Delete Paused") for
/// `owner`, the account whose drive holds it (see
/// [`create_files_notification`]).
///
/// Rust raises it once per episode (`sync::mass_delete_hold`). The row's
/// button reads "Review" and links back to its banner
/// (`/files?heldDelete=<side>&drive=<label>`), so the UI can show a banner
/// the user put off with "Decide later". The link is set by a second
/// statement: a failure there leaves the row with the plain `/files` link,
/// which still opens the right page.
///
/// # Errors
///
/// A database error reading the preference or writing the row.
pub async fn create_mass_delete_held_notification(
    pool: &sqlx::sqlite::SqlitePool,
    owner: &str,
    label: &str,
    side: hcfs_client::sync::MassDeleteSide,
    description: &str,
) -> Result<Option<i64>, AppError> {
    let Some(id) = create_files_notification(pool, owner, description, SyncNotificationOutcome::MassDeleteHeld).await? else {
        return Ok(None);
    };
    sqlx::query("UPDATE notifications SET link = ?, link_text = 'Review' WHERE id = ?")
        .bind(held_banner_link(label, side))
        .bind(id)
        .execute(pool)
        .await?;
    Ok(Some(id))
}

/// Save the notification for a Finder folder share that was cancelled after
/// its link was made, when revoking that link failed, so the link is still
/// live. Saved for `owner`, the account that shared, unless that account
/// turned Files notifications off. Returns the new row's id, or `None` when
/// off.
///
/// The share modal closes on Cancel, so the error the share returns reaches
/// no one; this row is the only place the user learns a link they meant to
/// drop still works, and the row opens Shared Links, where it is revoked.
/// `folder_name` names the shared folder: the user may have cancelled
/// several shares and must know which link to revoke.
///
/// # Errors
///
/// A database error reading the preference or writing the row.
pub async fn create_cancelled_share_link_live_notification(
    pool: &sqlx::sqlite::SqlitePool,
    owner: &str,
    folder_name: &str,
) -> Result<Option<i64>, AppError> {
    if !files_notifications_enabled(pool, owner).await? {
        return Ok(None);
    }

    let timestamp = chrono::Utc::now().format("%Y-%m-%dT%H:%M:%S%.3fZ").to_string();
    let description = format!(
        "You cancelled sharing \u{201c}{folder_name}\u{201d}, but its link could not be removed, so it \
         still works until it expires. Revoke it from Shared Links."
    );
    let id = sqlx::query(
        r"
        INSERT INTO notifications (
            user_address, notification_type, notification_subtype,
            title_text, description, link_text, link,
            is_unread, creation_time, is_deleted
        )
        VALUES (?, 'Files', ?, 'Link Still Active', ?, 'View Shared Links', '/shares', 1,
                CAST(strftime('%s','now') * 1000 AS INTEGER), 0)
        ",
    )
    .bind(owner)
    .bind(format!("ShareCancelledLinkLive-{timestamp}"))
    .bind(description)
    .execute(pool)
    .await?
    .last_insert_rowid();

    Ok(Some(id))
}

/// Whether `owner` keeps Files notifications on. Read in Rust because the
/// rows that ask are saved by Rust, often for an account the UI has not
/// loaded preferences for.
async fn files_notifications_enabled(pool: &sqlx::sqlite::SqlitePool, owner: &str) -> Result<bool, AppError> {
    let enabled = crate::notifications::crud::enabled_types_inner(pool, owner).await?;
    Ok(enabled.iter().any(|category| category == FILES_CATEGORY))
}

/// Save a refused empty listing's notification ("Drive Empty on Hippius")
/// for `owner`, the account whose drive it is (see
/// [`create_files_notification`]).
///
/// Rust raises it once per episode (`sync::empty_remote`). The row's button
/// reads "Review" and links back to the drive's banner
/// (`/files?emptyDrive=1&drive=<label>`), so the UI can show a banner the
/// user put away with "Keep my files". As for the held-delete row, a failure
/// setting the link leaves the plain `/files` link, which opens the right
/// page.
///
/// # Errors
///
/// A database error reading the preference or writing the row.
pub async fn create_empty_remote_notification(
    pool: &sqlx::sqlite::SqlitePool,
    owner: &str,
    label: &str,
    description: &str,
) -> Result<Option<i64>, AppError> {
    let Some(id) = create_files_notification(pool, owner, description, SyncNotificationOutcome::EmptyRemote).await? else {
        return Ok(None);
    };
    sqlx::query("UPDATE notifications SET link = ?, link_text = 'Review' WHERE id = ?")
        .bind(files_page_link("emptyDrive", label, None))
        .bind(id)
        .execute(pool)
        .await?;
    Ok(Some(id))
}

/// The Files page link naming a banner to show again: `key` carries the
/// banner's kind (with `side` as its value for a held delete), `drive` the
/// drive label.
fn files_page_link(key: &str, label: &str, side: Option<&str>) -> String {
    // `reqwest::Url` for its form encoding only (`url` is not a direct
    // dependency); the base is a constant, so parsing it cannot fail.
    let mut url = reqwest::Url::parse("app://local/files").expect("a constant, valid URL");
    url.query_pairs_mut().append_pair(key, side.unwrap_or("1")).append_pair("drive", label);
    format!("{}?{}", url.path(), url.query().unwrap_or_default())
}

/// The in-app link a held-delete notification opens: the Files page, naming
/// the drive and side of the banner to show again.
fn held_banner_link(label: &str, side: hcfs_client::sync::MassDeleteSide) -> String {
    files_page_link("heldDelete", label, Some(side.as_str()))
}

/// Create a sync notification row. Returns its id, or `None` when nothing
/// was saved (counts that add up to no file).
///
/// `outcome` drives the title ("Sync Failed" vs. the success titles above) and
/// the `notification_subtype` prefix — so the notifications page can filter
/// success from failure without parsing the description string.
///
/// The success path sends `counts`, the cycles' totals by kind, and no
/// description: Rust writes both the title and the description from them
/// ([`SyncCycleCounts::description`]), so a delete that went to Trash reads
/// "moved to Trash" everywhere. The error and folder-restored paths send a
/// `description` and no counts.
///
/// `file_count` is the older callers' uncapped total; `counts` supersedes it.
/// See [`SyncFileSummary`] for why it differs from the list length.
///
/// Called by the frontend after its aggregation window closes for the success
/// branch (see `useFilesNotification.ts`), and per-event for the error branch.
#[tauri::command]
pub async fn create_sync_notification(
    state: tauri::State<'_, AppState>,
    user_address: String,
    description: Option<String>,
    file_details_json: String,
    outcome: SyncNotificationOutcome,
    file_count: Option<u32>,
    counts: Option<SyncCycleCounts>,
) -> Result<Option<i64>, AppError> {
    // Scope the write to the signed-in account; never trust the caller-supplied
    // address.
    let user_address = crate::notifications::session_scoped_notification_account(state.inner(), &user_address)?;
    let Some(description) = sync_notification_description(description, counts) else {
        return Ok(None);
    };
    let pool = state.pool()?;
    let files = SyncFileSummary {
        details_json: &file_details_json,
        file_count,
        counts,
    };
    create_sync_notification_inner(pool, &user_address, &description, files, outcome)
        .await
        .map(Some)
}

/// The description a sync notification is saved with: Rust's own sentence
/// when the caller sent counts (`None` when they add up to nothing), else
/// the caller's.
pub fn sync_notification_description(description: Option<String>, counts: Option<SyncCycleCounts>) -> Option<String> {
    match counts {
        Some(counts) => counts.description(),
        None => Some(description.unwrap_or_default()),
    }
}

/// Persist multiple credit event notifications in a single call.
///
/// Returns the count of notifications added.
/// Input for creating a notification with frontend-formatted text.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationInput {
    pub subtype: String,
    pub title: String,
    pub description: String,
}

/// Pool-scoped implementation of [`create_credit_notifications`].
///
/// Uses a multi-row `INSERT … VALUES (…), (…), …` instead of N separate
/// INSERTs to avoid the per-row `Query` allocation + statement-cache lookup
/// inside the loop. Chunked to stay safely under SQLite's 32 766 default
/// `SQLITE_MAX_VARIABLE_NUMBER` — at 4 binds per row, 100 rows = 400 binds,
/// which leaves a generous margin even on platforms with the older 999 cap.
///
/// Extracted from the `#[tauri::command]` wrapper so the integration tests
/// can exercise it directly with a `&SqlitePool`.
pub async fn create_credit_notifications_inner(
    pool: &sqlx::SqlitePool,
    account_id: &str,
    notifications: &[NotificationInput],
) -> Result<u32, AppError> {
    if notifications.is_empty() {
        return Ok(0);
    }

    let mut total = 0u32;

    // One transaction across all chunks so the whole call is one fsync.
    let mut tx = pool.begin().await?;

    const ROWS_PER_CHUNK: usize = 100;
    for chunk in notifications.chunks(ROWS_PER_CHUNK) {
        // Build the VALUES list once per chunk: "(?, 'Credits', ?, ?, ?, ...), (...), ..."
        // The four ? placeholders bind (user_address, subtype, title, description).
        // 'Credits', the static link fields, 1, the now-ms expression, and 0 are
        // baked into the SQL because they don't vary per row.
        let mut sql = String::from(
            "INSERT INTO notifications (\
                user_address, notification_type, notification_subtype, \
                title_text, description, link_text, link, \
                is_unread, creation_time, is_deleted\
             ) VALUES ",
        );
        for i in 0..chunk.len() {
            if i > 0 {
                sql.push_str(", ");
            }
            sql.push_str("(?, 'Credits', ?, ?, ?, 'Jump to Files', '/files', 1, CAST(strftime('%s','now') * 1000 AS INTEGER), 0)");
        }

        let mut q = sqlx::query(&sql);
        for n in chunk {
            q = q.bind(account_id).bind(&n.subtype).bind(&n.title).bind(&n.description);
        }
        q.execute(&mut *tx).await?;

        // chunk.len() always fits in u32 (capped at ROWS_PER_CHUNK = 100).
        total += u32::try_from(chunk.len()).unwrap_or(u32::MAX);
    }

    tx.commit().await?;
    Ok(total)
}

/// Persist multiple notifications in a single call.
///
/// Thin IPC wrapper over [`create_credit_notifications_inner`].
#[tauri::command]
pub async fn create_credit_notifications(
    state: tauri::State<'_, AppState>,
    account_id: String,
    notifications: Vec<NotificationInput>,
) -> Result<u32, AppError> {
    // Scope the write to the signed-in account; never trust the caller-supplied
    // address.
    let account_id = crate::notifications::session_scoped_notification_account(state.inner(), &account_id)?;
    create_credit_notifications_inner(state.pool()?, &account_id, &notifications).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use hcfs_client::sync::MassDeleteSide;
    use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
    use std::str::FromStr;
    use tempfile::TempDir;

    async fn fresh_pool() -> (TempDir, sqlx::SqlitePool) {
        let dir = TempDir::new().expect("tempdir");
        let db_path = dir.path().join("test.db");
        let opts = SqliteConnectOptions::from_str(&format!("sqlite://{}", db_path.display()))
            .expect("opts")
            .create_if_missing(true);
        let pool = SqlitePoolOptions::new().max_connections(1).connect_with(opts).await.expect("pool");
        crate::utils::schema::ensure_table_schema(&pool).await.expect("schema");
        (dir, pool)
    }

    // ── SyncNotificationOutcome wire contract ───────────────────────
    //
    // The FE passes this outcome as a bare string over IPC (there is no
    // codegen across the boundary), so a rename here — or the `rename_all`
    // style drifting back to "lowercase", which would turn `FolderRestored`
    // into "folderrestored" — deserializes as an error INSIDE a Tauri event
    // listener, where the rejection is invisible and the notification is
    // simply never written. Pin the exact strings `useFilesNotification.ts`
    // sends, and the title/subtype each selects.
    #[test]
    fn outcome_deserializes_the_strings_the_frontend_sends() {
        let cases = [
            ("success", "Sync Complete", "FileSyncComplete"),
            ("error", "Sync Failed", "FileSyncError"),
            ("folder_restored", "Folder Restored", "FileSyncFolderRestored"),
        ];

        for (wire, title, prefix) in cases {
            let outcome: SyncNotificationOutcome =
                serde_json::from_str(&format!("\"{wire}\"")).unwrap_or_else(|e| panic!("the frontend sends {wire:?}, which must deserialize: {e}"));
            assert_eq!(outcome.title(), title, "title for {wire:?}");
            assert_eq!(outcome.subtype_prefix(), prefix, "subtype prefix for {wire:?}");
        }
    }

    // ── Sync-complete list title ────────────────────────────────────
    //
    // The bell and the notifications page render `title_text` and nothing
    // else, so every one of these cases is the whole of what the user reads
    // about a finished cycle. The description (which only the detail pane
    // shows) is the FE's; the title is Rust's.

    fn title_for(details_json: &str, file_count: Option<u32>) -> String {
        SyncNotificationOutcome::Success.list_title(&SyncFileSummary {
            details_json,
            file_count,
            counts: None,
        })
    }

    fn upload(name: &str) -> serde_json::Value {
        serde_json::json!({ "fileName": name, "totalBytes": 1, "action": "upload" })
    }

    fn details(entries: &[serde_json::Value]) -> String {
        serde_json::Value::Array(entries.to_vec()).to_string()
    }

    #[test]
    fn one_transferred_file_is_named_by_its_basename() {
        // Nested entries carry the drive-relative path, not the basename.
        assert_eq!(
            title_for(&details(&[upload("Vacation/2024/IMG_1234.HEIC")]), Some(1)),
            "Synced IMG_1234.HEIC"
        );
        assert_eq!(title_for(&details(&[upload("report.pdf")]), Some(1)), "Synced report.pdf");
        assert_eq!(title_for(&details(&[upload(r"Vacation\IMG_1234.HEIC")]), Some(1)), "Synced IMG_1234.HEIC");
    }

    #[test]
    fn a_name_is_passed_through_verbatim() {
        // Punctuation, spaces and quotes are data, not markup: the title is
        // rendered as text and nothing here needs escaping or trimming.
        let odd = "Q3 report [v2] {draft} 100% — o'brien \"final\".pdf";
        assert_eq!(title_for(&details(&[upload(odd)]), Some(1)), format!("Synced {odd}"));

        // Truncation is the UI's job (both surfaces ellipsise); Rust must not
        // silently shorten a name the user would then fail to recognise.
        let long = format!("{}.bin", "a".repeat(250));
        assert_eq!(title_for(&details(&[upload(&long)]), Some(1)), format!("Synced {long}"));
    }

    #[test]
    fn a_directory_shaped_entry_keeps_its_whole_name() {
        // A trailing separator leaves no last segment to show; falling back to
        // the whole string beats an empty "Synced ".
        assert_eq!(title_for(&details(&[upload("Vacation/")]), Some(1)), "Synced Vacation/");
    }

    #[test]
    fn several_files_are_counted() {
        let three = details(&[upload("a.txt"), upload("b.txt"), upload("nested/c.txt")]);
        assert_eq!(title_for(&three, Some(3)), "Synced 3 files");
    }

    // The regression this guards: `file_details_json` is capped at
    // MAX_NOTIFICATION_FILES (and again by the hook's own buffer), so counting
    // its entries reports "Synced 200 files" for a 5 000-file initial sync —
    // a wrong number in the only line the list shows.
    #[test]
    fn the_count_comes_from_the_cycle_not_from_the_capped_list() {
        let capped: Vec<serde_json::Value> = (0..200).map(|i| upload(&format!("f{i}.bin"))).collect();
        assert_eq!(title_for(&details(&capped), Some(5_000)), "Synced 5000 files");
    }

    // A list of one next to a count of five is a truncation, not a one-file
    // cycle; naming that entry would bury the other four.
    #[test]
    fn a_single_name_needs_the_count_to_agree() {
        assert_eq!(title_for(&details(&[upload("a.txt")]), Some(5)), "Synced 5 files");
        assert_eq!(title_for(&details(&[upload("a.txt"), upload("b.txt")]), Some(1)), "Sync Complete");
    }

    // Deletes must never be phrased as "Synced <name>": the file is gone, and
    // that line would read as a successful upload of it. A delete-only cycle
    // is titled as a delete (H-158); a mixed cycle still uses the transfer
    // phrasing and the total count.
    fn deleted(name: &str, action: &str) -> serde_json::Value {
        serde_json::json!({ "fileName": name, "totalBytes": 8, "action": action })
    }

    #[test]
    fn a_delete_only_cycle_is_titled_as_a_delete() {
        assert_eq!(
            title_for(&details(&[deleted("from-disk.txt", "remote_delete")]), Some(1)),
            "Deleted from-disk.txt"
        );
        assert_eq!(title_for(&details(&[deleted("gone.txt", "local_delete")]), Some(1)), "Deleted gone.txt");
        assert_eq!(
            title_for(&details(&[deleted("a.txt", "remote_delete"), deleted("b.txt", "local_delete")]), Some(2)),
            "Deleted 2 files"
        );
        // Truncation: one named delete next to a count of five is not a
        // one-file cycle; naming that entry would bury the other four.
        assert_eq!(title_for(&details(&[deleted("report.pdf", "remote_delete")]), Some(5)), "Deleted 5 files");
    }

    #[test]
    fn a_mixed_cycle_does_not_name_a_deleted_file_as_synced() {
        let remote_delete = deleted("report.pdf", "remote_delete");
        assert_eq!(title_for(&details(&[upload("a.txt"), remote_delete]), Some(2)), "Synced 2 files");
    }

    #[test]
    fn a_truncated_list_is_not_treated_as_delete_only() {
        // The notification file list is capped at 200. A mixed cycle whose
        // visible slice is all deletes would otherwise title as Deleted.
        assert_eq!(title_for(&details(&[deleted("gone.txt", "remote_delete")]), Some(250)), "Sync Complete");
    }

    #[test]
    fn an_unusable_file_list_keeps_the_generic_title() {
        for json in ["", "[]", "{}", "not json", r#"[{"totalBytes":1,"action":"upload"}]"#] {
            assert_eq!(title_for(json, None), "Sync Complete", "unexpected title for {json:?}");
        }
    }

    // The count is optional over IPC, so a caller that omits it (or a param
    // rename that silently drops it) degrades to the list length rather than
    // to no title at all.
    #[test]
    fn a_missing_count_falls_back_to_the_list_length() {
        assert_eq!(title_for(&details(&[upload("a.txt")]), None), "Synced a.txt");
        assert_eq!(title_for(&details(&[upload("a.txt"), upload("b.txt")]), None), "Synced 2 files");
    }

    // A failure that borrowed a filename from its file list would read as a
    // success in the list, which is the one thing the title must never do.
    #[test]
    fn only_the_success_outcome_takes_its_title_from_the_file_list() {
        let files = SyncFileSummary {
            details_json: &details(&[upload("stuck.bin")]),
            file_count: Some(1),
            counts: None,
        };
        assert_eq!(SyncNotificationOutcome::Error.list_title(&files), "Sync Failed");
        assert_eq!(SyncNotificationOutcome::FolderRestored.list_title(&files), "Folder Restored");
    }

    // ── Counts from the cycles: Trash versus deleted for good ───────
    //
    // When the server has Trash, the engine sends a delete made in Finder
    // there, and `files_trashed_remotely` says how many of the remote deletes
    // it moved. The copy must say "moved to Trash" for those and keep
    // "deleted" for deletes that are gone for good, or a user reads a
    // recoverable file as lost.

    fn counts(uploaded: u32, deleted_locally: u32, deleted_remotely: u32, trashed_remotely: u32) -> SyncCycleCounts {
        SyncCycleCounts {
            uploaded,
            downloaded: 0,
            deleted_locally,
            deleted_remotely,
            trashed_remotely,
        }
    }

    fn counted(details_json: &str, c: SyncCycleCounts) -> (String, Option<String>) {
        let title = SyncNotificationOutcome::Success.list_title(&SyncFileSummary {
            details_json,
            file_count: None,
            counts: Some(c),
        });
        (title, sync_notification_description(None, Some(c)))
    }

    #[test]
    fn deletes_that_went_to_trash_say_so() {
        let (title, description) = counted("", counts(0, 0, 12, 12));
        assert_eq!(title, "Moved 12 files to Trash");
        assert_eq!(description.as_deref(), Some("12 files moved to Trash."));

        // One file, named when the list agrees there was one.
        let one = details(&[deleted("Reports/q3.pdf", "remote_delete")]);
        let (title, description) = counted(&one, counts(0, 0, 1, 1));
        assert_eq!(title, "Moved q3.pdf to Trash");
        assert_eq!(description.as_deref(), Some("1 file moved to Trash."));
        assert_eq!(counted("", counts(0, 0, 1, 1)).0, "Moved 1 file to Trash");
    }

    #[test]
    fn permanent_deletes_keep_the_deleted_wording() {
        let (title, description) = counted("", counts(0, 0, 3, 0));
        assert_eq!(title, "Deleted 3 files");
        assert_eq!(description.as_deref(), Some("3 files deleted remotely."));

        let one = details(&[deleted("gone.txt", "local_delete")]);
        let (title, description) = counted(&one, counts(0, 1, 0, 0));
        assert_eq!(title, "Deleted gone.txt");
        assert_eq!(description.as_deref(), Some("1 file deleted locally."));
    }

    #[test]
    fn a_cycle_that_did_both_names_both() {
        let (title, description) = counted("", counts(0, 0, 5, 3));
        assert_eq!(title, "Moved 3 files to Trash and deleted 2");
        assert_eq!(description.as_deref(), Some("3 files moved to Trash, 2 files deleted remotely."));

        // A local delete is never one that went to Trash.
        let (title, description) = counted("", counts(0, 2, 1, 1));
        assert_eq!(title, "Moved 1 file to Trash and deleted 2");
        assert_eq!(description.as_deref(), Some("2 files deleted locally, 1 file moved to Trash."));

        // Transfers keep the transfer title; the description names the Trash.
        let (title, description) = counted("", counts(4, 0, 2, 2));
        assert_eq!(title, "Synced 6 files");
        assert_eq!(description.as_deref(), Some("4 files uploaded, 2 files moved to Trash."));
    }

    #[test]
    fn counts_of_nothing_save_no_row() {
        let (title, description) = counted("", SyncCycleCounts::default());
        assert_eq!(title, "Sync Complete");
        assert_eq!(description, None);
    }

    #[test]
    fn a_trashed_count_above_the_remote_deletes_is_capped() {
        // Never "moved 9 to Trash" for 2 remote deletes, whatever was sent.
        let (title, description) = counted("", counts(0, 0, 2, 9));
        assert_eq!(title, "Moved 2 files to Trash");
        assert_eq!(description.as_deref(), Some("2 files moved to Trash."));
    }

    #[test]
    fn counts_are_the_camel_cased_keys_the_hook_sends() {
        let c: SyncCycleCounts =
            serde_json::from_str(r#"{"uploaded":1,"downloaded":2,"deletedLocally":3,"deletedRemotely":4,"trashedRemotely":4}"#).expect("parse");
        assert_eq!(
            c,
            SyncCycleCounts {
                uploaded: 1,
                downloaded: 2,
                deleted_locally: 3,
                deleted_remotely: 4,
                trashed_remotely: 4,
            }
        );
        // An older caller without the Trash count reads as none.
        let old: SyncCycleCounts = serde_json::from_str(r#"{"uploaded":0,"downloaded":0,"deletedLocally":0,"deletedRemotely":2}"#).expect("parse");
        assert_eq!(old.trashed_remotely, 0);
    }

    #[test]
    fn a_description_without_counts_is_the_callers() {
        assert_eq!(
            sync_notification_description(Some("Sync failed".into()), None).as_deref(),
            Some("Sync failed")
        );
        assert_eq!(sync_notification_description(None, None).as_deref(), Some(""));
    }

    async fn insert_low_credit(pool: &sqlx::SqlitePool, user: &str, is_deleted: i64, deleted_at: Option<i64>) {
        sqlx::query(
            "INSERT INTO notifications (user_address, notification_type, notification_subtype, is_deleted, deleted_at, creation_time) \
             VALUES (?, 'Credits', 'LowCreditWarning-123', ?, ?, 1)",
        )
        .bind(user)
        .bind(is_deleted)
        .bind(deleted_at)
        .execute(pool)
        .await
        .expect("insert");
    }

    // The cross-account isolation property: account A's ACTIVE low-credit
    // warning must not suppress account B. Without a user_address predicate on
    // the COUNT(*), A's warning makes B's count non-zero and B is silently
    // denied a notification.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn active_low_credit_count_is_scoped_per_user() {
        let (_dir, pool) = fresh_pool().await;
        insert_low_credit(&pool, "addrA", 0, None).await;
        assert_eq!(active_low_credit_count(&pool, "addrA").await.unwrap(), 1);
        assert_eq!(active_low_credit_count(&pool, "addrB").await.unwrap(), 0);
    }

    // The one-per-day throttle must read each user's OWN deletion history, so
    // account A's deletion timestamp can't throttle account B.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn last_deleted_low_credit_is_scoped_per_user() {
        let (_dir, pool) = fresh_pool().await;
        insert_low_credit(&pool, "addrA", 1, Some(1_000_000)).await;
        assert_eq!(last_deleted_low_credit_at(&pool, "addrA").await.unwrap(), Some(1_000_000));
        assert_eq!(last_deleted_low_credit_at(&pool, "addrB").await.unwrap(), None);
    }

    // 1 HIP / 0.1 HIP in planck. Threshold is 0.5 HIP.
    const ABOVE_HALF_PLANCK: &str = "1000000000000000000";
    const BELOW_HALF_PLANCK: &str = "100000000000000000";

    async fn warning_unread_deleted(pool: &sqlx::SqlitePool, user: &str) -> (i64, i64) {
        sqlx::query_as::<_, (i64, i64)>(
            "SELECT is_unread, is_deleted FROM notifications \
             WHERE user_address = ? AND notification_subtype LIKE 'LowCreditWarning-%'",
        )
        .bind(user)
        .fetch_one(pool)
        .await
        .expect("warning row")
    }

    // H-016: topping up must retire the warning as READ, not deleted, so the
    // bell drops without starting the one-per-day throttle — a later dip the
    // same day can still notify.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn recovering_above_half_marks_low_credit_warning_read_not_deleted() {
        let (_dir, pool) = fresh_pool().await;
        insert_low_credit(&pool, "addrA", 0, None).await;
        insert_low_credit(&pool, "addrB", 0, None).await;

        let recovered = check_low_credit_notification_inner(&pool, "addrA", ABOVE_HALF_PLANCK)
            .await
            .expect("recover");
        assert!(!recovered.should_notify, "a recovered balance must not raise a new warning");

        let (unread, deleted) = warning_unread_deleted(&pool, "addrA").await;
        assert_eq!(unread, 0, "top-up must clear unread so the bell drops");
        assert_eq!(deleted, 0, "must not soft-delete — that starts the one-per-day throttle");
        assert_eq!(
            last_deleted_low_credit_at(&pool, "addrA").await.unwrap(),
            None,
            "unread-clear must not stamp last_deleted_low_credit_at",
        );

        let (other_unread, other_deleted) = warning_unread_deleted(&pool, "addrB").await;
        assert_eq!(other_unread, 1, "another account's warning must stay unread");
        assert_eq!(other_deleted, 0);

        let dip = check_low_credit_notification_inner(&pool, "addrA", BELOW_HALF_PLANCK).await.expect("dip");
        assert!(dip.should_notify, "a later dip the same day must still be able to notify");
    }

    // Pin against a naive unread-only active-count: opening the warning while
    // still low (is_unread=0, is_deleted=0, never recovered) must not spawn a
    // new row on the next check — that would fire on every route change.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn read_warning_while_still_low_does_not_renotify() {
        let (_dir, pool) = fresh_pool().await;
        insert_low_credit(&pool, "addrA", 0, None).await;

        let first = check_low_credit_notification_inner(&pool, "addrA", BELOW_HALF_PLANCK)
            .await
            .expect("first low");
        assert!(!first.should_notify, "an existing live warning already covers this dip");

        sqlx::query("UPDATE notifications SET is_unread = 0 WHERE user_address = 'addrA'")
            .execute(&pool)
            .await
            .expect("user marked the warning read");

        let again = check_low_credit_notification_inner(&pool, "addrA", BELOW_HALF_PLANCK)
            .await
            .expect("still low");
        assert!(
            !again.should_notify,
            "reading the warning while still low must not re-notify on the next check"
        );
    }

    // The other half of the `active_count > 0 && !above_half` relaxation: the
    // dip after a top-up is let through the active-count guard, so the ONLY
    // thing stopping it from firing again on the very next poll is the
    // fall-through resetting `above_half` to false. Without that reset the
    // user gets a fresh warning row on every route change.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn dip_after_a_top_up_notifies_once_not_on_every_check() {
        let (_dir, pool) = fresh_pool().await;
        insert_low_credit(&pool, "addrA", 0, None).await;

        check_low_credit_notification_inner(&pool, "addrA", ABOVE_HALF_PLANCK)
            .await
            .expect("top-up");

        let dip = check_low_credit_notification_inner(&pool, "addrA", BELOW_HALF_PLANCK).await.expect("dip");
        assert!(dip.should_notify, "the first dip after a top-up warns again");

        let again = check_low_credit_notification_inner(&pool, "addrA", BELOW_HALF_PLANCK)
            .await
            .expect("still low");
        assert!(
            !again.should_notify,
            "the dip must settle above_half back to false, or every later check raises another warning",
        );
    }

    // `mark_low_credit_warnings_read` runs on EVERY check with a healthy
    // balance, so a too-wide predicate silently marks the user's whole bell
    // read. The "credits just landed" row sits next to the warning in that
    // same bell — it is exactly what a widened UPDATE would swallow.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn top_up_only_retires_low_credit_warnings() {
        let (_dir, pool) = fresh_pool().await;
        insert_low_credit(&pool, "addrA", 0, None).await;
        insert_notification(&pool, "addrA", "Credits", "CreditsAdded-42").await;
        insert_notification(&pool, "addrA", "Files", "FileSyncComplete-7").await;

        check_low_credit_notification_inner(&pool, "addrA", ABOVE_HALF_PLANCK)
            .await
            .expect("top-up");

        for subtype in ["CreditsAdded-42", "FileSyncComplete-7"] {
            assert_eq!(
                unread_flag(&pool, "addrA", subtype).await,
                1,
                "{subtype} is not a low-credit warning and must stay unread after a top-up",
            );
        }
    }

    // "Mark as unread" is a real bell action (`mark_notification_unread`,
    // wired to the notification context menu and detail view). Clearing on
    // every healthy check — rather than on the low -> healthy crossing —
    // silently undoes the user on their next route change.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_steady_healthy_balance_does_not_re_read_a_reopened_warning() {
        let (_dir, pool) = fresh_pool().await;
        insert_low_credit(&pool, "addrA", 0, None).await;

        check_low_credit_notification_inner(&pool, "addrA", ABOVE_HALF_PLANCK)
            .await
            .expect("top-up");
        assert_eq!(warning_unread_deleted(&pool, "addrA").await.0, 0, "the crossing retires the warning");

        sqlx::query("UPDATE notifications SET is_unread = 1 WHERE user_address = 'addrA'")
            .execute(&pool)
            .await
            .expect("user reopened the warning from the bell");

        check_low_credit_notification_inner(&pool, "addrA", ABOVE_HALF_PLANCK)
            .await
            .expect("still healthy");
        assert_eq!(
            warning_unread_deleted(&pool, "addrA").await.0,
            1,
            "a steady healthy balance must leave the user's own unread state alone",
        );
    }

    async fn insert_notification(pool: &sqlx::SqlitePool, user: &str, kind: &str, subtype: &str) {
        sqlx::query(
            "INSERT INTO notifications (user_address, notification_type, notification_subtype, is_deleted, creation_time) \
             VALUES (?, ?, ?, 0, 1)",
        )
        .bind(user)
        .bind(kind)
        .bind(subtype)
        .execute(pool)
        .await
        .expect("insert");
    }

    async fn unread_flag(pool: &sqlx::SqlitePool, user: &str, subtype: &str) -> i64 {
        sqlx::query_as::<_, (i64,)>("SELECT is_unread FROM notifications WHERE user_address = ? AND notification_subtype = ?")
            .bind(user)
            .bind(subtype)
            .fetch_one(pool)
            .await
            .expect("notification row")
            .0
    }

    // -----------------------------------------------------------------------
    // Defensive credit-event timestamp / amount parsing
    // -----------------------------------------------------------------------

    #[test]
    fn parse_event_timestamp_accepts_rfc3339_and_epoch_millis() {
        // 2021-01-01T00:00:00Z = 1_609_459_200_000 ms.
        assert_eq!(parse_event_timestamp_ms("2021-01-01T00:00:00Z"), Some(1_609_459_200_000));
        assert_eq!(parse_event_timestamp_ms("1700000000000"), Some(1_700_000_000_000));
        // Negative epoch (pre-1970) is a valid i64, not silently zeroed.
        assert_eq!(parse_event_timestamp_ms("-5"), Some(-5));
    }

    #[test]
    fn parse_event_timestamp_rejects_garbage_instead_of_zeroing() {
        assert_eq!(parse_event_timestamp_ms(""), None);
        assert_eq!(parse_event_timestamp_ms("not-a-date"), None);
        assert_eq!(parse_event_timestamp_ms("12.5"), None);
    }

    #[test]
    fn parse_credit_amount_parses_unsigned_planck() {
        assert_eq!(parse_credit_amount_planck("5000000000000000000"), Some(5.0));
        assert_eq!(parse_credit_amount_planck("0"), Some(0.0));
        // Surrounding whitespace is tolerated (trimmed), unlike a sign/decimal.
        assert_eq!(parse_credit_amount_planck("  1000000000000000000  "), Some(1.0));
    }

    #[test]
    fn parse_credit_amount_rejects_signed_fractional_and_garbage() {
        // A digit-strip would mangle these; rejection is required:
        assert_eq!(parse_credit_amount_planck("-5"), None, "negative must not become +5");
        assert_eq!(parse_credit_amount_planck("1.5"), None, "fractional must not become 15");
        assert_eq!(parse_credit_amount_planck(""), None);
        assert_eq!(parse_credit_amount_planck("abc"), None);
        assert_eq!(parse_credit_amount_planck("12x34"), None);
    }

    // ── Held mass delete ────────────────────────────────────────────

    async fn held_rows(pool: &sqlx::SqlitePool) -> Vec<(String, String, String, String, String)> {
        sqlx::query_as("SELECT user_address, title_text, notification_subtype, link, link_text FROM notifications ORDER BY id")
            .fetch_all(pool)
            .await
            .expect("rows")
    }

    async fn files_notifications(pool: &sqlx::SqlitePool, owner: &str, enabled: bool) {
        crate::notifications::crud::set_preferences_inner(
            pool,
            owner,
            &[crate::notifications::crud::PreferenceUpdate { id: "files".into(), enabled }],
        )
        .await
        .expect("set preference");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_held_delete_is_saved_for_the_drive_owner_with_a_link_back_to_its_banner() {
        let (_dir, pool) = fresh_pool().await;

        let id = create_mass_delete_held_notification(&pool, "addrA", "Photo & Video", MassDeleteSide::Server, "150 files are missing")
            .await
            .expect("save");
        assert!(id.is_some());

        let rows = held_rows(&pool).await;
        assert_eq!(rows.len(), 1);
        let (user, title, subtype, link, link_text) = &rows[0];
        assert_eq!(user, "addrA");
        assert_eq!(title, "Large Delete Paused");
        assert_eq!(link_text, "Review", "it opens the banner to decide, not a file list");
        assert!(subtype.starts_with("FileSyncMassDeleteHeld-"), "{subtype}");
        assert_eq!(
            link, "/files?heldDelete=server&drive=Photo+%26+Video",
            "the drive and side the banner is keyed on, URL-encoded"
        );
    }

    /// The user's Files toggle is read in Rust, for the account that owns
    /// the drive.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn nothing_is_saved_when_the_owner_turned_files_notifications_off() {
        let (_dir, pool) = fresh_pool().await;
        files_notifications(&pool, "addrA", false).await;
        files_notifications(&pool, "addrB", true).await;

        let id = create_mass_delete_held_notification(&pool, "addrA", "Photos", MassDeleteSide::Local, "x")
            .await
            .expect("save");
        assert_eq!(id, None);
        assert!(held_rows(&pool).await.is_empty(), "another account's toggle does not count");

        create_mass_delete_held_notification(&pool, "addrB", "Photos", MassDeleteSide::Local, "x")
            .await
            .expect("save");
        let rows = held_rows(&pool).await;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].0, "addrB", "saved under the account it was raised for, never another");
    }

    // ── Cancelled share whose link stayed live ──────────────────────

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_live_cancelled_link_is_saved_with_a_way_to_revoke_it() {
        let (_dir, pool) = fresh_pool().await;

        let id = create_cancelled_share_link_live_notification(&pool, "addrA", "Holiday Photos")
            .await
            .expect("save");
        assert!(id.is_some());

        let (user, kind, title, subtype, link, link_text, description): (String, String, String, String, String, String, String) = sqlx::query_as(
            "SELECT user_address, notification_type, title_text, notification_subtype, link, link_text, description \
                 FROM notifications",
        )
        .fetch_one(&pool)
        .await
        .expect("one row");
        assert_eq!(user, "addrA");
        assert_eq!(kind, "Files", "a Files row, so the Files toggle governs it");
        assert_eq!(title, "Link Still Active");
        assert!(subtype.starts_with("ShareCancelledLinkLive-"), "{subtype}");
        assert_eq!(link, "/shares", "opens Shared Links, where the link is revoked");
        assert_eq!(link_text, "View Shared Links");
        assert!(description.contains("\u{201c}Holiday Photos\u{201d}"), "names the folder: {description}");
        assert!(description.contains("Revoke it from Shared Links"), "{description}");
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_live_cancelled_link_is_not_saved_when_files_notifications_are_off() {
        let (_dir, pool) = fresh_pool().await;
        files_notifications(&pool, "addrA", false).await;

        let id = create_cancelled_share_link_live_notification(&pool, "addrA", "Holiday Photos")
            .await
            .expect("save");

        assert_eq!(id, None);
        assert!(held_rows(&pool).await.is_empty());
    }

    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn an_empty_remote_is_saved_for_the_drive_owner_with_a_link_back_to_its_banner() {
        let (_dir, pool) = fresh_pool().await;

        let id = create_empty_remote_notification(&pool, "addrA", "Photo & Video", "Hippius has no files")
            .await
            .expect("save");
        assert!(id.is_some());

        let rows = held_rows(&pool).await;
        assert_eq!(rows.len(), 1);
        let (user, title, subtype, link, link_text) = &rows[0];
        assert_eq!(user, "addrA");
        assert_eq!(title, "Drive Empty on Hippius");
        assert_eq!(link_text, "Review");
        assert!(subtype.starts_with("FileSyncEmptyRemote-"), "{subtype}");
        assert_eq!(link, "/files?emptyDrive=1&drive=Photo+%26+Video");

        files_notifications(&pool, "addrB", false).await;
        let off = create_empty_remote_notification(&pool, "addrB", "Photos", "x").await.expect("save");
        assert_eq!(off, None, "the Files toggle is respected");
    }

    /// An unplugged disk is not a failed sync: Rust saves its own row,
    /// titled for what happened, under the Files toggle like the others.
    #[tokio::test(flavor = "multi_thread", worker_threads = 2)]
    async fn a_disconnected_drive_is_saved_as_drive_disconnected() {
        let (_dir, pool) = fresh_pool().await;

        let id = create_files_notification(&pool, "addrA", "Folder \"Photos\": reconnect", SyncNotificationOutcome::DriveDisconnected)
            .await
            .expect("save");
        assert!(id.is_some());
        let rows = held_rows(&pool).await;
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].1, "Drive Disconnected");
        assert!(rows[0].2.starts_with("FileSyncDriveDisconnected-"), "{}", rows[0].2);

        files_notifications(&pool, "addrB", false).await;
        let off = create_files_notification(&pool, "addrB", "x", SyncNotificationOutcome::DriveDisconnected)
            .await
            .expect("save");
        assert_eq!(off, None, "the Files toggle is respected");
    }
}
