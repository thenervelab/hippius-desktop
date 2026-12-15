//! Drive storage plans (`/api/drive/...`).
//!
//! The per-account storage subscriptions: a plan grants storage and is paid
//! in credits, or by card through Stripe Checkout which mints the credits
//! first. This is a separate rail from the Stripe credit top-ups in
//! `subscriptions.rs`, and from the plan `storage_overview.rs` derives for
//! the top-bar chip, which reads the top-up subscription. Nothing here
//! touches that chip.
//!
//! Every command forwards the API's JSON as-is, except that the catalogue
//! gains `included_people` per sharing plan ([`with_included_people`]) and
//! the card checkout's `checkout_url` must pass the payment-link check. A
//! refused write reaches the frontend as its reason only
//! ([`plan_write_error`]), never as the raw status line and body. The
//! shapes are owned by the frontend's `drive-plans.ts`, the same file the
//! console uses, so the two clients cannot drift on what a plan or a
//! subscription looks like.

use crate::api::client::{ApiClient, ApiError};
use crate::app_state::{AppState, SessionAccount};
use crate::error::AppError;
use serde_json::{Value, json};

const PLANS: &str = "/api/drive/plans/";
const SUBSCRIPTION: &str = "/api/drive/subscription/";
const HISTORY: &str = "/api/drive/subscription/history/";

fn client(state: &tauri::State<'_, AppState>) -> Result<ApiClient, AppError> {
    Ok(ApiClient::new(state.api_client.clone(), state.pool()?.clone()))
}

/// The plan catalogue. Public, and it changes about as often as pricing does.
///
/// Forwarded as the API sends it, with one field added per plan:
/// `included_people`, how many people one shared drive on that plan may hold
/// (see [`with_included_people`]).
#[tauri::command]
pub async fn get_drive_plans(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<Value, AppError> {
    let mut plans = client(&state)?.get::<Value>(PLANS, &account_id).await?;
    with_included_people(&mut plans);
    Ok(plans)
}

/// Add `included_people` to each plan that includes sharing, from
/// [`crate::billing::sharing_entitlement::people_per_drive`], so the plans
/// page can say how many people a plan includes without a copy of the
/// table in TypeScript. The catalogue does not report it. A field the API
/// already sends is left alone, so the catalogue wins once it carries one.
/// Takes the list bare or wrapped in `results`, like every reader of it.
pub(crate) fn with_included_people(plans: &mut Value) {
    let list = match plans {
        Value::Array(list) => list,
        Value::Object(map) => match map.get_mut("results") {
            Some(Value::Array(list)) => list,
            _ => return,
        },
        _ => return,
    };
    for plan in list.iter_mut().filter_map(Value::as_object_mut) {
        if plan.contains_key("included_people") {
            continue;
        }
        let people = plan
            .get("code")
            .and_then(Value::as_str)
            .and_then(crate::billing::sharing_entitlement::people_per_drive);
        if let Some(people) = people {
            plan.insert("included_people".into(), json!(people));
        }
    }
}

/// The account's drive subscription, or `{ "active": false }` when there is
/// none. Not having one is a normal state, so the API does not 404 it.
#[tauri::command]
pub async fn get_drive_subscription(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<Value, AppError> {
    Ok(client(&state)?.get::<Value>(SUBSCRIPTION, &account_id).await?)
}

/// Subscribe from no plan, paid from the credit balance. 402 when credits
/// are short, 409 when a plan already exists.
#[tauri::command]
pub async fn subscribe_drive_plan(
    state: tauri::State<'_, AppState>,
    account_id: SessionAccount,
    plan: String,
    period: Option<String>,
) -> Result<Value, AppError> {
    subscribe_drive_plan_with(&client(&state)?, &account_id, plan, period).await
}

/// [`subscribe_drive_plan`] against a given client, so a refusal's path to
/// the screen is testable against a mock API without a Tauri runtime.
pub async fn subscribe_drive_plan_with(
    client: &ApiClient,
    account_id: &SessionAccount,
    plan: String,
    period: Option<String>,
) -> Result<Value, AppError> {
    let body = json!({ "plan": plan, "period": period.unwrap_or_else(|| "monthly".into()) });
    client.post::<Value, _>(SUBSCRIPTION, &body, account_id).await.map_err(plan_write_error)
}

/// Upgrade or downgrade an existing plan. Refused if usage exceeds the target.
#[tauri::command]
pub async fn change_drive_plan(
    state: tauri::State<'_, AppState>,
    account_id: SessionAccount,
    plan: String,
    period: Option<String>,
) -> Result<Value, AppError> {
    change_drive_plan_with(&client(&state)?, &account_id, plan, period).await
}

/// [`change_drive_plan`] against a given client (see [`subscribe_drive_plan_with`]).
pub async fn change_drive_plan_with(
    client: &ApiClient,
    account_id: &SessionAccount,
    plan: String,
    period: Option<String>,
) -> Result<Value, AppError> {
    let body = json!({ "plan": plan, "period": period.unwrap_or_else(|| "monthly".into()) });
    client.patch::<Value, _>(SUBSCRIPTION, &body, account_id).await.map_err(plan_write_error)
}

/// Cancel, returning the account to the free plan. Store-billed plans are
/// refused with a 409 and have to be cancelled where they were bought.
#[tauri::command]
pub async fn cancel_drive_subscription(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<(), AppError> {
    cancel_drive_subscription_with(&client(&state)?, &account_id).await
}

/// [`cancel_drive_subscription`] against a given client (see [`subscribe_drive_plan_with`]).
pub async fn cancel_drive_subscription_with(client: &ApiClient, account_id: &SessionAccount) -> Result<(), AppError> {
    client.delete(SUBSCRIPTION, account_id).await.map_err(plan_write_error)
}

/// Pay a plan by card. The API answers with a Stripe Checkout URL; the plan
/// is bought with the credits once they are minted, and the card is kept to
/// fund renewals. Nothing is subscribed until then.
///
/// `return_to` is where Stripe sends the browser afterwards. The desktop
/// cannot receive that redirect, so callers point it at the console's plans
/// page and poll the intent from here instead.
#[tauri::command]
pub async fn start_drive_card_checkout(
    state: tauri::State<'_, AppState>,
    account_id: SessionAccount,
    plan: String,
    period: Option<String>,
    return_to: Option<String>,
) -> Result<Value, AppError> {
    start_drive_card_checkout_with(&client(&state)?, &account_id, plan, period, return_to).await
}

/// [`start_drive_card_checkout`] against a given client, so it is testable
/// against a mock API without a Tauri runtime.
///
/// The one exception to "forwarded as-is": the `checkout_url` the frontend
/// opens is checked to be a Stripe Checkout page first, and the whole answer
/// is refused otherwise ([`crate::billing::payment_link`]).
pub async fn start_drive_card_checkout_with(
    client: &ApiClient,
    account_id: &SessionAccount,
    plan: String,
    period: Option<String>,
    return_to: Option<String>,
) -> Result<Value, AppError> {
    let body = json!({
        "plan": plan,
        "period": period.unwrap_or_else(|| "monthly".into()),
        "payment": "card",
        "return_to": return_to,
    });
    let mut out = client.post::<Value, _>(SUBSCRIPTION, &body, account_id).await.map_err(plan_write_error)?;
    crate::billing::payment_link::check_payment_link_field(&mut out, "checkout_url")?;
    Ok(out)
}

/// Statuses on which the Drive API refuses a plan write for a reason of the
/// account's own: 400 (a stale or invalid request), 402 (the balance does not
/// cover the plan), 409 (a plan already exists, files do not fit a smaller
/// plan, or the plan is billed by a store), 422. 401 and 403 are left to the
/// session rule in `From<ApiError> for AppError`; 5xx stays a server failure.
const PLAN_REFUSAL_STATUSES: [u16; 4] = [400, 402, 409, 422];

/// Longest refusal reason passed to the screen; anything longer is not a
/// sentence written for the user.
const MAX_REFUSAL_CHARS: usize = 300;

/// The error a plan write reaches the frontend as. A refusal whose body
/// carries the API's `detail` sentence becomes [`AppError::PlanRefused`]
/// with that sentence, the reason the console shows for the same answer.
/// Every other failure converts as usual, so the screen keeps its own
/// generic text and never shows a status line or a raw body.
pub(crate) fn plan_write_error(err: ApiError) -> AppError {
    if let ApiError::Http { status, body } = &err
        && PLAN_REFUSAL_STATUSES.contains(status)
        && let Some(reason) = refusal_detail(body)
    {
        return AppError::PlanRefused(reason);
    }
    err.into()
}

/// The `detail` of a refusal body (`{"detail": "..."}`) when it reads as
/// one plain sentence: non-empty, at most [`MAX_REFUSAL_CHARS`], no control
/// characters, not markup.
fn refusal_detail(body: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(body).ok()?;
    let detail = parsed.get("detail")?.as_str()?.trim();
    let plain = !detail.is_empty() && detail.chars().count() <= MAX_REFUSAL_CHARS && !detail.chars().any(char::is_control) && !detail.contains('<');
    plain.then(|| detail.to_owned())
}

/// Progress of a card checkout: pending, paid (minting), fulfilled or failed.
#[tauri::command]
pub async fn get_drive_checkout_intent(state: tauri::State<'_, AppState>, account_id: SessionAccount, intent_id: String) -> Result<Value, AppError> {
    let intent_id = crate::utils::url_segment::segment(&intent_id)?;
    let path = format!("{SUBSCRIPTION}checkout/{intent_id}/");
    Ok(client(&state)?.get::<Value>(&path, &account_id).await?)
}

/// Every charge and change on the drive plan, newest first.
///
/// A 404 is not an error here: it is what the API returns until the endpoint
/// ships, and what a brand-new account with no ledger may return after. Both
/// read as "nothing yet", which is true either way.
#[tauri::command]
pub async fn get_drive_subscription_history(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<Value, AppError> {
    match client(&state)?.get::<Value>(HISTORY, &account_id).await {
        Ok(v) => Ok(v),
        Err(ApiError::Http { status: 404, .. }) => Ok(json!({ "results": [] })),
        Err(e) => Err(e.into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn http(status: u16, body: &str) -> ApiError {
        ApiError::Http {
            status,
            body: body.to_owned(),
        }
    }

    /// The API's own reason for refusing a plan write reaches the screen, as
    /// it does in the console: a short balance, files that do not fit.
    #[test]
    fn a_refusal_with_a_reason_carries_only_that_reason() {
        for status in PLAN_REFUSAL_STATUSES {
            let err = plan_write_error(http(status, r#"{"detail": "  Your usage exceeds the target plan.  "}"#));
            match err {
                AppError::PlanRefused(reason) => assert_eq!(reason, "Your usage exceeds the target plan."),
                other => panic!("{status}: {other:?}"),
            }
        }
    }

    /// No readable sentence, a session problem, a 403 or a server failure:
    /// never `PlanRefused`, so the screen keeps its own text.
    #[test]
    fn anything_else_is_not_a_plan_refusal() {
        let long = format!(r#"{{"detail": "{}"}}"#, "x".repeat(MAX_REFUSAL_CHARS + 1));
        for body in [
            "",
            "not json",
            r#"{"detail": ""}"#,
            r#"{"detail": 42}"#,
            r#"{"plan": ["Unknown plan."]}"#,
            r#"{"detail": "line one\nline two"}"#,
            r#"{"detail": "<html>bad gateway</html>"}"#,
            long.as_str(),
        ] {
            let err = plan_write_error(http(409, body));
            assert!(matches!(err, AppError::Api { status: 409, .. }), "{body}: {err:?}");
        }
        let reason = r#"{"detail": "Nope."}"#;
        assert!(matches!(plan_write_error(http(401, reason)), AppError::SessionRejected));
        assert!(matches!(plan_write_error(http(403, reason)), AppError::Api { status: 403, .. }));
        assert!(matches!(plan_write_error(http(502, reason)), AppError::Api { status: 502, .. }));
        assert!(matches!(plan_write_error(ApiError::NoToken), AppError::SessionRejected));
    }

    #[test]
    fn each_sharing_plan_says_how_many_people_it_includes() {
        let mut plans = json!([
            { "code": "free" }, { "code": "solo" }, { "code": "duo" }, { "code": "max" }, { "code": "scale" }
        ]);
        with_included_people(&mut plans);
        let people: Vec<Option<u64>> = plans
            .as_array()
            .unwrap()
            .iter()
            .map(|p| p.get("included_people").and_then(Value::as_u64))
            .collect();
        assert_eq!(people, vec![None, None, Some(3), Some(8), Some(20)]);
    }

    #[test]
    fn a_wrapped_list_is_decorated_too() {
        let mut plans = json!({ "results": [{ "code": "max" }] });
        with_included_people(&mut plans);
        assert_eq!(plans["results"][0]["included_people"], 8);
    }

    /// Once the catalogue reports the number itself, it is the one shown.
    #[test]
    fn the_catalogues_own_number_wins() {
        let mut plans = json!([{ "code": "duo", "included_people": 4 }]);
        with_included_people(&mut plans);
        assert_eq!(plans[0]["included_people"], 4);
    }

    #[test]
    fn an_unexpected_shape_is_passed_through_untouched() {
        for body in [json!(null), json!("plans"), json!({ "detail": "x" }), json!([1, "duo"])] {
            let mut plans = body.clone();
            with_included_people(&mut plans);
            assert_eq!(plans, body);
        }
    }
}
