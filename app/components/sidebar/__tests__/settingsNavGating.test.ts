import { describe, it, expect } from "vitest";
import {
  CAPTURE_SETTINGS_SECTION,
  DEFAULT_SETTINGS_SECTION,
  filterSettingsNavItems,
  movedSettingsSectionRoute,
  resolveSettingsSection,
} from "../settingsNavGating";
import { BILLING_ROUTE } from "@/app/lib/routes";

// Minimal fixture — sections only, like the real settingsNavItems shape but
// without icons (the filter never touches them).
const items = [
  { section: "sync", label: "Synced folders" },
  { section: "security", label: "Security" },
  { section: "vpn", label: "VPN" },
  { section: "network", label: "Network" },
];

const labels = (out: typeof items) => out.map((i) => i.section);

describe("filterSettingsNavItems", () => {
  it("hides vpn when the vpn gate is off", () => {
    const out = filterSettingsNavItems(items, {
      vpnEnabled: false,
      apiTokenEnabled: true,
    });
    expect(labels(out)).toEqual(["sync", "security", "network"]);
  });

  it("keeps every entry when the flags are on", () => {
    const out = filterSettingsNavItems(items, {
      vpnEnabled: true,
      apiTokenEnabled: true,
    });
    expect(out).toEqual(items);
  });
});

/**
 * The API token is a full-access credential for calling the Hippius API
 * directly — something done from scripts and the console, not from the
 * desktop app. Hidden here rather than deleted, same as VPN.
 */
describe("the API token entry", () => {
  const items = [{ section: "api-key" }, { section: "security" }];

  it("is dropped when the feature is off", () => {
    const out = filterSettingsNavItems(items, {
      vpnEnabled: true,
      apiTokenEnabled: false,
    });
    expect(out.map((i) => i.section)).toEqual(["security"]);
  });

  it("is kept when the feature is on", () => {
    const out = filterSettingsNavItems(items, {
      vpnEnabled: true,
      apiTokenEnabled: true,
    });
    expect(out.map((i) => i.section)).toEqual(["api-key", "security"]);
  });
});

/**
 * The section is chosen by query string — typed, bookmarked, restored
 * across launches — so hiding the sidebar entry does not make it
 * unreachable. Rendering it anyway showed the section's heading and
 * description above an empty body, because the heading lookup never
 * consulted the flag.
 */
describe("resolveSettingsSection", () => {
  const allOn = { vpnEnabled: true, apiTokenEnabled: true };
  const allOff = { vpnEnabled: false, apiTokenEnabled: false };

  it("falls back to the default when a section is gated off", () => {
    for (const section of ["api-key", "vpn"]) {
      expect(resolveSettingsSection(section, allOff)).toBe(DEFAULT_SETTINGS_SECTION);
    }
  });

  it("honours a gated section when its feature is on", () => {
    for (const section of ["api-key", "vpn"]) {
      expect(resolveSettingsSection(section, allOn)).toBe(section);
    }
  });

  // The Wallets section is gone: an old link must not open an empty page.
  it("sends the removed wallets section to the default", () => {
    expect(resolveSettingsSection("wallets", allOn)).toBe(DEFAULT_SETTINGS_SECTION);
  });

  // Ungated sections are none of this resolver's business.
  it("passes an ungated section through either way", () => {
    expect(resolveSettingsSection("notifications", allOff)).toBe("notifications");
    expect(resolveSettingsSection("security", allOff)).toBe("security");
  });

  // The first screen holds the short everyday choices, "Skip Trash when
  // deleting" among them, which nobody found under pages of drives.
  it("defaults to General when no section is named", () => {
    expect(DEFAULT_SETTINGS_SECTION).toBe("general");
    expect(resolveSettingsSection("", allOn)).toBe(DEFAULT_SETTINGS_SECTION);
    expect(resolveSettingsSection(null, allOn)).toBe(DEFAULT_SETTINGS_SECTION);
    expect(resolveSettingsSection(undefined, allOn)).toBe(DEFAULT_SETTINGS_SECTION);
  });
});

/**
 * Old addresses are bookmarked and restored at launch, so a renamed section
 * opens where its settings are now, and `sync` still opens the folders.
 */
describe("the sections' old names", () => {
  const flags = { vpnEnabled: false, apiTokenEnabled: false };

  it("opens each where its settings are now", () => {
    expect(resolveSettingsSection("appearance", flags)).toBe("general");
    expect(resolveSettingsSection("customize-rpc", flags)).toBe("network");
    expect(resolveSettingsSection("sync", flags)).toBe("sync");
  });

  it("opens the default for a name that was never a section", () => {
    for (const section of ["nope", "constructor", "toString"]) {
      expect(resolveSettingsSection(section, flags)).toBe(DEFAULT_SETTINGS_SECTION);
    }
  });
});

/**
 * Screenshots & Recording shows where the capture cards would: the capture
 * flag on AND Rust saying this computer captures. Its section must not be
 * reachable by query string where the flag is off, or the page would show
 * its heading above nothing.
 */
describe("the Screenshots & Recording entry", () => {
  const items = [{ section: "sync" }, { section: CAPTURE_SETTINGS_SECTION }, { section: "security" }];
  const base = { vpnEnabled: true, apiTokenEnabled: true };

  it("is shown only when capture is on and works here", () => {
    expect(filterSettingsNavItems(items, { ...base, captureEnabled: true }).map((i) => i.section)).toEqual([
      "sync",
      CAPTURE_SETTINGS_SECTION,
      "security",
    ]);
    expect(filterSettingsNavItems(items, { ...base, captureEnabled: false }).map((i) => i.section)).toEqual([
      "sync",
      "security",
    ]);
    // Not said to be on is off.
    expect(filterSettingsNavItems(items, base).map((i) => i.section)).toEqual(["sync", "security"]);
  });

  it("is reachable by query string only when capture is on", () => {
    expect(resolveSettingsSection(CAPTURE_SETTINGS_SECTION, { ...base, captureEnabled: true })).toBe(
      CAPTURE_SETTINGS_SECTION,
    );
    expect(resolveSettingsSection(CAPTURE_SETTINGS_SECTION, { ...base, captureEnabled: false })).toBe(
      DEFAULT_SETTINGS_SECTION,
    );
  });
});


/**
 * A section that left Settings for a page of its own keeps its old address
 * working: `?section=` is bookmarked, restored at launch and saved in
 * notification rows, and falling back to General would read as the link
 * being broken.
 */
describe("movedSettingsSectionRoute", () => {
  it("sends billing to the Plans & Billing page", () => {
    expect(movedSettingsSectionRoute("billing")).toBe(BILLING_ROUTE);
  });

  it("leaves every section still in Settings where it is", () => {
    for (const section of ["sync", CAPTURE_SETTINGS_SECTION, "notifications", "security", "updates", "vpn"]) {
      expect(movedSettingsSectionRoute(section)).toBeNull();
    }
    expect(movedSettingsSectionRoute(null)).toBeNull();
    expect(movedSettingsSectionRoute(undefined)).toBeNull();
    expect(movedSettingsSectionRoute("")).toBeNull();
  });

  // The section is read from the URL, so it is a lookup by own key only.
  it("does not answer for an inherited property name", () => {
    expect(movedSettingsSectionRoute("constructor")).toBeNull();
    expect(movedSettingsSectionRoute("toString")).toBeNull();
  });
});
