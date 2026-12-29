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
import { BILLING_ROUTE } from "@/app/lib/routes";

/** The app's own links, all in the Drive web app. Its Billing page holds the plans too. */
export const APP_LINKS = {
  BILLING: DRIVE_BILLING_URL,
  CREDITS: DRIVE_TOP_UP_URL,
  PLANS: DRIVE_BILLING_URL,
} as const;

export type AppLinkKey = keyof typeof APP_LINKS;

/** Whether the app may open `url` as one of its own links: https only. */
export function isAppLinkAllowed(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Open one of the app's links in the browser. */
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

export const openLinkByKey = (linkKey: AppLinkKey): Promise<void> =>
  openAppLink(APP_LINKS[linkKey]);

/**
 * Follow a notification's link. Besides an in-app path it can be one of the
 * words Rust and older rows use: "Install ..." or "BILLING".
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
      void checkForUpdates({ userStarted: true });
    } else if (buttonLink.includes("BILLING")) {
      // Older rows: Storage & Plan is in the app, so it opens here.
      router.push(BILLING_ROUTE);
    } else {
      router.push(buttonLink);
    }
  }
};
