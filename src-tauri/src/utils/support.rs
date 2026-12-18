//! Support ticket commands.
//!
//! Proxies the Hippius support API so users can create, view, and reply
//! to tickets without leaving the desktop app. All requests are
//! authenticated via the account's stored API token.

use crate::api::client::{ApiClient, ApiError};
use crate::error::AppError;
use serde::{Deserialize, Serialize};
use tracing::info;

/// What the support screens show for an error body that is not the API's JSON.
const UNEXPECTED_RESPONSE: &str = "unexpected response from the server";

/// A failed support request as the screens show it.
///
/// The support API always answers in JSON. Any other body came from in front
/// of it: a security check that refused the request (HTTP 403 with its own
/// HTML page) or a proxy error page. That page was shown verbatim as the error
/// text, so a refused ticket read as a wall of HTML. A refusal becomes
/// [`AppError::RequestBlocked`], which the ticket form explains in plain
/// words; any other non-JSON body is dropped and only the status kept.
fn support_error_from_http(status: u16, body: String) -> AppError {
    if body.trim().is_empty() || serde_json::from_str::<serde_json::Value>(&body).is_ok() {
        return AppError::Api { status, body };
    }
    if status == 403 {
        return AppError::RequestBlocked;
    }
    AppError::Api {
        status,
        body: UNEXPECTED_RESPONSE.into(),
    }
}

/// An upload refused for its size in front of the API (HTTP 413).
const UPLOAD_TOO_LARGE: &str = "This file is too large for the server. Attach a file under 1 MB.";
/// Too many uploads (HTTP 429).
const UPLOAD_TOO_MANY: &str = "Too many uploads. Wait a minute, then try again.";
/// The server failed (HTTP 5xx).
const UPLOAD_SERVER_FAILED: &str = "The server couldn't take this file right now. Try again later.";
/// No answer at all.
const UPLOAD_NOT_SENT: &str = "The file couldn't be sent. Check your connection, then try again.";

/// Longest refusal reason shown, in characters.
const MAX_DETAIL_CHARS: usize = 300;

/// A failed attachment upload as the screens show it.
///
/// A file the API refuses (HTTP 400: a type it does not take, or over the
/// message or ticket allowance) comes back as JSON with the reason in
/// `detail`, such as "Unsupported file extension: .zip". That reason becomes
/// [`AppError::Validation`], whose message is the reason alone, so the screen
/// can say why without showing the response body. Anything else keeps the
/// support API's mapping (see [`support_error_from_http`]).
///
/// A file too large for what is in front of the API (HTTP 413, an HTML page),
/// too many uploads (429) and a server that could not take it (5xx) each get
/// one plain sentence, so the attachment can say why it was not attached.
fn upload_error_from_http(status: u16, body: String) -> AppError {
    if status == 400
        && let Some(detail) = refusal_detail(&body)
    {
        return AppError::Validation(detail);
    }
    match status {
        413 => return AppError::Validation(UPLOAD_TOO_LARGE.into()),
        429 => return AppError::Validation(UPLOAD_TOO_MANY.into()),
        500..=599 => return AppError::Other(UPLOAD_SERVER_FAILED.into()),
        _ => {}
    }
    match support_error_from_http(status, body) {
        AppError::Api { status, body } => AppError::Other(format!("Upload failed (HTTP {status}): {body}")),
        other => other,
    }
}

/// The `detail` string of an API error body, trimmed and capped, or `None`
/// when the body is not JSON or carries no such text.
fn refusal_detail(body: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(body).ok()?;
    let detail = value.get("detail")?.as_str()?.trim();
    if detail.is_empty() {
        return None;
    }
    Some(detail.chars().take(MAX_DETAIL_CHARS).collect())
}

/// The type an attachment is sent as, by its name: `text/plain` for a text
/// file (the log bundle is `hippius-logs.txt`), else a plain byte stream.
pub(crate) fn attachment_content_type(file_name: &str) -> &'static str {
    let extension = std::path::Path::new(file_name)
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase());
    match extension.as_deref() {
        Some("txt" | "log") => "text/plain",
        _ => "application/octet-stream",
    }
}

fn support_api_error(err: ApiError) -> AppError {
    match err {
        ApiError::Http { status, body } => support_error_from_http(status, body),
        ApiError::Other(msg) => AppError::Other(msg),
    }
}

/// List support tickets with optional search, ordering, and pagination.
#[tauri::command]
pub async fn list_support_tickets(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: crate::app_state::SessionAccount,
    page: Option<i64>,
    limit: Option<i64>,
    search: Option<String>,
    ordering: Option<String>,
) -> Result<serde_json::Value, AppError> {
    let client = ApiClient::new(state.api_client.clone(), state.pool()?.clone());
    let page_str = page.unwrap_or(1).to_string();
    let limit_str = limit.unwrap_or(10).to_string();
    let ordering_str = ordering.unwrap_or_else(|| "status".to_string());
    let mut params = vec![
        ("page", page_str.as_str()),
        ("limit", limit_str.as_str()),
        ("ordering", ordering_str.as_str()),
    ];
    if let Some(ref s) = search {
        params.push(("search", s.as_str()));
    }
    client
        .get_with_params::<serde_json::Value>("/api/support/tickets/", &params, &account_id)
        .await
        .map_err(support_api_error)
}

/// Pull the id of a ticket's first (oldest) message out of a messages-endpoint
/// response, tolerating both the paginated `{results: [...]}` envelope and a
/// bare array.
///
/// Pure so the envelope handling is testable without a live API. Returns `None`
/// when the payload carries no usable numeric id — the caller decides whether
/// that is fatal.
fn first_message_id_from_payload(payload: &serde_json::Value) -> Option<i64> {
    let items = payload.get("results").unwrap_or(payload).as_array()?;
    items.first()?.get("id")?.as_i64()
}

/// Resolve the id of a ticket's first message.
///
/// Attachments hang off a MESSAGE, not a ticket, so anything uploading to a
/// freshly created ticket needs this id. The frontend used to read it from the
/// create response (`ticket.messages[0].id`), but that field is optional in the
/// API contract — when absent the upload was skipped in silence. Asking the
/// messages endpoint is authoritative and keeps the decision in Rust.
pub(crate) async fn first_message_id(
    state: &tauri::State<'_, crate::app_state::AppState>,
    account_id: &crate::app_state::SessionAccount,
    ticket_id: &str,
) -> Result<i64, AppError> {
    if ticket_id.is_empty() || !ticket_id.chars().all(|c| c.is_ascii_digit()) {
        return Err(AppError::Validation("Invalid ticket ID".into()));
    }
    let client = ApiClient::new(state.api_client.clone(), state.pool()?.clone());
    let path = format!("/api/support/tickets/{ticket_id}/messages/");
    // `ordering=created_at` pins the oldest message to index 0 rather than
    // relying on the endpoint's default sort.
    let params = [("page", "1"), ("limit", "1"), ("ordering", "created_at")];
    let payload = client
        .get_with_params::<serde_json::Value>(&path, &params, account_id)
        .await
        .map_err(support_api_error)?;

    first_message_id_from_payload(&payload).ok_or_else(|| AppError::NotFound(format!("Support ticket {ticket_id} has no messages to attach to")))
}

/// Fetch the message thread for a specific support ticket.
#[tauri::command]
pub async fn get_support_ticket_messages(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: crate::app_state::SessionAccount,
    ticket_id: i64,
    page: Option<i64>,
    limit: Option<i64>,
    search: Option<String>,
    ordering: Option<String>,
) -> Result<serde_json::Value, AppError> {
    let client = ApiClient::new(state.api_client.clone(), state.pool()?.clone());
    let path = format!("/api/support/tickets/{ticket_id}/messages/");
    let page_str = page.unwrap_or(1).to_string();
    let limit_str = limit.unwrap_or(50).to_string();
    let mut params = vec![("page", page_str.as_str()), ("limit", limit_str.as_str())];
    if let Some(ref s) = search {
        params.push(("search", s.as_str()));
    }
    if let Some(ref o) = ordering {
        params.push(("ordering", o.as_str()));
    }
    client
        .get_with_params::<serde_json::Value>(&path, &params, &account_id)
        .await
        .map_err(support_api_error)
}

/// Frontend payload for creating a new support ticket.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreateTicketParams {
    pub subject: String,
    pub priority: String,
    pub category: String,
    pub resource_type: Option<String>,
    pub resource_id: Option<String>,
    pub description: String,
}

/// Open a new support ticket with a subject, priority, and description.
#[tauri::command]
pub async fn create_support_ticket(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: crate::app_state::SessionAccount,
    params: CreateTicketParams,
) -> Result<serde_json::Value, AppError> {
    info!(
        subject = %params.subject,
        category = %params.category,
        "Creating support ticket"
    );
    let client = ApiClient::new(state.api_client.clone(), state.pool()?.clone());
    let body = create_ticket_body(&params);
    client
        .post::<serde_json::Value, _>("/api/support/tickets/", &body, &account_id)
        .await
        .map_err(support_api_error)
}

/// The create body, field for field what the console and Drive web send:
/// all six fields, `resource_type`/`resource_id` as strings (empty when the
/// ticket is not about one resource). The API rejects null for those two,
/// never an empty string.
fn create_ticket_body(params: &CreateTicketParams) -> serde_json::Value {
    serde_json::json!({
        "subject": params.subject,
        "priority": params.priority,
        "category": params.category,
        "resource_type": params.resource_type.as_deref().unwrap_or_default(),
        "resource_id": params.resource_id.as_deref().unwrap_or_default(),
        "description": params.description,
    })
}

/// Append a reply message to an existing support ticket thread.
#[tauri::command]
pub async fn post_ticket_message(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: crate::app_state::SessionAccount,
    ticket_id: i64,
    message_type: String,
    body: String,
) -> Result<serde_json::Value, AppError> {
    info!(ticket_id = ticket_id, "Posting ticket message");
    let client = ApiClient::new(state.api_client.clone(), state.pool()?.clone());
    let path = format!("/api/support/tickets/{ticket_id}/messages/");
    let payload = serde_json::json!({
        "message_type": message_type,
        "body": body,
    });
    client
        .post::<serde_json::Value, _>(&path, &payload, &account_id)
        .await
        .map_err(support_api_error)
}

/// Upload an attachment to a ticket message.
///
/// Accepts a file path (on disk) — the frontend writes browser File objects to
/// temp first, then passes the path here. Rust handles the multipart upload
/// with the auth token and API base URL from config.
///
/// Replaces the direct `fetch()` in `useUploadTicketAttachment.ts` that had
/// the API URL hardcoded and the auth token exposed to the frontend.
#[derive(Serialize, Deserialize)]
pub struct TicketAttachment {
    pub id: serde_json::Value,
    pub filename: String,
    pub file: String,
    pub uploaded_at: String,
}

#[tauri::command]
pub async fn upload_ticket_attachment(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: crate::app_state::SessionAccount,
    ticket_id: String,
    message_id: String,
    file_path: String,
    filename: Option<String>,
) -> Result<TicketAttachment, AppError> {
    info!(ticket_id = %ticket_id, message_id = %message_id, "Uploading ticket attachment");

    // Read file from disk; the multipart/auth wiring is shared (see
    // `upload_attachment_bytes`) with the log-bundle command.
    let path = std::path::Path::new(&file_path);

    // `to_string_lossy` (not `to_str().unwrap_or("attachment")`) so a non-UTF-8
    // final path component (legal on macOS/Linux) degrades to a recognizable
    // lossy name keeping the extension, instead of collapsing every such file to
    // the generic "attachment".
    let file_name = filename.unwrap_or_else(|| {
        path.file_name()
            .map_or_else(|| "attachment".to_string(), |n| n.to_string_lossy().into_owned())
    });

    let (file_bytes, file_name) = read_attachment_for_upload(path, file_name).await?;
    upload_attachment_bytes(&state, &account_id, &ticket_id, &message_id, file_bytes, file_name).await
}

/// Read a file to attach, within its cap: a photo over the 1 MB limit comes
/// back smaller, as JPEG, under a `.jpg` name; any other file over it is
/// refused with one plain line ([`crate::utils::ticket_attachment_size`]).
/// The read stops one byte past the cap, so a file that grows mid-read is
/// refused rather than read whole.
async fn read_attachment_for_upload(path: &std::path::Path, file_name: String) -> Result<(Vec<u8>, String), AppError> {
    use crate::utils::ticket_attachment_size::{check_size, prepare, size_cap};
    use tokio::io::AsyncReadExt;
    let meta = tokio::fs::metadata(path)
        .await
        .map_err(|e| AppError::Other(format!("Failed to read attachment file: {e}")))?;
    check_size(&file_name, meta.len())?;
    let cap = size_cap(&file_name);
    let file = tokio::fs::File::open(path)
        .await
        .map_err(|e| AppError::Other(format!("Failed to read attachment file: {e}")))?;
    let mut bytes = Vec::with_capacity(usize::try_from(meta.len().min(cap)).unwrap_or(0));
    file.take(cap + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|e| AppError::Other(format!("Failed to read attachment file: {e}")))?;
    check_size(&file_name, bytes.len() as u64)?;
    tokio::task::spawn_blocking(move || prepare(bytes, &file_name))
        .await
        .map_err(|e| AppError::Other(format!("Failed to prepare attachment: {e}")))?
}

/// Shared core for uploading attachment bytes to a ticket message.
///
/// Handles auth, numeric-ID validation (guards against URL path injection),
/// the multipart POST, and response parsing. Both [`upload_ticket_attachment`]
/// (a file read from disk) and `attach_logs_to_ticket` (the in-memory log text)
/// call this so the auth + multipart wiring lives in exactly one place.
/// The part's type follows `file_name` ([`attachment_content_type`]).
///
/// `ticket_id`/`message_id` MUST be the decimal IDs the support API returned;
/// anything else is rejected as `Validation` before a request is made.
pub(crate) async fn upload_attachment_bytes(
    state: &tauri::State<'_, crate::app_state::AppState>,
    account_id: &crate::app_state::SessionAccount,
    ticket_id: &str,
    message_id: &str,
    file_bytes: Vec<u8>,
    file_name: String,
) -> Result<TicketAttachment, AppError> {
    let pool = state.pool()?;
    let token = crate::api::client::get_auth_token_for_account(pool, account_id)
        .await
        .map_err(|e| AppError::Other(format!("Auth token error: {e}")))?;

    // Validate IDs are non-empty decimal digits to prevent URL path injection
    if ticket_id.is_empty() || !ticket_id.chars().all(|c| c.is_ascii_digit()) {
        return Err(AppError::Validation("Invalid ticket ID".into()));
    }
    if message_id.is_empty() || !message_id.chars().all(|c| c.is_ascii_digit()) {
        return Err(AppError::Validation("Invalid message ID".into()));
    }

    let base = crate::api::client::api_base_url();
    let url = format!(
        "{}/api/support/tickets/{}/messages/{}/attachments/",
        base.trim_end_matches('/'),
        ticket_id,
        message_id
    );

    // Build multipart form
    let file_part = reqwest::multipart::Part::bytes(file_bytes)
        .file_name(file_name.clone())
        .mime_str(attachment_content_type(&file_name))
        .map_err(|e| AppError::Other(format!("MIME error: {e}")))?;

    let mut form = reqwest::multipart::Form::new().part("file", file_part);
    form = form.text("filename", file_name);

    let resp = state
        .api_client
        .post(&url)
        .header("Authorization", format!("Token {token}"))
        .multipart(form)
        .send()
        .await
        .map_err(|e| {
            tracing::warn!(error = %e, "Ticket attachment upload got no answer");
            AppError::Other(UPLOAD_NOT_SENT.into())
        })?;

    if !resp.status().is_success() {
        let status = resp.status().as_u16();
        let text = resp.text().await.unwrap_or_default();
        return Err(upload_error_from_http(status, text));
    }

    resp.json::<TicketAttachment>()
        .await
        .map_err(|e| AppError::Other(format!("Failed to parse attachment response: {e}")))
}

/// Partially update a support ticket (e.g. change status or priority).
#[tauri::command]
pub async fn update_support_ticket(
    state: tauri::State<'_, crate::app_state::AppState>,
    account_id: crate::app_state::SessionAccount,
    ticket_id: i64,
    updates: serde_json::Value,
) -> Result<serde_json::Value, AppError> {
    let client = ApiClient::new(state.api_client.clone(), state.pool()?.clone());
    let path = format!("/api/support/tickets/{ticket_id}/");
    client
        .patch::<serde_json::Value, _>(&path, &updates, &account_id)
        .await
        .map_err(support_api_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// The shape of the edge security check's refusal page, shortened.
    const BLOCK_PAGE: &str = "<!DOCTYPE html>\n<!--[if lt IE 7]> <html class=\"no-js ie6 oldie\" lang=\"en-US\"> <![endif]-->\n<head>\n<title>Attention Required! | Cloudflare</title>\n</head>\n<body><h1>Sorry, you have been blocked</h1><h2>You are unable to access example.com</h2></body></html>";

    #[test]
    fn a_security_check_refusal_is_request_blocked_not_its_page() {
        let err = support_error_from_http(403, BLOCK_PAGE.into());
        assert!(matches!(err, AppError::RequestBlocked), "{err:?}");
        let wire = serde_json::to_value(&err).expect("serialize");
        assert_eq!(wire["kind"], "RequestBlocked");
        let message = wire["message"].as_str().expect("message");
        assert!(!message.contains('<'), "{message}");
        assert!(!message.contains("Cloudflare"), "{message}");
    }

    #[test]
    fn any_other_non_json_body_keeps_only_the_status() {
        for (status, body) in [
            (502, BLOCK_PAGE),
            (503, "Service Unavailable"),
            (429, "<html><body>slow down</body></html>"),
        ] {
            let err = support_error_from_http(status, body.into());
            match &err {
                AppError::Api { status: s, body } => {
                    assert_eq!(*s, status);
                    assert_eq!(body, UNEXPECTED_RESPONSE);
                }
                other => panic!("expected Api, got {other:?}"),
            }
            assert!(!err.to_string().contains('<'), "{err}");
        }
    }

    #[test]
    fn the_api_own_json_errors_pass_through() {
        let body = r#"{"detail":"You do not have permission to perform this action."}"#;
        let err = support_error_from_http(403, body.into());
        assert!(matches!(&err, AppError::Api { status: 403, body: b } if b == body), "{err:?}");
        let err = support_error_from_http(500, String::new());
        assert!(matches!(&err, AppError::Api { status: 500, body: b } if b.is_empty()), "{err:?}");
    }

    #[test]
    fn a_refused_upload_says_why_without_the_body() {
        let err = upload_error_from_http(400, r#"{"detail":"Unsupported file extension: .zip"}"#.into());
        assert!(
            matches!(&err, AppError::Validation(d) if d == "Unsupported file extension: .zip"),
            "{err:?}"
        );
        let wire = serde_json::to_value(&err).expect("serialize");
        assert_eq!(wire["kind"], "Validation");
        assert_eq!(wire["message"], "Unsupported file extension: .zip");

        let long = format!(r#"{{"detail":"{}"}}"#, "x".repeat(1000));
        let err = upload_error_from_http(400, long);
        assert!(
            matches!(&err, AppError::Validation(d) if d.chars().count() == MAX_DETAIL_CHARS),
            "{err:?}"
        );
    }

    #[test]
    fn other_upload_failures_keep_their_mapping() {
        // No `detail`, a blank one, or another status: the old message.
        for (status, body) in [
            (400, r#"{"file":["The submitted data was not a file."]}"#),
            (400, r#"{"detail":"  "}"#),
            (404, r#"{"detail":"Not found."}"#),
        ] {
            let err = upload_error_from_http(status, body.into());
            assert!(
                matches!(&err, AppError::Other(m) if *m == format!("Upload failed (HTTP {status}): {body}")),
                "{err:?}"
            );
        }
        let err = upload_error_from_http(400, "<html><body>Bad Request</body></html>".into());
        assert!(
            matches!(&err, AppError::Other(m) if *m == format!("Upload failed (HTTP 400): {UNEXPECTED_RESPONSE}")),
            "{err:?}"
        );
        assert!(matches!(upload_error_from_http(403, BLOCK_PAGE.into()), AppError::RequestBlocked));
    }

    /// The 413 page a proxy answers with when a body is over its limit.
    const NGINX_413: &str = "<html>\r\n<head><title>413 Request Entity Too Large</title></head>\r\n<body>\r\n<center><h1>413 Request Entity Too Large</h1></center>\r\n<hr><center>nginx</center>\r\n</body>\r\n</html>";

    #[test]
    fn a_file_too_large_for_the_server_says_so_in_plain_words() {
        let err = upload_error_from_http(413, NGINX_413.into());
        assert!(matches!(&err, AppError::Validation(m) if m == UPLOAD_TOO_LARGE), "{err:?}");
        let wire = serde_json::to_value(&err).expect("serialize");
        assert_eq!(wire["message"], UPLOAD_TOO_LARGE);
        assert!(UPLOAD_TOO_LARGE.contains("1 MB"));
        assert_eq!(
            crate::utils::ticket_attachment_size::MAX_ATTACHMENT_BYTES,
            1_000_000,
            "the copy names the limit"
        );
    }

    #[test]
    fn busy_and_failing_servers_get_a_sentence_not_a_page() {
        let err = upload_error_from_http(429, String::new());
        assert!(matches!(&err, AppError::Validation(m) if m == UPLOAD_TOO_MANY), "{err:?}");
        for status in [500, 502, 503, 504] {
            let err = upload_error_from_http(status, "<html><body>Bad Gateway</body></html>".into());
            assert!(matches!(&err, AppError::Other(m) if m == UPLOAD_SERVER_FAILED), "{err:?}");
            assert!(!err.to_string().contains('<'));
        }
    }

    #[tokio::test]
    async fn an_attachment_is_read_within_its_cap_and_a_large_photo_made_smaller() {
        use crate::utils::ticket_attachment_size::test_pictures::{jpeg, noisy};
        use crate::utils::ticket_attachment_size::{MAX_ATTACHMENT_BYTES, PHOTO_TARGET_BYTES};
        let dir = tempfile::tempdir().expect("tempdir");

        let photo = dir.path().join("LARGE-PHOTO.JPG");
        std::fs::write(&photo, jpeg(&noisy(1600, 1000), 95)).unwrap();
        assert!(std::fs::metadata(&photo).unwrap().len() > MAX_ATTACHMENT_BYTES);
        let (bytes, name) = read_attachment_for_upload(&photo, "LARGE-PHOTO.JPG".into()).await.expect("made smaller");
        assert_eq!(name, "LARGE-PHOTO.jpg");
        assert!(bytes.len() as u64 <= PHOTO_TARGET_BYTES);

        let small = dir.path().join("notes.txt");
        std::fs::write(&small, b"hello").unwrap();
        let (bytes, name) = read_attachment_for_upload(&small, "notes.txt".into()).await.unwrap();
        assert_eq!((bytes.as_slice(), name.as_str()), (b"hello".as_slice(), "notes.txt"));

        let big = dir.path().join("big.pdf");
        std::fs::File::create(&big).unwrap().set_len(MAX_ATTACHMENT_BYTES + 1).unwrap();
        assert!(matches!(
            read_attachment_for_upload(&big, "big.pdf".into()).await,
            Err(AppError::Validation(m)) if m.contains("over 1 MB")
        ));
    }

    #[test]
    fn a_text_file_is_sent_as_text() {
        assert_eq!(attachment_content_type("hippius-logs.txt"), "text/plain");
        assert_eq!(attachment_content_type("crash.LOG"), "text/plain");
        assert_eq!(attachment_content_type("shot.png"), "application/octet-stream");
        assert_eq!(attachment_content_type("hippius-logs.zip"), "application/octet-stream");
        assert_eq!(attachment_content_type("noext"), "application/octet-stream");
    }

    #[test]
    fn the_create_body_matches_the_web_apps() {
        let params = CreateTicketParams {
            subject: "Sync stopped".into(),
            priority: "normal".into(),
            category: "technical".into(),
            resource_type: None,
            resource_id: Some(String::new()),
            description: "It stopped at 10:00".into(),
        };
        assert_eq!(
            create_ticket_body(&params),
            json!({
                "subject": "Sync stopped",
                "priority": "normal",
                "category": "technical",
                "resource_type": "",
                "resource_id": "",
                "description": "It stopped at 10:00",
            })
        );
    }

    #[test]
    fn reads_first_message_id_from_paginated_envelope() {
        let payload = json!({
            "count": 2,
            "next": null,
            "results": [{ "id": 41, "body": "first" }, { "id": 42, "body": "second" }],
        });
        assert_eq!(first_message_id_from_payload(&payload), Some(41));
    }

    #[test]
    fn reads_first_message_id_from_bare_array() {
        // Not every deployment paginates this endpoint; a bare list must work
        // rather than silently reporting "no messages" on a ticket that has one.
        let payload = json!([{ "id": 7 }]);
        assert_eq!(first_message_id_from_payload(&payload), Some(7));
    }

    #[test]
    fn missing_or_unusable_ids_yield_none() {
        for payload in [
            json!({ "results": [] }),
            json!({ "count": 0 }),
            json!([]),
            json!({ "results": [{ "body": "no id field" }] }),
            json!({ "results": [{ "id": null }] }),
            json!("unexpected"),
        ] {
            assert_eq!(first_message_id_from_payload(&payload), None, "payload: {payload}");
        }
    }
}
