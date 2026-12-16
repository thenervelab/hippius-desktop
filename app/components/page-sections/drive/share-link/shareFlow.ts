// The Share via link dialog's shapes and the rules that need no React: what
// each step carries, which folder kind is being shared, and how a chosen
// link's switches reach the finished link.

import type { FinderShareState, ShareModalTarget } from "@/app/lib/global-atoms/sharesAtoms";
import type { ShareChoice, ShareLink, ShareProgress, ShareTtl } from "@/app/lib/tauri/shares";
import type { LinkSettings, LinkSettingsDefault, OfferedSwitches } from "@/app/lib/tauri/shareInsights";

export type ModalState =
  // Both entry points start here: the user picks expiry and public-vs-password
  // before anything is minted. The Finder flow confirms via
  // `confirmFinderShare` (the backend holds the path), the in-app flow via
  // `createShare`.
  | { kind: "choosing" }
  // `progress` is undefined until the backend reports it; the bar stays
  // indeterminate in that case.
  | { kind: "running"; progress?: ShareProgress }
  // The link carries its own `password` when the share is protected — the
  // backend returns it exactly once, so the done view is the only place it can
  // ever be shown.
  // `chatPreview`: a chat preview was asked for with the link, so the done
  // view offers to turn it off again.
  // `engagement`: the Insights / Comments / Reactions switches the link was
  // made with, and which this server takes, so the done view can change them.
  // `expiry`: the expiry the link was made with, and which command changes
  // it, so the done view's Secure link section can change it in place.
  // `session`: the session that made it, so it is never copied, nor another
  // item's dialog closed, once that session is gone.
  // `isFolder`: a folder link (live or an uploaded copy) has its own revoke.
  | {
      kind: "done";
      session: number;
      link: ShareLink;
      isFolder: boolean;
      chatPreview: boolean;
      engagement: Engagement | null;
      expiry: ExpiryEdit;
    }
  | { kind: "error"; message: string };

/**
 * A link's switches as chosen, which of them this server takes, and whether
 * the plan includes them (Rust's `switchesInPlan`).
 */
export type Engagement = { offered: OfferedSwitches; value: LinkSettings; switchesInPlan: boolean | null };

/**
 * The finished link's expiry and the existing command that changes it: a file
 * link's (`hcfs_update_share_expiry`) or a live folder link's
 * (`hcfs_update_folder_share_expiry`). `by: null` for a folder uploaded as a
 * copy, or one whose kind is unknown: the expiry is then only stated, and
 * Shared Links changes it.
 */
export type ExpiryEdit = { ttl: ShareTtl; by: "file" | "folder" | null };

/** A password link never offers the Comments switch (`PASSWORD_NO_COMMENTS` says why). */
export function withoutPasswordComments(offered: OfferedSwitches, isPassword: boolean): OfferedSwitches {
  return isPassword ? { ...offered, comments: false } : offered;
}

/** What the chooser's switches were drawn from: carried into the done view. */
export type SwitchSource = Pick<LinkSettingsDefault, "offered" | "switchesInPlan">;

/** The switches to carry into the done view, or `null` when none were shown. */
export function engagementOf(choice: ShareChoice, source: SwitchSource | null): Engagement | null {
  if (!source || !choice.linkSettings) return null;
  return { offered: source.offered, value: choice.linkSettings, switchesInPlan: source.switchesInPlan };
}

/**
 * Identity of the share that is open, `null` while the dialog is closed. A
 * string, not the file object: the atom may hand back a fresh object for the
 * same file, which would restart the session mid-upload.
 */
export function sessionKeyOf(
  finderShare: FinderShareState | null,
  target: ShareModalTarget | null,
): string | null {
  if (finderShare?.kind === "choosing") return `finder:${finderShare.id}`;
  return target ? `file:${target.file.label}:${target.relativePath}` : null;
}

/**
 * A folder share's kind: a live link to a folder in a drive, an uploaded
 * copy of a folder outside every drive, or unknown (Rust could not read the
 * drive roots, so the chooser promises neither).
 */
export type FolderKind = "live" | "copy" | "unknown";

/**
 * The folder kind of the open share, `null` for a file. An in-app folder is
 * always in a drive; a Finder folder carries Rust's decision.
 */
export function folderKindOf(
  inAppFolder: boolean,
  finderShare: FinderShareState | null,
): FolderKind | null {
  if (inAppFolder) return "live";
  if (finderShare?.kind !== "choosing" || !finderShare.isFolder) return null;
  if (finderShare.isFolderCopy === null) return "unknown";
  return finderShare.isFolderCopy ? "copy" : "live";
}

/** What the preview switch is decided from (see `getSharePreviewDefault`). */
export interface PreviewSubject {
  folderLabel: string | null;
  fileName: string;
  isFolder: boolean;
}
