// Pure visibility resolver for the settings sidebar's feature-gated entries —
// the settings-page counterpart of filterNavSections in NavData.tsx. Gated
// entries stay in the nav array; flipping a flag in featureFlags.ts is the
// only release change needed. Unit-tested in __tests__/settingsNavGating.test.ts.

import { BILLING_ROUTE } from "@/app/lib/routes";

export interface GatedSettingsItem {
  section: string;
}

export interface SettingsNavFlags {
  vpnEnabled: boolean;
  apiTokenEnabled: boolean;
  /**
   * Screenshots & Recording: the capture flag AND capture working on this
   * computer (the gate the capture cards themselves use). Hidden unless
   * said to be on.
   */
  captureEnabled?: boolean;
}

/** The Screenshots & Recording section, after Sync & Storage. */
export const CAPTURE_SETTINGS_SECTION = "capture";

export function filterSettingsNavItems<T extends GatedSettingsItem>(
  items: T[],
  flags: SettingsNavFlags,
): T[] {
  return items.filter(
    (item) =>
      (flags.vpnEnabled || item.section !== "vpn") &&
      (flags.apiTokenEnabled || item.section !== "api-key") &&
      (flags.captureEnabled === true || item.section !== CAPTURE_SETTINGS_SECTION),
  );
}

/** The section shown when none is named, or the named one is unavailable. */
export const DEFAULT_SETTINGS_SECTION = "sync";

/**
 * Sections that used to live in Settings and are now pages of their own,
 * keyed by their old `?section=` value.
 */
const MOVED_SETTINGS_SECTIONS: Record<string, string> = {
  // Plans & Billing is a main-sidebar page, as in the console.
  billing: BILLING_ROUTE,
};

/**
 * Where a settings section that has moved out of Settings lives now, or
 * null for one that is still here.
 *
 * The section comes from the query string, which is bookmarked, restored
 * across launches and saved in notification rows already in the user's
 * database (the low-credits warning linked `/settings?section=billing`), so
 * the old address has to keep landing on the page rather than falling back
 * to Sync & Storage.
 */
export function movedSettingsSectionRoute(
  requested: string | null | undefined,
): string | null {
  if (!requested) return null;
  return Object.prototype.hasOwnProperty.call(MOVED_SETTINGS_SECTIONS, requested)
    ? MOVED_SETTINGS_SECTIONS[requested]
    : null;
}

/**
 * Which settings section to actually render.
 *
 * A gated-off section is not merely unlinked, it is unreachable: the
 * section is chosen by query string, which is typed, bookmarked and
 * restored across launches, so hiding the sidebar entry alone leaves the
 * page reachable. Rendering it then produced the worst of both — the
 * section's own heading and description above an empty body, because the
 * heading lookup never consulted the flag.
 *
 * Falls back to the default, which is what an unrecognised section
 * already did.
 */
export function resolveSettingsSection(
  requested: string | null | undefined,
  flags: SettingsNavFlags,
): string {
  const section = requested ?? DEFAULT_SETTINGS_SECTION;
  const available: Record<string, boolean> = {
    vpn: flags.vpnEnabled,
    // The Wallets section was removed with the Wallet page; an old
    // `?section=wallets` link lands on the default instead of an empty page.
    wallets: false,
    "api-key": flags.apiTokenEnabled,
    [CAPTURE_SETTINGS_SECTION]: flags.captureEnabled === true,
  };
  return available[section] === false ? DEFAULT_SETTINGS_SECTION : section;
}

