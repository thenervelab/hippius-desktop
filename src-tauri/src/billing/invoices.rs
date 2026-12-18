//! The account's invoices and what they carry (`/api/billing/invoices/`,
//! `/api/billing/profile/`), the Invoices and Billing details tabs of
//! Storage & Plan, as Drive web shows them.
//!
//! The list and the profile are forwarded as the API sends them. Two things
//! are decided here: which profile fields may be written (only the ones the
//! invoices print, each trimmed and bounded), and where an invoice PDF may be
//! saved (the path the save dialog returned, written whole or not at all).

use crate::api::client::ApiClient;
use crate::app_state::{AppState, SessionAccount};
use crate::chat::attachments::{validate_destination, write_attachment};
use crate::error::AppError;
use serde_json::{Map, Value, json};

const INVOICES: &str = "/api/billing/invoices/";
const PROFILE: &str = "/api/billing/profile/";
/// An invoice is a page or two; anything near this is not one.
const MAX_INVOICE_PDF_BYTES: usize = 20 * 1024 * 1024;
const MAX_PAGE_SIZE: u32 = 100;

/// The fields the invoices print, and the longest each may be.
const PROFILE_FIELDS: &[(&str, usize)] = &[
    ("company_name", 200),
    ("address_line1", 200),
    ("address_line2", 200),
    ("city", 100),
    ("postal_code", 32),
    ("region", 100),
    ("country", 2),
    ("tax_id", 64),
    ("billing_email", 254),
];

fn client(state: &tauri::State<'_, AppState>) -> Result<ApiClient, AppError> {
    Ok(ApiClient::new(state.api_client.clone(), state.pool()?.clone()))
}

/// One page of invoices and credit notes, newest first.
#[tauri::command]
pub async fn get_invoices(
    state: tauri::State<'_, AppState>,
    account_id: SessionAccount,
    page: Option<u32>,
    page_size: Option<u32>,
) -> Result<Value, AppError> {
    get_invoices_with(&client(&state)?, &account_id, page, page_size).await
}

pub async fn get_invoices_with(
    client: &ApiClient,
    account_id: &SessionAccount,
    page: Option<u32>,
    page_size: Option<u32>,
) -> Result<Value, AppError> {
    let page = page.unwrap_or(1).max(1).to_string();
    let size = page_size.unwrap_or(10).clamp(1, MAX_PAGE_SIZE).to_string();
    Ok(client
        .get_with_params::<Value>(INVOICES, &[("page", &page), ("page_size", &size)], account_id)
        .await?)
}

/// What goes on the invoices. Every field is "" until it is first saved.
#[tauri::command]
pub async fn get_billing_profile(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<Value, AppError> {
    Ok(client(&state)?.get::<Value>(PROFILE, &account_id).await?)
}

/// The profile body the API is sent: every printed field, trimmed, and
/// nothing else, so a renderer cannot write a field the form does not show.
/// A field left out is sent empty (the API's PUT replaces the whole profile).
pub fn profile_body(input: &Value) -> Result<Value, AppError> {
    let Some(map) = input.as_object() else {
        return Err(AppError::Validation("The invoice details could not be read.".into()));
    };
    let mut out = Map::new();
    for (field, max) in PROFILE_FIELDS {
        let value = match map.get(*field) {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(s)) => s.trim().to_string(),
            Some(_) => return Err(AppError::Validation("The invoice details could not be read.".into())),
        };
        if value.chars().count() > *max {
            return Err(AppError::Validation(format!("{} is too long.", field_label(field))));
        }
        if value.chars().any(char::is_control) {
            return Err(AppError::Validation(format!("{} has a character it cannot hold.", field_label(field))));
        }
        let value = if *field == "country" { value.to_ascii_uppercase() } else { value };
        if *field == "country" && !value.is_empty() && !value.bytes().all(|b| b.is_ascii_uppercase()) {
            return Err(AppError::Validation("Choose a country from the list.".into()));
        }
        if *field == "billing_email" && !value.is_empty() && !plausible_email(&value) {
            return Err(AppError::Validation("Enter an email address like name@example.com.".into()));
        }
        out.insert((*field).to_string(), Value::String(value));
    }
    Ok(Value::Object(out))
}

fn field_label(field: &str) -> &'static str {
    match field {
        "company_name" => "Company name",
        "address_line1" | "address_line2" => "The address",
        "city" => "City",
        "postal_code" => "Postal code",
        "region" => "Region",
        "country" => "Country",
        "tax_id" => "Tax ID",
        "billing_email" => "Billing email",
        _ => "A field",
    }
}

/// One `@` with something on both sides and a dot in the domain. The API is
/// the judge; this only keeps an obvious typo from a round trip.
fn plausible_email(value: &str) -> bool {
    let mut parts = value.split('@');
    match (parts.next(), parts.next(), parts.next()) {
        (Some(local), Some(domain), None) => {
            !local.is_empty() && domain.contains('.') && !domain.starts_with('.') && !domain.ends_with('.') && !value.contains(char::is_whitespace)
        }
        _ => false,
    }
}

/// Save what goes on the invoices; invoices issued after carry it.
#[tauri::command]
pub async fn update_billing_profile(state: tauri::State<'_, AppState>, account_id: SessionAccount, profile: Value) -> Result<Value, AppError> {
    update_billing_profile_with(&client(&state)?, &account_id, &profile).await
}

pub async fn update_billing_profile_with(client: &ApiClient, account_id: &SessionAccount, profile: &Value) -> Result<Value, AppError> {
    let body = profile_body(profile)?;
    Ok(client.put::<Value, _>(PROFILE, &body, account_id).await?)
}

/// Download an invoice's PDF to the path the save dialog returned. The path
/// must be absolute, name a `.pdf` file, and not exist yet; the file is
/// written whole or not at all.
#[tauri::command]
pub async fn save_invoice_pdf(
    state: tauri::State<'_, AppState>,
    account_id: SessionAccount,
    invoice_id: u64,
    destination: String,
) -> Result<(), AppError> {
    save_invoice_pdf_with(&client(&state)?, &account_id, invoice_id, &destination).await
}

pub async fn save_invoice_pdf_with(client: &ApiClient, account_id: &SessionAccount, invoice_id: u64, destination: &str) -> Result<(), AppError> {
    let path = validate_destination(destination)?;
    let is_pdf = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"));
    if !is_pdf {
        return Err(AppError::Validation("Save the invoice as a .pdf file.".into()));
    }
    let url = format!("{INVOICES}{invoice_id}/pdf/");
    let bytes = client.get_bytes(&url, "application/pdf", MAX_INVOICE_PDF_BYTES, account_id).await?;
    if !bytes.starts_with(b"%PDF-") {
        return Err(AppError::Validation("The invoice could not be downloaded as a PDF. Try again.".into()));
    }
    tokio::task::spawn_blocking(move || write_attachment(&path, &bytes))
        .await
        .map_err(|e| AppError::Validation(format!("The invoice could not be saved: {e}")))??;
    Ok(())
}

/// The empty profile, for tests and for a first read.
pub fn empty_profile() -> Value {
    let mut map = Map::new();
    for (field, _) in PROFILE_FIELDS {
        map.insert((*field).to_string(), json!(""));
    }
    Value::Object(map)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sends_every_printed_field_trimmed_and_nothing_else() {
        let body = profile_body(&json!({
            "company_name": "  Acme  ",
            "country": "de",
            "billing_email": "billing@acme.example",
            "updated_at": "2026-01-01",
            "is_staff": true,
        }))
        .unwrap();
        assert_eq!(body["company_name"], "Acme");
        assert_eq!(body["country"], "DE");
        assert_eq!(body["address_line2"], "");
        assert!(body.get("updated_at").is_none());
        assert!(body.get("is_staff").is_none());
        assert_eq!(body.as_object().unwrap().len(), PROFILE_FIELDS.len());
    }

    #[test]
    fn refuses_what_an_invoice_cannot_print() {
        for bad in [
            json!({ "country": "Germany" }),
            json!({ "country": "D1" }),
            json!({ "billing_email": "not an email" }),
            json!({ "billing_email": "a@b" }),
            json!({ "company_name": "x".repeat(201) }),
            json!({ "city": "Berlin\nMitte" }),
            json!({ "tax_id": 42 }),
            json!("profile"),
        ] {
            assert!(profile_body(&bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn the_empty_profile_is_accepted() {
        assert_eq!(profile_body(&empty_profile()).unwrap(), empty_profile());
    }
}
