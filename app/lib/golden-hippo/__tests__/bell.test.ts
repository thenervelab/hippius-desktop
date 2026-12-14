// The bell's "This week's gift is ready": present while the round's gift
// waits for this account, unread per round until it is clicked or the gift
// is opened.
import { beforeEach, describe, expect, it } from "vitest";

import { GIFT_BELL_COPY, giftBellItem, isBellItemRead, markBellItemRead } from "../bell";
import { mockState } from "../mock";

beforeEach(() => window.localStorage.clear());

describe("giftBellItem", () => {
  it("says the gift is ready, unread, for a gift to unwrap", () => {
    expect(giftBellItem(mockState("ready"))).toEqual({
      round: 1,
      title: GIFT_BELL_COPY.title,
      line: "Open it to see which hippo is inside.",
      kind: "ready",
      unread: true,
    });
    expect(GIFT_BELL_COPY.title).toBe("This week's gift is ready");
  });

  it("says what a locked gift waits for", () => {
    expect(giftBellItem(mockState("needs-email"))?.line).toBe("Add an email to your account to play.");
    expect(giftBellItem(mockState("needs-upload"))?.line).toBe("Upload a file to unlock your gift");
    expect(giftBellItem(mockState("needs-upload"), { counting: true })?.kind).toBe("unlocking");
  });

  it("is read once clicked", () => {
    expect(giftBellItem(mockState("ready"), { read: true })?.unread).toBe(false);
  });

  it.each(["standard", "pending", "between-rounds", "between-rounds-missed", "ended", "off"] as const)(
    "is gone for %s",
    (preset) => {
      expect(giftBellItem(mockState(preset))).toBeNull();
    },
  );

  it("is gone for an excluded account and without a state", () => {
    expect(giftBellItem({ ...mockState("ready"), eligible: false, ineligible_reason: "excluded" })).toBeNull();
    expect(giftBellItem(null)).toBeNull();
  });
});

describe("the read mark", () => {
  it("is kept per account and round, so a new round is unread again", () => {
    expect(isBellItemRead("7", 1)).toBe(false);
    markBellItemRead("7", 1);
    expect(isBellItemRead("7", 1)).toBe(true);
    expect(isBellItemRead("7", 2)).toBe(false);
    expect(isBellItemRead("8", 1)).toBe(false);
  });
});
