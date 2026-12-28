//! Whether Hippius services are up, for the Help page's System status card.
//!
//! Reads the status page's public `/api/status`, the same source the Drive
//! web app's Help page reads, and answers one word. Nothing about the account
//! goes upstream. Any failure is [`ServiceState::Unknown`], never an error:
//! the card then says the status is unavailable and still links to the page.
//! How often to ask is the page's choice (its query keeps an answer for a
//! minute); this module keeps nothing.

use std::time::Duration;

use serde::Serialize;

/// The status page's public reply: `{"data":{"status":"operational",...}}`.
const STATUS_API_URL: &str = "https://status.hippius.com/api/status";
const TIMEOUT: Duration = Duration::from_secs(4);

/// The overall state, in the Drive web app's four words.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ServiceState {
    Operational,
    Degraded,
    Outage,
    Unknown,
}

/// The status page's own word for the overall state, as one of ours.
/// Mirrors the Drive web app's `serviceStateFrom`, so both apps say the same.
pub fn service_state_from(reply: &serde_json::Value) -> ServiceState {
    let Some(raw) = reply.get("data").and_then(|data| data.get("status")).and_then(serde_json::Value::as_str) else {
        return ServiceState::Unknown;
    };
    match raw.trim().to_ascii_lowercase().as_str() {
        "operational" => ServiceState::Operational,
        "performance_issues" | "partial_outage" | "under_maintenance" => ServiceState::Degraded,
        "major_outage" => ServiceState::Outage,
        _ => ServiceState::Unknown,
    }
}

async fn ask(client: &reqwest::Client) -> ServiceState {
    let response = match client
        .get(STATUS_API_URL)
        .header(reqwest::header::ACCEPT, "application/json")
        .timeout(TIMEOUT)
        .send()
        .await
    {
        Ok(response) if response.status().is_success() => response,
        Ok(response) => {
            tracing::debug!(status = response.status().as_u16(), "[service_status] status page answered with an error");
            return ServiceState::Unknown;
        }
        Err(error) => {
            tracing::debug!(%error, "[service_status] status page unreachable");
            return ServiceState::Unknown;
        }
    };
    match response.json::<serde_json::Value>().await {
        Ok(reply) => service_state_from(&reply),
        Err(error) => {
            tracing::debug!(%error, "[service_status] status page reply unreadable");
            ServiceState::Unknown
        }
    }
}

/// Tauri command for the Help page. Never fails: see the module docs.
#[tauri::command]
pub async fn get_service_status(state: tauri::State<'_, crate::app_state::AppState>) -> crate::error::Result<ServiceState> {
    Ok(ask(&state.api_client).await)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_the_status_page_words_as_the_drive_app_does() {
        let cases = [
            ("operational", ServiceState::Operational),
            (" Operational ", ServiceState::Operational),
            ("performance_issues", ServiceState::Degraded),
            ("partial_outage", ServiceState::Degraded),
            ("under_maintenance", ServiceState::Degraded),
            ("major_outage", ServiceState::Outage),
            ("something_new", ServiceState::Unknown),
            ("", ServiceState::Unknown),
        ];
        for (word, want) in cases {
            assert_eq!(service_state_from(&json!({ "data": { "status": word } })), want, "{word:?}");
        }
    }

    #[test]
    fn an_unexpected_reply_is_unknown_never_an_error() {
        for reply in [
            json!(null),
            json!({}),
            json!({ "data": null }),
            json!({ "data": { "status": 3 } }),
            json!({ "status": "operational" }),
        ] {
            assert_eq!(service_state_from(&reply), ServiceState::Unknown, "{reply}");
        }
    }

    #[test]
    fn sends_the_card_one_lowercase_word() {
        assert_eq!(serde_json::to_string(&ServiceState::Degraded).expect("serialize"), "\"degraded\"");
        assert_eq!(serde_json::to_string(&ServiceState::Unknown).expect("serialize"), "\"unknown\"");
    }
}
