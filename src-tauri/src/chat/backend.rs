//! Hippius backend proxy for team chat: GIF search and workspace invite links.
//!
//! Two backend features sit behind the desktop's Hippius API token rather
//! than the Matrix session, so the webview never holds that token and never
//! talks to a GIF provider itself:
//!
//! - **GIFs** — `GET /api/chat/gifs/search/?q=&pos=&limit=` and
//!   `GET /api/chat/gifs/featured/?pos=&limit=`, both answering
//!   `{ results, next, meta: { attribution } }`. `429` means throttled;
//!   `503` with body `code: "gifs_not_configured"` means the deployment has
//!   no provider key and the picker must stay disabled. Only the user's
//!   locale is forwarded (`Accept-Language`), nothing else about the client.
//!   The picked GIF is then **downloaded here** ([`download_media`]) and
//!   handed to the webview as bytes so it goes out as an ordinary encrypted
//!   attachment — the event never carries a provider URL, and the provider
//!   never sees a `Referer` or a cookie.
//! - **Invite links** — `POST /api/chat/workspaces/<space_id>/invites/`
//!   (`403` not admin, `404` endpoint absent → handle-only invites),
//!   `POST /api/chat/invites/<token>/accept/` (`404` unknown, `410` expired
//!   or spent) and `GET /api/chat/invites/<token>/` (preview).
//!
//! Every HTTP status the UI must branch on is mapped **here** into a typed,
//! `kind`-tagged outcome ([`GifFetch`], [`InviteLinkOutcome`],
//! [`AcceptInviteOutcome`], [`InvitePreviewOutcome`]) so the frontend never
//! parses an error message to decide what to render. Anything else is a
//! plain [`AppError`].
//!
//! [`ChatBackend`] takes its base URL and token explicitly so the whole
//! module runs against an axum mock in `tests/chat_backend_mock.rs`; the
//! `#[tauri::command]`s are the only place the live state is read.

use reqwest::header::{ACCEPT, ACCEPT_LANGUAGE, AUTHORIZATION, CONTENT_TYPE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tracing::{debug, warn};

use crate::api::client::{get_auth_token_for_account, url_with_params, urlencoding};
use crate::app_state::AppState;
use crate::error::{AppError, Result};

/// Page size the picker asks for when the caller gives none.
pub const GIF_PAGE_SIZE: u32 = 24;
/// Largest page the proxy is asked for, whatever the caller says.
pub const GIF_PAGE_MAX: u32 = 50;
/// The backend's `code` for a deployment without a provider key.
pub const GIFS_NOT_CONFIGURED: &str = "gifs_not_configured";
/// Default cap on a downloaded GIF/MP4 (the picker's own limit).
pub const GIF_MAX_BYTES: u64 = 8 * 1024 * 1024;
/// Hard ceiling a caller cannot raise past (matches the upload cap).
pub const MEDIA_DOWNLOAD_CEILING: u64 = 100 * 1024 * 1024;
/// How long an invite link lives, in days, when the caller does not say.
pub const INVITE_LINK_DAYS: u32 = 7;
/// Path segment under which the console publishes invite links.
pub const CHAT_JOIN_PATH: &str = "/chat/join/";

// ------------------------------------------------------------- GIF types --

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GifMedia {
    pub url: String,
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GifSizedMedia {
    pub url: String,
    pub width: u32,
    pub height: u32,
    /// Bytes, as reported by the provider; 0 when unknown.
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GifMp4 {
    pub url: String,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct GifResult {
    pub id: String,
    pub title: String,
    /// Small animated GIF for the grid.
    pub preview: GifMedia,
    /// The GIF itself, sent as the attachment.
    pub full: GifSizedMedia,
    /// Silent MP4 rendition when the provider has one; smaller than the GIF.
    pub mp4: Option<GifMp4>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GifPage {
    pub results: Vec<GifResult>,
    /// Cursor for the next page, `None` at the end.
    pub next: Option<String>,
    /// Provider mark from `meta.attribution` ("Powered by GIPHY"); `None`
    /// when the backend sent none, so the footer shows nothing rather than
    /// a guess at the provider.
    pub attribution: Option<String>,
}

/// What a GIF page request came back as. Only the two statuses the picker
/// renders differently are typed; the rest surface as errors.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GifFetch {
    Page(GifPage),
    /// The deployment has no provider key (503). The picker stays disabled.
    Disabled {
        code: Option<String>,
    },
    /// Per-user throttle (429). Retry later.
    Throttled,
}

// ---------------------------------------------------------- invite types --

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct WorkspaceInviteLink {
    pub token: String,
    pub url: String,
    /// ISO 8601.
    pub expires_at: String,
    pub max_uses: Option<u32>,
    pub uses: u32,
    pub space_id: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum InviteLinkOutcome {
    Link(WorkspaceInviteLink),
    /// The caller is not an admin or owner of the Space (403).
    Forbidden,
    /// The backend has no invite-link endpoint (404): invite by handle only.
    Unavailable,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum AcceptInviteOutcome {
    Accepted {
        space_id: String,
        /// Default channels the bot invited the user to (may be empty).
        room_ids: Vec<String>,
    },
    /// Unknown token (404), or one that does not even look like a token.
    Unknown,
    /// Expired or all uses spent (410).
    Expired,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct InvitePreview {
    pub space_id: String,
    pub workspace_name: String,
    pub inviter_display_name: Option<String>,
    pub expires_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum InvitePreviewOutcome {
    Preview(InvitePreview),
    Unknown,
    Expired,
}

// ------------------------------------------------------------ pure logic --

fn as_u32(value: Option<&Value>) -> u32 {
    value
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= 0.0)
        .map_or(0, |n| n as u32)
}

fn as_u64(value: Option<&Value>) -> u64 {
    value
        .and_then(Value::as_f64)
        .filter(|n| n.is_finite() && *n >= 0.0)
        .map_or(0, |n| n as u64)
}

fn as_media(value: Option<&Value>) -> Option<GifMedia> {
    let v = value?.as_object()?;
    let url = v.get("url")?.as_str()?;
    if url.is_empty() {
        return None;
    }
    Some(GifMedia {
        url: url.to_string(),
        width: as_u32(v.get("width")),
        height: as_u32(v.get("height")),
    })
}

/// Keep only what the picker and the send path use, and drop entries the
/// backend could not fill (no preview or no full GIF). Defensive against a
/// backend that is a version ahead or behind: a body that is not a page at
/// all yields an empty page.
pub fn normalise_gif_page(raw: &Value) -> GifPage {
    let mut results = Vec::new();
    for item in raw.get("results").and_then(Value::as_array).into_iter().flatten() {
        let Some(r) = item.as_object() else { continue };
        let Some(id) = r.get("id").and_then(Value::as_str) else { continue };
        let (Some(preview), Some(full)) = (as_media(r.get("preview")), as_media(r.get("full"))) else {
            continue;
        };
        let size = as_u64(r.get("full").and_then(|f| f.get("size")));
        let mp4 = r.get("mp4").and_then(Value::as_object).and_then(|m| {
            let url = m.get("url")?.as_str()?;
            (!url.is_empty()).then(|| GifMp4 {
                url: url.to_string(),
                size: as_u64(m.get("size")),
            })
        });
        results.push(GifResult {
            id: id.to_string(),
            title: r.get("title").and_then(Value::as_str).unwrap_or("").to_string(),
            preview,
            full: GifSizedMedia {
                url: full.url,
                width: full.width,
                height: full.height,
                size,
            },
            mp4,
        });
    }
    let next = raw.get("next").and_then(Value::as_str).filter(|s| !s.is_empty()).map(str::to_string);
    let attribution = raw
        .get("meta")
        .and_then(|m| m.get("attribution"))
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);
    GifPage { results, next, attribution }
}

/// The `code` field of a JSON error body, if any.
fn body_code(body: &str) -> Option<String> {
    serde_json::from_str::<Value>(body).ok()?.get("code")?.as_str().map(str::to_string)
}

/// Map a GIF endpoint answer: 2xx → page, 503 → disabled, 429 → throttled,
/// anything else → error.
pub fn classify_gif_response(status: u16, body: &str) -> Result<GifFetch> {
    match status {
        200..=299 => {
            let raw: Value = serde_json::from_str(body).map_err(|e| AppError::Other(format!("GIF proxy: invalid JSON: {e}")))?;
            Ok(GifFetch::Page(normalise_gif_page(&raw)))
        }
        503 => Ok(GifFetch::Disabled { code: body_code(body) }),
        429 => Ok(GifFetch::Throttled),
        _ => Err(AppError::Api {
            status,
            body: body.to_string(),
        }),
    }
}

pub fn classify_invite_link_response(status: u16, body: &str) -> Result<InviteLinkOutcome> {
    match status {
        200..=299 => {
            let link: WorkspaceInviteLink = serde_json::from_str(body).map_err(|e| AppError::Other(format!("invite link: invalid JSON: {e}")))?;
            Ok(InviteLinkOutcome::Link(link))
        }
        403 => Ok(InviteLinkOutcome::Forbidden),
        404 => Ok(InviteLinkOutcome::Unavailable),
        _ => Err(AppError::Api {
            status,
            body: body.to_string(),
        }),
    }
}

pub fn classify_accept_response(status: u16, body: &str) -> Result<AcceptInviteOutcome> {
    #[derive(Deserialize)]
    struct Accepted {
        space_id: String,
        #[serde(default)]
        room_ids: Vec<String>,
    }
    match status {
        200..=299 => {
            let a: Accepted = serde_json::from_str(body).map_err(|e| AppError::Other(format!("invite accept: invalid JSON: {e}")))?;
            Ok(AcceptInviteOutcome::Accepted {
                space_id: a.space_id,
                room_ids: a.room_ids,
            })
        }
        404 => Ok(AcceptInviteOutcome::Unknown),
        410 => Ok(AcceptInviteOutcome::Expired),
        _ => Err(AppError::Api {
            status,
            body: body.to_string(),
        }),
    }
}

pub fn classify_preview_response(status: u16, body: &str) -> Result<InvitePreviewOutcome> {
    match status {
        200..=299 => {
            let p: InvitePreview = serde_json::from_str(body).map_err(|e| AppError::Other(format!("invite preview: invalid JSON: {e}")))?;
            Ok(InvitePreviewOutcome::Preview(p))
        }
        404 => Ok(InvitePreviewOutcome::Unknown),
        410 => Ok(InvitePreviewOutcome::Expired),
        _ => Err(AppError::Api {
            status,
            body: body.to_string(),
        }),
    }
}

/// Loose shape check on a token before it is sent anywhere: URL-safe
/// base64 alphabet, 8–128 chars.
pub fn is_plausible_join_token(token: &str) -> bool {
    (8..=128).contains(&token.len()) && token.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Extract the invite token from what the user pasted: the bare token, or a
/// console link (`https://console.hippius.com/chat/join/<token>`, with or
/// without a trailing slash / query). `None` when nothing plausible is there.
pub fn parse_join_token(input: &str) -> Option<String> {
    let text = input.trim();
    if is_plausible_join_token(text) {
        return Some(text.to_string());
    }
    let idx = text.find(CHAT_JOIN_PATH)?;
    let rest = &text[idx + CHAT_JOIN_PATH.len()..];
    let end = rest.find(['/', '?', '#']).unwrap_or(rest.len());
    let token = &rest[..end];
    is_plausible_join_token(token).then(|| token.to_string())
}

/// Clamp a caller's page size to something the proxy accepts.
pub fn clamp_page_size(limit: Option<u32>) -> u32 {
    limit.unwrap_or(GIF_PAGE_SIZE).clamp(1, GIF_PAGE_MAX)
}

/// The effective download cap: the caller's, never above the ceiling.
pub fn effective_cap(cap: Option<u64>) -> u64 {
    cap.unwrap_or(GIF_MAX_BYTES).clamp(1, MEDIA_DOWNLOAD_CEILING)
}

pub fn too_large_message(cap: u64) -> String {
    format!("This GIF is too large to send (limit {} MB)", cap / (1024 * 1024))
}

// ------------------------------------------------------------ HTTP layer --

/// The backend as seen by chat: one base URL, one Hippius API token.
pub struct ChatBackend {
    client: reqwest::Client,
    base_url: String,
    token: String,
}

impl ChatBackend {
    pub fn new(client: reqwest::Client, base_url: impl Into<String>, token: impl Into<String>) -> Self {
        Self {
            client,
            base_url: base_url.into(),
            token: token.into(),
        }
    }

    /// The live backend for the active account: the shared reqwest client,
    /// the configured API base URL and the account's stored API token.
    pub async fn from_state(state: &AppState) -> Result<Self> {
        let account = state.current_session_account()?;
        let token = get_auth_token_for_account(state.pool()?, &account).await?;
        Ok(Self::new(state.api_client.clone(), crate::api::client::api_base_url(), token))
    }

    async fn send(&self, req: reqwest::RequestBuilder) -> Result<(u16, String)> {
        let resp = req
            .header(AUTHORIZATION, format!("Token {}", self.token))
            .header(ACCEPT, "application/json")
            .send()
            .await
            .map_err(|e| AppError::Other(format!("chat backend: {e}")))?;
        let status = resp.status().as_u16();
        let path = resp.url().path().to_string();
        let body = resp.text().await.unwrap_or_default();
        if !(200..=299).contains(&status) {
            warn!(status, path = %path, "chat backend request failed");
        }
        Ok((status, body))
    }

    async fn get(&self, path: &str, params: &[(&str, &str)], locale: Option<&str>) -> Result<(u16, String)> {
        let url = url_with_params(&self.base_url, path, params);
        let mut req = self.client.get(&url);
        if let Some(lang) = locale.map(str::trim).filter(|l| !l.is_empty() && l.len() <= 64 && l.is_ascii()) {
            req = req.header(ACCEPT_LANGUAGE, lang);
        }
        self.send(req).await
    }

    async fn post(&self, path: &str, body: &Value) -> Result<(u16, String)> {
        let url = format!("{}{}", self.base_url, path);
        let req = self.client.post(&url).header(CONTENT_TYPE, "application/json").json(body);
        self.send(req).await
    }

    pub async fn gifs_search(&self, q: &str, pos: Option<&str>, limit: Option<u32>, locale: Option<&str>) -> Result<GifFetch> {
        let limit = clamp_page_size(limit).to_string();
        let mut params = vec![("q", q)];
        if let Some(pos) = pos.filter(|p| !p.is_empty()) {
            params.push(("pos", pos));
        }
        params.push(("limit", &limit));
        let (status, body) = self.get("/api/chat/gifs/search/", &params, locale).await?;
        classify_gif_response(status, &body)
    }

    pub async fn gifs_featured(&self, pos: Option<&str>, limit: Option<u32>, locale: Option<&str>) -> Result<GifFetch> {
        let limit = clamp_page_size(limit).to_string();
        let mut params = Vec::new();
        if let Some(pos) = pos.filter(|p| !p.is_empty()) {
            params.push(("pos", pos));
        }
        params.push(("limit", &limit));
        let (status, body) = self.get("/api/chat/gifs/featured/", &params, locale).await?;
        classify_gif_response(status, &body)
    }

    pub async fn create_invite_link(&self, space_id: &str) -> Result<InviteLinkOutcome> {
        if !space_id.starts_with('!') || space_id.contains('/') {
            return Err(AppError::Validation("not a Matrix room id".into()));
        }
        let path = format!("/api/chat/workspaces/{}/invites/", urlencoding(space_id));
        let body = serde_json::json!({ "expires_in_days": INVITE_LINK_DAYS, "max_uses": Value::Null });
        let (status, text) = self.post(&path, &body).await?;
        classify_invite_link_response(status, &text)
    }

    /// Redeem a pasted link or token. An implausible input is `Unknown`
    /// without a request.
    pub async fn accept_invite(&self, token_or_url: &str) -> Result<AcceptInviteOutcome> {
        let Some(token) = parse_join_token(token_or_url) else {
            return Ok(AcceptInviteOutcome::Unknown);
        };
        let path = format!("/api/chat/invites/{}/accept/", urlencoding(&token));
        let (status, text) = self.post(&path, &serde_json::json!({})).await?;
        classify_accept_response(status, &text)
    }

    pub async fn preview_invite(&self, token_or_url: &str) -> Result<InvitePreviewOutcome> {
        let Some(token) = parse_join_token(token_or_url) else {
            return Ok(InvitePreviewOutcome::Unknown);
        };
        let path = format!("/api/chat/invites/{}/", urlencoding(&token));
        let (status, text) = self.get(&path, &[], None).await?;
        classify_preview_response(status, &text)
    }
}

/// Maximum HTTPS redirects followed when downloading a GIF rendition.
const MAX_MEDIA_REDIRECTS: usize = 5;

/// Whether `ip` is a public routable address.
///
/// IPv4 rejects loopback, private, link-local, unspecified/"this network",
/// documentation, IETF protocol assignments (`192.0.0.0/24`), CGNAT,
/// multicast, broadcast, and reserved (`240.0.0.0/4`) ranges. The IPv4
/// benchmarking range `198.18.0.0/15` is allowed on purpose: VPN and proxy
/// tools using fake-ip DNS (e.g. Clash) hand out addresses from this range
/// and route the connection themselves, so refusing it would stop GIFs from
/// loading for those users. This function only gates GIF/media downloads.
///
/// IPv6 uses an explicit allowlist:
/// - `::ffff:0:0/96` (IPv4-mapped) → judged by the embedded IPv4 address
/// - `64:ff9b::/96` (well-known NAT64) → judged by the embedded IPv4 address
/// - `2000::/3` (global unicast), excluding Teredo (`2001:0000::/32`),
///   benchmarking (`2001:0002::/48`), ORCHID / ORCHIDv2 (`2001:0010::/28`,
///   `2001:0020::/28`), and documentation (`2001:0db8::/32`); 6to4 (`2002::/16`)
///   is judged by its embedded IPv4 address.
/// - Every other IPv6 range (`::/96`, `::ffff:0:0:0/96`, `64:ff9b:1::/48`,
///   `100::/64`, `fc00::/7`, `fe80::/10`, `fec0::/10`, `ff00::/8`, etc.) is
///   refused.
fn is_public_ip(ip: std::net::IpAddr) -> bool {
    use std::net::{IpAddr, Ipv4Addr};
    match ip {
        IpAddr::V4(v4) => {
            let [a, b, c, _] = v4.octets();
            // 0.0.0.0/8 includes the unspecified address.
            let is_this_network = a == 0;
            let is_cgnat = a == 100 && (64..=127).contains(&b);
            // 192.0.0.0/24: IETF Protocol Assignments (RFC 6890).
            let is_ietf_protocol = a == 192 && b == 0 && c == 0;
            // 240.0.0.0/4, which also covers 255.255.255.255.
            let is_reserved = a >= 240;
            !(v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_multicast()
                || v4.is_documentation()
                || is_this_network
                || is_cgnat
                || is_ietf_protocol
                || is_reserved)
        }
        IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_public_ip(IpAddr::V4(mapped));
            }
            let s = v6.segments();
            let v4_from = |hi: u16, lo: u16| Ipv4Addr::new((hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8);
            // NAT64 well-known prefix `64:ff9b::/96`.
            if s[..6] == [0x0064, 0xff9b, 0, 0, 0, 0] {
                return is_public_ip(IpAddr::V4(v4_from(s[6], s[7])));
            }
            // Explicit allowlist: only global unicast `2000::/3` passes beyond
            // the two IPv4-embedding forms above.
            if (s[0] & 0xe000) != 0x2000 {
                return false;
            }
            // 6to4 `2002:AABB:CCDD::/48` carries the IPv4 address in segments 1-2.
            if s[0] == 0x2002 {
                return is_public_ip(IpAddr::V4(v4_from(s[1], s[2])));
            }
            let is_teredo = s[0] == 0x2001 && s[1] == 0x0000;
            let is_benchmarking = s[0] == 0x2001 && s[1] == 0x0002 && s[2] == 0x0000;
            let is_orchid = s[0] == 0x2001 && ((s[1] & 0xfff0) == 0x0010 || (s[1] & 0xfff0) == 0x0020);
            let is_documentation = s[0] == 0x2001 && s[1] == 0x0db8;
            !(is_teredo || is_benchmarking || is_orchid || is_documentation)
        }
    }
}

/// Whether `url` is an allowed public HTTPS media URL (strict `https` on port
/// 443, no userinfo, no loopback/local/single-label or empty-label hostnames,
/// and no non-public IP literals). A hostname that passes here can still
/// resolve to a local address; [`PublicOnlyResolver`] refuses those at connect
/// time.
pub(crate) fn is_allowed_media_url(url: &reqwest::Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    if !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    if url.port_or_known_default() != Some(443) {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let trimmed = host.trim_start_matches('[').trim_end_matches(']');
    if let Ok(ip) = trimmed.parse::<std::net::IpAddr>() {
        return is_public_ip(ip);
    }
    let lower = host.to_ascii_lowercase();
    let labels: Vec<&str> = lower.split('.').collect();
    // Require at least two non-empty labels so single-label names (`intranet`)
    // and malformed hosts (`.com`, `a..b`, `com.`) are rejected.
    if labels.len() < 2 || labels.iter().any(|label| label.is_empty()) {
        return false;
    }
    let tld = labels[labels.len() - 1];
    tld != "localhost" && tld != "local"
}

/// Keep only the public addresses of a DNS answer. `None` when nothing is
/// left, so the connection is refused rather than attempted.
fn public_addrs_only(addrs: impl IntoIterator<Item = std::net::SocketAddr>) -> Option<Vec<std::net::SocketAddr>> {
    let kept: Vec<_> = addrs.into_iter().filter(|a| is_public_ip(a.ip())).collect();
    (!kept.is_empty()).then_some(kept)
}

/// DNS resolver for the media client: resolves through the system resolver
/// and drops every non-public address. It runs for each new connection,
/// redirect hops included, so a public-looking hostname that resolves to a
/// loopback or LAN address (wildcard DNS such as `127.0.0.1.nip.io`) is never
/// connected to. IP-literal hosts skip DNS; [`is_allowed_media_url`] checks
/// those on the request and on every redirect hop.
struct PublicOnlyResolver;

impl reqwest::dns::Resolve for PublicOnlyResolver {
    fn resolve(&self, name: reqwest::dns::Name) -> reqwest::dns::Resolving {
        let host = name.as_str().to_string();
        Box::pin(async move {
            // Port 0: the connector substitutes the URL's port.
            let resolved = tokio::net::lookup_host((host.as_str(), 0)).await?;
            let Some(addrs) = public_addrs_only(resolved) else {
                debug!("chat: media host resolved only to non-public addresses");
                return Err(format!("{host} does not resolve to a public address").into());
            };
            Ok(Box::new(addrs.into_iter()) as reqwest::dns::Addrs)
        })
    }
}

/// Redirect decision for the media client. `previous_len` counts every URL
/// already requested, the original included, so `previous_len - 1` redirects
/// have been followed before this one and [`MAX_MEDIA_REDIRECTS`] are allowed.
fn media_redirect_allowed(previous_len: usize, next: &reqwest::Url) -> std::result::Result<(), &'static str> {
    if previous_len > MAX_MEDIA_REDIRECTS {
        Err("too many redirects")
    } else if !is_allowed_media_url(next) {
        Err("redirect target is not an allowed https media URL")
    } else {
        Ok(())
    }
}

/// Return a cached HTTP client for GIF media downloads whose redirect policy
/// enforces [`is_allowed_media_url`] on every hop and whose resolver refuses
/// non-public addresses, so neither the first request nor a redirect reaches
/// plain HTTP or a loopback/private address. Only a successfully built client
/// is cached; a build failure is retried on the next call.
fn media_http_client() -> Result<reqwest::Client> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let policy = reqwest::redirect::Policy::custom(|attempt| match media_redirect_allowed(attempt.previous().len(), attempt.url()) {
        Ok(()) => attempt.follow(),
        Err(reason) => attempt.error(reason),
    });
    let client = reqwest::Client::builder()
        .redirect(policy)
        .dns_resolver(PublicOnlyResolver)
        .timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|e| AppError::Other(format!("Could not build media HTTP client: {e}")))?;
    Ok(CLIENT.get_or_init(|| client).clone())
}

/// Fetch a media file (a GIF or its MP4) from the provider's CDN with no
/// credentials, no `Referer`, and a byte cap enforced twice: on the declared
/// `Content-Length` before the body is read, and on the bytes actually
/// received while streaming (a CDN may omit or lie about the length).
///
/// Only public `https` URLs are fetched — the proxy never returns anything else
/// and the desktop must not follow redirects to plain HTTP or local addresses.
pub async fn download_media(client: &reqwest::Client, url: &str, cap: u64) -> Result<Vec<u8>> {
    let parsed = reqwest::Url::parse(url).map_err(|_| AppError::Validation("not a valid URL".into()))?;
    if !is_allowed_media_url(&parsed) {
        return Err(AppError::Validation("only public https media URLs can be fetched".into()));
    }
    download_from(client, parsed, cap).await
}

/// [`download_media`] without the `https` requirement — for the mock-server
/// integration test only (it can only listen on plain HTTP). Not reachable
/// from any command.
#[doc(hidden)]
pub async fn download_media_unchecked_scheme(client: &reqwest::Client, url: &str, cap: u64) -> Result<Vec<u8>> {
    let parsed = reqwest::Url::parse(url).map_err(|_| AppError::Validation("not a valid URL".into()))?;
    download_from(client, parsed, cap).await
}

async fn download_from(client: &reqwest::Client, url: reqwest::Url, cap: u64) -> Result<Vec<u8>> {
    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| AppError::Other(format!("Could not fetch the GIF: {e}")))?;
    let status = resp.status();
    if !status.is_success() {
        return Err(AppError::Other(format!("Could not fetch the GIF ({})", status.as_u16())));
    }
    if let Some(declared) = resp.content_length()
        && declared > cap
    {
        return Err(AppError::Validation(too_large_message(cap)));
    }
    let mut bytes: Vec<u8> = Vec::with_capacity(resp.content_length().unwrap_or(0).min(cap) as usize);
    let mut stream = resp;
    while let Some(chunk) = stream
        .chunk()
        .await
        .map_err(|e| AppError::Other(format!("Could not fetch the GIF: {e}")))?
    {
        if bytes.len() as u64 + chunk.len() as u64 > cap {
            return Err(AppError::Validation(too_large_message(cap)));
        }
        bytes.extend_from_slice(&chunk);
    }
    debug!(bytes = bytes.len(), "chat: media downloaded");
    Ok(bytes)
}

// -------------------------------------------------------------- commands --

/// Search the GIF proxy. `locale` is the webview's `navigator.language`.
#[tauri::command]
pub async fn chat_gifs_search(
    state: tauri::State<'_, AppState>,
    q: String,
    pos: Option<String>,
    limit: Option<u32>,
    locale: Option<String>,
) -> Result<GifFetch> {
    let backend = ChatBackend::from_state(&state).await?;
    backend.gifs_search(&q, pos.as_deref(), limit, locale.as_deref()).await
}

/// The proxy's featured/trending page (also the availability probe with `limit = 1`).
#[tauri::command]
pub async fn chat_gifs_featured(
    state: tauri::State<'_, AppState>,
    pos: Option<String>,
    limit: Option<u32>,
    locale: Option<String>,
) -> Result<GifFetch> {
    let backend = ChatBackend::from_state(&state).await?;
    backend.gifs_featured(pos.as_deref(), limit, locale.as_deref()).await
}

/// Download a picked GIF rendition for the webview to encrypt and upload.
/// Raw bytes via [`tauri::ipc::Response`] (JSON would triple an 8 MiB GIF).
#[tauri::command]
pub async fn chat_gif_download(state: tauri::State<'_, AppState>, url: String, cap: Option<u64>) -> Result<tauri::ipc::Response> {
    let _account_id = state.current_account_id()?;
    let client = media_http_client()?;
    let bytes = download_media(&client, &url, effective_cap(cap)).await?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[tauri::command]
pub async fn chat_create_workspace_invite(state: tauri::State<'_, AppState>, space_id: String) -> Result<InviteLinkOutcome> {
    let backend = ChatBackend::from_state(&state).await?;
    backend.create_invite_link(&space_id).await
}

#[tauri::command]
pub async fn chat_accept_workspace_invite(state: tauri::State<'_, AppState>, token_or_url: String) -> Result<AcceptInviteOutcome> {
    let backend = ChatBackend::from_state(&state).await?;
    backend.accept_invite(&token_or_url).await
}

#[tauri::command]
pub async fn chat_preview_workspace_invite(state: tauri::State<'_, AppState>, token_or_url: String) -> Result<InvitePreviewOutcome> {
    let backend = ChatBackend::from_state(&state).await?;
    backend.preview_invite(&token_or_url).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn page() -> Value {
        json!({
            "results": [
                {
                    "id": "abc",
                    "title": "Hello",
                    "preview": { "url": "https://cdn/p.gif", "width": 200, "height": 100 },
                    "full": { "url": "https://cdn/f.gif", "width": 400, "height": 200, "size": 1234 },
                    "mp4": { "url": "https://cdn/f.mp4", "size": 99 },
                    "extra": "ignored"
                }
            ],
            "next": "cursor-2",
            "meta": { "attribution": "Powered by GIPHY" }
        })
    }

    #[test]
    fn normalises_fields_and_attribution() {
        let p = normalise_gif_page(&page());
        assert_eq!(p.results.len(), 1);
        let r = &p.results[0];
        assert_eq!(r.id, "abc");
        assert_eq!(r.title, "Hello");
        assert_eq!(r.preview.width, 200);
        assert_eq!(r.full.size, 1234);
        assert_eq!(r.mp4.as_ref().unwrap().url, "https://cdn/f.mp4");
        assert_eq!(p.next.as_deref(), Some("cursor-2"));
        assert_eq!(p.attribution.as_deref(), Some("Powered by GIPHY"));
    }

    #[test]
    fn attribution_is_verbatim_or_absent() {
        let mut raw = page();
        raw["meta"]["attribution"] = json!("  Tenor  ");
        assert_eq!(normalise_gif_page(&raw).attribution.as_deref(), Some("Tenor"));
        raw["meta"]["attribution"] = json!("   ");
        assert_eq!(normalise_gif_page(&raw).attribution, None);
        raw.as_object_mut().unwrap().remove("meta");
        assert_eq!(normalise_gif_page(&raw).attribution, None);
    }

    #[test]
    fn drops_incomplete_entries_and_tolerates_missing_mp4_and_empty_cursor() {
        let raw = json!({
            "results": [
                { "id": "no-preview", "full": { "url": "https://cdn/f.gif" } },
                { "id": "no-full", "preview": { "url": "https://cdn/p.gif" } },
                { "id": "ok", "preview": { "url": "https://cdn/p.gif" }, "full": { "url": "https://cdn/f.gif" } },
                "garbage",
                { "preview": { "url": "https://cdn/p.gif" }, "full": { "url": "https://cdn/f.gif" } }
            ],
            "next": ""
        });
        let p = normalise_gif_page(&raw);
        assert_eq!(p.results.iter().map(|r| r.id.as_str()).collect::<Vec<_>>(), vec!["ok"]);
        assert_eq!(p.results[0].mp4, None);
        assert_eq!(p.results[0].full.size, 0);
        assert_eq!(p.results[0].title, "");
        assert_eq!(p.next, None);
    }

    #[test]
    fn survives_a_body_that_is_not_a_page() {
        for raw in [json!(null), json!([]), json!("x"), json!({ "results": "nope" })] {
            let p = normalise_gif_page(&raw);
            assert!(p.results.is_empty());
            assert_eq!(p.next, None);
        }
    }

    #[test]
    fn gif_status_mapping() {
        assert_eq!(
            classify_gif_response(503, r#"{"code":"gifs_not_configured"}"#).unwrap(),
            GifFetch::Disabled {
                code: Some(GIFS_NOT_CONFIGURED.into())
            }
        );
        assert_eq!(classify_gif_response(503, "").unwrap(), GifFetch::Disabled { code: None });
        assert_eq!(classify_gif_response(429, "").unwrap(), GifFetch::Throttled);
        assert!(matches!(classify_gif_response(401, "x"), Err(AppError::Api { status: 401, .. })));
        assert!(matches!(classify_gif_response(200, "not json"), Err(AppError::Other(_))));
        assert!(matches!(classify_gif_response(200, "{}").unwrap(), GifFetch::Page(p) if p.results.is_empty()));
    }

    #[test]
    fn gif_outcome_wire_shape_is_kind_tagged() {
        let v = serde_json::to_value(GifFetch::Disabled { code: None }).unwrap();
        assert_eq!(v["kind"], "disabled");
        let v = serde_json::to_value(GifFetch::Throttled).unwrap();
        assert_eq!(v["kind"], "throttled");
        let v = serde_json::to_value(classify_gif_response(200, &page().to_string()).unwrap()).unwrap();
        assert_eq!(v["kind"], "page");
        assert_eq!(v["attribution"], "Powered by GIPHY");
        assert_eq!(v["results"][0]["full"]["size"], 1234);
    }

    #[test]
    fn invite_link_status_mapping() {
        let ok = r#"{"token":"tok_12345678","url":"https://console.hippius.com/chat/join/tok_12345678","expires_at":"2026-01-01T00:00:00Z","max_uses":null,"uses":0,"space_id":"!s:hippius.com"}"#;
        match classify_invite_link_response(201, ok).unwrap() {
            InviteLinkOutcome::Link(l) => {
                assert_eq!(l.token, "tok_12345678");
                assert_eq!(l.max_uses, None);
            }
            other => panic!("{other:?}"),
        }
        assert_eq!(classify_invite_link_response(403, "").unwrap(), InviteLinkOutcome::Forbidden);
        assert_eq!(classify_invite_link_response(404, "").unwrap(), InviteLinkOutcome::Unavailable);
        assert!(matches!(classify_invite_link_response(500, ""), Err(AppError::Api { status: 500, .. })));
        assert_eq!(serde_json::to_value(InviteLinkOutcome::Unavailable).unwrap()["kind"], "unavailable");
    }

    #[test]
    fn accept_and_preview_status_mapping() {
        assert_eq!(
            classify_accept_response(200, r#"{"space_id":"!s:h","room_ids":["!a:h"]}"#).unwrap(),
            AcceptInviteOutcome::Accepted {
                space_id: "!s:h".into(),
                room_ids: vec!["!a:h".into()]
            }
        );
        // `room_ids` may be missing on an older backend.
        assert!(matches!(
            classify_accept_response(200, r#"{"space_id":"!s:h"}"#).unwrap(),
            AcceptInviteOutcome::Accepted { room_ids, .. } if room_ids.is_empty()
        ));
        assert_eq!(classify_accept_response(404, "").unwrap(), AcceptInviteOutcome::Unknown);
        assert_eq!(classify_accept_response(410, "").unwrap(), AcceptInviteOutcome::Expired);
        assert!(matches!(classify_accept_response(401, ""), Err(AppError::Api { status: 401, .. })));

        let preview = r#"{"space_id":"!s:h","workspace_name":"Acme","inviter_display_name":null,"expires_at":"2026-01-01T00:00:00Z"}"#;
        assert!(matches!(classify_preview_response(200, preview).unwrap(), InvitePreviewOutcome::Preview(p) if p.workspace_name == "Acme"));
        assert_eq!(classify_preview_response(404, "").unwrap(), InvitePreviewOutcome::Unknown);
        assert_eq!(classify_preview_response(410, "").unwrap(), InvitePreviewOutcome::Expired);
        let v = serde_json::to_value(AcceptInviteOutcome::Accepted {
            space_id: "!s:h".into(),
            room_ids: vec![],
        })
        .unwrap();
        assert_eq!(v["kind"], "accepted");
        assert_eq!(v["space_id"], "!s:h");
    }

    #[test]
    fn join_tokens_accept_url_safe_and_reject_the_rest() {
        assert!(is_plausible_join_token("abcDEF12_-"));
        assert!(!is_plausible_join_token("short"));
        assert!(!is_plausible_join_token("has space 123"));
        assert!(!is_plausible_join_token("a/b/c/d/e/f"));
        assert!(!is_plausible_join_token(&"x".repeat(129)));
        assert!(is_plausible_join_token(&"x".repeat(128)));
    }

    #[test]
    fn parses_a_token_out_of_a_pasted_link_or_bare_token() {
        assert_eq!(parse_join_token("  tok_12345678 "), Some("tok_12345678".into()));
        assert_eq!(
            parse_join_token("https://console.hippius.com/chat/join/tok_12345678"),
            Some("tok_12345678".into())
        );
        assert_eq!(
            parse_join_token("https://console.hippius.com/chat/join/tok_12345678/"),
            Some("tok_12345678".into())
        );
        assert_eq!(
            parse_join_token("https://console.hippius.com/chat/join/tok_12345678?utm=x#frag"),
            Some("tok_12345678".into())
        );
        assert_eq!(parse_join_token("https://console.hippius.com/chat/join/"), None);
        assert_eq!(parse_join_token("https://console.hippius.com/chat/join/bad token"), None);
        assert_eq!(parse_join_token("not a link"), None);
        assert_eq!(parse_join_token(""), None);
    }

    #[test]
    fn page_size_and_cap_are_clamped() {
        assert_eq!(clamp_page_size(None), GIF_PAGE_SIZE);
        assert_eq!(clamp_page_size(Some(0)), 1);
        assert_eq!(clamp_page_size(Some(9999)), GIF_PAGE_MAX);
        assert_eq!(effective_cap(None), GIF_MAX_BYTES);
        assert_eq!(effective_cap(Some(u64::MAX)), MEDIA_DOWNLOAD_CEILING);
        assert_eq!(effective_cap(Some(0)), 1);
        assert_eq!(too_large_message(GIF_MAX_BYTES), "This GIF is too large to send (limit 8 MB)");
    }

    #[tokio::test]
    async fn download_rejects_non_https_before_any_request() {
        let client = reqwest::Client::new();
        for url in [
            "http://example.com/a.gif",
            "file:///etc/passwd",
            "ftp://x/y",
            "not a url",
            "data:image/gif;base64,R0lGODlh",
            "https://localhost/a.gif",
            "https://sub.localhost/a.gif",
            "https://127.0.0.1/a.gif",
            "https://[::1]/a.gif",
            "https://10.0.0.1/a.gif",
            "https://169.254.169.254/latest/meta-data/",
            "https://192.168.1.1/a.gif",
            "https://100.64.0.1/a.gif",
            "https://[::ffff:127.0.0.1]/a.gif",
        ] {
            let err = download_media(&client, url, GIF_MAX_BYTES).await.unwrap_err();
            assert!(matches!(err, AppError::Validation(_)), "{url}: {err}");
        }
    }

    #[test]
    fn allowed_media_url_accepts_public_https_hosts() {
        for url in [
            "https://media.giphy.com/media/abc/giphy.gif",
            "https://media.tenor.com/abc/tenor.gif",
            "https://8.8.8.8/a.gif",
        ] {
            let parsed = reqwest::Url::parse(url).unwrap();
            assert!(is_allowed_media_url(&parsed), "expected allowed: {url}");
        }
    }

    #[test]
    fn allowed_media_url_rejects_single_label_empty_label_userinfo_and_non_443_ports() {
        for url in [
            "https://intranet/a.gif",
            "https://intranet./a.gif",
            "https://nas/a.gif",
            "https://.com/a.gif",
            "https://a..b/a.gif",
            "https://com./a.gif",
            "https://media.giphy.com:8443/a.gif",
            "https://8.8.8.8:8443/a.gif",
            "https://user:pass@media.giphy.com/a.gif",
            "https://user@media.giphy.com/a.gif",
            "https://:pass@media.giphy.com/a.gif",
        ] {
            let parsed = reqwest::Url::parse(url).unwrap();
            assert!(!is_allowed_media_url(&parsed), "expected refused: {url}");
        }
        let explicit_443 = reqwest::Url::parse("https://media.giphy.com:443/a.gif").unwrap();
        assert!(is_allowed_media_url(&explicit_443));
    }

    #[test]
    fn public_ip_refuses_reserved_ipv4_ranges() {
        for ip in [
            "0.0.0.0",
            "0.1.2.3",
            "192.0.0.1",
            "192.0.2.1",
            "198.51.100.1",
            "203.0.113.1",
            "240.0.0.1",
            "255.255.255.255",
            "127.0.0.1",
            "100.64.0.1",
        ] {
            assert!(!is_public_ip(ip.parse().unwrap()), "expected non-public: {ip}");
        }
        // Neighbours of the reserved ranges stay public.
        for ip in ["1.0.0.1", "192.0.1.1", "198.17.255.255", "198.20.0.0", "198.20.0.1", "223.255.255.254"] {
            assert!(is_public_ip(ip.parse().unwrap()), "expected public: {ip}");
        }
        // 198.18.0.0/15 is allowed: VPN and proxy tools using fake-ip DNS
        // hand out addresses from this range for ordinary public hosts.
        for ip in ["198.18.0.1", "198.19.255.254"] {
            assert!(is_public_ip(ip.parse().unwrap()), "expected allowed (fake-ip range): {ip}");
        }
        let fake_ip = std::net::SocketAddr::from(([198, 18, 0, 7], 443));
        assert_eq!(public_addrs_only([fake_ip]), Some(vec![fake_ip]));
    }

    #[test]
    fn public_ip_enforces_ipv6_allowlist_and_embedded_ipv4() {
        for ip in [
            "::",
            "::1",
            "::8.8.8.8",
            "::127.0.0.1",
            "::10.0.0.1",
            "::ffff:192.168.0.1",
            "::ffff:0:0:127.0.0.1",
            "64:ff9b::127.0.0.1",
            "64:ff9b::a9fe:a9fe",
            "64:ff9b:1::1",
            "100::1",
            "2001:0:0:0:0:0:80ff:fffe",
            "2001:2::1",
            "2001:10::1",
            "2001:20::1",
            "2001:db8::1",
            "2002:7f00:1::",
            "2002:c0a8:101::1",
            "fc00::1",
            "fe80::1",
            "fec0::1",
            "ff02::1",
        ] {
            assert!(!is_public_ip(ip.parse().unwrap()), "expected non-public: {ip}");
        }
        for ip in ["::ffff:8.8.8.8", "64:ff9b::8.8.8.8", "2002:808:808::1", "2606:4700::1111"] {
            assert!(is_public_ip(ip.parse().unwrap()), "expected public: {ip}");
        }
    }

    #[test]
    fn public_addrs_only_drops_local_answers() {
        let addr = |s: &str| std::net::SocketAddr::new(s.parse().unwrap(), 0);
        assert_eq!(public_addrs_only([addr("127.0.0.1"), addr("::1"), addr("192.168.1.10")]), None);
        assert_eq!(public_addrs_only(Vec::new()), None);
        assert_eq!(
            public_addrs_only([addr("10.0.0.1"), addr("93.184.216.34"), addr("fd00::1"), addr("2606:4700::1111")]),
            Some(vec![addr("93.184.216.34"), addr("2606:4700::1111")])
        );
    }

    /// `localhost` resolves without the network, to loopback only, so the
    /// resolver must refuse it rather than hand the connector an address.
    #[tokio::test]
    async fn public_only_resolver_refuses_a_name_that_resolves_to_loopback() {
        use reqwest::dns::Resolve;
        let name: reqwest::dns::Name = "localhost".parse().unwrap();
        let result = PublicOnlyResolver.resolve(name).await;
        assert!(result.is_err(), "loopback answer must be refused");
    }

    #[test]
    fn media_redirects_allow_exactly_the_cap() {
        let next = reqwest::Url::parse("https://media.giphy.com/a.gif").unwrap();
        // previous_len = original + redirects already followed.
        for followed in 0..MAX_MEDIA_REDIRECTS {
            assert!(
                media_redirect_allowed(followed + 1, &next).is_ok(),
                "redirect #{} must be followed",
                followed + 1
            );
        }
        assert!(media_redirect_allowed(MAX_MEDIA_REDIRECTS + 1, &next).is_err());
        let plain = reqwest::Url::parse("http://media.giphy.com/a.gif").unwrap();
        assert!(media_redirect_allowed(1, &plain).is_err());
    }
}
