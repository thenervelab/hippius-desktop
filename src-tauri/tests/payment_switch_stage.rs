//! Switching how a Drive plan is paid: where a switch stands
//! (`switch_stage`) in every state, what step 1 leaves behind, what it
//! refuses, the wire shape the page reads, and the overview's reminder
//! against a real SQLite. Pure rules through the public API.

use serde_json::{Value, json};
use sqlx::SqlitePool;

use tauri_project_lib::billing::payment_switch::{
    CANCEL_SETTLE_MS, CHAIN_CANCEL_WAIT_MS, Funding, MAX_AGE_MS, PaymentSwitch, Stage, SwitchView, refuse_start, remind_if_ended,
    switch_after_cancel, switch_key, switch_stage,
};
use tauri_project_lib::utils::preferences::{get_user_preference_internal, save_user_preference_internal};

const END: &str = "2026-12-16T12:00:00+00:00";
const T0: i64 = 1_796_119_200_000; // 2026-12-01T10:00:00Z

fn card_plan() -> Value {
    json!({
        "active": true, "plan": "solo", "plan_name": "Starter", "funding": "card",
        "managed_by": "console", "billed_by": "backend", "period_end": END,
        "cancel_at_period_end": false,
    })
}

fn with(mut v: Value, key: &str, value: Value) -> Value {
    v[key] = value;
    v
}

fn to_balance() -> PaymentSwitch {
    switch_after_cancel(Funding::Credits, &card_plan(), T0)
}

#[test]
fn step_one_on_a_backend_plan_runs_to_the_period_end() {
    let sw = to_balance();
    assert_eq!(sw.plan, "solo");
    assert_eq!(sw.plan_name, "Starter");
    assert_eq!(sw.ends_at.as_deref(), Some(END));
    assert!(!sw.ends_now);
}

#[test]
fn step_one_on_a_chain_plan_ends_now() {
    let chain = json!({ "active": true, "plan": "solo", "funding": "card", "subscription_id": 7 });
    let sw = switch_after_cancel(Funding::Credits, &chain, T0);
    assert!(sw.ends_now);
    assert_eq!(sw.ends_at, None);
    assert_eq!(switch_stage(&sw, &chain, T0 + 1_000), Stage::Ending);
    assert_eq!(switch_stage(&sw, &json!({ "active": false }), T0 + 5_000), Stage::Ended);
    // A chain cancel that never lands is let go.
    assert_eq!(switch_stage(&sw, &chain, T0 + CHAIN_CANCEL_WAIT_MS + 1), Stage::Stale);
}

#[test]
fn step_two_waits_while_the_cancelled_plan_runs() {
    let cancelled = with(card_plan(), "cancel_at_period_end", json!(true));
    assert_eq!(
        switch_stage(&to_balance(), &cancelled, T0),
        Stage::Waiting {
            ends_at: Some(END.into()),
            due: false
        }
    );
    let after = chrono::DateTime::parse_from_rfc3339(END).unwrap().timestamp_millis() + 1;
    assert_eq!(
        switch_stage(&to_balance(), &cancelled, after),
        Stage::Waiting {
            ends_at: Some(END.into()),
            due: true
        }
    );
}

#[test]
fn waits_while_the_read_from_before_step_one_has_not_caught_up() {
    assert_eq!(
        switch_stage(&to_balance(), &card_plan(), T0 + 1_000),
        Stage::Waiting {
            ends_at: Some(END.into()),
            due: false
        }
    );
}

#[test]
fn the_period_ending_between_the_steps_opens_step_two() {
    let free = with(with(card_plan(), "plan", json!("free")), "funding", json!("credits"));
    assert_eq!(switch_stage(&to_balance(), &free, T0 + 20 * 86_400_000), Stage::Ended);
    assert_eq!(switch_stage(&to_balance(), &json!({ "active": false }), T0), Stage::Ended);
    let no_tier = with(card_plan(), "entitlement_state", json!("no_free_tier"));
    assert_eq!(switch_stage(&to_balance(), &no_tier, T0), Stage::Ended);
}

#[test]
fn done_once_a_paid_plan_is_held_again_by_how_it_is_really_paid() {
    let mut sw = to_balance();
    sw.saw_ended = true;
    let on_balance = with(card_plan(), "funding", json!("credits"));
    assert_eq!(switch_stage(&sw, &on_balance, T0), Stage::Done { funding: Funding::Credits });
    let mut started = to_balance();
    started.subscribing = true;
    assert_eq!(
        switch_stage(&started, &card_plan(), T0 + CANCEL_SETTLE_MS + 1),
        Stage::Done { funding: Funding::Card }
    );
}

#[test]
fn stale_once_undone_or_too_old_or_another_plan_ends() {
    assert_eq!(switch_stage(&to_balance(), &card_plan(), T0 + CANCEL_SETTLE_MS + 1), Stage::Stale);
    let cancelled = with(card_plan(), "cancel_at_period_end", json!(true));
    assert_eq!(switch_stage(&to_balance(), &cancelled, T0 + MAX_AGE_MS + 1), Stage::Stale);
    let other = with(cancelled, "plan", json!("duo"));
    assert_eq!(switch_stage(&to_balance(), &other, T0), Stage::Stale);
}

#[test]
fn step_one_is_refused_where_it_cannot_switch() {
    assert_eq!(refuse_start(Funding::Credits, &card_plan()), None);
    assert_eq!(refuse_start(Funding::Card, &card_plan()), Some("This plan is already paid by card."));
    let balance = with(card_plan(), "funding", json!("credits"));
    assert_eq!(refuse_start(Funding::Card, &balance), None);
    assert_eq!(
        refuse_start(Funding::Credits, &balance),
        Some("This plan is already paid from Account Balance.")
    );
    assert!(refuse_start(Funding::Credits, &with(card_plan(), "cancel_at_period_end", json!(true))).is_some());
    assert!(refuse_start(Funding::Credits, &with(card_plan(), "managed_by", json!("app_store"))).is_some());
    assert!(refuse_start(Funding::Credits, &json!({ "active": true, "plan": "free" })).is_some());
}

#[test]
fn the_view_serializes_as_the_frontend_reads_it() {
    let view = SwitchView {
        switch: Some(to_balance()),
        stage: Stage::Waiting {
            ends_at: Some(END.into()),
            due: false,
        },
    };
    let v = serde_json::to_value(&view).unwrap();
    assert_eq!(v["stage"], json!({ "kind": "waiting", "endsAt": END, "due": false }));
    assert_eq!(v["switch"]["to"], json!("credits"));
    assert_eq!(v["switch"]["planName"], json!("Starter"));
    assert_eq!(
        serde_json::to_value(Stage::Done { funding: Funding::Card }).unwrap(),
        json!({ "kind": "done", "funding": "card" })
    );
    assert_eq!(serde_json::to_value(Stage::None).unwrap(), json!({ "kind": "none" }));
}

async fn pool() -> SqlitePool {
    let pool = SqlitePool::connect("sqlite::memory:").await.unwrap();
    sqlx::query("CREATE TABLE user_preferences (preference_key TEXT PRIMARY KEY, preference_value TEXT NOT NULL, updated_at INTEGER)")
        .execute(&pool)
        .await
        .unwrap();
    sqlx::query(
        "CREATE TABLE notifications (id INTEGER PRIMARY KEY AUTOINCREMENT, user_address TEXT NOT NULL, notification_type TEXT, \
         notification_subtype TEXT, title_text TEXT, description TEXT, link_text TEXT, link TEXT, is_unread INTEGER DEFAULT 1, \
         creation_time INTEGER, is_deleted INTEGER DEFAULT 0, deleted_at INTEGER, release_notes TEXT)",
    )
    .execute(&pool)
    .await
    .unwrap();
    pool
}

async fn stored(pool: &SqlitePool, account: &str) -> Option<PaymentSwitch> {
    get_user_preference_internal(pool, &switch_key(account))
        .await
        .unwrap()
        .and_then(|raw| serde_json::from_str(&raw).ok())
}

#[tokio::test]
async fn the_reminder_notes_the_end_once_and_never_forgets_the_switch() {
    let pool = pool().await;
    let mut sw = to_balance();
    sw.started_at = chrono::Utc::now().timestamp_millis();
    save_user_preference_internal(&pool, &switch_key("5Acct"), &serde_json::to_string(&sw).unwrap())
        .await
        .unwrap();
    // Still running: nothing written.
    let cancelled = with(card_plan(), "cancel_at_period_end", json!(true));
    remind_if_ended(&pool, "5Acct", &cancelled).await.unwrap();
    assert!(!stored(&pool, "5Acct").await.unwrap().saw_ended);
    // Ended: noted once, and the switch kept for the page.
    let free = with(card_plan(), "plan", json!("free"));
    remind_if_ended(&pool, "5Acct", &free).await.unwrap();
    remind_if_ended(&pool, "5Acct", &free).await.unwrap();
    assert!(stored(&pool, "5Acct").await.unwrap().saw_ended);
    let (n,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM notifications").fetch_one(&pool).await.unwrap();
    assert_eq!(n, 1);
    // Step 2 landed: the reminder writes nothing more and keeps the switch.
    let on_balance = with(card_plan(), "funding", json!("credits"));
    remind_if_ended(&pool, "5Acct", &on_balance).await.unwrap();
    assert!(stored(&pool, "5Acct").await.is_some());
    // Per account: another account has none.
    assert_eq!(stored(&pool, "5Other").await, None);
}

#[tokio::test]
async fn an_unreadable_row_is_no_switch_and_raises_nothing() {
    let pool = pool().await;
    save_user_preference_internal(&pool, &switch_key("5Acct"), "{broken").await.unwrap();
    let free = with(card_plan(), "plan", json!("free"));
    remind_if_ended(&pool, "5Acct", &free).await.unwrap();
    let (n,): (i64,) = sqlx::query_as("SELECT COUNT(*) FROM notifications").fetch_one(&pool).await.unwrap();
    assert_eq!(n, 0);
}
