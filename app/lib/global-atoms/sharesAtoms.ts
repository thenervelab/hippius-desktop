// Jotai atoms for the file-sharing feature.
//
// We keep these split out from `unpinAtoms.ts` because the share
// lifecycle is independent of sync drive state — old code paths
// shouldn't accidentally couple to the share UI.

import { atom, type Getter, type SetStateAction, type WritableAtom } from "jotai";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import type { ServerCapabilities, ShareRefusal } from "@/app/lib/tauri/shares";
import { insightsPanelTargetAtom, shareDrivePanelTargetAtom } from "./sidePanelAtoms";

/**
 * Cached server capabilities. Populated once after login by
 * `useServerCapabilities` and refreshed on reconnect; `null` means
 * "not yet known" — consumers should treat that as "hide the feature
 * until we know" rather than "feature available".
 */
export const serverCapabilitiesAtom = atom<ServerCapabilities | null>(null);

/**
 * Derived: should the share UI surfaces (context-menu item, "My Shares"
 * page link) render at all?
 *
 * TEMPORARY (2026-05-06): hard-coded to `false` to ship a release
 * without the share-via-link feature. Every share entry point in the
 * app reads this atom, so flipping it here hides the whole surface
 * (sidebar nav, context menu, files header, card/table affordances,
 * `useSharedFiles` query, and the `/shares` page's unavailable state).
 *
 * To re-enable next release, restore the original derivation:
 *
 *   export const shareFeatureEnabledAtom = atom((get) => {
 *     const caps = get(serverCapabilitiesAtom);
 *     return caps?.shares === true;
 *   });
 *
 * The capability fetch in `useServerCapabilities` is intentionally
 * left running — its result is ignored while disabled, but keeping it
 * means the re-enable PR is a single-line revert with no behavioural
 * coupling to untangle.
 */
export const shareFeatureEnabledAtom = atom(() => true);

/**
 * Derived: does the connected server support browsable folder shares
 * (`/v1/folder-shares`)? Unlike file shares this is NOT hard-coded on: the
 * endpoint only exists on new servers, so the folder "Share via link" items
 * disable (with a tooltip) until the capability is confirmed. `null`
 * capabilities (not yet fetched) collapse to `false` — disabled until known.
 */
export const folderShareFeatureEnabledAtom = atom((get) => {
  const caps = get(serverCapabilitiesAtom);
  return caps?.folder_shares === true;
});

/**
 * Whether the server carries `/v1/folder-shares/by-hash/{token_hash}`, which
 * lets this device revoke and re-expire a folder share it never minted.
 *
 * Deliberately separate from {@link folderShareFeatureEnabledAtom}: the
 * by-hash routes ship after folder shares, so a server can advertise
 * `folder_shares` and still lack them — which is exactly what production
 * looks like between the two deploys. Reading the older flag would let the
 * UI act against routes that answer a bare 404, indistinguishable from
 * "already revoked", and report a live share as turned off.
 *
 * `null` capabilities (not yet fetched) collapse to `false`, so the controls
 * start disabled and enable once the answer is known — never the reverse.
 */
export const folderShareRevokeByHashEnabledAtom = atom((get) => {
  const caps = get(serverCapabilitiesAtom);
  return caps?.folder_share_revoke_by_hash === true;
});

/**
 * Derived: does the connected server support folder grants (share one folder
 * of a shared drive, read-only)? Hidden until `capabilities.folder_grants`
 * is confirmed — `null` capabilities collapse to false.
 */
export const folderGrantsFeatureEnabledAtom = atom((get) => {
  const caps = get(serverCapabilitiesAtom);
  return caps?.folder_grants === true;
});

/**
 * Whether an Editor or Manager may share a folder by link inside a drive
 * somebody else owns (`capabilities.member_folder_shares`, hcfs #458).
 * `null` capabilities collapse to `false`.
 */
export const memberFolderSharesEnabledAtom = atom((get) => {
  const caps = get(serverCapabilitiesAtom);
  return caps?.member_folder_shares === true;
});

/**
 * Whether the server has share link Insights (`share_insights`). `null`
 * capabilities collapse to `false`: nothing about Insights shows until the
 * server says it has them.
 */
export const shareInsightsEnabledAtom = atom((get) => get(serverCapabilitiesAtom)?.share_insights === true);

/** Whether the server has comments on links (`share_comments`). */
export const shareCommentsEnabledAtom = atom((get) => get(serverCapabilitiesAtom)?.share_comments === true);

/** Whether the server sends emails about links (`share_notifications`). */
export const shareNotificationsEnabledAtom = atom(
  (get) => get(serverCapabilitiesAtom)?.share_notifications === true,
);

/**
 * Whether the server sends the visit emails (`share_link_notifications`):
 * the Return visits switch in Settings and a file link's own email setting.
 */
export const shareLinkNotificationsEnabledAtom = atom(
  (get) => get(serverCapabilitiesAtom)?.share_link_notifications === true,
);

/**
 * Whether the server sends the NDA accepted and refused viewer emails
 * (`share_event_notifications`), and so shows their switches in Settings.
 */
export const shareEventNotificationsEnabledAtom = atom(
  (get) => get(serverCapabilitiesAtom)?.share_event_notifications === true,
);

/**
 * Parts of Insights waiting on the server. Each is `false` until the server
 * advertises it, and its part of the UI renders nothing until then:
 * per-link counts on the Captures row and the tables (`share_listing_counts`),
 * the "new since you last looked" dot (`share_insights_seen`), comment replies
 * and the Owner badge (`share_comment_replies`), and reactions at their moment
 * (`share_reaction_moments`).
 */
export const shareListingCountsEnabledAtom = atom(
  (get) => get(serverCapabilitiesAtom)?.share_listing_counts === true,
);
export const shareInsightsSeenEnabledAtom = atom((get) => get(serverCapabilitiesAtom)?.share_insights_seen === true);
export const shareCommentRepliesEnabledAtom = atom(
  (get) => get(serverCapabilitiesAtom)?.share_comment_replies === true,
);
export const shareReactionMomentsEnabledAtom = atom(
  (get) => get(serverCapabilitiesAtom)?.share_reaction_moments === true,
);

/**
 * What "Create link" in the Insights panel makes a capture's link from: its
 * drive, its drive-relative path, and its server id when there is no copy on
 * this computer (shared from the server, as the Share dialog does).
 */
export interface CaptureLinkSource {
  label: string;
  relativePath: string;
  fileId?: string | null;
  /** The capture's size, when known: Rust matches a link made elsewhere by name and size. */
  size?: number;
}

/**
 * The link whose Insights panel is open, or `null`. Set by Shared Links, the
 * Captures page, the capture card and the tray; read by `ShareInsightsSheet`,
 * the right side panel mounted beside the page in `ResponsiveContent`.
 */
export type InsightsSheetTarget = {
  /**
   * The link, or `null` for a capture opened before a link was known (the
   * Captures page or the tray): the panel finds its newest link in the share
   * listing, and offers "Create link" while it has none.
   */
  shareToken: string | null;
  /** The capture the panel is about, when it was opened for one. */
  capture?: CaptureLinkSource;
  fileName: string;
  /**
   * The capture, when the opener has it: the sheet's header shows a frame of
   * it while it is on this device. Shared Links and the capture card have
   * only the link, and get the file-type tile.
   */
  file?: FormattedUserFile;
};

/** Opening it closes File Details and Manage access (`sidePanelAtoms`). */
export const insightsSheetAtom = insightsPanelTargetAtom;

/**
 * What `ShareFileModal` is currently sharing. `null` means closed.
 *
 * Storing the file (rather than just `(label, name)`) lets the modal render
 * `<filename>` while the share is in flight without a second IPC round-trip to
 * fetch metadata.
 *
 * `relativePath` is resolved by the surface that OPENS the modal, not derived
 * inside it. A nested folder row's `actualFileName` holds only the basename —
 * the containing path lives in `parentRelativePath` or in the table's
 * `currentSubfolderPath` — so the modal has no way to work it out on its own,
 * and guessing would mint a share for a different folder of the same name at
 * the drive root. See `folderShareRelativePath`.
 */
export type ShareModalTarget = {
  file: FormattedUserFile;
  relativePath: string;
};

/**
 * A pending "Share with Hippius" request from the macOS Finder right-click, as
 * seen by `ShareFileModal`. `null` means no Finder share is open.
 *
 * The redesign moved the public/private decision into the app (Google-Drive
 * model): the backend no longer mints on click — it emits `finder:share-choosing`
 * with the parked request's `id` + display `name`, and the modal opens its
 * chooser. So this atom carries exactly ONE state, `choosing`; the subsequent
 * `running → done`/`error` lifecycle is local `ShareFileModal` state driven by
 * the {@link confirmFinderShare} call (symmetric with the in-app
 * {@link shareModalFileAtom} → `createShare` flow). The `id` is echoed back to
 * the confirm/cancel IPC so the backend mints the file it resolved, never one
 * the renderer names.
 */
export type FinderShareState = {
  kind: "choosing";
  id: string;
  name: string;
  /**
   * Size of the clicked file or of an outside folder's copy; `null` for an
   * in-drive folder or when it could not be measured.
   */
  sizeBytes: number | null;
  /** Seconds since the file was last modified; `null` when unreadable. */
  modifiedSecsAgo: number | null;
  /** The clicked path is a folder (in a drive, unless `isFolderCopy`). */
  isFolder: boolean;
  /**
   * Outside folder: the share uploads a copy. `null` when Rust could not
   * tell, in which case the chooser promises neither a copy nor a live link.
   */
  isFolderCopy: boolean | null;
  /** A folder copy's size is still being measured by Rust. */
  sizePending: boolean;
  /**
   * Rust's refusal of this folder, known before the user confirms. The
   * chooser shows it and does not let the share start.
   */
  refusal: ShareRefusal | null;
};

/**
 * The one share `ShareFileModal` is open on, from either entry point. A single
 * value, so the dialog can never draw one item while it acts on another.
 */
type OpenShare =
  | { from: "app"; share: ShareModalTarget }
  | { from: "finder"; share: FinderShareState };

const openShareAtom = atom<OpenShare | null>(null);

type EntryAtom<T> = WritableAtom<T | null, [SetStateAction<T | null>], void>;

/**
 * One entry point's view of the open share: `null` while the dialog is closed
 * or open on the other entry point's item. Setting a share takes the dialog
 * over, whatever it was open on: the newest request wins. Setting `null`
 * closes only this entry point's own share.
 */
function shareFrom<T extends OpenShare["share"]>(
  read: (open: OpenShare | null) => T | null,
  wrap: (share: T) => OpenShare,
): EntryAtom<T> {
  const own = (get: Getter) => read(get(openShareAtom));
  return atom(own, (get, set, next: SetStateAction<T | null>) => {
    const before = own(get);
    const share = typeof next === "function" ? (next as (prev: T | null) => T | null)(before) : next;
    if (share !== null) set(openShareAtom, wrap(share));
    else if (before !== null) set(openShareAtom, null);
  });
}

/** The share opened from the app's own menus. */
export const shareModalFileAtom = shareFrom<ShareModalTarget>(
  (open) => (open?.from === "app" ? open.share : null),
  (share) => ({ from: "app", share }),
);

/** The share opened from Finder (see {@link FinderShareState}). */
export const finderShareAtom = shareFrom<FinderShareState>(
  (open) => (open?.from === "finder" ? open.share : null),
  (share) => ({ from: "finder", share }),
);

/**
 * What `ShareDriveModal` (invite + members management for an OWN shared
 * drive) is currently open on. `null` means closed. Same singleton-atom
 * pattern as {@link shareModalFileAtom}: the modal is mounted once in the
 * pages layout and any surface opens it by setting this atom.
 *
 * `label` is the local drive label (the IPC key); `folderName` is the
 * user-facing basename shown in the modal header. Only own drives may be
 * set here — the "Share drive…" menu item is hidden for member rows
 * (`folderMenuGating.ts`), and the backend refuses a member label anyway.
 */
export type ShareDriveModalTarget = {
  label: string;
  folderName: string;
  /**
   * The drive's WIRE identity, when it is one shared with this account that
   * is not synced here.
   *
   * A manager may hold a drive they never synced. The manage IPCs resolve a
   * local `sync_paths` row such a drive does not have, and the lenient
   * fallback then answers with THIS account's namespace, managing the wrong
   * drive rather than failing. Naming the identity is what addresses theirs.
   * Absent for an own drive, where the label resolves.
   */
  ownerSs58?: string;
  folderHash?: string;
  /**
   * Makes the Share dialog a **folder invite** for this
   * drive-relative path: its PRESENCE decides, not its value. Every folder
   * surface sets it, and the dialog then only ever calls the folder command,
   * which refuses an empty path; it never falls back to a whole-drive
   * invite. Absent = whole-drive invite. On the Manage access panel it
   * scopes the panel to that folder the same way.
   */
  pathPrefix?: string;
  /**
   * Manage access panel only: open straight on this group's full list
   * rather than the overview (the Share dialog's "+N more" row does, since
   * the people it could not show are what the reader went looking for).
   */
  openOn?: "people";
};

/** A side panel: opening it closes File Details and Insights (`sidePanelAtoms`). */
export const shareDriveModalAtom = shareDrivePanelTargetAtom;

/**
 * The drive or folder whose Share dialog is open (`share-dialog/ShareDialog`).
 *
 * Separate from the panel so sharing keeps its own focused surface. The panel
 * is for managing what already exists -- who is in the drive, which links are
 * live -- and inviting someone or making a link is a short, decision-shaped
 * flow. Putting it in the panel made a list surface carry a wizard.
 */
export const shareDialogAtom = atom<ShareDriveModalTarget | null>(null);

/**
 * The Share dialog's two ways in: an invite for one person by email, or a
 * link. The dialog opens on whichever was used last in this session, so
 * someone who always shares by link is not sent back to the email field
 * every time. Memory only: a restart opens on By email again. The Manage
 * access panel's "Invite" sets `email` and its "New link" sets `link`.
 */
export type ShareDialogTab = "email" | "link";

export const shareDialogTabAtom = atom<ShareDialogTab>("email");

/**
 * Bumped whenever the Share dialog sends an invite or creates a link, so an
 * open Links tab lists it without the panel having to be reopened.
 */
export const driveInvitesVersionAtom = atom(0);

/**
 * Bumped each time Rust delivers an emailed invitation's key on its own, so
 * an open Share dialog or Manage access panel reads its rows again and the
 * invitation moves from "Opened" to "Approved" without a reopen.
 */
export const inviteKeyDeliveredVersionAtom = atom(0);

/**
 * Whether the server moves files between drives (`drive_moves`). Off, Move
 * to… shows no drive picker; `null` (not yet known) reads as off.
 */
export const driveMovesEnabledAtom = atom((get) => get(serverCapabilitiesAtom)?.drive_moves === true);

/**
 * Whether the server keeps a Trash (`drive_trash`). Off, Delete is today's
 * permanent delete and the Trash page is hidden; `null` (not yet known)
 * reads as off.
 */
export const driveTrashEnabledAtom = atom((get) => get(serverCapabilitiesAtom)?.drive_trash === true);
