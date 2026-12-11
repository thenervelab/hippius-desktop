/* eslint-disable @typescript-eslint/no-explicit-any */

import { openUrl } from "@tauri-apps/plugin-opener";
import { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { checkForUpdates } from "@/components/updater/checkForUpdates";
import {
  HELD_DELETE_PAGE,
  heldDeleteFromLink,
  showHeldDelete,
} from "@/app/lib/massDelete/notificationLink";
import {
  EMPTY_REMOTE_PAGE,
  emptyRemoteFromLink,
  showEmptyRemote,
} from "@/app/lib/emptyRemote/notificationLink";
import { DRIVE_BILLING_URL, DRIVE_TOP_UP_URL } from "@/app/lib/driveOrigin";

// Centralized object containing all application links. Billing lives in the
// Drive web app, whose Billing page holds the plans too.
export const APP_LINKS: any = {
  BILLING: DRIVE_BILLING_URL,
  CREDITS: DRIVE_TOP_UP_URL,
  PLANS: DRIVE_BILLING_URL,
  // Add more links as needed
};

/** Whether the app may open `url` as one of its own links: https only. */
export function isAppLinkAllowed(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Opens a URL using Tauri's opener plugin
 * @param url The URL to open
 */
export const openAppLink = async (url: string): Promise<void> => {
  // A link the app itself opens is always https: a plain-http one could be
  // read or rewritten on the way (the opener plugin allows http for links
  // in the user's own documents, which this helper never opens).
  if (!isAppLinkAllowed(url)) {
    console.error("Refused to open a non-https app link:", url);
    return;
  }
  try {
    await openUrl(url);
  } catch (error) {
    console.error("Failed to open URL:", error);
  }
};

/**
 * Opens a predefined application link by key
 * @param linkKey The key of the link in APP_LINKS
 */
export const openLinkByKey = async (
  linkKey: keyof typeof APP_LINKS | string,
): Promise<void> => {
  await openAppLink(APP_LINKS[linkKey]);
};

/**
 * Handles button link clicks with proper routing behavior
 */
export const handleButtonLink = (
  e: React.MouseEvent,
  buttonLink: string | undefined,
  router: AppRouterInstance,
) => {
  if (buttonLink) {
    e.preventDefault();
    e.stopPropagation();
    const heldDelete = heldDeleteFromLink(buttonLink);
    const emptyRemote = emptyRemoteFromLink(buttonLink);
    if (emptyRemote) {
      // An empty-drive notification: bring back the banner the user may
      // have put away with "Keep my files".
      showEmptyRemote(emptyRemote);
      router.push(EMPTY_REMOTE_PAGE);
    } else if (heldDelete) {
      // A held-delete notification: bring back the banner the user may
      // have put off with "Decide later".
      showHeldDelete(heldDelete);
      router.push(HELD_DELETE_PAGE);
    } else if (buttonLink.includes("Install")) {
      checkForUpdates();
    } else if (buttonLink.includes("BILLING")) {
      openLinkByKey(buttonLink);
    } else {
      router.push(buttonLink);
    }
  }
};
