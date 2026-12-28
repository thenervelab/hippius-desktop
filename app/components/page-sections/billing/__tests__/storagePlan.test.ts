import { describe, expect, it } from "vitest";

import type { DrivePlan, DriveSubscription } from "@/lib/types/drive-plans";
import { currentPlanCode, hasPaidPlan } from "@/lib/types/drive-plans";

import {
  balanceCoverLine,
  paidWithText,
  renewalShortfall,
  usageOffer,
} from "../storagePlan";

const GB = 1024 ** 3;
const plan = (code: DrivePlan["code"], name: string, gb: number, price: number): DrivePlan => ({
  code,
  name,
  storage_bytes: gb * GB,
  price_credits_monthly: price,
  price_credits_annual: price,
  is_free: price === 0,
});
const PLANS = [
  plan("free", "Free Drive Plan", 10, 0),
  plan("solo", "Starter", 1024, 4),
  plan("duo", "Plus", 2048, 10),
];
const onStarter = (extra: Partial<DriveSubscription> = {}): DriveSubscription => ({
  active: true,
  plan: "solo",
  ...extra,
});

describe("the balance card's line, as on Drive web", () => {
  it("says how many months the balance keeps a balance-paid plan going", () => {
    expect(balanceCoverLine(25, onStarter(), PLANS)).toBe("Covers about 6 months of Starter.");
    expect(balanceCoverLine(4, onStarter(), PLANS)).toBe("Covers about 1 month of Starter.");
  });

  it("says nothing for a card plan, no plan, an unread balance or under a month", () => {
    expect(balanceCoverLine(25, onStarter({ funding: "card" }), PLANS)).toBeNull();
    expect(balanceCoverLine(25, { active: false }, PLANS)).toBeNull();
    expect(balanceCoverLine(null, onStarter(), PLANS)).toBeNull();
    expect(balanceCoverLine(3, onStarter(), PLANS)).toBeNull();
  });

  it("finds a renewal the balance will not cover, to the cent", () => {
    const short = renewalShortfall({ subscription: onStarter(), current: PLANS[1], credits: 3.2 });
    expect(short).toEqual({ price: 4, on: null, shortBy: 0.8 });
  });

  it("finds no shortfall where nothing renews from the balance", () => {
    for (const subscription of [
      onStarter({ funding: "card" }),
      onStarter({ cancel_at_period_end: true }),
      onStarter({ status: "past_due" }),
    ]) {
      expect(renewalShortfall({ subscription, current: PLANS[1], credits: 1 })).toBeNull();
    }
    expect(renewalShortfall({ subscription: onStarter(), current: PLANS[1], credits: null })).toBeNull();
  });
});

describe("how the plan is paid, on the payments card", () => {
  it("names the card and when it renews", () => {
    const sub = onStarter({
      funding: "card",
      period_end: "2027-01-16T12:00:00Z",
      card: {
        saved: { id: "c", brand: "visa", last4: "4242", exp: "01/30" },
        next_charge: { date: null, credits: "4", covered_by_balance: false, topup_planned: true },
      },
    });
    expect(paidWithText(sub)).toBe("Paid with card ·· 4242 · Renews Jan 16");
  });

  it("says when a plan set to end ends, and from the balance", () => {
    expect(paidWithText(onStarter({ cancel_at_period_end: true, period_end: "2026-12-16T12:00:00Z" }))).toBe(
      "Account Balance · Ends Dec 16",
    );
  });

  it("reads the chain's renewal day in UTC", () => {
    // 20469 days after the epoch is Jan 16, 2026 in UTC, whatever the zone.
    expect(paidWithText(onStarter({ next_charge_unix_day: 20469 }))).toBe(
      "Paid from Account Balance · Renews Jan 16",
    );
  });

  it("invents no date it was not given", () => {
    expect(paidWithText(onStarter())).toBe("Paid from Account Balance");
  });

  it("has no payment method without a paid plan", () => {
    expect(paidWithText({ active: false })).toBe("No payment method yet");
    expect(paidWithText({ active: true, plan: "free" })).toBe("No payment method yet");
  });
});

describe("the usage card's button", () => {
  it("offers Subscribe without a paid plan and Upgrade while a bigger one exists", () => {
    expect(usageOffer({ active: false }, PLANS)).toBe("Subscribe");
    expect(usageOffer(onStarter(), PLANS)).toBe("Upgrade");
    expect(usageOffer({ active: true, plan: "duo" }, PLANS)).toBeNull();
  });

  it("offers nothing before both reads have landed", () => {
    expect(usageOffer(undefined, PLANS)).toBeNull();
    expect(usageOffer(onStarter(), undefined)).toBeNull();
  });
});

describe("the plan code", () => {
  // `"toString" in PLAN_RANK` is true; such a code must not read as a plan.
  it("reads a code inherited from Object as Free", () => {
    expect(currentPlanCode({ active: true, plan: "toString" })).toBe("free");
    expect(hasPaidPlan({ active: true, plan: "constructor" })).toBe(false);
  });
});
