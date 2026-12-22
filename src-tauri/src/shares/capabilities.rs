//! `GET /v1/capabilities` — anonymous server feature advertisement.
//!
//! Returned shape from the server (see `hcfs-server::shares::types::Capabilities`):
//!
//! ```json
//! { "shares": true }
//! ```
//!
//! Old hcfs-server deployments don't have this route at all; a 404
//! collapses to `{ shares: false }` so a desktop pointed at a stale
//! server hides the share UI rather than throwing a "the route is
//! gone" error at the user.
//!
//! ## Region handling
//!
//! When the per-account `hcfs_config.server_url` is empty (the
//! region-probe sentinel), we cannot route this anonymous call through
//! `HcfsClient` because the share endpoints aren't yet exposed there
//! and the resolved base URL accessor is `pub(super)` in hcfs-client.
//! We therefore walk the regional fallback list from
//! [`crate::sync::region`] and return the first 2xx (or "shares: false"
//! on 404). The list is mirrored from hcfs-client and pinned by a
//! drift-detection test in that module.

use crate::error::{AppError, Result};
use crate::sync::region::regional_base_urls;
use serde::{Deserialize, Serialize};
use tracing::{debug, warn};

/// Server feature flags. Struct-level `#[serde(default)]` makes every
/// missing field `false`, which is how an older deployment (predating a
/// given flag) reads as "feature unavailable" instead of a parse error.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct ServerCapabilities {
    pub shares: bool,
    /// Browsable folder shares (`/v1/folder-shares`). Mirrors
    /// `hcfs-server::shares::types::Capabilities::folder_shares`; servers
    /// that predate the routes omit the field entirely.
    pub folder_shares: bool,
    /// `/v1/folder-shares/by-hash/{token_hash}` revoke + re-expire, which
    /// let this device act on a share whose plaintext token it never held.
    ///
    /// Separate from [`Self::folder_shares`] because it ships later: a
    /// server can advertise folder shares and still lack these routes, which
    /// is exactly what production looks like between the two deploys. On
    /// such a server the routes answer a bare 404 — indistinguishable from
    /// "already revoked" — so acting on the older flag would report a live,
    /// anonymously readable share as turned off.
    pub folder_share_revoke_by_hash: bool,
    /// `PUT /v1/shares/owner-wraps` and `PUT /v1/folder-shares/owner-wraps`,
    /// plus `owner_wrap` on the owner listings. Absent on older servers.
    pub share_owner_wrap: bool,
    /// Folder grants: share one folder of a shared drive, read-only
    /// (`HCFS_FEATURE_FOLDER_GRANTS`). Requires shared drives. Absent on
    /// older servers and off in prod until clients are ready.
    pub folder_grants: bool,
    /// `POST /v1/folder-shares` takes `owner_ss58`, so an Editor or Manager
    /// can share a folder by link inside a drive somebody else owns
    /// (hcfs #458). Absent on older servers, which read that mint under the
    /// caller's own account and find nothing.
    pub member_folder_shares: bool,
    /// Writer (Editor) folder invites are accepted
    /// (`HCFS_FEATURE_FOLDER_GRANT_WRITES`, HCFS #475). A HINT only: the
    /// desktop still sends an Editor folder invite without it and turns the
    /// server's refusal into "coming soon", so the option lights up on its
    /// own the day the server turns it on. See `shared_drives::folder_roles`.
    pub folder_grant_writes: bool,
    /// Folder links whose files are uploaded as a copy
    /// (`/v1/folder-shares/uploads`, hcfs #547), which is how a folder
    /// outside every drive is shared from Finder. Absent on older servers;
    /// the Finder path refuses with "isn't available yet" without it.
    pub upload_folder_shares: bool,
    /// `PUT` / `DELETE /v1/shares/{token}/preview`: the picture a chat app
    /// shows for a file link (`shares::preview`). Absent on older servers,
    /// which then get no preview and no request.
    pub share_preview: bool,
    /// A file link opened while its file is still uploading answers
    /// "still uploading" (`409 share_uploading` with the chunks received so
    /// far, hcfs #1454) instead of the bodiless 404 an older server gives,
    /// and the share page says so. Such a server also takes the link's
    /// switches and chat preview during the upload. A capture's link is
    /// handed out (copied, opened, its switches and preview sent) before its
    /// upload finishes only against such a server
    /// (`capture::commands::link_first`).
    pub share_open_while_uploading: bool,
    /// Share link insights (hcfs #670): `GET /v1/shares/{token}/insights`
    /// and `PATCH /v1/shares/{token}/settings`. Absent on older servers,
    /// which then get no switches sent and show no Insights.
    pub share_insights: bool,
    /// Encrypted comments and reactions on share links (hcfs #671). Absent
    /// on older servers: no Comments or Reactions switch, no comment list.
    pub share_comments: bool,
    /// Email notifications about share links (hcfs #672),
    /// `/v1/notification-preferences`. Absent on older servers, which show
    /// no such preferences.
    pub share_notifications: bool,
    /// The visit emails: a link's own email setting (`notifications.visits`
    /// on each owner listing row and `PUT /v1/shares/{token}/notifications`)
    /// and the `return_visits` preference. Absent on older servers and off
    /// in production until the emails are ready: no Return visits row, no
    /// per-link email setting, and nothing is sent.
    pub share_link_notifications: bool,
    /// The NDA-accepted and refused-viewer emails, and their `nda_accepts`
    /// and `gate_refusals` preferences. Absent on older servers and off in
    /// production until the emails are ready: no rows for them.
    pub share_event_notifications: bool,
    /// Per-link view and comment counts on the owner's share listing
    /// (hcfs #805). Absent on older servers: the Captures row's Insights
    /// button carries no count and the tables no Views or Comments column.
    pub share_listing_counts: bool,
    /// When the owner last looked at a link's Insights (hcfs #805), for the
    /// "new since you last looked" dot. Absent on older servers: no dot.
    pub share_insights_seen: bool,
    /// Replies to a comment, and the owner's own replies (hcfs #804). Absent
    /// on older servers: comments list flat, with no Owner badge.
    pub share_comment_replies: bool,
    /// The moment of the recording each reaction was made at (hcfs #803).
    /// Absent on older servers: reactions are totals only.
    pub share_reaction_moments: bool,
    /// Document views (`kind: "document"`) and the per-page Insights they
    /// feed: drop-off and time per page, and each viewer's pages seen. Absent
    /// on older servers: the Insights sheet has no Pages tab.
    pub share_document_views: bool,
    /// The owner's Allow download switch on a file link: `download` in the
    /// link settings, the owner listing and the link's metadata. Turning it
    /// off needs a paid plan. Absent on older servers, which refuse the key:
    /// no switch is shown and none is sent.
    pub share_download_switch: bool,
    /// Email gates on file links (`PUT|GET|DELETE /v1/shares/{token}/gate`,
    /// hcfs #1178): a link asks for a verified email before it opens. Absent
    /// on older servers and off in production until the share page is ready:
    /// no "Ask for email" switch is shown and no gate request is sent.
    pub share_gates: bool,
    /// NDA texts on file links (`PUT|DELETE /v1/shares/{token}/nda`,
    /// `GET .../nda/accepts`, hcfs #1186): viewers accept a text before the
    /// file opens. Absent on older servers and on one without a gate key: no
    /// "Ask to accept an NDA" switch and no NDA tab, and nothing is sent.
    pub share_nda: bool,
    /// Email gates on folder links (`PUT|GET|DELETE
    /// /v1/folder-shares/by-hash/{token_hash}/gate`, hcfs #1414): the file
    /// link's gate, addressed by the link's token hash. Tracks `share_gates`.
    /// Absent on older servers: no "Ask for email" on a folder link.
    pub folder_share_gates: bool,
    /// NDA texts on folder links (`PUT|DELETE .../by-hash/{token_hash}/nda`,
    /// `GET .../nda/accepts`, hcfs #1446), sealed under the link's content
    /// key. Tracks `share_nda`. Absent on older servers: no NDA on a folder
    /// link and no NDA tab in its Insights.
    pub folder_share_nda: bool,
    /// A file link can end on a chosen date (`expires_at` on the expiry
    /// `PATCH`, hcfs #1412), not only after a preset. Absent on older
    /// servers, which refuse the field: only the presets are offered.
    pub share_expiry_date: bool,
    /// The watermark is a link setting of its own (`watermark` in
    /// `PATCH .../settings`, hcfs #1413). Absent on older servers, which
    /// refuse the key and draw it on a PDF while downloads are off.
    pub share_watermark_switch: bool,
    /// An NDA accept carries the signer's typed name, sealed under the link
    /// key (`name_ct` on `GET .../nda/accepts`, hcfs #1419). Absent on older
    /// servers, which send no name.
    pub share_nda_signer_names: bool,
    /// Sealed per-account blobs (`GET|PUT /v1/account/blobs/{name}`, hcfs
    /// #1422), where the owner's saved NDAs are kept so every device reads
    /// one list. Absent on older servers: no saved NDAs are offered.
    pub account_blobs: bool,
    /// Links per person (`POST /v1/shares/{token}/recipients`, hcfs #1183):
    /// one link for each person over one stored copy, each with its own
    /// name, views and revoke. Absent on older servers and off in production
    /// until it is turned on: no "Links per person" section, nothing sent.
    pub share_recipient_links: bool,
    /// Insights grouped by person (`GET /v1/shares/{token}/group-insights`,
    /// hcfs #1291): every link of a file's group together. Absent on older
    /// servers: no People tab.
    pub share_group_insights: bool,
    /// Link-secret folder links (thenervelab/hcfs#665): a folder link's
    /// fragment is a per-link secret (`#s=` / `#sp=`) and the server keeps the
    /// drive key sealed under it. Advertised only once the console can open
    /// such links (`HCFS_FEATURE_FOLDER_LINK_ENVELOPES`), so until then every
    /// mint, the member one included, stays on `#k=` / `#p=`.
    pub folder_share_link_envelopes: bool,
    /// Link-secret drive invites (thenervelab/hcfs#686): an invite link's
    /// fragment is a per-link secret (`#i=`) and the server keeps the invite's
    /// key sealed under it, released only to an account that could join.
    /// Advertised only once the console can open such invites
    /// (`HCFS_FEATURE_INVITE_LINK_ENVELOPES`), so until then every invite
    /// mint stays on `#k=`.
    pub drive_invite_link_envelopes: bool,
    /// Moves between drives (`/v1/drive_moves`, `HCFS_FEATURE_DRIVE_MOVES`).
    /// Absent on older servers and off in production until it is turned
    /// on: Move to… shows no drive picker, and no move is sent.
    pub drive_moves: bool,
    /// Drive Trash (`/v1/trash/...`, `HCFS_FEATURE_DRIVE_TRASH`). Absent on
    /// older servers and off in production until it is turned on: Delete
    /// stays a permanent delete, the Trash page is hidden, and no trash
    /// request is sent.
    pub drive_trash: bool,
    /// Days an item stays in Trash before the server deletes it forever
    /// (`HCFS_TRASH_RETENTION_DAYS`). Absent on older servers; read through
    /// [`crate::sync::fileops::trash::wire::retention_days`], which falls
    /// back to 30.
    pub trash_retention_days: Option<u32>,
    /// Insights for folder links (`/v1/folder-shares/by-hash/{h}/insights`
    /// and `/settings`). Absent on older servers: no folder link Insights.
    pub folder_share_insights: bool,
    /// Whether the response carried a `folder_grants` key AT ALL, true or
    /// false. Not a server field: set by [`parse_capabilities`].
    ///
    /// A server that knows folder invites refuses one it cannot honour. One
    /// that predates them ignores `path_prefix` and mints (or MAILS) a
    /// whole-drive invite in its place, so no folder request is sent to a
    /// server that does not know the key. Never serialized to the FE.
    #[serde(skip)]
    pub folder_grants_known: bool,
}

/// Parse a `/v1/capabilities` body, recording whether the server knows about
/// folder grants at all (see [`ServerCapabilities::folder_grants_known`]).
pub fn parse_capabilities(body: &str) -> Result<ServerCapabilities> {
    let value: serde_json::Value = serde_json::from_str(body).map_err(|e| AppError::Hcfs(format!("capabilities parse failed: {e}")))?;
    let known = value.get("folder_grants").is_some_and(serde_json::Value::is_boolean);
    let mut caps: ServerCapabilities = serde_json::from_value(value).map_err(|e| AppError::Hcfs(format!("capabilities parse failed: {e}")))?;
    caps.folder_grants_known = known;
    Ok(caps)
}

/// Hit `<base>/v1/capabilities` once. 404 collapses to a
/// `Default::default()` (i.e. `shares: false`) per the comment on
/// `hcfs-server::shares::types::Capabilities` — old deployments don't
/// have the route at all and we want them to look like "feature
/// unavailable" rather than "RPC error".
async fn fetch_one(client: &reqwest::Client, base: &str) -> Result<ServerCapabilities> {
    let url = format!("{}/v1/capabilities", base.trim_end_matches('/'));
    let resp = client
        .get(&url)
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await
        .map_err(|e| AppError::Hcfs(format!("capabilities fetch failed for {base}: {e}")))?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Ok(ServerCapabilities::default());
    }
    if !resp.status().is_success() {
        return Err(AppError::Api {
            status: resp.status().as_u16(),
            body: resp.text().await.unwrap_or_default(),
        });
    }
    let body = resp.text().await.map_err(|e| AppError::Hcfs(format!("capabilities read failed: {e}")))?;
    parse_capabilities(&body)
}

/// Fetch the capabilities of the configured HCFS server for this
/// account. Uses the desktop's shared `reqwest::Client` so the request
/// participates in the same connection pool / timeouts as everything
/// else.
pub(crate) async fn fetch_capabilities(state: &crate::app_state::AppState, account_id: &str) -> Result<ServerCapabilities> {
    let pool = state.pool()?;
    let server_url = crate::sync::remote::get_server_url(pool, account_id).await?;

    // Explicit per-account URL: hit it directly, no region race.
    if !server_url.is_empty() {
        debug!(server_url = %server_url, "[capabilities] using configured server URL");
        return fetch_one(&state.api_client, &server_url).await;
    }

    // Auto-detect mode: the shared fastest region first, then the others, so
    // one region failing between two races does not hide the share UI.
    let fastest = state.hcfs_region.base_url(&state.api_client, "").await;
    let others = regional_base_urls().iter().copied().filter(|base| *base != fastest);
    let mut last_err: Option<AppError> = None;
    for base in std::iter::once(fastest.as_str()).chain(others) {
        debug!(base, "[capabilities] probing regional URL");
        match fetch_one(&state.api_client, base).await {
            Ok(caps) => return Ok(caps),
            Err(e) => {
                warn!(base, error = %e, "[capabilities] regional probe failed; trying next");
                last_err = Some(e);
            }
        }
    }
    Err(last_err.unwrap_or_else(|| AppError::Hcfs("no regional URLs configured".into())))
}

/// Tauri command exposing `ServerCapabilities` to the frontend so the
/// share-related UI surfaces (context-menu item, "My Shares" page) can
/// hide themselves on old servers.
#[tauri::command]
pub async fn hcfs_get_capabilities(state: tauri::State<'_, crate::app_state::AppState>, account_id: String) -> Result<ServerCapabilities> {
    let account_id = state.require_session_account(&account_id)?;
    fetch_capabilities(&state, &account_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A pre-folder-shares server advertises `{"shares":true}` only; the
    /// missing field must read as "folder shares unavailable", not a parse
    /// error — that is the whole deployment-skew story for the flag.
    #[test]
    fn missing_folder_shares_field_defaults_to_false() {
        let caps: ServerCapabilities = serde_json::from_str(r#"{"shares":true}"#).expect("parse old-server shape");
        assert!(caps.shares);
        assert!(!caps.folder_shares);
    }

    /// The by-hash revoke routes ship after folder shares, so a server can
    /// advertise `folder_shares` without them. That combination is what
    /// production looks like between the two deploys, and reading the
    /// by-hash flag as true there would let the desktop treat a "no such
    /// route" 404 as "already revoked" — telling the user a live,
    /// anonymously readable share had been turned off.
    #[test]
    fn folder_shares_without_by_hash_reads_as_by_hash_unavailable() {
        let caps: ServerCapabilities = serde_json::from_str(r#"{"shares":true,"folder_shares":true}"#).expect("parse");
        assert!(caps.folder_shares);
        assert!(!caps.folder_share_revoke_by_hash);
    }

    #[test]
    fn trash_retention_is_read_when_sent() {
        let caps = parse_capabilities(r#"{"drive_trash":true,"trash_retention_days":14}"#).expect("parse");
        assert_eq!(caps.trash_retention_days, Some(14));
        let old = parse_capabilities(r#"{"drive_trash":true}"#).expect("parse");
        assert_eq!(
            old.trash_retention_days, None,
            "a server that names no retention leaves the 30 day default"
        );
    }

    #[test]
    #[allow(clippy::too_many_lines)] // one flat list of every capability, read top to bottom
    fn full_capabilities_shape_round_trips() {
        let caps: ServerCapabilities = serde_json::from_str(concat!(
            r#"{"shares":true,"folder_shares":true,"folder_share_revoke_by_hash":true,"share_owner_wrap":true,"#,
            r#""folder_grants":true,"member_folder_shares":true,"folder_grant_writes":true,"upload_folder_shares":true,"#,
            r#""share_preview":true,"folder_share_link_envelopes":true,"drive_invite_link_envelopes":true,"#,
            r#""share_insights":true,"share_comments":true,"share_notifications":true,"#,
            r#""share_link_notifications":true,"share_event_notifications":true,"#,
            r#""share_listing_counts":true,"share_insights_seen":true,"share_comment_replies":true,"#,
            r#""share_reaction_moments":true,"share_document_views":true,"share_download_switch":true,"share_gates":true,"share_nda":true,"#,
            r#""folder_share_gates":true,"folder_share_nda":true,"#,
            r#""share_recipient_links":true,"share_group_insights":true,"#,
            r#""share_expiry_date":true,"share_watermark_switch":true,"share_nda_signer_names":true,"account_blobs":true,"#,
            r#""drive_moves":true,"folder_share_insights":true,"drive_trash":true,"share_open_while_uploading":true}"#,
        ))
        .expect("parse");
        assert!(caps.shares);
        assert!(caps.folder_shares);
        assert!(caps.folder_share_revoke_by_hash);
        assert!(caps.share_owner_wrap);
        assert!(caps.folder_grants);
        assert!(caps.member_folder_shares);
        assert!(caps.folder_grant_writes);
        assert!(caps.upload_folder_shares);
        assert!(caps.share_preview);
        assert!(caps.share_open_while_uploading);
        assert!(caps.share_insights);
        assert!(caps.share_comments);
        assert!(caps.share_notifications);
        assert!(caps.share_link_notifications);
        assert!(caps.share_event_notifications);
        assert!(caps.share_listing_counts);
        assert!(caps.share_insights_seen);
        assert!(caps.share_comment_replies);
        assert!(caps.share_reaction_moments);
        assert!(caps.share_document_views);
        assert!(caps.share_download_switch);
        assert!(caps.share_gates);
        assert!(caps.share_nda);
        assert!(caps.folder_share_gates);
        assert!(caps.folder_share_nda);
        assert!(caps.share_expiry_date);
        assert!(caps.share_watermark_switch);
        assert!(caps.share_nda_signer_names);
        assert!(caps.account_blobs);
        assert!(caps.folder_share_link_envelopes);
        assert!(caps.drive_invite_link_envelopes);
        assert!(caps.drive_moves);
        assert!(caps.drive_trash);
        assert!(caps.folder_share_insights);

        // The IPC serializes this struct straight to the FE, which reads the
        // snake_case keys — pin them so a stray rename_all cannot drift the
        // wire silently.
        let json = serde_json::to_value(&caps).expect("serialize");
        let keys: std::collections::BTreeSet<&str> = json.as_object().expect("object").keys().map(String::as_str).collect();
        assert_eq!(
            keys,
            [
                "account_blobs",
                "drive_invite_link_envelopes",
                "drive_moves",
                "drive_trash",
                "folder_grant_writes",
                "folder_grants",
                "folder_share_gates",
                "folder_share_insights",
                "folder_share_link_envelopes",
                "folder_share_nda",
                "folder_share_revoke_by_hash",
                "folder_shares",
                "member_folder_shares",
                "share_owner_wrap",
                "share_comment_replies",
                "share_comments",
                "share_document_views",
                "share_download_switch",
                "share_event_notifications",
                "share_expiry_date",
                "share_gates",
                "share_group_insights",
                "share_insights",
                "share_insights_seen",
                "share_link_notifications",
                "share_listing_counts",
                "share_nda",
                "share_nda_signer_names",
                "share_notifications",
                "share_open_while_uploading",
                "share_preview",
                "share_reaction_moments",
                "share_recipient_links",
                "share_watermark_switch",
                "shares",
                "trash_retention_days",
                "upload_folder_shares"
            ]
            .into_iter()
            .collect(),
            "capabilities wire keys drifted"
        );

        let old: ServerCapabilities =
            serde_json::from_str(r#"{"shares":true,"folder_shares":true,"folder_share_revoke_by_hash":true}"#).expect("parse old");
        assert!(!old.share_owner_wrap);
        assert!(!old.folder_grants);
        assert!(!old.member_folder_shares, "an older server never claims member folder shares");
        assert!(!old.folder_grant_writes, "writer folder invites stay off until a server says otherwise");
        assert!(!old.upload_folder_shares, "an older server never claims uploaded folder links");
        assert!(!old.share_preview, "a server without the preview routes is never sent one");
        assert!(
            !old.share_open_while_uploading,
            "a server that 404s a link still uploading never has one opened early"
        );
        assert!(!old.share_insights, "a server without insights is sent no switches");
        assert!(!old.share_comments, "a server without comments shows none");
        assert!(!old.share_notifications, "a server without email preferences shows none");
        assert!(!old.share_link_notifications, "a server without visit emails shows no row for them");
        assert!(
            !old.share_event_notifications,
            "a server without NDA or refusal emails shows no row for them"
        );
        assert!(!old.share_listing_counts, "a server without listing counts shows no counts");
        assert!(!old.share_insights_seen, "a server without last-seen shows no new dot");
        assert!(!old.share_comment_replies, "a server without replies lists comments flat");
        assert!(!old.share_reaction_moments, "a server without reaction moments shows totals only");
        assert!(!old.share_document_views, "a server without document views shows no Pages tab");
        assert!(!old.share_download_switch, "a server without the download switch is never sent one");
        assert!(!old.share_gates, "a server without email gates offers no Ask for email");
        assert!(!old.share_nda, "a server without NDA texts offers no NDA switch or tab");
        assert!(
            !old.folder_share_gates,
            "a server without folder gates offers no Ask for email on a folder link"
        );
        assert!(!old.folder_share_nda, "a server without folder NDAs offers no NDA on a folder link");
        assert!(!old.share_expiry_date, "a server without chosen dates offers only the presets");
        assert!(!old.share_watermark_switch, "a server without the watermark switch is never sent one");
        assert!(!old.share_nda_signer_names, "a server without signer names sends none");
        assert!(!old.account_blobs, "a server without account blobs offers no saved NDAs");
        assert!(
            !old.folder_share_link_envelopes,
            "a server without link envelopes keeps every folder mint on #k= / #p="
        );
        assert!(!old.drive_moves, "a server without drive moves shows no drive picker");
        assert!(!old.drive_trash, "a server without Trash keeps Delete permanent and hides the Trash page");
        assert!(
            !old.drive_invite_link_envelopes,
            "a server without invite link envelopes keeps every invite mint on #k="
        );
    }

    /// Links per person and group insights ship on their own flags; a server
    /// that omits them offers neither, and one that sends them is read.
    #[test]
    fn recipient_links_and_group_insights_read_their_own_flags() {
        let old = parse_capabilities(r#"{"shares":true,"share_insights":true}"#).expect("parse");
        assert!(!old.share_recipient_links, "a server without links per person offers no such section");
        assert!(!old.share_group_insights, "a server without group insights shows no People tab");
        let new = parse_capabilities(r#"{"share_recipient_links":true,"share_group_insights":true}"#).expect("parse");
        assert!(new.share_recipient_links && new.share_group_insights);
    }

    /// Uploaded-copy folder links ship after browsable folder shares, so a
    /// server can advertise `folder_shares` without them. That must read as
    /// "not yet", which is what keeps the Finder outside-folder share on its
    /// "isn't available yet" refusal instead of a 404 mid-upload.
    #[test]
    fn folder_shares_without_uploads_reads_as_uploads_unavailable() {
        let caps = parse_capabilities(r#"{"shares":true,"folder_shares":true}"#).expect("parse");
        assert!(caps.folder_shares);
        assert!(!caps.upload_folder_shares);
    }

    /// A pre-folder-grants server omits the field; that must read as unavailable,
    /// never a parse error — same deployment-skew story as folder_shares.
    #[test]
    fn missing_folder_grants_field_defaults_to_false() {
        let caps: ServerCapabilities = serde_json::from_str(r#"{"shares":true,"folder_shares":true}"#).expect("parse");
        assert!(!caps.folder_grants);
    }

    /// A server that predates folder invites ignores `path_prefix` and would
    /// mint a whole-drive invite; one that knows them and has them off
    /// refuses. Only the key's presence tells the two apart.
    #[test]
    fn folder_grants_known_tracks_the_key_not_its_value() {
        let old = parse_capabilities(r#"{"shares":true,"folder_shares":true}"#).expect("parse");
        assert!(!old.folder_grants_known, "no key: the server predates folder invites");
        let off = parse_capabilities(r#"{"shares":true,"folder_grants":false}"#).expect("parse");
        assert!(off.folder_grants_known && !off.folder_grants, "key present and off: it refuses");
        let on = parse_capabilities(r#"{"folder_grants":true,"folder_grant_writes":false}"#).expect("parse");
        assert!(on.folder_grants_known && on.folder_grants && !on.folder_grant_writes);
        assert!(parse_capabilities("not json").is_err());
    }
}
