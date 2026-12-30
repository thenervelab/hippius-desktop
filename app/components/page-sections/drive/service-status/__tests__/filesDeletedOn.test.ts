import { describe, expect, it } from "vitest";

import type { DriveSubscription } from "@/app/lib/types/drive-plans";
import { formatBillingDate } from "@/app/components/page-sections/billing/storagePlan";

import { filesDeletedOn } from "../filesDeletedOn";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const day = (iso: string) => formatBillingDate(iso);

describe("filesDeletedOn", () => {
  it("has no deadline without a subscription read, or while a plan runs", () => {
    expect(filesDeletedOn(undefined, NOW)).toBeNull();
    expect(filesDeletedOn({ active: false }, NOW)).toBeNull();
    expect(
      filesDeletedOn({ active: true, period_end: "2027-01-01T00:00:00Z", cancel_at_period_end: true }, NOW),
    ).toBeNull();
    // Cancelled but not ended yet: nothing is on the clock.
    expect(filesDeletedOn({ active: false, period_end: "2027-02-01T00:00:00Z" }, NOW)).toBeNull();
  });

  it("counts 30 days from the end of a plan that has ended", () => {
    expect(filesDeletedOn({ active: false, period_end: "2027-01-01T00:00:00Z" }, NOW)).toBe(
      day("2027-01-31T00:00:00Z"),
    );
    expect(filesDeletedOn({ active: false, period_end: "not a date" }, NOW)).toBeNull();
  });

  // The server's own day wins over the count.
  it("uses the server's purge day when it sets one", () => {
    const autoUpgrade = {
      active: false,
      period_end: "2027-01-01T00:00:00Z",
      auto_upgrade: { state: "suspended", purge_after: "2027-01-20T00:00:00Z" },
    } as unknown as DriveSubscription;
    expect(filesDeletedOn(autoUpgrade, NOW)).toBe(day("2027-01-20T00:00:00Z"));

    const suspended = {
      active: false,
      suspension: { reason: "wallet_only_no_plan", state: "suspended", purge_after: "2027-01-25T00:00:00Z" },
    } as unknown as DriveSubscription;
    expect(filesDeletedOn(suspended, NOW)).toBe(day("2027-01-25T00:00:00Z"));
  });
});
