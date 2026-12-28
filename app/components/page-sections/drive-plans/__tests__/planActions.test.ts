import { describe, expect, it } from "vitest";

import type { DrivePlan, DriveSubscription } from "@/lib/types/drive-plans";

import {
  drivePlanAction,
  drivePlanWriteIsSubscribe,
  drivePlanWriteOutcome,
  planBadge,
} from "../planActions";

const GB = 1024 ** 3;
const plan = (code: DrivePlan["code"], name: string, gb: number, price: number): DrivePlan => ({
  code,
  name,
  storage_bytes: gb * GB,
  price_credits_monthly: price,
  price_credits_annual: price,
  is_free: price === 0,
});
const FREE = plan("free", "Free", 10, 0);
const STARTER = plan("solo", "Starter", 1024, 4);
const PLUS = plan("duo", "Plus", 2048, 10);
const PLANS = [FREE, STARTER, PLUS];
const backend = (extra: Partial<DriveSubscription> = {}): DriveSubscription => ({
  active: true,
  plan: "solo",
  billed_by: "backend",
  period_end: "2027-01-16T12:00:00Z",
  ...extra,
});

describe("what each card offers", () => {
  it("offers every paid plan as a first plan to an account without one", () => {
    for (const sub of [{ active: false }, backend({ plan: "free" }), backend({ plan: "free", entitlement_state: "no_free_tier" })]) {
      expect(drivePlanAction(sub, PLANS, STARTER)).toBe("subscribe");
      expect(drivePlanAction(sub, PLANS, PLUS)).toBe("subscribe");
    }
  });

  it("moves between paid plans up and down, with the held plan cancellable", () => {
    const sub = { active: true, plan: "solo" };
    expect(drivePlanAction(sub, PLANS, PLUS)).toBe("upgrade");
    expect(drivePlanAction(sub, PLANS, STARTER)).toBe("cancel");
    expect(drivePlanAction({ active: true, plan: "duo" }, PLANS, STARTER)).toBe("downgrade");
    expect(drivePlanAction(sub, PLANS, FREE)).toBe("none");
  });

  it("resumes a backend plan set to end, keeps one with a move down booked, and shows the booked plan", () => {
    expect(drivePlanAction(backend({ cancel_at_period_end: true }), PLANS, STARTER)).toBe("resume");
    const booked = backend({ plan: "duo", pending_plan: "solo" });
    expect(drivePlanAction(booked, PLANS, PLUS)).toBe("keep");
    expect(drivePlanAction(booked, PLANS, STARTER)).toBe("scheduled");
  });

  it("reads a chain subscription as before, whatever its dates say", () => {
    const chain = { active: true, plan: "solo", cancel_at_period_end: true, pending_plan: "free" };
    expect(drivePlanAction(chain, PLANS, STARTER)).toBe("cancel");
  });
});

describe("which write buys a plan from the balance", () => {
  it("is a new subscription only without an active row that grants something", () => {
    expect(drivePlanWriteIsSubscribe({ active: false }, "subscribe")).toBe(true);
    expect(drivePlanWriteIsSubscribe(backend({ plan: "free" }), "subscribe")).toBe(false);
    expect(drivePlanWriteIsSubscribe(backend({ plan: "free", entitlement_state: "no_free_tier" }), "subscribe")).toBe(true);
    expect(drivePlanWriteIsSubscribe({ active: true, plan: "solo" }, "upgrade")).toBe(false);
  });
});

describe("what a write's answer means", () => {
  it("waits for a chain write, or an answer that is not a subscription", () => {
    expect(drivePlanWriteOutcome({ active: true, plan: "solo" }, STARTER).kind).toBe("awaiting-chain");
    expect(drivePlanWriteOutcome(null, STARTER).kind).toBe("awaiting-chain");
    expect(drivePlanWriteOutcome({} as DriveSubscription, STARTER).kind).toBe("awaiting-chain");
  });

  it("reads a backend answer as final", () => {
    expect(drivePlanWriteOutcome(backend(), STARTER).kind).toBe("granted");
    expect(drivePlanWriteOutcome(backend({ plan: "duo", pending_plan: "solo" }), STARTER)).toEqual({
      kind: "scheduled",
      message: "Your plan changes to Starter on Jan 16, 2027.",
    });
    expect(drivePlanWriteOutcome(backend({ plan: "free", pending_purchase: { plan: "solo", kind: "purchase" } }), STARTER).kind).toBe(
      "payment-pending",
    );
    expect(drivePlanWriteOutcome(backend({ plan: "free" }), STARTER).kind).toBe("unchanged");
  });
});

describe("the pills on the cards", () => {
  it("says when a plan ends and when the next one starts", () => {
    const ending = backend({ cancel_at_period_end: true });
    expect(planBadge(ending, STARTER, "resume", "resume")).toEqual({ text: "Ends Jan 16", tone: "warning" });
    expect(planBadge(ending, FREE, "none", "resume")).toEqual({ text: "From Jan 16", tone: "neutral" });
    expect(planBadge(backend({ plan: "duo", pending_plan: "solo" }), STARTER, "scheduled", "keep")).toEqual({
      text: "From Jan 16",
      tone: "accent",
    });
  });

  it("draws none on a chain plan or with nothing booked", () => {
    expect(planBadge({ active: true, plan: "solo", period_end: "2027-01-16T12:00:00Z" }, STARTER, "cancel", "cancel")).toBeNull();
    expect(planBadge(backend(), STARTER, "cancel", "cancel")).toBeNull();
  });
});
