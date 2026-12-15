import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// The plan and cancellation screens open a payment page the billing API
// names. When Rust refuses that link, finds none, or the session has expired,
// it says why, and the toast must carry that sentence; any other failure (a
// raw API error included) keeps the screen's own generic text.

const { invoke, openUrl, toast } = vi.hoisted(() => ({
  invoke: vi.fn(),
  openUrl: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("sonner", () => ({ toast }));
vi.mock("@/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Account" }),
}));
vi.mock("@/app/lib/hooks/useSubscriptionData", () => ({
  default: () => ({
    subscriptionPlans: [
      {
        id: "plan-1",
        price_id: "price_1",
        name: "Starter",
        amount: 3,
        interval: "month",
        description: "Starter plan",
        credits_per_billing: 3,
      },
    ],
    isLoadingPlans: false,
    activeSubscription: null,
  }),
}));
vi.mock("@/components/ui/plan-chip/PlanRenewalNotice", () => ({
  default: () => null,
}));

import SubscriptionPlansSection from "../SubscriptionPlansSection";
import CancelSubscriptionDialog from "../CancelSubscriptionDialog";

const REFUSED = {
  kind: "UntrustedPaymentLink",
  message:
    "This payment page could not be verified as Stripe's, so it was not opened. Try again, or contact support if this keeps happening.",
};
const MISSING = {
  kind: "PaymentLinkMissing",
  message:
    "The payment page couldn't be started. Try again, or contact support if this keeps happening.",
};
const SESSION = {
  kind: "SessionRejected",
  message: "Your session has expired. Sign in again to load this.",
};
const OTHER = { kind: "Api", message: "API error (HTTP 502): bad gateway" };

/** Route `invoke` so only the payment command fails, with `error`. */
function failPaymentCommandWith(command: string, error: unknown) {
  invoke.mockImplementation((cmd: string) => {
    if (cmd === command) return Promise.reject(error);
    if (cmd === "calculate_storage_capacity") return Promise.resolve([]);
    return Promise.resolve(null);
  });
}

beforeEach(() => {
  invoke.mockReset();
  openUrl.mockReset();
  toast.error.mockReset();
  toast.success.mockReset();
});

describe("SubscriptionPlansSection payment-link errors", () => {
  const subscribe = () => {
    render(<SubscriptionPlansSection />);
    fireEvent.click(screen.getByRole("button", { name: "Subscribe" }));
  };

  it("shows Rust's reason when the checkout page is refused", async () => {
    failPaymentCommandWith("create_subscription", REFUSED);
    subscribe();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(REFUSED.message));
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("says why when the API answered without a checkout page", async () => {
    failPaymentCommandWith("create_subscription", MISSING);
    subscribe();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(MISSING.message));
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("asks to sign in again when the session has expired", async () => {
    failPaymentCommandWith("create_subscription", SESSION);
    subscribe();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(SESSION.message));
  });

  it("keeps the generic text for any other failure", async () => {
    failPaymentCommandWith("create_subscription", OTHER);
    subscribe();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to subscribe to plan. Please try again.",
      ),
    );
  });
});

describe("CancelSubscriptionDialog payment-link errors", () => {
  const confirmCancel = () => {
    render(<CancelSubscriptionDialog open />);
    fireEvent.click(screen.getByRole("button", { name: /yes, cancel/i }));
  };

  it("shows Rust's reason when the portal page is refused", async () => {
    failPaymentCommandWith("get_customer_portal_url", REFUSED);
    confirmCancel();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(REFUSED.message));
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("says why when the API answered without a portal page", async () => {
    failPaymentCommandWith("get_customer_portal_url", MISSING);
    confirmCancel();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(MISSING.message));
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("asks to sign in again when the session has expired", async () => {
    failPaymentCommandWith("get_customer_portal_url", SESSION);
    confirmCancel();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(SESSION.message));
  });

  it("keeps the generic text for any other failure", async () => {
    failPaymentCommandWith("get_customer_portal_url", OTHER);
    confirmCancel();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "Failed to open subscription management portal",
      ),
    );
  });
});
