// Typed wrappers around the Rust sharing IPC commands (file shares,
// browsable folder shares, and the capability probe).
//
// The Rust source of truth lives at `src-tauri/src/shares/`. This file is
// the only place in the FE that talks to those commands, so swapping the
// wire shape is a one-file change.

import { Channel, invoke } from "@tauri-apps/api/core";
import type { LinkSettings } from "./shareInsights";

/**
 * Server feature advertisement. Old hcfs-server deployments either
 * 404 on `/v1/capabilities` or omit the `shares` field — both collapse
 * to `{ shares: false }` in the Rust layer so the FE never has to
 * special-case "the route is gone".
 */
export interface ServerCapabilities {
  shares: boolean;
  /**
   * Browsable folder shares (`/v1/folder-shares`). Snake_case because the
   * Rust struct serializes its fields verbatim. Missing on old servers,
   * which the Rust layer collapses to `false`.
   */
  folder_shares: boolean;
  /**
   * `/v1/folder-shares/by-hash/{token_hash}` revoke + re-expire, which let
   * this device act on a folder share it never minted.
   *
   * Separate from {@link folder_shares} because it ships later: a server can
   * advertise folder shares and still lack these routes, which is what
   * production looks like between the two deploys. Reading the older flag
   * instead would let the UI treat a "no such route" 404 as "already
   * revoked" and report a live share as turned off.
   */
  folder_share_revoke_by_hash: boolean;
  /**
   * `PUT /v1/shares/owner-wraps` and `PUT /v1/folder-shares/owner-wraps`.
   * Absent on older servers; Rust collapses missing to `false`.
   */
  share_owner_wrap: boolean;
  /**
   * Folder grants: share one folder of a shared drive, read-only.
   * Absent on older servers; Rust collapses missing to `false`.
   */
  folder_grants: boolean;
  /** `POST /v1/folder-shares` takes `owner_ss58` (hcfs #458). */
  member_folder_shares?: boolean;
  /**
   * Editor folder invites are accepted (HCFS #475). A HINT only: an Editor
   * folder invite is still offered and sent without it, and a refusal reads
   * "coming soon".
   */
  folder_grant_writes?: boolean;
  /**
   * Folder links whose files are uploaded as a copy (Finder shares of a
   * folder outside every drive). Read by Rust only; listed so the type
   * matches the wire.
   */
  upload_folder_shares?: boolean;
  /** `PUT`/`DELETE /v1/shares/{token}/preview`. Read by Rust only; listed so the type matches the wire. */
  share_preview?: boolean;
  /** A link opened while its file still uploads says so instead of "not found". Read by Rust only; listed so the type matches the wire. */
  share_open_while_uploading?: boolean;
  /** A link's Insights and its Insights switch. Absent on older servers. */
  share_insights?: boolean;
  /** Encrypted comments and reactions on links. Absent on older servers. */
  share_comments?: boolean;
  /** Emails about views and comments on links. Absent on older servers. */
  share_notifications?: boolean;
  /** The visit emails: a link's own email setting and the Return visits email. Absent on older servers. */
  share_link_notifications?: boolean;
  /** The NDA accepted and refused viewer emails. Absent on older servers. */
  share_event_notifications?: boolean;
  /** Per-link view and comment counts on the share listing (hcfs #805). Absent on older servers. */
  share_listing_counts?: boolean;
  /** When the owner last looked at a link's Insights (hcfs #805). Absent on older servers. */
  share_insights_seen?: boolean;
  /** Replies to comments and the owner's replies (hcfs #804). Absent on older servers. */
  share_comment_replies?: boolean;
  /** The moment of the recording each reaction was made at (hcfs #803). Absent on older servers. */
  share_reaction_moments?: boolean;
  /**
   * Document views and the per-page Insights they feed. Read by Rust only
   * (the Pages tab shows when Rust sends `pages`); listed so the type matches
   * the wire.
   */
  share_document_views?: boolean;
  /**
   * The owner's Allow download switch on a file link. Read by Rust only (it
   * sends `download` in the link settings only then); listed so the type
   * matches the wire.
   */
  share_download_switch?: boolean;
  /**
   * Email gates on file links ("Ask for email"). Read by Rust only (the
   * gate commands answer `offered: false` without it); listed so the type
   * matches the wire.
   */
  share_gates?: boolean;
  /** NDA texts on file links. Read by Rust only; listed so the type matches the wire. */
  share_nda?: boolean;
  /** A file link can end on a chosen date, not only after a preset. */
  share_expiry_date?: boolean;
  /** The watermark is its own link setting. Read by Rust only; listed so the type matches the wire. */
  share_watermark_switch?: boolean;
  /** NDA accepts carry the signer's sealed name. Read by Rust only; listed so the type matches the wire. */
  share_nda_signer_names?: boolean;
  /** Sealed account blobs, where saved NDAs are kept. Read by Rust only; listed so the type matches the wire. */
  account_blobs?: boolean;
  /** Links per person. Read by Rust only; listed so the type matches the wire. */
  share_recipient_links?: boolean;
  /** Insights grouped by person. Read by Rust only; listed so the type matches the wire. */
  share_group_insights?: boolean;
  /**
   * Link-secret folder links (`#s=` / `#sp=`, hcfs#665). Read by Rust only;
   * listed so the type matches the wire.
   */
  folder_share_link_envelopes?: boolean;
  /**
   * Link-secret drive invites (`#i=`, hcfs#686). Read by Rust only; listed
   * so the type matches the wire.
   */
  drive_invite_link_envelopes?: boolean;
  /** Moves between drives (`/v1/drive_moves`): Move to… offers a drive picker. */
  drive_moves?: boolean;
  /**
   * Drive Trash (`/v1/trash/...`): Delete moves to Trash and the Trash page
   * shows. Absent or false, Delete stays a permanent delete.
   */
  drive_trash?: boolean;
  /** Days an item stays in Trash before the server deletes it forever; 30 when absent. */
  trash_retention_days?: number | null;
  /** Insights for folder links: which files were opened, and by whom. */
  folder_share_insights?: boolean;
}

/**
 * Returned by `hcfs_create_share`. `shareUrl` already includes the
 * fragment (`#s=` / `#sp=`, or `#k=` / `#p=` from an older server) so the FE
 * can hand it directly to the user; the
 * fragment is never transmitted to the server (browsers don't send
 * fragments on navigation).
 */
export interface ShareLink {
  shareToken: string;
  shareUrl: string;
  /** RFC 3339 timestamp, or `null` when the link never expires. */
  expiresAt: string | null;
  /**
   * Set only for a password-protected share, and only on the response that
   * created it. The password is never persisted, so this is the one and only
   * time the app can show it — the Shares page cannot recover it later, by
   * design. Absent for a public share.
   */
  password?: string;
}

/** How long a share link stays reachable. Matches the Rust/server presets. */
export type ShareTtl = "24h" | "7d" | "30d" | "never";

/** Whether the link is open to anyone holding it, or password-protected. */
export type ShareVisibility = "public" | "private";

/**
 * What the user chose in the share modal. `password` is only meaningful when
 * `visibility` is `"private"`; leaving it `undefined` there asks the backend to
 * generate one and return it on the {@link ShareLink}.
 */
export interface ShareChoice {
  ttl: ShareTtl;
  visibility: ShareVisibility;
  password?: string;
  /**
   * "Show a preview in chats": after the link is made, Rust uploads a picture
   * of the file so chat apps show it instead of a generic card. Rust ignores
   * it for a password share and for folders.
   */
  chatPreview?: boolean;
  /**
   * The Insights, Comments and Reactions switches, sent once the link exists.
   * Left out (a folder, or a server without them) nothing is sent.
   */
  linkSettings?: LinkSettings;
}

/** Where the "Show a preview in chats" switch starts. Mirrors Rust's `PreviewDefault`. */
export interface SharePreviewDefault {
  /** A preview can be made for this file, so the switch is shown. */
  offered: boolean;
  /** The switch starts on (a screenshot or recording, with Settings on). */
  on: boolean;
}

/**
 * Rust decides whether a file gets the switch and where it starts: on for
 * screenshots and recordings when Settings says so, off for other pictures
 * and videos, not offered for other files or folders.
 */
export async function getSharePreviewDefault(
  folderLabel: string | null,
  fileName: string,
  isFolder: boolean,
): Promise<SharePreviewDefault> {
  return invoke<SharePreviewDefault>("hcfs_share_preview_default", {
    folderLabel,
    fileName,
    isFolder,
  });
}

/**
 * Turn an existing share's chat preview off (removes it from the server) or
 * back on (Rust makes it again from the file on this computer). Rejects
 * with a sentence to show when it cannot be turned on.
 */
export async function setSharePreview(shareToken: string, enabled: boolean): Promise<void> {
  await invoke<void>("hcfs_set_share_preview", { shareToken, enabled });
}

/**
 * Payload of the `finder:share-choosing` event, emitted the instant a "Share
 * with Hippius" right-click is received — before anything is minted. The app
 * opens its share chooser on `name`; the user picks public vs password and the
 * modal calls {@link confirmFinderShare} with the echoed `id`. Nothing is
 * uploaded until then (the public/private decision now lives in the app).
 */
export interface FinderShareChoosing {
  id: string;
  name: string;
  /**
   * Size of the clicked file when it was right-clicked. `null` for every
   * folder and for an unreadable stat; an outside folder's copy is measured
   * after the chooser opens and arrives in {@link FinderShareFacts}.
   *
   * Shown in the chooser. A file that has not finished downloading is
   * indistinguishable from a smaller file at every level below this one, so
   * the number in front of the user is the last place the difference is
   * visible — see `source_stat` in `finder_bridge/dispatch.rs`.
   */
  sizeBytes: number | null;
  /** Seconds since the file was last modified; `null` when unreadable. */
  modifiedSecsAgo: number | null;
  /**
   * The clicked path is a folder. Without `isFolderCopy` it is in a drive
   * and gets a live link: the chooser words it as a folder and the wait is
   * a spinner, since the mint is one request with nothing to upload.
   */
  isFolder: boolean;
  /**
   * The clicked folder is outside every drive, so confirming uploads a COPY
   * of it (removed when the link ends) instead of minting a live link.
   * Decided in Rust; the chooser only says so. `null` when Rust could not
   * read the drive roots: the chooser then shows neither notice.
   */
  isFolderCopy: boolean | null;
}

/**
 * The share's refusal of a folder, as Rust's `AppError` crosses IPC. The
 * message is a sentence written for the user and is shown verbatim.
 */
export interface ShareRefusal {
  kind: string;
  message: string;
}

/**
 * Payload of `finder:share-facts`, the follow-up to `finder:share-choosing`
 * for a folder uploaded as a copy: the chooser opens first, and this brings
 * what Rust's scan of the folder found. Rust emits it only while `id` is the
 * latest click.
 */
export interface FinderShareFacts {
  id: string;
  /** Bytes the copy would upload; `null` if refused or not measured in time. */
  sizeBytes: number | null;
  /** Why the share would refuse this folder; `null` when it would not. */
  refusal: ShareRefusal | null;
}

/** Phase of an in-flight share creation. */
export type SharePhase = "encrypting" | "uploading" | "finalizing";

/**
 * Progress for an in-flight `hcfs_create_share`. The Rust backend binds
 * `tauri::ipc::Channel<ShareProgress>` directly to hcfs-client's
 * `ShareProgress`, which serializes to exactly this camelCase shape — so
 * the casing here is pinned cross-repo and must not drift from the
 * backend serde derive.
 *
 * `bytesDone`/`bytesTotal` count plaintext bytes during `encrypting` and
 * ciphertext bytes during `uploading`; the single-shot path (≤ 8 MiB)
 * reports phase edges only, so the bar may jump rather than ramp there.
 */
export interface ShareProgress {
  bytesDone: number;
  bytesTotal: number;
  phase: SharePhase;
}

/**
 * One row of the owner's "My Shares" list. The server only returns
 * currently-active shares (revoked rows are reaped before they could
 * surface here), so there is intentionally no `revokedAt` field.
 *
 * `filename` is always the real plaintext name returned by the server.
 * `shareUrl` is independent: it's `null` when the keystore on this
 * device has lost the key (different device, wiped DB) — in that case
 * the UI hides the Copy button but still offers Revoke and shows the
 * filename normally.
 */
export interface ShareSummary {
  shareToken: string;
  filename: string;
  plaintextSize: number;
  ciphertextSize: number;
  mimeType: string;
  /** RFC 3339 timestamp. */
  createdAt: string;
  /** RFC 3339 timestamp, or `null` when the link never expires. */
  expiresAt: string | null;
  /**
   * Recipient URL, or `null` if the key is unknown locally. Carries a `#s=`
   * (or legacy `#k=`) fragment for a public share and a `#sp=` (or `#p=`) one
   * for a password-protected share — the backend derives it from the stored
   * secret's kind, so this can never be a password-free link to a protected
   * share.
   */
  shareUrl: string | null;
  /**
   * Whether this link is password-protected. Drives the lock badge and warns
   * that Copy hands out a link the recipient still needs a password for.
   * `false` when this device holds no key material for the row, which is also
   * when `shareUrl` is `null`.
   */
  isPrivate: boolean;
  /**
   * Drive label and relative path of the source file. `null` for legacy
   * shares created before the `share_origin` sidecar table existed and
   * for shares minted on a different device — both surface the same
   * way: no per-file badge, no Reshare button. Copy and Revoke still
   * work in either case.
   */
  folderLabel: string | null;
  relativePath: string | null;
  /**
   * The link's views and comments, whether it counts views, and whether
   * anything happened since the owner last opened its Insights. Only once
   * the server's listing carries them (`share_listing_counts` /
   * `share_insights_seen`, hcfs #805); Rust sends none yet, and nothing
   * reads them without the capability.
   */
  views?: number;
  comments?: number;
  insightsOn?: boolean;
  newSinceSeen?: boolean;
}

export async function getServerCapabilities(accountId: string): Promise<ServerCapabilities> {
  return invoke<ServerCapabilities>("hcfs_get_capabilities", { accountId });
}

/**
 * Mint a share link for a synced file. When `onProgress` is supplied, each
 * backend `ShareProgress` is delivered to it while the share runs — the
 * share modal feeds these to its determinate bar.
 *
 * A `Channel` is always opened (even without `onProgress`) because the
 * Rust command param is a non-optional `Channel<ShareProgress>`; with no
 * callback its `onmessage` is just a no-op. Cleanup is backend-driven, not
 * promise-driven: `hcfs_create_share` owns the Rust `Channel` for the
 * duration of the call, so when the command returns and drops it, Tauri
 * sends an end-marker that unregisters this JS callback. There is no
 * lingering registration once the call completes.
 */
export async function createShare(
  folderLabel: string,
  relativePath: string,
  choice: ShareChoice,
  onProgress?: (progress: ShareProgress) => void,
): Promise<ShareLink> {
  const onProgressChannel = new Channel<ShareProgress>();
  if (onProgress) onProgressChannel.onmessage = onProgress;
  return invoke<ShareLink>("hcfs_create_share", {
    folderLabel,
    relativePath,
    ttl: choice.ttl,
    visibility: choice.visibility,
    password: choice.password ?? null,
    chatPreview: choice.chatPreview ?? false,
    linkSettings: choice.linkSettings ?? null,
    onProgress: onProgressChannel,
  });
}

/**
 * Mint a share link for a file that exists ONLY on the server (a row in a
 * browsable remote drive — `fileId` set, no local `source`). Console parity:
 * Rust downloads + decrypts the file to a temp path, streams it through the
 * same share pipeline as a local file, and removes the temp copy. Slower
 * than a local share (a full download precedes the upload), which is why it
 * is used only for remote rows.
 */
export async function createRemoteShare(
  folderLabel: string,
  relativePath: string,
  fileId: string,
  choice: ShareChoice,
  onProgress?: (progress: ShareProgress) => void,
): Promise<ShareLink> {
  const onProgressChannel = new Channel<ShareProgress>();
  if (onProgress) onProgressChannel.onmessage = onProgress;
  return invoke<ShareLink>("hcfs_create_remote_share", {
    folderLabel,
    relativePath,
    fileId,
    ttl: choice.ttl,
    visibility: choice.visibility,
    password: choice.password ?? null,
    chatPreview: choice.chatPreview ?? false,
    linkSettings: choice.linkSettings ?? null,
    onProgress: onProgressChannel,
  });
}

/**
 * Mint a live, browsable share link for a folder. One metadata POST — nothing
 * is packed or uploaded, so the call is instant regardless of folder size and
 * carries no progress channel. The link is live: later changes to the folder
 * appear in it.
 */
export async function createFolderShare(
  folderLabel: string,
  relativePath: string,
  choice: ShareChoice,
): Promise<ShareLink> {
  return invoke<ShareLink>("hcfs_create_folder_share", {
    folderLabel,
    relativePath,
    ttl: choice.ttl,
    visibility: choice.visibility,
    password: choice.password ?? null,
  });
}

/** Mirrors Rust's `shares::quick_link::CaptureLink`. */
export interface CaptureLink {
  shareToken: string;
  shareUrl: string;
  /** The link was also put on the clipboard. */
  copied: boolean;
  /**
   * Its Insights, Comments and Reactions were asked for but could not be
   * turned on, so the link has them off.
   */
  switchesNotSent: boolean;
  /** The capture already had a link, and that one was copied instead. */
  reused: boolean;
}

/**
 * "Create link" in the Insights panel of a capture with no link: Rust makes
 * a public link that lasts Settings' "Links expire after" (30 days by default), through the same funnels as
 * the tray's Copy link, turns on its insights, comments and reactions where
 * the plan includes them, and copies it. `fileId` only for a capture with no
 * copy on this computer, `size` when known (a link made elsewhere is matched
 * by name and size, as the row's link icon matches it). Rejects with Rust's
 * sentence.
 */
export async function createCaptureLink(
  folderLabel: string,
  relativePath: string,
  fileId?: string | null,
  size?: number,
): Promise<CaptureLink> {
  return invoke<CaptureLink>("create_capture_link", {
    folderLabel,
    relativePath,
    fileId: fileId ?? null,
    size: size ?? null,
  });
}

export async function listShares(): Promise<ShareSummary[]> {
  return invoke<ShareSummary[]>("hcfs_list_shares");
}

/**
 * Where a folder link's contents come from. Rust chooses the key (from the
 * server's listing), so the FE never decides this itself.
 */
export type FolderShareOrigin = "drive" | "uploadedCopy";

/**
 * One row of the owner's folder-share listing.
 *
 * The server returns `tokenHash` (blake3 hex of the plaintext token) only —
 * folder-share tokens are never echoed after create. A row minted on THIS
 * machine resolves against the persistent keystore: `resolvable` is `true`,
 * `shareToken` carries the plaintext token (the handle
 * {@link revokeFolderShare} and {@link updateFolderShareExpiry} take), and
 * `shareUrl` is the rebuilt recipient link. A row minted on another device is
 * view-only: `resolvable` is `false` and both are `null`.
 *
 * Unlike {@link ShareSummary}, revoked and expired rows ARE present (with
 * `revokedAt` set / `expiresAt` in the past) until the server's reaper sweeps
 * them — render their dead state from the row. `folderHash` + `pathPrefix`
 * are the share's stable identity; the per-folder "Shared" badge keys on that
 * pair, never on the file-share origin sidecar.
 */
export interface FolderShareSummary {
  tokenHash: string;
  folderHash: string;
  /** `""` means the share covers the whole drive (on a drive row). */
  pathPrefix: string;
  displayName: string;
  /** RFC 3339 timestamp. */
  createdAt: string;
  /** RFC 3339 timestamp, or `null` when the link never expires. */
  expiresAt: string | null;
  /** RFC 3339 timestamp, set once the owner has revoked the share. */
  revokedAt: string | null;
  /** Whether this device's keystore holds the plaintext token. */
  resolvable: boolean;
  /** Plaintext token, present only for resolvable rows. */
  shareToken: string | null;
  /**
   * Recipient URL, or `null` for a foreign row. A legacy link carries `#k=`
   * (public) or `#p=` (password); a link-secret link carries `#s=` or `#sp=`.
   * The backend derives it from the stored secret's kind, so this can never
   * be a password-free link to a protected share.
   */
  shareUrl: string | null;
  /**
   * Whether the link is password-protected. `null` for a foreign row: there
   * is no secret to inspect, so protection is UNKNOWN on this device —
   * `false` would label a password-protected share "public". `null`
   * coincides with `shareUrl` being `null`.
   */
  isPrivate: boolean | null;
  /**
   * `"uploadedCopy"` for a folder shared from outside every drive: its files
   * were uploaded for the link, so it has no drive identity (`folderHash`
   * and `pathPrefix` are `""`), never badges a drive folder, and does not
   * follow later changes to the folder.
   */
  source: FolderShareOrigin;
  /** What the link's fragment carries; see {@link FolderLinkKind}. */
  linkFormat: FolderLinkKind;
  /**
   * Whether this device can replace the link with one that keeps the drive
   * key off the URL ({@link reshareFolderLink}). Decided in Rust: a live
   * legacy drive link, minted on this device, on a server that serves link
   * envelopes.
   */
  reshareOffered: boolean;
  /**
   * The link is off while its folder is in Drive Trash; a restore in place
   * turns it back on. Read by Rust from the server's listing; `false` (or
   * absent) when the server does not say, and on a revoked row.
   */
  paused?: boolean;
  /** Off until the owner revokes it: its folder left Trash another way. Implies `paused`. */
  held?: boolean;
}

/**
 * What a folder link's fragment carries.
 *
 * - `linkSecret`: a per-link secret; the server keeps the drive key sealed.
 * - `legacy`: the drive key itself (or under the password), so everyone who
 *   ever held the link holds the key to the whole drive.
 * - `ownKey`: an uploaded copy under a key of its own.
 * - `unknown`: a server that does not say.
 */
export type FolderLinkKind = "linkSecret" | "legacy" | "ownKey" | "unknown";

/** Returned by {@link reshareFolderLink}. */
export interface ReshareOutcome {
  /** The new link; carries a new password when the old link had one. */
  link: ShareLink;
  /** `false` when the old link could not be revoked and still works. */
  oldLinkRevoked: boolean;
}

/**
 * Replace a legacy folder link with one that keeps the drive key off the URL,
 * then revoke the old one. The new link shares the same folder for at least
 * as long; a password link gets a new password, shown once in the outcome.
 */
export async function reshareFolderLink(shareToken: string): Promise<ReshareOutcome> {
  return invoke<ReshareOutcome>("hcfs_reshare_folder_link", { shareToken });
}

/**
 * List every folder share this account has minted, newest first — including
 * revoked and not-yet-reaped expired rows in their dead state.
 */
export async function listFolderShares(): Promise<FolderShareSummary[]> {
  return invoke<FolderShareSummary[]>("hcfs_list_folder_shares");
}

/**
 * Revoke a folder share by its plaintext token (from a resolvable listing
 * row). Idempotent: an already-revoked or unknown token resolves rather than
 * rejecting, so a double-tapped Revoke needs no special-casing.
 */
export async function revokeFolderShare(shareToken: string): Promise<void> {
  await invoke<void>("hcfs_revoke_folder_share", { shareToken });
}

/**
 * Change an existing folder share's expiry, returning the new one (`null`
 * when the link now never expires). Only the expiry is mutable — same
 * contract as {@link updateShareExpiry}. Rejects with a `Validation` error
 * when the link is no longer active.
 */
export async function updateFolderShareExpiry(
  shareToken: string,
  ttl: ShareTtl,
): Promise<string | null> {
  return invoke<string | null>("hcfs_update_folder_share_expiry", { shareToken, ttl });
}

/**
 * Revoke a folder share by the `tokenHash` the listing returns, for a row
 * this device never minted (`resolvable: false`).
 *
 * The plaintext token lives only on the device that created the share, so
 * without this an owner could close a live, anonymously readable view of a
 * drive subtree from exactly one machine. The hash is not a capability — it
 * is what the server stores and what the listing already hands out — so the
 * account bearer remains the only thing authorising the write.
 *
 * Gate on `ServerCapabilities.folder_share_revoke_by_hash`. The Rust layer
 * refuses without it rather than trusting a 404, because a server lacking
 * these routes answers one that is indistinguishable from "already revoked".
 *
 * Prefer {@link revokeFolderShare} whenever the row IS resolvable: that path
 * also clears the local secret and the folder badge, which this one cannot.
 */
export async function revokeFolderShareByHash(tokenHash: string): Promise<void> {
  await invoke<void>("hcfs_revoke_folder_share_by_hash", { tokenHash });
}

/**
 * Change a folder share's expiry by `tokenHash`. The by-hash counterpart to
 * {@link updateFolderShareExpiry}, with the same capability gate.
 */
export async function updateFolderShareExpiryByHash(
  tokenHash: string,
  ttl: ShareTtl,
): Promise<string | null> {
  return invoke<string | null>("hcfs_update_folder_share_expiry_by_hash", { tokenHash, ttl });
}

export async function revokeShare(shareToken: string): Promise<void> {
  await invoke<void>("hcfs_revoke_share", { shareToken });
}

/**
 * Change an existing link's expiry without re-uploading the file, returning
 * the new expiry (`null` when it now never expires).
 *
 * Only the expiry is mutable. A share's password is fixed when the link is
 * minted — the server holds no key material and this device does not persist a
 * private share's raw key — so handing out a different password means revoking
 * and re-sharing.
 *
 * Rejects with a `Validation` error when the link is no longer active
 * (revoked, already expired, or minted by another account).
 */
export async function updateShareExpiry(
  shareToken: string,
  ttl: ShareTtl,
): Promise<string | null> {
  return invoke<string | null>("hcfs_update_share_expiry", { shareToken, ttl });
}

/** The days the expiry picker offers ("YYYY-MM-DD"), decided by Rust. */
export interface ExpiryDayRange {
  min: string;
  max: string;
}

export function getExpiryDayRange(): Promise<ExpiryDayRange> {
  return invoke<ExpiryDayRange>("share_expiry_day_range");
}

/**
 * End a file link on a chosen day ("YYYY-MM-DD"): Rust ends it at that
 * day's last second on this computer and answers the stored end (RFC 3339).
 * Only on a server with `share_expiry_date`.
 */
export function setShareExpiryDate(shareToken: string, day: string): Promise<string> {
  return invoke<string>("share_set_expiry_date", { shareToken, day });
}

/**
 * Confirm a Finder-initiated share with the visibility the user chose in the
 * app's chooser, then mint it. `requestId` is the `id` from the
 * `finder:share-choosing` event; the backend holds the resolved path, so the FE
 * never passes it. `onProgress` receives the encrypt/upload updates for the bar
 * (same `Channel` mechanics as {@link createShare}).
 *
 * Returns the link — and, for a `"private"` share, the generated `password`.
 * Rejects with a `NotFound` error if the request has expired (app restarted, or
 * confirmed twice); the modal surfaces that as "right-click again".
 */
export async function confirmFinderShare(
  requestId: string,
  choice: ShareChoice,
  onProgress?: (progress: ShareProgress) => void,
): Promise<ShareLink> {
  const onProgressChannel = new Channel<ShareProgress>();
  if (onProgress) onProgressChannel.onmessage = onProgress;
  return invoke<ShareLink>("hcfs_finder_confirm_share", {
    requestId,
    ttl: choice.ttl,
    visibility: choice.visibility,
    password: choice.password ?? null,
    chatPreview: choice.chatPreview ?? false,
    linkSettings: choice.linkSettings ?? null,
    onProgress: onProgressChannel,
  });
}

/**
 * Release a parked Finder share request when the user closes the chooser without
 * confirming, so an abandoned modal doesn't leak the pending entry. Idempotent:
 * an already-confirmed or expired `requestId` is a no-op on the backend.
 */
export async function cancelFinderShare(requestId: string): Promise<void> {
  await invoke<void>("hcfs_finder_cancel_share", { requestId });
}

/**
 * Ask the backend for a strong random share password.
 *
 * The share modal pre-fills its password field with this when the user picks
 * "Password protected", so the default path is strong without the user having
 * to invent one. Generating it in Rust (rather than in the browser) keeps one
 * CSPRNG and one alphabet behind every password the app produces.
 *
 * Purely a convenience: the user may overwrite it, and omitting the password
 * entirely still makes the backend generate one during the mint.
 */
export async function generateSharePassword(): Promise<string> {
  return invoke<string>("hcfs_generate_share_password");
}

/**
 * Rust saved a notification for a Finder folder share cancelled after its
 * link was made, whose link could not be revoked: refresh the bell. Rust's
 * `events::CANCELLED_SHARE_LINK_LIVE_NOTIFY`; no payload.
 */
export const CANCELLED_SHARE_LINK_LIVE_NOTIFY = "hcfs_cancelled_share_link_live_notify";
