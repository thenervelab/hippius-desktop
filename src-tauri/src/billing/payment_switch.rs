//! Switching how a Drive plan is paid, in two steps.
//!
//! The API cannot move a plan to the other payment method and start the new
//! one at the period's end, and it holds one plan per account ("Already has
//! a plan", 409). So a switch is: step 1 cancels the plan held (`DELETE`,
//! which a backend-billed plan runs to its period's end and a chain-billed
//! one ends at once), then step 2 subscribes again with the other method
//! once the old plan has ended, through the plans page's own subscribe (the
//! balance) or card checkout (Stripe). Nothing is charged twice: the API
//! refuses step 2 until then.
//!
//! Nothing on the subscription says a cancel was the first half of a switch,
//! so the switch is kept here, per account, in `user_preferences`
//! ([`switch_key`]), and [`switch_stage`] reads the subscription to say where
//! it stands. The storage overview's poll calls [`remind_if_ended`], which
//! raises one notification when the old plan has ended without step 2.
//!
//! Drive web keeps the same switch in the browser (`src/lib/plans/switch-payment.ts`);
//! the stages and their words are the same in both apps.
//!
//! Tested through the public API in `tests/payment_switch_stage.rs` (every
//! stage, the reminder), `tests/payment_switch_mock.rs` (step 1 against a
//! stand-in API) and `tests/local_db_commands.rs` (the notification).

use crate::api::client::ApiClient;
use crate::app_state::{AppState, SessionAccount};
use crate::error::AppError;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const SUBSCRIPTION: &str = "/api/drive/subscription/";

/// How long a chain cancel is waited for before the switch is let go.
pub const CHAIN_CANCEL_WAIT_MS: i64 = 10 * 60_000;
/// How long a backend cancel just accepted may still read as renewing.
pub const CANCEL_SETTLE_MS: i64 = 2 * 60_000;
/// A switch nobody finished is forgotten after this long.
pub const MAX_AGE_MS: i64 = 62 * 24 * 60 * 60_000;

/// How a plan is paid, as the API names it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Funding {
    Credits,
    Card,
}

impl Funding {
    fn parse(value: &str) -> Result<Self, AppError> {
        match value {
            "credits" => Ok(Self::Credits),
            "card" => Ok(Self::Card),
            _ => Err(AppError::Validation("Choose card or Account Balance.".into())),
        }
    }

    /// How a subscription is paid today: `card` only when it says so.
    fn of(sub: &Value) -> Self {
        if sub.get("funding").and_then(Value::as_str) == Some("card") {
            Self::Card
        } else {
            Self::Credits
        }
    }
}

/// A switch whose step 1 the API accepted.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PaymentSwitch {
    /// The method step 2 subscribes with.
    pub to: Funding,
    /// The plan code to subscribe to again.
    pub plan: String,
    /// The plan's name, for the reminder ("Starter").
    pub plan_name: String,
    /// When the cancelled plan ends (RFC 3339); none when it ends at once.
    pub ends_at: Option<String>,
    /// The cancel ends the plan now (chain-billed), not at the period's end.
    pub ends_now: bool,
    /// When step 1 was accepted, ms since the epoch.
    pub started_at: i64,
    /// The old plan was seen to have ended.
    #[serde(default)]
    pub saw_ended: bool,
    /// Step 2 was started from the banner.
    #[serde(default)]
    pub subscribing: bool,
}

/// Where a switch stands. Serialized as `{ "kind": "waiting", ... }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Stage {
    /// No switch.
    None,
    /// The switch no longer applies (undone, too old): forgotten.
    Stale,
    /// Step 1 done, the old plan still runs. Step 2 waits for `ends_at`.
    Waiting {
        #[serde(rename = "endsAt")]
        ends_at: Option<String>,
        /// The end date has passed but the plan still reads as held.
        due: bool,
    },
    /// A chain cancel not confirmed yet.
    Ending,
    /// The old plan has ended: step 2 is open.
    Ended,
    /// Step 2 landed: the plan is paid with `funding` now.
    Done { funding: Funding },
}

/// What the plans page reads: the switch, and where it stands.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SwitchView {
    pub switch: Option<PaymentSwitch>,
    pub stage: Stage,
}

/// The `user_preferences` key, per account.
pub fn switch_key(account_id: &str) -> String {
    format!("drive_payment_switch:{account_id}")
}

/// The account holds a paid plan: active, granted, and not Free.
fn holds_paid_plan(sub: &Value) -> bool {
    sub.get("active").and_then(Value::as_bool) == Some(true)
        && sub.get("entitlement_state").and_then(Value::as_str) != Some("no_free_tier")
        && sub.get("plan").and_then(Value::as_str).is_some_and(|p| !p.is_empty() && p != "free")
}

fn plan_of(sub: &Value) -> Option<&str> {
    sub.get("plan").and_then(Value::as_str)
}

fn millis(iso: &str) -> Option<i64> {
    chrono::DateTime::parse_from_rfc3339(iso).ok().map(|d| d.timestamp_millis())
}

/// Where a switch stands, from the switch and the subscription as read now.
/// Pure: every state, the period ending between the steps included, is
/// tested without the API.
pub fn switch_stage(sw: &PaymentSwitch, sub: &Value, now_ms: i64) -> Stage {
    if now_ms - sw.started_at > MAX_AGE_MS {
        return Stage::Stale;
    }
    if !holds_paid_plan(sub) {
        return Stage::Ended;
    }
    let same_plan = plan_of(sub) == Some(sw.plan.as_str());
    if sub.get("cancel_at_period_end").and_then(Value::as_bool) == Some(true) {
        if !same_plan {
            return Stage::Stale;
        }
        let ends_at = sub
            .get("period_end")
            .and_then(Value::as_str)
            .map(str::to_owned)
            .or_else(|| sw.ends_at.clone());
        let due = ends_at.as_deref().and_then(millis).is_some_and(|end| now_ms >= end);
        return Stage::Waiting { ends_at, due };
    }
    if sw.saw_ended || (sw.subscribing && same_plan) {
        return Stage::Done { funding: Funding::of(sub) };
    }
    if sw.ends_now && same_plan && now_ms - sw.started_at < CHAIN_CANCEL_WAIT_MS {
        return Stage::Ending;
    }
    if !sw.ends_now && same_plan && now_ms - sw.started_at < CANCEL_SETTLE_MS {
        return Stage::Waiting {
            ends_at: sw.ends_at.clone(),
            due: false,
        };
    }
    Stage::Stale
}

/// The switch step 1 leaves behind, from the subscription it cancelled.
pub fn switch_after_cancel(to: Funding, sub: &Value, now_ms: i64) -> PaymentSwitch {
    let backend = sub.get("billed_by").and_then(Value::as_str) == Some("backend");
    let plan = plan_of(sub).unwrap_or_default().to_owned();
    let plan_name = sub.get("plan_name").and_then(Value::as_str).map_or_else(|| plan.clone(), str::to_owned);
    PaymentSwitch {
        to,
        plan,
        plan_name,
        ends_at: if backend {
            sub.get("period_end").and_then(Value::as_str).map(str::to_owned)
        } else {
            None
        },
        ends_now: !backend,
        started_at: now_ms,
        saw_ended: false,
        subscribing: false,
    }
}

/// Why step 1 may not start on this subscription, in the user's words.
pub fn refuse_start(to: Funding, sub: &Value) -> Option<&'static str> {
    if !holds_paid_plan(sub) {
        return Some("There is no paid plan to switch.");
    }
    if sub.get("managed_by").and_then(Value::as_str).is_some_and(|m| m != "console") {
        return Some("This plan is managed in an app store and has to be changed there.");
    }
    if sub.get("cancel_at_period_end").and_then(Value::as_bool) == Some(true) {
        return Some("This plan is already set to end.");
    }
    if Funding::of(sub) == to {
        return Some(match to {
            Funding::Card => "This plan is already paid by card.",
            Funding::Credits => "This plan is already paid from Account Balance.",
        });
    }
    None
}

async fn read_switch(pool: &sqlx::SqlitePool, account_id: &str) -> Result<Option<PaymentSwitch>, AppError> {
    let stored = crate::utils::preferences::get_user_preference_internal(pool, &switch_key(account_id)).await?;
    // An unreadable row is no switch, not an error the page has to show.
    Ok(stored.and_then(|raw| serde_json::from_str::<PaymentSwitch>(&raw).ok()))
}

async fn write_switch(pool: &sqlx::SqlitePool, account_id: &str, sw: Option<&PaymentSwitch>) -> Result<(), AppError> {
    let key = switch_key(account_id);
    if let Some(sw) = sw {
        let raw = serde_json::to_string(sw).map_err(|e| AppError::Validation(e.to_string()))?;
        return crate::utils::preferences::save_user_preference_internal(pool, &key, &raw).await;
    }
    sqlx::query("DELETE FROM user_preferences WHERE preference_key = ?")
        .bind(&key)
        .execute(pool)
        .await?;
    Ok(())
}

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn client(state: &tauri::State<'_, AppState>) -> Result<ApiClient, AppError> {
    Ok(ApiClient::new(state.api_client.clone(), state.pool()?.clone()))
}

/// The account's switch, if one is under way, and where it stands.
#[tauri::command]
pub async fn get_drive_payment_switch(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<SwitchView, AppError> {
    get_payment_switch_with(&client(&state)?, state.pool()?, &account_id, now_ms()).await
}

/// [`get_drive_payment_switch`] against a given client, testable without Tauri.
pub async fn get_payment_switch_with(
    api: &ApiClient,
    pool: &sqlx::SqlitePool,
    account_id: &SessionAccount,
    now_ms: i64,
) -> Result<SwitchView, AppError> {
    // A read only: it changes nothing. Forgetting a stale or finished switch
    // is the page's call (`clear_drive_payment_switch`), and noting that the
    // old plan ended is the overview's (`remind_if_ended`).
    let Some(sw) = read_switch(pool, account_id.as_str()).await? else {
        return Ok(SwitchView {
            switch: None,
            stage: Stage::None,
        });
    };
    let sub = api.get::<Value>(SUBSCRIPTION, account_id).await?;
    let stage = switch_stage(&sw, &sub, now_ms);
    Ok(SwitchView { switch: Some(sw), stage })
}

/// Step 1: cancel the plan held, to subscribe again paid with `to`.
///
/// Reads the subscription first, refuses what cannot be switched (no paid
/// plan, one set to end already, one already paid that way, one managed in
/// an app store) and a second switch while one is under way, then cancels
/// it and keeps the switch. Nothing is charged.
#[tauri::command]
pub async fn start_drive_payment_switch(state: tauri::State<'_, AppState>, account_id: SessionAccount, to: String) -> Result<SwitchView, AppError> {
    start_payment_switch_with(&client(&state)?, state.pool()?, &account_id, &to, now_ms()).await
}

/// [`start_drive_payment_switch`] against a given client, testable without
/// Tauri. A refusal sends no cancel.
pub async fn start_payment_switch_with(
    api: &ApiClient,
    pool: &sqlx::SqlitePool,
    account_id: &SessionAccount,
    to: &str,
    now_ms: i64,
) -> Result<SwitchView, AppError> {
    let to = Funding::parse(to)?;
    let sub = api.get::<Value>(SUBSCRIPTION, account_id).await?;
    if let Some(existing) = read_switch(pool, account_id.as_str()).await? {
        // One switch at a time: a second step 1 is refused while the first
        // still applies; a stale one is simply replaced.
        if !matches!(switch_stage(&existing, &sub, now_ms), Stage::Stale) {
            return Err(AppError::Validation("A payment switch is already under way.".into()));
        }
    }
    if let Some(reason) = refuse_start(to, &sub) {
        return Err(AppError::Validation(reason.into()));
    }
    api.delete(SUBSCRIPTION, account_id).await?;
    let sw = switch_after_cancel(to, &sub, now_ms);
    write_switch(pool, account_id.as_str(), Some(&sw)).await?;
    let stage = if sw.ends_now {
        Stage::Ending
    } else {
        Stage::Waiting {
            ends_at: sw.ends_at.clone(),
            due: false,
        }
    };
    Ok(SwitchView { switch: Some(sw), stage })
}

/// Step 2 was started from the banner: a paid plan held from here on is it.
#[tauri::command]
pub async fn mark_drive_payment_switch_subscribing(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<(), AppError> {
    let pool = state.pool()?;
    if let Some(mut sw) = read_switch(pool, account_id.as_str()).await? {
        sw.subscribing = true;
        write_switch(pool, account_id.as_str(), Some(&sw)).await?;
    }
    Ok(())
}

/// Forget the switch: undone (the plan resumed) or dropped (Not now).
#[tauri::command]
pub async fn clear_drive_payment_switch(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<(), AppError> {
    write_switch(state.pool()?, account_id.as_str(), None).await
}

/// From the storage overview's poll: once the old plan has ended without
/// step 2, note it on the switch (so a plan held again later reads as step 2
/// done, not as an undo) and raise one notification saying so. Nothing else
/// is written here: a finished or stale switch stays until the page has
/// shown it and cleared it. Errors are the caller's to log.
pub async fn remind_if_ended(pool: &sqlx::SqlitePool, account_id: &str, sub: &Value) -> Result<(), AppError> {
    let Some(mut sw) = read_switch(pool, account_id).await? else {
        return Ok(());
    };
    if switch_stage(&sw, sub, now_ms()) != Stage::Ended {
        return Ok(());
    }
    if !sw.saw_ended {
        sw.saw_ended = true;
        write_switch(pool, account_id, Some(&sw)).await?;
    }
    crate::notifications::credits::ensure_payment_switch_notification(pool, account_id, &sw).await
}
