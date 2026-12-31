import { describe, it, expect } from "vitest";
import {
  getDriveStatusBanner,
  getNoStoragePlanBanner,
  getOverQuotaBanner,
  NO_PLAN_READ_ONLY_DAYS,
  PLAN_ENDED_READ_ONLY_DAYS,
} from "../driveStatusBannerState";
import { BILLING_ROUTE } from "@/app/lib/routes";

describe("getDriveStatusBanner", () => {
  // An "all good" banner is noise, and it trains people to scroll past
  // the one that matters.
  it("says nothing for a working or absent plan", () => {
    expect(getDriveStatusBanner({ state: "active" })).toBeNull();
    expect(getDriveStatusBanner({ state: "none" })).toBeNull();
    expect(getDriveStatusBanner(undefined)).toBeNull();
    expect(getDriveStatusBanner({})).toBeNull();
  });

  // A state added server-side must not be guessed at: the desktop does not
  // know how severe it is.
  it("says nothing for a state it has not been taught", () => {
    expect(getDriveStatusBanner({ state: "some_future_state" })).toBeNull();
  });

  it("explains a cancelled plan and offers the plans", () => {
    const banner = getDriveStatusBanner({ state: "canceled" });
    expect(banner?.tone).toBe("warning");
    expect(banner?.title).toMatch(/cancelled/i);
    expect(banner?.action?.href).toBe(BILLING_ROUTE);
    // Cancelling is deliberate, so this one can be put away.
    expect(banner?.dismissKey).toBeTruthy();
  });

  // A cancelled plan says what happens to an account over the free storage,
  // with the day when it is known, or where the account stands once it is
  // on Free and within it. Never that files are deleted.
  it("says when the drive becomes read-only for a cancelled plan, or that the account is on Free", () => {
    const known = getDriveStatusBanner({ state: "canceled" }, undefined, null, { on: "Jan 30, 2027", started: false });
    expect(known?.description).toBe(
      "If you're over the free 10 GB, uploads are paused. From Jan 30, 2027 your drive is read-only until you free up space or pick a plan. Your files are not deleted.",
    );
    expect(getDriveStatusBanner({ state: "canceled" })?.description).toBe(
      `If you're over the free 10 GB, uploads are paused. ${PLAN_ENDED_READ_ONLY_DAYS} days after your plan ends, your drive becomes read-only until you free up space or pick a plan. Your files are not deleted.`,
    );
    expect(getDriveStatusBanner({ state: "canceled" }, "free")?.description).toBe(
      "You're on the free 10 GB now. Pick a plan whenever you need more storage.",
    );
    expect(getDriveStatusBanner({ state: "canceled", managedBy: "app_store" }, undefined)?.description).toMatch(
      /until you free up space or subscribe again in the App Store\. Your files are not deleted\./,
    );
    for (const capacity of [undefined, "free"] as const) {
      expect(getDriveStatusBanner({ state: "canceled" }, capacity)?.description).not.toMatch(/still here|grace|are deleted/i);
    }
  });

  // The status keeps saying "canceled" for the old plan after a new one is
  // bought, and while a plan set to end still runs: someone who holds a paid
  // plan must not be told it is cancelled.
  it("says nothing about a cancelled plan while a paid plan holds the storage", () => {
    expect(getDriveStatusBanner({ state: "canceled" }, "subscription")).toBeNull();
    expect(getDriveStatusBanner({ state: "canceled" }, "free")?.title).toMatch(/cancelled/i);
  });

  it("explains a failed renewal and offers to fix the payment, card or balance", () => {
    const banner = getDriveStatusBanner({ state: "past_due" });
    expect(banner?.tone).toBe("warning");
    // A card-paid plan must not be told only to top up its balance.
    expect(banner?.description).toMatch(/Update your card or top up/);
    expect(banner?.action?.label).toBe("Fix payment");
    expect(banner?.action?.href).toBe(BILLING_ROUTE);
    // A failed renewal is not the user's choice, so it cannot be dismissed.
    expect(banner?.dismissKey).toBeUndefined();
  });

  // A plan bought on another rail cannot be fixed from here, so the copy
  // sends the user where it can be rather than to a button that would fail.
  it("names the other rail and offers no button when the plan is managed elsewhere", () => {
    for (const [managedBy, words] of [
      ["stripe", /Stripe billing portal/],
      ["app_store", /App Store/],
      ["play_store", /Google Play/],
    ] as const) {
      const banner = getDriveStatusBanner({ state: "canceled", managedBy });
      expect(banner?.description).toMatch(words);
      expect(banner?.action).toBeUndefined();
    }
  });

  it("keeps the button for a plan the console manages", () => {
    expect(
      getDriveStatusBanner({ state: "canceled", managedBy: "console" })?.action?.href,
    ).toBe(BILLING_ROUTE);
  });

  // Provisioning resolves on its own, so it informs rather than warns.
  it("names the plan while it is being provisioned", () => {
    const banner = getDriveStatusBanner({ state: "pending", planName: "Plus" });
    expect(banner?.tone).toBe("info");
    expect(banner?.description).toMatch(/Plus is live/);
    expect(banner?.action).toBeUndefined();
  });

  it("still explains provisioning with no plan name", () => {
    const banner = getDriveStatusBanner({ state: "pending" });
    expect(banner?.tone).toBe("info");
    expect(banner?.description).not.toMatch(/undefined|null/);
  });
});

describe("an account with no storage plan at all", () => {
  const banner = getDriveStatusBanner(undefined, "none");

  // An account that cannot store anything at all outranks any billing
  // state, so it is the red one.
  it("is the loudest tone", () => {
    expect(banner?.tone).toBe("danger");
  });

  // What the banner is FOR: the account cannot upload, and subscribing
  // is what fixes it.
  it("says there is no plan and that a plan is what unblocks uploading", () => {
    expect(banner?.title).toMatch(/subscription plan/i);
    expect(banner?.description).toMatch(/subscribe/i);
    expect(banner?.description).toMatch(/upload/i);
  });

  // The half with a deadline: the drive becomes read-only, and nothing
  // is deleted.
  it("says when the drive becomes read-only, and that files are not deleted", () => {
    expect(banner?.description).toBe(
      "Your account has no storage, so nothing new can be uploaded until you subscribe. After 90 days without a plan, your drive becomes read-only. Your files are not deleted.",
    );
    expect(banner?.description).not.toMatch(/permanently deleted/i);
  });

  it("names the day when it is known, and says so once it has come", () => {
    expect(getNoStoragePlanBanner("none", { on: "Apr 1, 2027", started: false })?.description).toBe(
      "Your account has no storage, so nothing new can be uploaded until you subscribe. From Apr 1, 2027 your drive is read-only. Your files are not deleted.",
    );
    expect(getNoStoragePlanBanner("none", { on: "Apr 1, 2027", started: true })?.description).toBe(
      "Your account has no storage. Your drive is read-only until you subscribe. Your files are not deleted.",
    );
  });

  // The window is a server behaviour the app cannot read, so it is
  // carried in ONE constant. A second copy typed into the copy is how
  // the banner comes to promise a date the server does not keep.
  it("quotes the read-only window from the constant, not a literal", () => {
    const digits = banner?.description.match(/\b\d+\b/g) ?? [];
    expect(digits).toEqual([String(NO_PLAN_READ_ONLY_DAYS)]);
  });

  it("offers the plans", () => {
    expect(banner?.action?.href).toBe(BILLING_ROUTE);
  });

  // Dismissing does not buy a plan, so putting it away would only hide a
  // blocker the user still has to clear.
  it("cannot be dismissed", () => {
    expect(banner?.dismissKey).toBeUndefined();
  });

  // It outranks whatever the services endpoint says, including a state
  // that would otherwise draw its own banner.
  it("wins over a billing state", () => {
    expect(getDriveStatusBanner({ state: "canceled" }, "none")?.tone).toBe("danger");
  });

  // An entitled account must never see it.
  it("is absent for an account that has capacity", () => {
    expect(getDriveStatusBanner(undefined, "free")).toBeNull();
    expect(getDriveStatusBanner(undefined, "subscription")).toBeNull();
    expect(getDriveStatusBanner(undefined, undefined)).toBeNull();
  });
});

// Two pages draw this state — the Drive page and the Overview page's
// card row. One resolver, so they cannot word it two ways.
describe("the no-plan banner is shared, not copied", () => {
  it("is the same content the Drive page's resolver returns", () => {
    expect(getNoStoragePlanBanner("none")).toEqual(
      getDriveStatusBanner(undefined, "none"),
    );
  });

  it("outranks every billing state the Drive page would otherwise draw", () => {
    for (const state of ["pending", "past_due", "canceled"]) {
      expect(getDriveStatusBanner({ state }, "none")).toEqual(
        getNoStoragePlanBanner("none"),
      );
    }
  });

  it("says nothing for an account that has capacity", () => {
    expect(getNoStoragePlanBanner("free")).toBeNull();
    expect(getNoStoragePlanBanner("subscription")).toBeNull();
    expect(getNoStoragePlanBanner(undefined)).toBeNull();
  });
});

describe("an account past its free or plan allowance", () => {
  const over = "2.56 GB over your plan";

  // A paid plan ended over the free storage: every app says the same
  // thing, uploads pause, then the drive is read-only, nothing deleted.
  it("uses danger tone and says when the drive becomes read-only", () => {
    const free = getOverQuotaBanner({
      capacitySource: "free",
      overDisplay: over,
    });
    // Same red treatment as no-plan — a hard upload block, not a soft warn.
    expect(free?.tone).toBe("danger");
    expect(free?.title).toMatch(/over your free storage/i);
    expect(free?.description).toBe(
      `Uploads are paused. ${PLAN_ENDED_READ_ONLY_DAYS} days after your plan ends, your drive becomes read-only until you free up space or pick a plan. Your files are not deleted.`,
    );
    expect(free?.description).not.toMatch(/stay available|grace|are deleted/i);
    expect(free?.action?.href).toBe(BILLING_ROUTE);
  });

  it("names the day when it is known", () => {
    const readOnly = { on: "Jan 30, 2027", started: false };
    const free = getOverQuotaBanner({ capacitySource: "free", overDisplay: over, readOnly });
    expect(free?.description).toBe(
      "Uploads are paused. From Jan 30, 2027 your drive is read-only until you free up space or pick a plan. Your files are not deleted.",
    );
    expect(getDriveStatusBanner({ state: "canceled" }, "free", over, readOnly)?.description).toContain(
      "From Jan 30, 2027",
    );
  });

  it("says the drive is read-only once the day has come", () => {
    const free = getOverQuotaBanner({
      capacitySource: "free",
      overDisplay: over,
      readOnly: { on: "Jan 30, 2027", started: true },
    });
    expect(free?.description).toBe(
      "Your drive is read-only until you free up space or pick a plan. Your files are not deleted.",
    );
  });

  it("uses plan-upgrade wording on a paid plan", () => {
    const paid = getOverQuotaBanner({
      capacitySource: "subscription",
      overDisplay: over,
    });
    expect(paid?.tone).toBe("danger");
    expect(paid?.title).toMatch(/over your plan/i);
    expect(paid?.description).toMatch(/larger plan/i);
  });

  // Access-key no-plan is a different banner (deletion clock). Over-quota
  // must not paper over it when both inputs arrive.
  it("does not fire for the no-plan source", () => {
    expect(
      getOverQuotaBanner({ capacitySource: "none", overDisplay: over }),
    ).toBeNull();
  });

  it("does not fire without an overage string", () => {
    expect(
      getOverQuotaBanner({ capacitySource: "free", overDisplay: null }),
    ).toBeNull();
  });

  it("outranks a cancelled-plan notice on Drive", () => {
    expect(
      getDriveStatusBanner({ state: "canceled" }, "free", over)?.title,
    ).toMatch(/over your free storage/i);
  });

  it("still loses to the no-plan banner", () => {
    expect(
      getDriveStatusBanner({ state: "canceled" }, "none", over)?.tone,
    ).toBe("danger");
  });
});
