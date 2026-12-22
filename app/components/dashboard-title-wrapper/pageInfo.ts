// What each page's info icon says, beside its name in the top bar.
//
// One list, so every page has one and they read alike. A docs link is only
// given where the docs cover the page, by its `slug:` and a heading's own id.
// They have nothing on Overview, Trash or Team chat yet.

import { BILLING_DOCS_URL } from "@/components/page-sections/billing/billingDocs";
import { SHARED_DRIVES_DOCS_URL } from "@/components/page-sections/shared-drives/sharedDrivesCopy";
import { retentionNotice } from "@/app/lib/trash/copy";

export interface PageInfo {
  text: string;
  /** The page's docs, opened in the browser from "Learn More". */
  learnMoreUrl?: string;
}

const DOCS = "https://docs.hippius.com/use";

export const PAGE_INFO = {
  overview: {
    text: "How much storage you use, what kinds of files you have, which apps they came from, and your recent files.",
  },
  myDrive: {
    text: "Every folder you sync from this computer shows up here. Files are encrypted on your device before they upload, so only your unlock password can open them.",
    learnMoreUrl: `${DOCS}/desktop/drive`,
  },
  sharedDrives: {
    text: "A shared drive is one of your drives that other people can open too. Its files stay encrypted, and you decide who can see or change them.",
    learnMoreUrl: SHARED_DRIVES_DOCS_URL,
  },
  sharedLinks: {
    text: "The links you made to files and folders. Copy a link, change when it expires, or revoke it here.",
    learnMoreUrl: `${DOCS}/desktop/shared-links`,
  },
  starred: {
    text: "Files, folders and drives you starred, from every drive you can open.",
    learnMoreUrl: `${DOCS}/desktop/drive#starred`,
  },
  captures: {
    text: "Screenshots and screen recordings you take. Share any of them with a link you can paste anywhere.",
    learnMoreUrl: `${DOCS}/captures`,
  },
  // The balance is the "account balance", in dollars, as on the console and
  // the balance card: never "credits", which asked the reader to learn an
  // exchange rate. The two ways to pay are not here: that guide is about the
  // plans, and sits beside them (`PaymentGuide`).
  billing: {
    text: "Your plan, your account balance, and everything you have been charged for.",
    learnMoreUrl: BILLING_DOCS_URL,
  },
  notifications: {
    text: "Alerts about your drives, shared links, account balance, app updates and more. Choose which ones you get in Settings.",
    learnMoreUrl: `${DOCS}/desktop/notifications`,
  },
  chat: {
    text: "Channels and direct messages for your team.",
  },
  help: {
    text: "View and manage your support tickets. Click “New Ticket” to start a conversation with our support team.",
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
