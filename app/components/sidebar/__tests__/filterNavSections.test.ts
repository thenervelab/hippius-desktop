import { describe, it, expect } from "vitest";
import { filterNavSections, navSections } from "../NavData";
import type { NavSection } from "../NavData";
import { settingsNavItems } from "../SettingsSidebar";
import {
  REFERRALS_FEATURE_ENABLED,
  SCREEN_CAPTURE_ENABLED,
} from "@/app/lib/featureFlags";
import { BILLING_ROUTE } from "@/app/lib/routes";

// Minimal fixture — gates only, no icons (icon is typed ReactNode but the
// filter never touches it, so undefined-free literals keep the test focused).
const sections: NavSection[] = [
  {
    key: "account",
    label: "ACCOUNT",
    items: [
      { label: "Billing", path: "/billing", icon: null },
      { label: "Shares", path: "/shares", icon: null, featureFlag: "shares" },
      {
        label: "Referrals",
        path: "/referrals",
        icon: null,
        featureFlag: "referrals",
      },
    ],
  },
  {
    key: "only-gated",
    label: "ONLY-GATED",
    items: [
      { label: "Shares2", path: "/shares", icon: null, featureFlag: "shares" },
    ],
  },
];

describe("filterNavSections", () => {
  it("hides referrals entries when the referrals gate is off", () => {
    const out = filterNavSections(sections, {
      shareEnabled: true,
      referralsEnabled: false,
    });
    expect(out.flatMap((s) => s.items.map((i) => i.label))).toEqual([
      "Billing",
      "Shares",
      "Shares2",
    ]);
  });

  it("drops a section whose items are all gated out (no orphan heading)", () => {
    const out = filterNavSections(sections, {
      shareEnabled: false,
      referralsEnabled: false,
    });
    expect(out.map((s) => s.label)).toEqual(["ACCOUNT"]);
  });

  it("respects the shares server capability", () => {
    const out = filterNavSections(sections, {
      shareEnabled: false,
      referralsEnabled: true,
    });
    expect(out.flatMap((s) => s.items.map((i) => i.label))).toEqual([
      "Billing",
      "Referrals",
    ]);
  });

  // The chat gate is a RUNTIME answer from Rust (`chat_get_config`), not a
  // build-time flag: hidden until known (`undefined`), hidden when `false`,
  // shown only on an explicit `true`. A sidebar that showed Chat before the
  // config landed would flash an entry the lane may not have.
  it("shows the Chat entry only once Rust reports chat enabled", () => {
    const labels = (gates: Parameters<typeof filterNavSections>[1]) =>
      filterNavSections(navSections, gates).flatMap((s) => s.items.map((i) => i.label));
    expect(labels({ shareEnabled: true })).not.toContain("Chat");
    expect(labels({ shareEnabled: true, chatEnabled: false })).not.toContain("Chat");
    expect(labels({ shareEnabled: true, chatEnabled: true })).toContain("Chat");
  });

  // Chat is an app beside Drive, so it sits in its own APPS group at the
  // bottom rather than among the account's pages.
  it("routes the Chat entry to /chat, in Apps, not Account", () => {
    const out = filterNavSections(navSections, { shareEnabled: true, chatEnabled: true });
    const rows = (key: string) =>
      out.find((s) => s.key === key)?.items.map((i) => `${i.label} ${i.path}`) ?? [];
    expect(rows("apps")).toEqual(["Chat /chat"]);
    expect(rows("account")).not.toContain("Chat /chat");
    expect(out.at(-1)?.key).toBe("apps");
  });

  // Captures is a view of Drive: it sits in Files (after Shared and
  // Starred) and follows the capture feature flag like every other capture
  // surface.
  it("puts Captures under Shared and Starred in Files, behind the capture flag", () => {
    const drive = (captureEnabled: boolean) =>
      filterNavSections(navSections, { shareEnabled: true, chatEnabled: true, captureEnabled })
        .find((s) => s.key === "files")
        ?.items.map((i) => `${i.label} ${i.path}`);
    expect(drive(true)).toEqual([
      "Shared /shared-drives",
      "Starred /starred",
      "Captures /captures",
    ]);
    expect(drive(false)).not.toContain("Captures /captures");
  });

  // Trash is last under Files, and only while the server keeps one: hidden
  // while the capability is unknown or false.
  it("puts Trash last under Files, behind the server's drive_trash", () => {
    const drive = (trashEnabled?: boolean) =>
      filterNavSections(navSections, { shareEnabled: true, captureEnabled: true, trashEnabled })
        .find((s) => s.key === "files")
        ?.items.map((i) => `${i.label} ${i.path}`) ?? [];
    expect(drive(true).at(-1)).toBe("Trash /trash");
    expect(drive(undefined)).not.toContain("Trash /trash");
    expect(drive(false)).not.toContain("Trash /trash");
  });

  // Starred sits right after Shared on every lane, ungated: the page says
  // so itself when the server has no Starred yet.
  it("puts Starred right after Shared, ungated", () => {
    const drive = (sharedDrivesEnabled: boolean) =>
      filterNavSections(navSections, { shareEnabled: false, sharedDrivesEnabled })
        .find((s) => s.key === "files")
        ?.items.map((i) => `${i.label} ${i.path}`) ?? [];
    const on = drive(true);
    expect(on.indexOf("Starred /starred")).toBe(on.indexOf("Shared /shared-drives") + 1);
    expect(drive(false)).toContain("Starred /starred");
  });

  // Shared drives have a page of their own, first under Files right after
  // My Drive closes Essentials, and follow the shared drives flag. The links
  // page (/shares) is a tab of it, so Shared stays selected there.
  it("puts Shared first in Files, behind the shared drives flag", () => {
    const out = (sharedDrivesEnabled: boolean) =>
      filterNavSections(navSections, { shareEnabled: true, sharedDrivesEnabled });
    const rows = (key: string, on: boolean) =>
      out(on).find((s) => s.key === key)?.items.map((i) => `${i.label} ${i.path}`);
    expect(rows("essentials", true)).toEqual(["Overview /", "My Drive /files"]);
    expect(rows("files", true)?.[0]).toBe("Shared /shared-drives");
    expect(rows("files", false)).not.toContain("Shared /shared-drives");
    const shared = out(true)
      .flatMap((s) => s.items)
      .find((i) => i.path === "/shared-drives");
    expect(shared?.alsoActiveOn).toEqual(["/shares"]);
  });

  // The flag is on in production for every platform, but Rust turns capture
  // on for macOS only: a caller that does not say capture is available here
  // must not get the entry.
  it("hides the Captures entry unless the caller says capture is available", () => {
    const labels = filterNavSections(navSections, { shareEnabled: true }).flatMap((s) =>
      s.items.map((i) => i.label),
    );
    expect(SCREEN_CAPTURE_ENABLED).toBe(true);
    expect(labels).not.toContain("Captures");
  });

  // Pins the WIRING (not today's flag values, which are release decisions):
  // the real nav data must derive Referrals visibility from the build-time
  // flag, so flipping it in featureFlags.ts is guaranteed to reach the
  // sidebar.
  it("wires Referrals visibility to the feature flag", () => {
    const out = filterNavSections(navSections, { shareEnabled: true });
    const labels = out.flatMap((s) => s.items.map((i) => i.label));
    expect(labels.includes("Referrals")).toBe(REFERRALS_FEATURE_ENABLED);
  });

  // The Wallet page was removed from the desktop app; neither it nor its
  // Settings section may come back without a deliberate decision.
  it("offers no Wallet entry in the sidebar or Settings", () => {
    const every = filterNavSections(navSections, {
      shareEnabled: true,
      chatEnabled: true,
      referralsEnabled: true,
      captureEnabled: true,
      sharedDrivesEnabled: true,
      trashEnabled: true,
    }).flatMap((s) => s.items.map((i) => `${i.label} ${i.path}`));
    expect(every.some((row) => /wallet/i.test(row))).toBe(false);
    expect(settingsNavItems.map((i) => i.section)).not.toContain("wallets");
  });

  // "Confidential Computing" is gone from the product vocabulary. Its group
  // held one child, Virtual Machines, which is gated off anyway — and a
  // group whose only child is gated is exactly what collapsed into a
  // top-level link to a 404. Neither name may come back to the sidebar
  // without a deliberate decision, so both are pinned absent.
  it("offers no Confidential Computing or Virtual Machines entry", () => {
    const out = filterNavSections(navSections, { shareEnabled: true });
    const every = out.flatMap((s) =>
      s.items.flatMap((i) => [i.label, ...(i.subMenuItems ?? []).map((x) => x.label)]),
    );
    expect(every).not.toContain("Confidential Computing");
    expect(every).not.toContain("Virtual Machines");

    const paths = out.flatMap((s) =>
      s.items.flatMap((i) => [i.path, ...(i.subMenuItems ?? []).map((x) => x.path)]),
    );
    expect(paths.filter((p) => p === "/vm")).toHaveLength(0);
  });

  // The sidebar's layout, as the desktop design draws it: Essentials, Files,
  // Account, Support, then the apps beside Drive. Documentation is in the
  // account menu, not here.
  it("runs essentials, files, account, support, apps, with the design's names", () => {
    const out = filterNavSections(navSections, {
      shareEnabled: true,
      chatEnabled: true,
      referralsEnabled: true,
      captureEnabled: true,
      sharedDrivesEnabled: true,
    });
    expect(out.map((s) => [s.label ?? `(${s.key})`, ...s.items.map((i) => i.label)])).toEqual([
      ["ESSENTIALS", "Overview", "My Drive"],
      ["FILES", "Shared", "Starred", "Captures"],
      ["ACCOUNT", "Storage & Plan", "Referrals"],
      ["SUPPORT", "Help", "Settings"],
      ["APPS", "Chat"],
    ]);
  });

  // One entry for plans and billing, named as in the design, opening its
  // own page under this sidebar, which holds the plan catalogue, the
  // subscription and the credits. "Billing" and "Subscription Plans" were
  // once two entries for that one subject; neither may come back beside it.
  it("opens the Plans & Billing page from Storage & Plan, first in Account", () => {
    const account = filterNavSections(navSections, { shareEnabled: true }).find(
      (s) => s.key === "account",
    );
    expect(account?.items[0]).toMatchObject({ label: "Storage & Plan", path: BILLING_ROUTE });
    expect(account?.items[0].path).toBe("/billing");
    const labels = filterNavSections(navSections, { shareEnabled: true })
      .flatMap((s) => s.items.map((i) => i.label));
    expect(labels).not.toContain("Billing");
    expect(labels).not.toContain("Subscription Plans");
  });

  // Offered once: Plans & Billing in the main sidebar, so not in Settings.
  it("takes Billing out of the settings nav", () => {
    expect(settingsNavItems.map((i) => i.section)).not.toContain("billing");
    expect(settingsNavItems.map((i) => i.label)).not.toContain("Billing");
  });

  // One plain list, still ordered by topic: this computer's files, how the
  // app tells and looks, keys and access, then the app itself.
  it("orders the settings nav by topic, as one list", () => {
    expect(settingsNavItems.map((i) => i.label)).toEqual([
      "Sync & Storage",
      "Screenshots & Recording",
      "Notifications",
      "Appearance",
      "Devices",
      "Security",
      "API Token",
      "Updates",
      "VPN Settings",
      "Customize RPC",
    ]);
  });

  // What is signed in to the account sits with keys and access, just above
  // Security, and opens the Devices section.
  it("puts Devices right before Security", () => {
    const labels = settingsNavItems.map((i) => i.label);
    expect(labels.indexOf("Devices")).toBe(labels.indexOf("Security") - 1);
    expect(settingsNavItems.find((i) => i.label === "Devices")?.section).toBe("devices");
  });

  // Every capture setting has its own tab, right after Sync & Storage,
  // where they used to sit at the bottom.
  it("puts Screenshots & Recording right after Sync & Storage", () => {
    const labels = settingsNavItems.map((i) => i.label);
    expect(labels.indexOf("Screenshots & Recording")).toBe(labels.indexOf("Sync & Storage") + 1);
    expect(settingsNavItems.find((i) => i.label === "Screenshots & Recording")?.section).toBe("capture");
  });
});
