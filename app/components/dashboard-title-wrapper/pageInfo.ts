// What each page's info icon says, beside its name in the top bar.
//
// One list, so every page has one and they read alike. The words are Drive
// web's (`PageTitleWithInfo`) wherever they are also true of this app; a page
// that works differently here, or that the web does not have, has its own.
// A docs link is only given where the docs cover the page, by its `slug:` and
// a heading's own id. They have nothing on Overview, Trash or Team chat yet.

import { BILLING_DOCS_URL } from "@/components/page-sections/billing/billingDocs";
import { SHARED_DRIVES_DOCS_URL } from "@/components/page-sections/shared-drives/sharedDrivesCopy";
import { retentionNotice } from "@/app/lib/trash/copy";

export interface PageInfo {
  text: string;
  /** The page's docs, opened in the browser from "Learn more". */
  learnMoreUrl?: string;
}

const DOCS = "https://docs.hippius.com/use";

const SHARED_TEXT = "Drives you shared, drives shared with you, and the links you made to files and folders.";

export const PAGE_INFO = {
  overview: {
    text: "How much storage you use, which apps your files came from, and your latest files from every drive.",
  },
  myDrive: {
    text: "Every folder you sync from this computer shows up here. Files are encrypted on your device before they upload, so only your unlock password can open them.",
    learnMoreUrl: `${DOCS}/desktop/drive`,
  },
  // One page with two tabs: the same words, and each tab's own guide.
  sharedDrives: { text: SHARED_TEXT, learnMoreUrl: SHARED_DRIVES_DOCS_URL },
  sharedLinks: { text: SHARED_TEXT, learnMoreUrl: `${DOCS}/desktop/shared-links` },
  starred: {
    text: "Files, folders and drives you starred, from every drive you can open.",
    learnMoreUrl: `${DOCS}/desktop/drive#starred`,
  },
  // Not the web's "each with a link": copying one after a capture is a
  // choice in this app's Settings.
  captures: {
    text: "Screenshots and screen recordings you take. Share any of them with a link you can paste anywhere.",
    learnMoreUrl: `${DOCS}/captures`,
  },
  storagePlan: {
    text: "Your Drive plan, how much of it you use, when it renews, and your payments and invoices.",
    learnMoreUrl: BILLING_DOCS_URL,
  },
  notifications: {
    // "Most": Hippius's own rows (a new version, the welcome) have no switch.
    text: "Alerts about your drives, shared links, account balance, app updates and more. You can turn most of them off in Settings.",
    learnMoreUrl: `${DOCS}/desktop/notifications`,
  },
  chat: {
    text: "Channels and direct messages for your team.",
  },
  help: {
    text: "Your direct line to our team. Open a ticket and we'll reply inside it. For faster help you can also reach us on Discord.",
    learnMoreUrl: `${DOCS}/help-support`,
  },
  settings: {
    text: "How the app looks and works on this computer, your synced folders, notifications, security and linked devices.",
    learnMoreUrl: `${DOCS}/desktop/settings`,
  },
} satisfies Record<string, PageInfo>;

/**
 * Trash's, which says how long items stay. That is the server's number, so
 * until it has answered (`null`) the sentence is left out, not guessed.
 */
export function trashInfo(retentionDays: number | null): PageInfo {
  return {
    text: [
      "Deleted files and folders wait here.",
      retentionDays === null ? null : retentionNotice(retentionDays),
      "Restore puts them back where they were.",
    ]
      .filter(Boolean)
      .join(" "),
  };
}
