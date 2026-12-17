//! A one-off card top up of the account balance, at any amount the card
//! rail takes (`/api/billing/stripe/create-checkout-session/`), the same
//! call Drive web's Top up makes.
//!
//! The API answers with a Stripe Checkout page; the credits are minted by
//! Stripe's webhook once it is paid, so nothing is granted here. The
//! `checkout_url` must pass [`crate::billing::payment_link`] before the
//! frontend may open it, like every other payment link.

use crate::api::client::ApiClient;
use crate::app_state::{AppState, SessionAccount};
use crate::billing::payment_link::check_payment_link_field;
use crate::error::AppError;
use serde_json::{Value, json};
use tracing::info;

const CHECKOUT_SESSION: &str = "/api/billing/stripe/create-checkout-session/";

/// Stripe's floor and ceiling for a card top up, in whole cents, as the API
/// enforces them.
pub const CARD_TOP_UP_MIN_CENTS: u64 = 1_000;
pub const CARD_TOP_UP_MAX_CENTS: u64 = 1_000_000;

/// The amount the API takes, `"25.00"`, from what the person typed, or a
/// sentence saying what is wrong with it. Whole cents only: "12.345" is
/// refused rather than rounded, because the card would be charged an amount
/// nobody typed.
pub fn card_top_up_amount(raw: &str) -> Result<String, AppError> {
    let text = raw.trim().trim_start_matches('$').trim();
    let invalid = || AppError::Validation("Enter an amount in dollars, like 25 or 25.50.".into());
    let (whole, frac) = match text.split_once('.') {
        Some((_, "")) => return Err(invalid()),
        Some((w, f)) => (w, f),
        None => (text, ""),
    };
    if whole.is_empty() || !whole.bytes().all(|b| b.is_ascii_digit()) || whole.len() > 7 {
        return Err(invalid());
    }
    if frac.len() > 2 || !frac.bytes().all(|b| b.is_ascii_digit()) {
        return Err(invalid());
    }
    let dollars: u64 = whole.parse().map_err(|_| invalid())?;
    let cents_part: u64 = if frac.is_empty() {
        0
    } else {
        format!("{frac:0<2}").parse().map_err(|_| invalid())?
    };
    let cents = dollars * 100 + cents_part;
    if cents < CARD_TOP_UP_MIN_CENTS {
        return Err(AppError::Validation("A card top up is at least $10.".into()));
    }
    if cents > CARD_TOP_UP_MAX_CENTS {
        return Err(AppError::Validation("A card top up is at most $10,000.".into()));
    }
    Ok(format!("{}.{:02}", cents / 100, cents % 100))
}

/// Start a card top up: answers `{ checkout_url, .. }` with a checked Stripe
/// link. `return_to` is where Stripe sends the browser afterwards (the
/// desktop cannot receive the redirect, so callers pass Drive web's Billing
/// page and read the balance again when the window comes back).
#[tauri::command]
pub async fn start_card_top_up(
    state: tauri::State<'_, AppState>,
    account_id: SessionAccount,
    amount: String,
    return_to: Option<String>,
) -> Result<Value, AppError> {
    let client = ApiClient::new(state.api_client.clone(), state.pool()?.clone());
    start_card_top_up_with(&client, &account_id, &amount, return_to).await
}

/// [`start_card_top_up`] against a given client, testable without Tauri.
pub async fn start_card_top_up_with(
    client: &ApiClient,
    account_id: &SessionAccount,
    amount: &str,
    return_to: Option<String>,
) -> Result<Value, AppError> {
    let amount = card_top_up_amount(amount)?;
    info!(amount = %amount, "Starting a card top up");
    let back = |outcome: &str| {
        return_to.as_deref().map(|base| {
            let sep = if base.contains('?') { '&' } else { '?' };
            format!("{base}{sep}topup={outcome}")
        })
    };
    let body = json!({
        "amount": amount,
        "success_url": back("success"),
        "cancel_url": back("cancel"),
    });
    let mut out = client.post::<Value, _>(CHECKOUT_SESSION, &body, account_id).await?;
    check_payment_link_field(&mut out, "checkout_url")?;
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_dollars_to_the_cent() {
        assert_eq!(card_top_up_amount("25").unwrap(), "25.00");
        assert_eq!(card_top_up_amount(" $25.5 ").unwrap(), "25.50");
        assert_eq!(card_top_up_amount("10.00").unwrap(), "10.00");
        assert_eq!(card_top_up_amount("10000").unwrap(), "10000.00");
    }

    #[test]
    fn refuses_what_stripe_would_and_what_nobody_typed() {
        for bad in [
            "9.99", "10000.01", "0", "", "abc", "12.345", "-20", "1e3", "25.", ".5", "20,00", "99999999",
        ] {
            assert!(card_top_up_amount(bad).is_err(), "{bad:?} must be refused");
        }
    }

    #[test]
    fn says_the_limits_in_its_refusal() {
        let low = card_top_up_amount("5").unwrap_err().to_string();
        assert!(low.contains("$10"), "{low}");
        let high = card_top_up_amount("20000").unwrap_err().to_string();
        assert!(high.contains("$10,000"), "{high}");
    }
}
