// One way in at a time: the sidebar's gift card while the sidebar is open,
// else the banner at the top of the page.
import { describe, expect, it } from "vitest";

import { sidebarShowsGiftCard } from "../giftPlacement";

describe("sidebarShowsGiftCard", () => {
  it("is the sidebar card while the sidebar is open", () => {
    expect(sidebarShowsGiftCard(false, "/")).toBe(true);
    expect(sidebarShowsGiftCard(false, "/files")).toBe(true);
  });

  it("is the banner while the sidebar is collapsed to its rail", () => {
    expect(sidebarShowsGiftCard(true, "/")).toBe(false);
  });

  it("is the banner on Settings, which has no main sidebar", () => {
    expect(sidebarShowsGiftCard(false, "/settings")).toBe(false);
    expect(sidebarShowsGiftCard(false, null)).toBe(true);
  });
});
