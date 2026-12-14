// Ported from the Hippius Drive web app's tests for the same logic.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  autoOpenPlan,
  autoOpenRound,
  markAutoOpened,
  shownInEarlierSignIn,
  signInStamp,
  wasAutoOpened,
} from "../auto-open";
import { mockState } from "../mock";

describe("autoOpenRound", () => {
  it("names the round of a gift ready to unwrap", () => {
    expect(autoOpenRound(mockState("ready"))).toBe(1);
    expect(autoOpenRound(mockState("last-round"))).toBe(2);
  });

  it.each([
    "needs-email",
    "needs-upload",
    "standard",
    "pending",
    "between-rounds",
    "between-rounds-missed",
    "ended",
    "off",
  ] as const)("is null for %s", (preset) => {
    expect(autoOpenRound(mockState(preset))).toBeNull();
  });

  it("is null for an excluded account, or no state", () => {
    expect(autoOpenRound({ ...mockState("ready"), eligible: false, ineligible_reason: "excluded" })).toBeNull();
    expect(autoOpenRound(null)).toBeNull();
  });
});

describe("autoOpenPlan", () => {
  it("opens a gift ready to unwrap, and the locked present of an account that needs an email", () => {
    expect(autoOpenPlan(mockState("ready"))).toEqual({ round: 1, kind: "ready" });
    expect(autoOpenPlan(mockState("needs-email"))).toEqual({ round: 1, kind: "needs-email" });
  });

  it.each(["needs-upload", "standard", "pending", "between-rounds", "ended", "off"] as const)(
    "has nothing to open for %s",
    (preset) => {
      expect(autoOpenPlan(mockState(preset))).toBeNull();
    },
  );

  it("has nothing to open for an excluded account", () => {
    expect(autoOpenPlan({ ...mockState("ready"), eligible: false, ineligible_reason: "excluded" })).toBeNull();
  });
});

describe("once per sign-in", () => {
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("names a sign-in by its session expiry, else by a digest of the token, never the token", () => {
    expect(signInStamp({ expiresAt: "2027-01-03T10:00:00.000Z", token: "secret" })).toBe("e2027-01-03T10:00:00.000Z");
    const digest = signInStamp({ token: "secret-token-value" });
    expect(digest).toMatch(/^t[0-9a-z]+$/);
    expect(digest).not.toContain("secret");
    expect(signInStamp({ token: "another-token" })).not.toBe(digest);
  });

  it("remembers the dialog for this sign-in only", () => {
    expect(wasAutoOpened("7", 1, "eA")).toBe(false);
    markAutoOpened("7", 1, "eA");
    expect(wasAutoOpened("7", 1, "eA")).toBe(true);
    expect(shownInEarlierSignIn("7", 1, "eA")).toBe(false);
    // Signed out and in again.
    expect(wasAutoOpened("7", 1, "eB")).toBe(false);
    expect(shownInEarlierSignIn("7", 1, "eB")).toBe(true);
    // Another round starts fresh.
    expect(wasAutoOpened("7", 2, "eA")).toBe(false);
  });

  it("treats what an older build kept as an earlier sign-in", () => {
    store.set("golden-hippo:auto-opened:7:1", "1");
    expect(wasAutoOpened("7", 1, "eA")).toBe(false);
    expect(shownInEarlierSignIn("7", 1, "eA")).toBe(true);
  });
});
