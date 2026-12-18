// Where the Settings sidebar's Back button goes.
//
// Not `router.back()`: history also holds the sections and the Settings links
// opened while Settings was already up (the bell's, Cmd+,), so one step back
// could land on Settings again, and Settings opened first has no step back at
// all. The shell notes every other page as it is shown instead
// (`SettingsReturnTracker`), and Back opens the last one.

const STORAGE_KEY = "settings-return-to";

/** Where Back goes when no page was open before Settings. */
export const SETTINGS_RETURN_FALLBACK = "/";

export function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

/** One of the app's own pages, and not Settings. */
function isReturnable(href: string): boolean {
  if (!href.startsWith("/") || href.startsWith("//")) return false;
  return !isSettingsPath(href.split(/[?#]/)[0]);
}

/**
 * Notes the page on screen. Session storage rather than memory, because the
 * window reloads itself after hours out of use, and Settings may be what it
 * was showing.
 */
export function rememberPageBeforeSettings(href: string): void {
  if (!isReturnable(href)) return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, href);
  } catch {
    // No storage: Back opens the Overview.
  }
}

/** The page to go back to from Settings. */
export function pageBeforeSettings(): string {
  try {
    const href = window.sessionStorage.getItem(STORAGE_KEY);
    return href && isReturnable(href) ? href : SETTINGS_RETURN_FALLBACK;
  } catch {
    return SETTINGS_RETURN_FALLBACK;
  }
}
