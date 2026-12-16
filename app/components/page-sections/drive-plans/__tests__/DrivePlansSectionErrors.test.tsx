import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

// The Drive plans card's card checkout, cancel and plan change report a
// failure in Rust's own sentence only for kinds written for the user (an
// expired session, a payment page that could not be started); any other
// failure, a raw API error included, shows the card's own text.
//
// The real mutation hooks run against a mocked `invoke`, so the error each
// handler sees is the structured `{ kind, message }` Rust sends. The child
// dialogs are stubbed down to the buttons that fire the section's handlers.

const { invoke, openUrl, toast, subscription } = vi.hoisted(() => ({
  invoke: vi.fn(),
  openUrl: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
  subscription: { current: { active: false } as Record<string, unknown> },
}));

vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("sonner", () => ({ toast }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ polkadotAddress: "5Account" }),
}));
vi.mock("@/lib/hooks/api/useDrivePlans", () => ({
  default: () => ({
    data: [
      { code: "solo", name: "Starter", storage_bytes: 1, price_credits_monthly: 4, price_credits_annual: 3, is_free: false },
      { code: "duo", name: "Plus", storage_bytes: 2, price_credits_monthly: 8, price_credits_annual: 7, is_free: false },
    ],
    isLoading: false,
  }),
}));
vi.mock("@/lib/hooks/api/useUserCredits", () => ({
  useUserCredits: () => ({ data: undefined }),
}));
vi.mock("@/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => ({ data: undefined }),
}));
vi.mock("@/lib/hooks/api/useDriveSubscription", async (importActual) => ({
  ...(await importActual<object>()),
  useDriveSubscription: () => ({ data: subscription.current, isLoading: false }),
  useDriveCheckoutIntent: () => ({ data: undefined }),
}));
vi.mock("../DrivePlansGrid", () => ({
  default: ({
    plans,
    actionFor,
    onAction,
  }: {
    plans: { code: string }[];
    actionFor: (p: unknown) => string;
    onAction: (p: unknown, a: string) => void;
  }) => (
    <div>
      {plans.map((p) => (
        <button key={p.code} onClick={() => onAction(p, actionFor(p))}>
          {`${actionFor(p)} ${p.code}`}
        </button>
      ))}
    </div>
  ),
}));
vi.mock("../DriveSubscribeDialog", () => ({
  default: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) =>
    open ? <button onClick={onConfirm}>Confirm plan</button> : null,
}));
vi.mock("@/components/ui/ConfirmDialog", () => ({
  ConfirmDialog: ({ open, onConfirm }: { open: boolean; onConfirm: () => void }) =>
    open ? <button onClick={onConfirm}>Confirm cancel</button> : null,
}));
vi.mock("../DrivePlanFlowDialog", () => ({
  default: ({ flow }: { flow: { stage: string; message?: string } | null }) =>
    flow?.stage === "error" ? <p role="alert">{flow.message}</p> : null,
}));

import DrivePlansSection from "../DrivePlansSection";

const SESSION = {
  kind: "SessionRejected",
  message: "Your session has expired. Sign in again to load this.",
};
const MISSING = {
  kind: "PaymentLinkMissing",
  message:
    "The payment page couldn't be started. Try again, or contact support if this keeps happening.",
};
const RAW = { kind: "Api", message: "API error (HTTP 502): bad gateway" };
const REFUSED = {
  kind: "PlanRefused",
  message: "Your usage exceeds the target plan.",
};

function failCommandWith(command: string, error: unknown) {
  invoke.mockImplementation((cmd: string) =>
    cmd === command ? Promise.reject(error) : Promise.resolve(null),
  );
}

function renderSection() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={client}>
      <DrivePlansSection />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  invoke.mockReset();
  openUrl.mockReset();
  toast.error.mockReset();
  subscription.current = { active: false };
});

describe("DrivePlansSection card checkout errors", () => {
  const checkout = () => {
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "subscribe duo" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm plan" }));
  };

  it("says why when the payment page could not be started", async () => {
    failCommandWith("start_drive_card_checkout", MISSING);
    checkout();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(MISSING.message));
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("asks to sign in again when the session has expired", async () => {
    failCommandWith("start_drive_card_checkout", SESSION);
    checkout();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(SESSION.message));
  });

  it("never shows a raw API error", async () => {
    failCommandWith("start_drive_card_checkout", RAW);
    checkout();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Could not start the card payment"),
    );
  });
});

describe("DrivePlansSection cancel errors", () => {
  const confirmCancel = () => {
    subscription.current = { active: true, plan: "solo", managed_by: "console" };
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "cancel solo" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm cancel" }));
  };

  it("asks to sign in again when the session has expired", async () => {
    failCommandWith("cancel_drive_subscription", SESSION);
    confirmCancel();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(SESSION.message));
  });

  it("says why the API refused", async () => {
    failCommandWith("cancel_drive_subscription", REFUSED);
    confirmCancel();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(REFUSED.message));
  });

  it("never shows a raw API error", async () => {
    failCommandWith("cancel_drive_subscription", RAW);
    confirmCancel();
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Could not cancel the subscription"),
    );
  });
});

describe("DrivePlansSection plan change errors", () => {
  const upgrade = () => {
    subscription.current = { active: true, plan: "solo", managed_by: "console" };
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "upgrade duo" }));
    fireEvent.click(screen.getByRole("button", { name: "Confirm plan" }));
  };

  it("asks to sign in again when the session has expired", async () => {
    failCommandWith("change_drive_plan", SESSION);
    upgrade();
    expect(await screen.findByRole("alert")).toHaveTextContent(SESSION.message);
  });

  it("says why the API refused, as the console does", async () => {
    failCommandWith("change_drive_plan", REFUSED);
    upgrade();
    expect(await screen.findByRole("alert")).toHaveTextContent(REFUSED.message);
  });

  it("never shows a raw API error", async () => {
    failCommandWith("change_drive_plan", RAW);
    upgrade();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The plan could not be changed.",
    );
  });
});
