/**
 * Where the Golden Hippo entry point shows: the sidebar's gift card while
 * the sidebar is open, else the banner at the top of the page. The sidebar
 * collapses to its icon rail below 1100px (and on request), and Settings
 * draws its own sidebar, so in both the banner is the way in. Never both at
 * once, like the Hippius Drive web app, which hides its banner beside the
 * sidebar card.
 */
export function sidebarShowsGiftCard(collapsed: boolean, pathname: string | null | undefined): boolean {
  if (collapsed) return false;
  return !(pathname ?? "").startsWith("/settings");
}
