import { atomWithStorage } from "jotai/utils";
import { atom } from "jotai";
import type { NavReclick } from "./navReclick";
import { routeSidebarAtom } from "../shell/routeSidebar";

/** The person's choice for the Drive pages: the rail or the full sidebar. */
export const sidebarCollapsedAtom = atomWithStorage("sidebar-collapsed", false);
/**
 * What the shell actually draws. Settings never collapses: its sidebar is
 * always full, whatever the stored choice is, and the stored choice is left
 * alone so the Drive pages come back exactly as they were.
 */
export const shellSidebarCollapsedAtom = atom((get) => get(sidebarCollapsedAtom) && get(routeSidebarAtom) !== "settings");
/**
 * The storage card's own fold, kept like the sidebar's: `true` folded to one
 * line, `false` open, `null` when the person has not chosen (the card then
 * follows the window: folded when it is short, see `SidebarStorageCard`).
 */
export const storageCardCollapsedAtom = atomWithStorage<boolean | null>(
  "sidebar-storage-card-collapsed",
  null,
  undefined,
  { getOnInit: true },
);

/**
 * The last sidebar item clicked while the user was ALREADY on its route,
 * as a monotonically increasing nonce.
 *
 * Next's `<Link>` to the current route does not remount the page, so a
 * page holding its own view state — the Drive page's open folder — has no
 * way to notice the click and keeps showing wherever the user had
 * navigated to. Clicking "Drive" from inside a folder therefore did
 * nothing, which reads as a broken link.
 *
 * The nonce, not a boolean: two clicks in a row must both register.
 * Consumers key on `href` so this stays a generic signal rather than one
 * page's private channel.
 */
export const navReclickAtom = atom<NavReclick | null>(null);
