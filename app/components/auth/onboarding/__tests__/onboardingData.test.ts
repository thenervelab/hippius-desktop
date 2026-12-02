import { existsSync } from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";

import {
  ONBOARDING_SCREENS,
  pillSlots,
  visibleScreens,
  type OnboardingScreen,
} from "../onboardingData";

/** Every string a reader sees on a screen, in one place. */
function screenText(s: OnboardingScreen): string {
  return [
    ...s.badges.map((b) => b.text),
    s.heading,
    s.subtitle,
    s.featureLink,
    ...s.pills.map((p) => p.text),
    s.nextLabel,
  ].join(" ");
}

const byBadge = (text: string) =>
  ONBOARDING_SCREENS.find((s) => s.badges.some((b) => b.text === text));

describe("ONBOARDING_SCREENS copy rules", () => {
  // The balance is the "account balance", in dollars, everywhere else in the
  // app: a first-run screen quoting credits teaches a unit nothing later uses.
  it("never talks about credits", () => {
    for (const s of ONBOARDING_SCREENS) {
      expect(screenText(s)).not.toMatch(/credit/i);
    }
  });

  // Product wording: Hippius copy says "distributed", never "decentralized".
  it("says distributed, never decentralized", () => {
    for (const s of ONBOARDING_SCREENS) {
      expect(screenText(s)).not.toMatch(/decentrali[sz]/i);
    }
    expect(screenText(ONBOARDING_SCREENS[0])).toMatch(/distributed/);
  });

  // Drive plans are billed monthly only, so the tour never names another term.
  it("never names a yearly term", () => {
    for (const s of ONBOARDING_SCREENS) {
      expect(screenText(s)).not.toMatch(/year|annual/i);
    }
  });

  // House style: no dashes as punctuation or connectors in user copy.
  it("uses no dashes", () => {
    for (const s of ONBOARDING_SCREENS) {
      expect(screenText(s), `screen ${s.id}`).not.toMatch(/[-–—]/);
    }
  });
});

describe("ONBOARDING_SCREENS order", () => {
  it("tours privacy, sync, capture, sharing, then security", () => {
    expect(ONBOARDING_SCREENS.map((s) => s.badges[0].text)).toEqual([
      "Get started",
      "Sync",
      "Capture",
      "Sharing",
      "Security",
    ]);
  });

  // The last button says what happens next, and the security screen is last
  // whichever screens this computer shows.
  it("ends on security with Start using Hippius", () => {
    const last = ONBOARDING_SCREENS[ONBOARDING_SCREENS.length - 1];
    expect(last.badges[0].text).toBe("Security");
    expect(last.nextLabel).toBe("Start using Hippius");
    expect(last.needsCapture).toBeFalsy();
  });

  // The row is one line of equal cells (grid-cols-N); a fifth cell would
  // squeeze words into slivers in the 42% column.
  it("keeps every pill row to at most four cells", () => {
    for (const s of ONBOARDING_SCREENS) {
      expect(s.pills.length, `screen ${s.id}`).toBeLessThanOrEqual(4);
    }
  });
});

describe("ONBOARDING_SCREENS security screen", () => {
  const security = byBadge("Security")!;

  // The mobile app opens the same server-sealed seed with this password, so
  // a screen listing where it works and leaving the phone out undersells it.
  it("says the password works in the mobile app", () => {
    expect(security.subtitle.toLowerCase()).toContain("mobile app");
    expect(security.pills.map((p) => p.text)).toEqual(["Desktop", "Web", "Mobile"]);
  });

  // Files are keyed from the recovery seed; the password only wraps it.
  it("never claims the password encrypts files", () => {
    expect(screenText(security).toLowerCase()).not.toMatch(/encrypt/);
  });

  it("carries the recovery seed note for access-key accounts", () => {
    expect(security.extra).toBe("accessKeySeedNote");
  });
});

describe("ONBOARDING_SCREENS capture screen", () => {
  const capture = byBadge("Capture")!;

  // Keys come from the saved shortcut, which the user can change.
  it("draws the saved shortcut instead of naming keys", () => {
    expect(capture.extra).toBe("captureShortcut");
    expect(screenText(capture)).not.toMatch(/[⌘⇧⌥⌃]|ctrl|cmd/i);
  });

  it("is the only screen that needs capture", () => {
    expect(ONBOARDING_SCREENS.filter((s) => s.needsCapture)).toEqual([capture]);
  });
});

describe("visibleScreens", () => {
  it("keeps the capture screen while Rust has not answered", () => {
    expect(visibleScreens(ONBOARDING_SCREENS, { captureSupported: null })).toHaveLength(5);
  });

  it("keeps it where this computer captures", () => {
    expect(visibleScreens(ONBOARDING_SCREENS, { captureSupported: true })).toHaveLength(5);
  });

  it("drops it only on Rust's definite no", () => {
    const shown = visibleScreens(ONBOARDING_SCREENS, { captureSupported: false });
    expect(shown.map((s) => s.badges[0].text)).toEqual([
      "Get started",
      "Sync",
      "Sharing",
      "Security",
    ]);
  });
});

describe("pillSlots: the free tier pill", () => {
  const welcome = ONBOARDING_SCREENS[0];
  const texts = (slots: ReturnType<typeof pillSlots>) =>
    slots.map((s) => (s.kind === "pill" ? s.pill.text : `pending:${s.key}`));

  it("promises free storage only to an account on the free tier", () => {
    expect(texts(pillSlots(welcome, { storageSource: "free" }))).toEqual([
      "Encrypted end to end",
      "Desktop, web and mobile",
      "Free 10 GB to start",
    ]);
  });

  // `none` is an access-key account with no plan: it has no free tier.
  it("leaves it out for an access-key account, a paid plan and a failed read", () => {
    for (const storageSource of ["none", "subscription", null] as const) {
      expect(texts(pillSlots(welcome, { storageSource })), String(storageSource)).toEqual([
        "Encrypted end to end",
        "Desktop, web and mobile",
      ]);
    }
  });

  // A placeholder holds the cell so the row does not grow a column later.
  it("holds its cell while the overview loads", () => {
    expect(texts(pillSlots(welcome, { storageSource: undefined }))).toEqual([
      "Encrypted end to end",
      "Desktop, web and mobile",
      "pending:Free 10 GB to start",
    ]);
  });

  it("leaves every other screen's pills alone", () => {
    for (const s of ONBOARDING_SCREENS.slice(1)) {
      expect(pillSlots(s, { storageSource: "none" })).toHaveLength(s.pills.length);
    }
  });
});

describe("ONBOARDING_SCREENS preview images", () => {
  // next/image with `unoptimized` serves the file as-is, so a path with no
  // file behind it renders an empty panel and nothing fails at build time.
  it("point at files that ship in public/", () => {
    const publicDir = path.resolve(__dirname, "../../../../../public");
    for (const s of ONBOARDING_SCREENS) {
      for (const src of [s.previewImage, s.previewImageDark]) {
        expect(src, `screen ${s.id}`).toBeDefined();
        expect(existsSync(path.join(publicDir, src!)), src).toBe(true);
      }
    }
  });
});
