import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import React from "react";

import DrivePlanCard, { type DrivePlanAction } from "../DrivePlanCard";
import { planFeatures, sharedDrivePerk } from "../planFeatures";
import type { DrivePlan } from "@/lib/types/drive-plans";

const plan = (over: Partial<DrivePlan> = {}): DrivePlan =>
  ({
    code: "duo",
    name: "Plus",
    storage_bytes: 2 * 1024 ** 4,
    price_credits_monthly: 7,
    price_credits_annual: 7,
    is_free: false,
    ...over,
  }) as DrivePlan;

const FREE = plan({ code: "free", name: "Free Drive Plan", is_free: true, price_credits_monthly: 0, storage_bytes: 10 * 1024 ** 3 });
const STARTER = plan({ code: "solo", name: "Starter", storage_bytes: 1024 ** 4, price_credits_monthly: 4 });
const PLANS = [FREE, STARTER, plan()];

const renderCard = (p: DrivePlan, action: DrivePlanAction = "subscribe", extra: Partial<React.ComponentProps<typeof DrivePlanCard>> = {}) =>
  render(
    <DrivePlanCard plan={p} plans={PLANS} action={action} isCurrent={false} isBusy={false} onAction={vi.fn()} {...extra} />,
  );

describe("a plan card, as Drive web draws it", () => {
  it("states the price once, in dollars a month, and the storage", () => {
    renderCard(plan());
    expect(screen.getByText("$7")).toBeTruthy();
    expect(screen.getByText("/ month")).toBeTruthy();
    expect(screen.getByText("2 TB Storage")).toBeTruthy();
    expect(screen.queryByText(/credits/i)).toBeNull();
  });

  it("names the free plan without the words the page already says", () => {
    renderCard(FREE, "none", { isCurrent: true });
    expect(screen.getByText("Free")).toBeTruthy();
    expect(screen.getByText("$0")).toBeTruthy();
    expect(screen.queryByText("Free Drive Plan")).toBeNull();
  });

  it("lists the plan below as a label and only what this plan adds", () => {
    renderCard(plan({ included_people: 3 }));
    expect(screen.getByText("Everything in Starter, plus:")).toBeTruthy();
    expect(screen.getByText("Shared drives for up to 3 people")).toBeTruthy();
    expect(screen.getByText("Invite people and set roles")).toBeTruthy();
    expect(screen.queryByText("Link insights and comments")).toBeNull();
  });

  it("says Choose on every plan the account can move to", () => {
    for (const action of ["subscribe", "upgrade", "downgrade"] as const) {
      const onAction = vi.fn();
      const { unmount } = renderCard(STARTER, action, { onAction });
      fireEvent.click(screen.getByRole("button", { name: "Choose" }));
      expect(onAction).toHaveBeenCalledTimes(1);
      unmount();
    }
  });

  it("marks Plus as Popular, but not when it is the plan held", () => {
    renderCard(plan());
    expect(screen.getByText("Popular")).toBeTruthy();
  });

  it("does not mark the other plans", () => {
    renderCard(STARTER);
    expect(screen.queryByText("Popular")).toBeNull();
  });
});

describe("the plan held", () => {
  it("says Current plan, inert, with its options beside the name", () => {
    const onAction = vi.fn();
    renderCard(STARTER, "cancel", { isCurrent: true, onAction });
    const button = screen.getByRole("button", { name: "Current plan" });
    expect(button).toBeDisabled();
    fireEvent.click(button);
    expect(onAction).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Starter plan options" })).toBeTruthy();
  });

  it("offers Resume while it is set to end, and says when it ends", () => {
    const onAction = vi.fn();
    renderCard(STARTER, "resume", { isCurrent: true, badge: "Ends Dec 16", onAction });
    expect(screen.getByText("Ends Dec 16")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Resume Starter" }));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("shows the booked plan as Scheduled, not as something to buy", () => {
    renderCard(STARTER, "scheduled", { badge: "From Dec 16", badgeTone: "accent" });
    expect(screen.getByRole("button", { name: "Scheduled" })).toBeDisabled();
  });

  it("draws no button on Free beside a plan already ending", () => {
    renderCard(FREE, "none");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says why a plan cannot be taken right now", () => {
    renderCard(STARTER, "upgrade", { disabledReason: "Managed in the App Store" });
    const button = screen.getByRole("button", { name: "Choose" });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "Managed in the App Store");
  });
});

describe("what a plan includes", () => {
  it("never promises sharing on a plan without it, whatever number arrives", () => {
    expect(sharedDrivePerk(plan({ code: "solo", included_people: 3 }))).toBeNull();
    expect(sharedDrivePerk(plan({ code: "max", included_people: 8 }))).toBe("Shared drives for up to 8 people");
    expect(sharedDrivePerk(plan({ code: "duo", included_people: 1 }))).toBe("Shared drives for up to 1 person");
    expect(sharedDrivePerk(plan({ code: "duo" }))).toBe("Shared drives");
  });

  it("gives Starter what every paid plan has, and a code it does not know nothing", () => {
    expect(planFeatures(STARTER, PLANS)).toEqual({
      base: "Everything in Free, plus:",
      items: ["Link insights and comments", "NDA, email check and watermarks", "Recordings with no time limit"],
    });
    expect(planFeatures(plan({ code: "mega" as DrivePlan["code"] }))).toEqual({ base: null, items: [] });
  });
});
