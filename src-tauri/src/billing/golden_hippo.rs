//! Golden Hippo, the December gift campaign (`/api/drive/golden-hippo/...`).
//!
//! Two calls, the same ones the Hippius Drive web app and the console make:
//! the account's campaign state, and opening this round's gift. The server
//! decides everything (rounds, eligibility, the hippo inside, the prize), so
//! these commands only carry the account's token to the API and the answer
//! back. The answer's shape is checked by the frontend's
//! `app/lib/golden-hippo/contract.ts`, the file the web apps share, so the
//! three clients cannot drift on what a state looks like.
//!
//! A refusal is part of the contract, not a failure: an unwrap refused as
//! `needs_upload` tells the dialog to wait for the upload to be counted, a
//! 404 tells it the campaign is not deployed and the card hides. So an HTTP
//! error answers `Ok` with its status and the contract's `code`, never the
//! raw body, and only a request that got no answer at all is an `Err`.

use crate::api::client::{ApiClient, ApiError};
use crate::app_state::{AppState, SessionAccount};
use crate::error::AppError;
use serde::Serialize;
use serde_json::{Value, json};

/// The campaign state of the signed-in account.
pub(crate) const STATE: &str = "/api/drive/golden-hippo/state/";
/// Opens this round's gift. Idempotent per round and account: a repeat
/// answers the same gift.
pub(crate) const UNWRAP: &str = "/api/drive/golden-hippo/unwrap/";

/// What the frontend gets from either call.
#[derive(Debug, Serialize, PartialEq)]
#[serde(untagged)]
pub enum GoldenHippoReply {
    /// The API answered: its JSON, as sent.
    Answer { ok: bool, body: Value },
    /// The API refused with an HTTP status: the status, and the contract's
    /// `code` when the body carried one (`needs_upload`, `campaign_off`, ...).
    Refused { ok: bool, status: u16, code: Option<String> },
}

/// Folds an API result into the reply. Network and parse failures stay
/// errors (the frontend offers a retry); HTTP refusals become replies.
pub(crate) fn reply_from(result: Result<Value, ApiError>) -> Result<GoldenHippoReply, AppError> {
    match result {
        Ok(body) => Ok(GoldenHippoReply::Answer { ok: true, body }),
        Err(ApiError::Http { status, body }) => Ok(GoldenHippoReply::Refused {
            ok: false,
            status,
            code: refusal_code(&body),
        }),
        Err(other) => Err(other.into()),
    }
}

/// The `code` of a refusal body (`{"code": "needs_upload", ...}`), if any.
/// Only that one field crosses to the webview; the rest of the body stays here.
fn refusal_code(body: &str) -> Option<String> {
    let parsed: Value = serde_json::from_str(body).ok()?;
    let code = parsed.get("code")?.as_str()?;
    // Contract codes are short snake_case words; anything else is not one.
    let plausible = !code.is_empty() && code.len() <= 64 && code.chars().all(|c| c.is_ascii_lowercase() || c == '_');
    if plausible { Some(code.to_owned()) } else { None }
}

fn client(state: &tauri::State<'_, AppState>) -> Result<ApiClient, AppError> {
    Ok(ApiClient::new(state.api_client.clone(), state.pool()?.clone()))
}

/// This account's campaign state.
#[tauri::command]
pub async fn golden_hippo_state(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<GoldenHippoReply, AppError> {
    golden_hippo_state_with(&client(&state)?, &account_id).await
}

/// [`golden_hippo_state`] against a given client, so the reply a refusal
/// becomes is testable against a mock API without a Tauri runtime.
pub async fn golden_hippo_state_with(client: &ApiClient, account_id: &SessionAccount) -> Result<GoldenHippoReply, AppError> {
    reply_from(client.get::<Value>(STATE, account_id).await)
}

/// Opens this round's gift and answers the new state. Safe to repeat.
#[tauri::command]
pub async fn golden_hippo_unwrap(state: tauri::State<'_, AppState>, account_id: SessionAccount) -> Result<GoldenHippoReply, AppError> {
    reply_from(client(&state)?.post::<Value, _>(UNWRAP, &json!({}), &account_id).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wire(reply: &GoldenHippoReply) -> Value {
        serde_json::to_value(reply).expect("serialize")
    }

    #[test]
    fn an_answer_carries_the_json_as_sent() {
        let body = json!({ "enabled": true, "status": "active" });
        let reply = reply_from(Ok(body.clone())).expect("reply");
        assert_eq!(wire(&reply), json!({ "ok": true, "body": body }));
    }

    #[test]
    fn a_refusal_carries_its_status_and_contract_code() {
        let reply = reply_from(Err(ApiError::Http {
            status: 403,
            body: r#"{"code":"needs_upload","detail":"Upload a file first."}"#.into(),
        }))
        .expect("reply");
        assert_eq!(wire(&reply), json!({ "ok": false, "status": 403, "code": "needs_upload" }));
    }

    #[test]
    fn a_refusal_without_a_code_still_reports_its_status() {
        for body in ["", "<html>Not Found</html>", r#"{"detail":"nope"}"#, r#"{"code":42}"#] {
            let reply = reply_from(Err(ApiError::Http {
                status: 404,
                body: body.into(),
            }))
            .expect("reply");
            assert_eq!(wire(&reply), json!({ "ok": false, "status": 404, "code": null }), "body {body:?}");
        }
    }

    #[test]
    fn only_a_contract_shaped_code_crosses_to_the_webview() {
        let reply = reply_from(Err(ApiError::Http {
            status: 400,
            body: r#"{"code":"<script>alert(1)</script>"}"#.into(),
        }))
        .expect("reply");
        assert_eq!(wire(&reply), json!({ "ok": false, "status": 400, "code": null }));
    }

    #[test]
    fn no_answer_is_an_error_the_frontend_can_retry() {
        let err = reply_from(Err(ApiError::Other("connection refused".into()))).expect_err("error");
        assert!(matches!(err, AppError::Other(_)));
    }

    /// The paths are the frontend contract's: `contract.ts` names the same
    /// endpoints, so a change on one side alone fails here.
    #[test]
    fn the_paths_match_the_frontend_contract() {
        let contract = include_str!("../../../app/lib/golden-hippo/contract.ts");
        assert!(contract.contains(r#"const BASE = "/api/drive/golden-hippo";"#));
        assert!(contract.contains("state: `${BASE}/state/`"));
        assert!(contract.contains("unwrap: `${BASE}/unwrap/`"));
        assert_eq!(STATE, "/api/drive/golden-hippo/state/");
        assert_eq!(UNWRAP, "/api/drive/golden-hippo/unwrap/");
    }
}
