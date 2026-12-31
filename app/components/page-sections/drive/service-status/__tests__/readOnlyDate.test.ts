import { describe, expect, it } from "vitest";

import type { DriveSubscription } from "@/app/lib/types/drive-plans";
import { formatBillingDate } from "@/app/components/page-sections/billing/storagePlan";

import { readOnlyDate, readOnlyDayAfter, readOnlyDays } from "../readOnlyDate";

const NOW = Date.parse("2027-01-10T12:00:00Z");
const day = (iso: string) => formatBillingDate(iso);

describe("readOnlyDate", () => {
  it("has no day without a subscription read, or while a plan runs", () => {
    expect(readOnlyDate(undefined, "free", NOW)).toBeNull();
    expect(readOnlyDate({ active: false }, "free", NOW)).toBeNull();
    expect(
      readOnlyDate({ active: true, period_end: "2027-01-01T00:00:00Z", cancel_at_period_end: true }, "free", NOW),
    ).toBeNull();
    // Cancelled but not ended yet: nothing has started.
    expect(readOnlyDate({ active: false, period_end: "2027-02-01T00:00:00Z" }, "free", NOW)).toBeNull();
    expect(readOnlyDate({ active: false, period_end: "not a date" }, "free", NOW)).toBeNull();
  });

  it("counts 14 days from the end of a plan that has ended", () => {
    expect(readOnlyDate({ active: false, period_end: "2027-01-01T00:00:00Z" }, "free", NOW)).toEqual({
      on: day("2027-01-15T00:00:00Z"),
      started: false,
    });
  });

  it("says when the day has come", () => {
    expect(readOnlyDate({ active: false, period_end: "2026-12-20T00:00:00Z" }, "free", NOW)).toEqual({
      on: day("2027-01-03T00:00:00Z"),
      started: true,
    });
  });

  // An access key has no free storage to fall back to, and a longer window.
  it("counts 90 days for an account with no free storage", () => {
    expect(readOnlyDays("none")).toBe(90);
    expect(readOnlyDate({ active: false, period_end: "2027-01-01T00:00:00Z" }, "none", NOW)).toEqual({
      on: day("2027-04-01T00:00:00Z"),
      started: false,
    });
  });

  // A server purge date is not the read-only day: nothing is deleted.
  it("ignores a server purge date", () => {
    const sub = {
      active: false,
      period_end: "2027-01-01T00:00:00Z",
      auto_upgrade: { state: "suspended", purge_after: "2027-01-05T00:00:00Z" },
      suspension: { reason: "wallet_only_no_plan", state: "suspended", purge_after: "2027-01-06T00:00:00Z" },
    } as unknown as DriveSubscription;
    expect(readOnlyDate(sub, "free", NOW)?.on).toBe(day("2027-01-15T00:00:00Z"));
  });
});

describe("readOnlyDayAfter", () => {
  it("is the given days after a plan's end", () => {
    expect(readOnlyDayAfter("2027-01-05T00:00:00Z", 14)).toBe(day("2027-01-19T00:00:00Z"));
    expect(readOnlyDayAfter(null, 14)).toBeNull();
    expect(readOnlyDayAfter("not a date", 14)).toBeNull();
  });
});
