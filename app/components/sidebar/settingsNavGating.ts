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

/** The Screenshots & Recording section. */
export const CAPTURE_SETTINGS_SECTION = "capture";

/**
 * Every section, by its `?section=` value. `sync` is Synced folders: it
 * keeps its old value, which links all over the app already use.
 */
export const SETTINGS_SECTIONS = [
  "general",
  "notifications",
  "sync",
  CAPTURE_SETTINGS_SECTION,
  "security",
  "devices",
  "updates",
  "network",
  "api-key",
  "vpn",
] as const;

export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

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
export const DEFAULT_SETTINGS_SECTION: SettingsSection = "general";

/**
 * Sections that were renamed or folded into another one, keyed by their old
 * `?section=` value. The old values are still bookmarked and restored at
 * launch, so they keep opening the place their settings are in now.
 */
const RENAMED_SETTINGS_SECTIONS: Record<string, SettingsSection> = {
  // The theme is the first block of General.
  appearance: "general",
  "customize-rpc": "network",
};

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
 * to General.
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
 * Which settings section to actually render, and to mark in the sidebar.
 *
 * A gated-off section is not merely unlinked, it is unreachable: the
 * section is chosen by query string, which is typed, bookmarked and
 * restored across launches, so hiding the sidebar entry alone leaves the
 * page reachable. Rendering it then produced the worst of both: the
 * section's own heading above an empty body.
 *
 * An old name opens the section its settings moved to. Anything else that
 * is not a section (the removed `wallets`, a typo) falls back to the
 * default, for the same reason as a gated one.
 */
export function resolveSettingsSection(
  requested: string | null | undefined,
  flags: SettingsNavFlags,
): SettingsSection {
  if (!requested) return DEFAULT_SETTINGS_SECTION;
  const renamed = Object.prototype.hasOwnProperty.call(RENAMED_SETTINGS_SECTIONS, requested)
    ? RENAMED_SETTINGS_SECTIONS[requested]
    : null;
  const section = renamed ?? SETTINGS_SECTIONS.find((known) => known === requested);
  if (!section) return DEFAULT_SETTINGS_SECTION;
  return filterSettingsNavItems([{ section }], flags).length > 0 ? section : DEFAULT_SETTINGS_SECTION;
}
