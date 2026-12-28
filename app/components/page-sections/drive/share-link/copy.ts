// The Share via link dialog's words, in one place. Words the rest of the app
// shares (the switches, the rule cards, an existing link) stay with the
// component that owns them.

import type { SharePhase } from "@/app/lib/tauri/shares";

export function dialogTitle(isFolder: boolean): string {
  return isFolder ? "Share folder link" : "Share link";
}

// ---- Choosing

export const EXPIRES = "Expires";
/** The expiry control's accessible name. */
export const LINK_EXPIRES = "Link expires";
export const REQUIRE_PASSWORD = "Require a password";
export const PASSWORD = "Password";
export const PASSWORD_NOTE = "Send this separately. It can't be recovered or changed later.";
export const CREATE_LINK = "Create share link";
export const CANCEL = "Cancel";
export const BACK = "Back";
export const MEASURING = "Measuring…";

export function passwordTooShortNote(minLength: number): string {
  return `Use at least ${minLength} characters.`;
}

export const CHAT_PREVIEW = "Show a preview in chats";
export const CHAT_PREVIEW_NOTE = "The preview picture and file name aren't encrypted.";

/**
 * A password link's comments are sealed with a key the app never keeps (the
 * password is not stored), so they can only be read on the link's page.
 * The Comments switch is not offered for one, and this says why.
 */
export const PASSWORD_NO_COMMENTS = "Comments are off for password links.";

export const REFUSAL_WAY_BACK =
  "Once that is fixed, right-click the folder in Finder and choose Share with Hippius again.";
export const RECENTLY_MODIFIED =
  "Modified moments ago. If it is still downloading, wait for it to finish before sharing.";

/**
 * What the user is agreeing to when they share a folder: a LIVE link. The
 * wording is the important part: recipients browse the folder's current
 * contents, so files added later ARE visible through the link (mirrors the
 * web app's notice; the sender must not believe the link is frozen).
 */
export const FOLDER_LIVE_NOTICE =
  "Recipients can browse the folder and download files. The link always shows the current contents.";

/**
 * What the user agrees to when they share a folder from outside their
 * drives: an uploaded COPY, frozen at share time and deleted with the link.
 * The opposite promise to `FOLDER_LIVE_NOTICE`, so the two never render
 * together.
 */
export const FOLDER_COPY_NOTICE =
  "Hippius uploads a copy of this folder for the link. Changes you make to the folder later won't reach it, and the copy is removed when the link expires or you revoke it.";

// ---- Running

export const CREATING_LINK = "Creating share link…";

/** Phase-aware status line; the indeterminate copy doubles as the v1 placeholder. */
export function runningLabel(phase: SharePhase | undefined): string {
  switch (phase) {
    case "encrypting":
      return "Encrypting…";
    case "uploading":
      return "Uploading…";
    case "finalizing":
      return "Finishing up…";
    default:
      return "Encrypting and uploading…";
  }
}

// ---- Error

export const CREATE_FAILED = "Couldn't create share link";
export const TRY_AGAIN = "Try again";
export const CLOSE = "Close";

/** A new Finder click took the dialog over while this share was still running. */
export function shareReplaced(name: string): string {
  return `Sharing \u201c${name}\u201d was stopped to open the new share.`;
}

/** A share whose dialog was closed or replaced finished anyway. */
export function linkMadeAfterClose(name: string): string {
  return `A link for \u201c${name}\u201d was created`;
}
/** Opens Shared Links at that link. */
export const VIEW_LINK = "View";

// ---- Done

/** Under the finished link's switches when one asked for did not turn on. */
export const SWITCHES_NOT_ON = "Some of the settings you chose couldn't be turned on. Check them below and try again.";

/** The expiry line and its date picker, once the link exists. */
export const endsOn = (day: string) => `Ends ${day}`;
export const PICK_DATE = "Pick a date";
export const ENDS_ON = "Ends on";

/** The link field's accessible name. */
export const SHARE_LINK = "Share link";
export const COPY_LINK = "Copy link";
export const COPY_PASSWORD = "Copy password";
export const COPIED = "Copied!";
export const SEND_PASSWORD_SEPARATELY = "Send this password separately. The link can't be opened without it.";
export const OPEN_IN_BROWSER = "Open in browser";
export const DONE = "Done";
/** The finished link's rules, links per person and emails. */
export const MORE_SETTINGS = "More settings";
export const REVOKE = "Revoke link";
export const REVOKE_QUESTION = "Revoke this link?";
export const REVOKE_WARNING = "Anyone with the link will lose access immediately. This can't be undone.";
export const REVOKE_CONFIRM = "Revoke link";
/** Puts the revoke question away; says what staying means. */
export const KEEP_LINK = "Keep link";

export const LINK_COPIED = "Link copied to clipboard";
export const LINK_REVOKED = "Share link revoked";
export const copyLinkFailed = (reason: string) => `Could not copy link: ${reason}`;
export const openLinkFailed = (reason: string) => `Could not open link: ${reason}`;
export const revokeFailed = (reason: string) => `Could not revoke share link: ${reason}`;
export const updateExpiryFailed = (reason: string) => `Could not update expiry: ${reason}`;
export const copyPasswordFailed = (reason: string) => `Could not copy password: ${reason}`;
