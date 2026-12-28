// Row-model helpers for the /shares page.
//
// FILE rows read `ShareSummary.filename` directly — the server returns
// plaintext filenames for every share, and the "minted on another device"
// signal lives in `shareUrl === null`.
//
// FOLDER rows come from the folder-share listing and differ in two ways
// that all the pure helpers below encode:
//   - dead rows (revoked / expired) ARE present until the server reaper
//     sweeps them, and must render their dead state — with Copy suppressed
//     even when the URL is locally resolvable;
//   - a row minted on another device is view-only (`resolvable: false`):
//     revoke and expiry need the plaintext token, which only the minting
//     device's keystore holds.
//
// History rows are different: they're snapshots stored in the local
// `shared_link_history` SQLite table, captured at the moment a FILE share
// transitioned to revoked/expired (folder shares are deliberately absent —
// their dead state lives on the listing row instead). Older captures on a
// device without the keystore entry stored `filename: null`. Those rows
// still need a placeholder so the table renders something; current captures
// always carry a real filename.

import type { FolderShareSummary, ShareSummary } from "@/app/lib/tauri/shares";
import type { LinkActivity } from "@/app/lib/tauri/folderInsights";
import {
  fileShareRowId,
  folderShareRowId,
} from "@/app/lib/utils/sharesPageLink";

const CONSOLE_ORIGIN_LABEL = "Created from the console";

export interface ShareRowDisplay {
  text: string;
  isPlaceholder: boolean;
}

/**
 * History-row filename → display tuple. The active table reads
 * `row.filename` directly (always a real filename); only older
 * history snapshots can carry `filename: null`, which renders as a
 * console-origin placeholder.
 */
export function pickHistoryRowDisplay(filename: string | null): ShareRowDisplay {
  if (filename === null) {
    return { text: CONSOLE_ORIGIN_LABEL, isPlaceholder: true };
  }
  return { text: filename, isPlaceholder: false };
}

// =============================================================================
// Merged active-share rows (file + folder)
// =============================================================================

/** One row of the merged Active Shares table. */
export type ActiveShareRow =
  | { kind: "file"; file: ShareSummary }
  | {
      kind: "folder";
      folder: FolderShareSummary;
      /** The link's Insights switch from the listing, once it is known. */
      insightsOn?: boolean | null;
    };

/** Stable table row id: file tokens and folder token-hashes can't collide
 *  across the kind prefix, and a foreign folder row has no token at all. */
export function activeShareRowId(row: ActiveShareRow): string {
  return row.kind === "file"
    ? fileShareRowId(row.file.shareToken)
    : folderShareRowId(row.folder.tokenHash);
}

/**
 * Interleave file and folder shares into one newest-first list. Both inputs
 * already arrive newest-first from their listings; the merge re-sorts by
 * `createdAt` so a folder share minted between two file shares lands where
 * the user expects it.
 */
export function mergeActiveShareRows(
  files: ShareSummary[] | undefined,
  folders: FolderShareSummary[] | undefined,
): ActiveShareRow[] {
  const rows: ActiveShareRow[] = [
    ...(files ?? []).map((file) => ({ kind: "file", file }) as const),
    ...(folders ?? []).map((folder) => ({ kind: "folder", folder }) as const),
  ];
  return rows.sort((a, b) => {
    const createdA = Date.parse(a.kind === "file" ? a.file.createdAt : a.folder.createdAt);
    const createdB = Date.parse(b.kind === "file" ? b.file.createdAt : b.folder.createdAt);
    return (Number.isNaN(createdB) ? 0 : createdB) - (Number.isNaN(createdA) ? 0 : createdA);
  });
}

/**
 * Rust's per-link activity (`share_link_activity`) laid onto the rows: a
 * file link's views, comments, switch and "new since you last looked", a
 * folder link's switch. A row the activity does not name is left as it is,
 * so the table never waits on it.
 */
export function withLinkActivity(rows: ActiveShareRow[], activity: LinkActivity | undefined): ActiveShareRow[] {
  if (!activity) return rows;
  const files = new Map(activity.files.map((f) => [f.shareToken, f]));
  const folders = new Map(activity.folders.map((f) => [f.tokenHash, f]));
  return rows.map((row) => {
    if (row.kind === "folder") {
      const found = folders.get(row.folder.tokenHash);
      return found ? { ...row, insightsOn: found.insightsOn } : row;
    }
    const found = files.get(row.file.shareToken);
    if (!found) return row;
    return {
      kind: "file",
      file: {
        ...row.file,
        ...(found.insightsOn !== null ? { insightsOn: found.insightsOn } : {}),
        ...(found.counts
          ? { views: found.counts.views, comments: found.counts.comments, newSinceSeen: found.counts.newSinceSeen }
          : {}),
      },
    };
  });
}

/** Scope line of an uploaded-copy row (console parity). */
export const UPLOADED_COPY_LABEL = "Uploaded copy";

/** What the uploaded-copy label leaves out: the link is a snapshot. */
export const UPLOADED_COPY_TOOLTIP =
  "A copy uploaded when the link was created. Later changes to the folder are not included.";

/** Scope line of a drive row whose share covers the drive root. */
export const WHOLE_DRIVE_LABEL = "Whole drive";

/**
 * Scope line of a drive row that names no drive folder. Neutral on purpose:
 * it claims neither the whole drive nor a copy.
 */
export const FOLDER_LINK_LABEL = "Folder link";

/** The fields of a folder row that decide its scope line. */
export type ScopedFolderRow = Pick<FolderShareSummary, "source" | "folderHash" | "pathPrefix">;

/** What the scope line shows, and what it adds beyond what it shows. */
export interface FolderShareScopeText {
  /** The visible line under the row's name. */
  label: string;
  /** More than the label says; absent when the label is the whole answer. */
  description?: string;
}

/**
 * The line under a folder row's name: an uploaded copy says so; a drive
 * link shows its subtree, `""` being the whole drive (console idiom).
 *
 * An empty prefix means "whole drive" only on a row that names a drive:
 * an uploaded copy and a drive row without a folder hash both have one too,
 * and reading it as the whole drive would tell the user their entire drive
 * is exposed.
 */
export function folderShareScope(row: ScopedFolderRow): FolderShareScopeText {
  if (row.source === "uploadedCopy") {
    return { label: UPLOADED_COPY_LABEL, description: UPLOADED_COPY_TOOLTIP };
  }
  if (row.folderHash === "") return { label: FOLDER_LINK_LABEL };
  if (row.pathPrefix === "") return { label: WHOLE_DRIVE_LABEL };
  return { label: row.pathPrefix };
}

/**
 * Whether the scope line would only say the row's name again: a link to a
 * folder at the top of its drive, whose path is its name.
 */
export function folderScopeIsName(row: ScopedFolderRow & Pick<FolderShareSummary, "displayName">): boolean {
  const { label, description } = folderShareScope(row);
  return description === undefined && label.replace(/^\/+|\/+$/g, "") === row.displayName;
}

export type FolderShareRowState = "live" | "expired" | "revoked";

/** Revocation wins over expiry: a revoked link stays revoked forever. */
export function folderShareRowState(
  row: FolderShareSummary,
  now: number = Date.now(),
): FolderShareRowState {
  if (row.revokedAt !== null) return "revoked";
  if (row.expiresAt !== null) {
    const expiresMs = Date.parse(row.expiresAt);
    if (!Number.isNaN(expiresMs) && expiresMs <= now) return "expired";
  }
  return "live";
}

/** What a folder row's action menu may do, with honest tooltips for
 *  everything it may not. */
export interface FolderShareRowPlan {
  state: FolderShareRowState;
  /** Copy is live-and-resolvable only: a dead link must not be handed out
   *  even when this device could still rebuild its URL. */
  canCopy: boolean;
  copyTooltip?: string;
  /** Revoke needs the plaintext token; a revoked link has nothing left to
   *  revoke. An EXPIRED row stays revocable — the server's revoke collapses
   *  a beyond-saving row into the idempotent 404 path. */
  canRevoke: boolean;
  revokeTooltip?: string;
  /** Change-expiry is LIVE rows only: the server's PATCH 404s an expired
   *  row (the bodiless 404 covers revoked and expired alike), so offering
   *  the presets there could only ever end in an error toast. */
  canChangeExpiry: boolean;
  expiryTooltip?: string;
  /** The link carries the drive key and this device can replace it with one
   *  that does not: Rust's `reshareOffered`, on a live row this device can
   *  still revoke by token. Drives both the "Old link" badge and the
   *  Reshare action, so neither shows without the other. */
  canReshare: boolean;
}

/** Badge on a legacy folder link this device can replace. */
export const OLD_LINK_BADGE = "Old link";

/** Why the badge is there, in the user's terms. */
export const OLD_LINK_TOOLTIP =
  "This link carries the key to your whole drive. Reshare it to get a link that opens only this folder's files, then send the new link.";

const FOREIGN_FOLDER_COPY_TOOLTIP =
  "The link can only be copied from the device that created it.";

// Console copy — the honest reason revoke/expiry are dead on a foreign row:
// both are keyed by the plaintext token, which only the minting device holds (true only on a server without the by-hash routes; see `canActByHash`).
export const FOREIGN_FOLDER_REVOKE_TOOLTIP =
  "Created on another device — revoke it from the device where it was created";

export const FOREIGN_FOLDER_EXPIRY_TOOLTIP =
  "Created on another device — change its expiry from the device where it was created";

// Mirrors the backend's refusal wording: the server's PATCH 404s an expired
// row, so the presets could only end in an error toast.
export const EXPIRED_FOLDER_EXPIRY_TOOLTIP =
  "This link has expired, so its expiry can no longer be changed";

export function folderShareRowPlan(
  row: FolderShareSummary,
  now: number = Date.now(),
  canActByHash: boolean = false,
): FolderShareRowPlan {
  const state = folderShareRowState(row, now);
  // A row this device never minted can still be managed when the server
  // carries the by-hash routes, which are keyed on the `tokenHash` the
  // listing already returns. Defaults to `false` so a caller that has not
  // yet read the capability degrades to the old view-only behaviour rather
  // than acting against a server that would answer 404.
  //
  // The dead-state guards below are unchanged on purpose: `revoked` and
  // `expired` are the SERVER's states, so no client capability may widen
  // them.
  const canManage = row.shareToken !== null || canActByHash;
  const canRevoke = canManage && state !== "revoked";
  const canChangeExpiry = canManage && state === "live";
  const canReshare = row.reshareOffered && state === "live" && row.shareToken !== null;

  const copyTooltip =
    state === "revoked"
      ? "This link has been revoked"
      : state === "expired"
        ? "This link has expired"
        : row.shareUrl === null
          ? FOREIGN_FOLDER_COPY_TOOLTIP
          : undefined;

  return {
    state,
    canCopy: state === "live" && row.shareUrl !== null,
    copyTooltip,
    canRevoke,
    revokeTooltip:
      canRevoke || state === "revoked" ? undefined : FOREIGN_FOLDER_REVOKE_TOOLTIP,
    canChangeExpiry,
    expiryTooltip: canChangeExpiry
      ? undefined
      : state === "expired"
        ? EXPIRED_FOLDER_EXPIRY_TOOLTIP
        : state === "revoked"
          ? undefined
          : FOREIGN_FOLDER_EXPIRY_TOOLTIP,
    canReshare,
  };
}
