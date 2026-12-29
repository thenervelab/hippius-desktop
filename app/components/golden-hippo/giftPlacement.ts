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
  return !isSettings(pathname);
}

/**
 * The banner at the top of the page, where the sidebar card is not on
 * screen. Never in Settings, a place to change things, not to be sold to;
 * the gift is still in the bell there.
 */
export function pageShowsGiftBanner(collapsed: boolean, pathname: string | null | undefined): boolean {
  return !sidebarShowsGiftCard(collapsed, pathname) && !isSettings(pathname);
}

function isSettings(pathname: string | null | undefined): boolean {
  return (pathname ?? "").startsWith("/settings");
}
