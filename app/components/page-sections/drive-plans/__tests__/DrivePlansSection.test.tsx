// What "Try again" pays with, and what is offered while the account's own plan
// is not known. The dialogs and cards are the real ones; only the calls to
// Rust are stand-ins.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { DriveCheckoutIntent, DrivePlan, DriveSubscription } from "@/lib/types/drive-plans";

const params = vi.hoisted(() => ({ value: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(params.value),
}));
const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock("@/components/ui/ConfettiCanvas", () => ({ default: () => null }));
vi.mock("@/components/ui/PixelGridLoader", () => ({ default: () => null }));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Account" }) }));

const GB = 1024 ** 3;
const plan = (code: DrivePlan["code"], name: string, gb: number, price: number): DrivePlan => ({
  code,
  name,
  storage_bytes: gb * GB,
  price_credits_monthly: price,
  price_credits_annual: price,
  is_free: code === "free",
});
const plans = [plan("free", "Free", 10, 0), plan("solo", "Starter", 500, 4)];

const reads = vi.hoisted(() => ({
  subscription: {
    data: undefined as DriveSubscription | undefined,
    isLoading: false,
    refetch: vi.fn(),
  },
  intent: undefined as Partial<DriveCheckoutIntent> | undefined,
  plansFailed: false,
  refetchPlans: vi.fn(),
}));
type Done = { onSuccess?: (out: unknown) => void; onError?: (err: Error) => void };
const writes = vi.hoisted(() => ({ subscribe: vi.fn(), change: vi.fn(), cancel: vi.fn(), card: vi.fn(), funding: vi.fn() }));
vi.mock("@/lib/hooks/api/useDrivePlans", () => ({
  default: () => ({ data: reads.plansFailed ? undefined : plans, isLoading: false, refetch: reads.refetchPlans }),
}));
vi.mock("@/lib/hooks/api/useUserCredits", () => ({ useUserCredits: () => ({ data: { planck: "100000000000000000000" } }) }));
vi.mock("@/lib/hooks/api/useStorageOverview", () => ({ useStorageOverview: () => ({ data: { freeTierEntitled: true } }) }));
vi.mock("@/lib/hooks/api/useDriveSubscription", () => ({
  useDriveSubscription: () => reads.subscription,
  useSubscribeDrivePlan: () => ({ mutate: writes.subscribe, isPending: false }),
  useChangeDrivePlan: () => ({ mutate: writes.change, isPending: false }),
  useCancelDriveSubscription: () => ({ mutate: writes.cancel, isPending: false }),
  useStartDriveCardCheckout: () => ({ mutate: writes.card, isPending: false }),
  useSetDriveFunding: () => ({ mutate: writes.funding, isPending: false }),
  useDriveCheckoutIntent: (id: string | null) => ({ data: id ? reads.intent : undefined }),
}));

vi.mock("@/lib/hooks/api/useDrivePaymentSwitch", () => ({
  useDrivePaymentSwitch: () => ({ data: { switch: null, stage: { kind: "none" } } }),
  useMarkDrivePaymentSwitchSubscribing: () => ({ mutate: vi.fn() }),
  useClearDrivePaymentSwitch: () => ({ mutate: vi.fn() }),
  useStartDrivePaymentSwitch: () => ({ mutate: vi.fn(), isPending: false }),
}));

import { toast } from "sonner";
import DrivePlansSection from "../DrivePlansSection";
import { plansGridColumns } from "../DrivePlansGrid";

function renderSection() {
  const client = new QueryClient();
  const view = () => (
    <QueryClientProvider client={client}>
      <DrivePlansSection />
    </QueryClientProvider>
  );
  const { rerender } = render(view());
  return { again: () => rerender(view()) };
}

const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const checkout = (id: string) => ({ intent_id: id, checkout_url: `https://checkout.stripe.com/${id}` });

beforeEach(() => {
  vi.clearAllMocks();
  params.value = "";
  openUrl.mockResolvedValue(undefined);
  reads.subscription.data = { active: false };
  reads.subscription.isLoading = false;
  reads.intent = undefined;
  reads.plansFailed = false;
});

describe("Try again after a failed payment", () => {
  it("starts the card payment again after a failed card payment, never the balance", () => {
    writes.card.mockImplementation((_input: unknown, done: Done) => done.onSuccess?.(checkout("one")));
    const view = renderSection();
    press("Choose");
    press("Pay");
    expect(openUrl).toHaveBeenCalledWith("https://checkout.stripe.com/one");

    reads.intent = { status: "failed", plan: "solo", error: "Your card was declined." };
    act(view.again);
    expect(screen.getByText("Your card was declined.")).toBeInTheDocument();

    reads.intent = undefined;
    writes.card.mockImplementation((_input: unknown, done: Done) => done.onSuccess?.(checkout("two")));
    press("Try again");
    expect(writes.card).toHaveBeenCalledTimes(2);
    expect(openUrl).toHaveBeenLastCalledWith("https://checkout.stripe.com/two");
    expect(writes.subscribe).not.toHaveBeenCalled();
    expect(screen.getByText("Finish your payment in the browser")).toBeInTheDocument();
  });

  it("says so, and still offers the card, when the second card payment cannot be started", () => {
    writes.card.mockImplementationOnce((_input: unknown, done: Done) => done.onSuccess?.(checkout("one")));
    const view = renderSection();
    press("Choose");
    press("Pay");
    reads.intent = { status: "failed", plan: "solo", error: null };
    act(view.again);

    writes.card.mockImplementation((_input: unknown, done: Done) => done.onError?.(new Error("Stripe did not answer.")));
    press("Try again");
    expect(screen.getByText("Stripe did not answer.")).toBeInTheDocument();
    press("Try again");
    expect(writes.card).toHaveBeenCalledTimes(3);
    expect(writes.subscribe).not.toHaveBeenCalled();
  });

  it("pays from the balance again after a failed balance payment, never by card", () => {
    writes.subscribe.mockImplementation((_input: unknown, done: Done) => done.onError?.(new Error("The network is busy.")));
    renderSection();
    press("Choose");
    fireEvent.click(screen.getByRole("radio", { name: /Account Balance/ }));
    press("Pay");
    expect(screen.getByText("The network is busy.")).toBeInTheDocument();
    press("Try again");
    expect(writes.subscribe).toHaveBeenCalledTimes(2);
    expect(writes.card).not.toHaveBeenCalled();
  });

  it("only looks again for a change that was accepted but has not shown up", () => {
    vi.useFakeTimers();
    try {
      writes.subscribe.mockImplementation((_input: unknown, done: Done) => done.onSuccess?.({}));
      renderSection();
      press("Choose");
      fireEvent.click(screen.getByRole("radio", { name: /Account Balance/ }));
      press("Pay");
      expect(writes.subscribe).toHaveBeenCalledTimes(1);

      act(() => void vi.advanceTimersByTime(60_000));
      press("Try again");
      expect(writes.subscribe).toHaveBeenCalledTimes(1);
      expect(reads.subscription.refetch).toHaveBeenCalled();
      expect(screen.getByText("Processing your plan")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("while the account's plan is not known", () => {
  it("offers nothing until it has been read, even when the plans are there", () => {
    reads.subscription.data = undefined;
    reads.subscription.isLoading = true;
    params.value = "plan=solo";
    const view = renderSection();
    // Laid out as the five plans will be, so nothing jumps when they come.
    const loading = screen.getByLabelText("Loading plans");
    expect(loading.children).toHaveLength(5);
    expect(loading.className).toContain(plansGridColumns(5));
    expect(screen.queryByRole("button", { name: "Choose" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    reads.subscription.data = { active: true, plan: "solo" };
    reads.subscription.isLoading = false;
    act(view.again);
    // The plan held says so, and cancelling it is in its menu.
    expect(screen.getByRole("button", { name: "Current plan" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Starter plan options" })).toBeInTheDocument();
  });

  it("says it could not be read, with Try again and no plan to buy", () => {
    reads.subscription.data = undefined;
    renderSection();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your plan right now.");
    expect(screen.queryByRole("button", { name: "Choose" })).not.toBeInTheDocument();
    press("Try again");
    expect(reads.subscription.refetch).toHaveBeenCalledTimes(1);
  });
});

describe("plans that could not be read", () => {
  it("says so and reads them again, not that there are none", () => {
    reads.plansFailed = true;
    renderSection();
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load the plans right now.");
    press("Try again");
    expect(reads.refetchPlans).toHaveBeenCalledTimes(1);
    expect(reads.subscription.refetch).not.toHaveBeenCalled();
  });
});

/**
 * A plan the backend bills itself answers with its final state at once, books
 * a move down or a cancel for the end of the period, and is resumed by
 * choosing it again: Drive web's rules, so both apps act the same.
 */
describe("a plan billed by the backend", () => {
  const PLUS = plan("duo", "Plus", 2048, 10);
  const backend = (extra: Partial<DriveSubscription> = {}): DriveSubscription => ({
    active: true,
    plan: "solo",
    billed_by: "backend",
    period_end: "2027-01-16T12:00:00Z",
    ...extra,
  });
  const withPlus = () => {
    plans.push(PLUS);
    return () => void plans.pop();
  };

  it("says a move down is booked for the period's end, and waits for nothing", () => {
    const undo = withPlus();
    try {
      reads.subscription.data = backend({ plan: "duo" });
      writes.change.mockImplementation((_input: unknown, done: Done) =>
        done.onSuccess?.(backend({ plan: "duo", pending_plan: "solo" })),
      );
      renderSection();
      const starter = screen.getByRole("article", { name: "Starter plan" });
      fireEvent.click(within(starter).getByRole("button", { name: "Choose" }));
      press("Confirm");
      expect(writes.change).toHaveBeenCalledTimes(1);
      expect(writes.subscribe).not.toHaveBeenCalled();
      expect(toast.success).toHaveBeenCalledWith("Your plan changes to Starter on Jan 16, 2027.");
      expect(screen.queryByText("Processing your plan")).not.toBeInTheDocument();
    } finally {
      undo();
    }
  });

  it("resumes a plan set to end by choosing it again, with nothing bought", () => {
    reads.subscription.data = backend({ cancel_at_period_end: true });
    writes.change.mockImplementation((_input: unknown, done: Done & { onSettled?: () => void }) => {
      done.onSuccess?.(backend());
      done.onSettled?.();
    });
    renderSection();
    expect(screen.getByText("Ends Jan 16")).toBeInTheDocument();
    press("Resume Starter");
    expect(writes.change).toHaveBeenCalledWith({ plan: "solo", period: "monthly" }, expect.anything());
    expect(writes.subscribe).not.toHaveBeenCalled();
    expect(writes.card).not.toHaveBeenCalled();
  });

  it("cancels once, says when the plan ends, and does not wait for the chain", () => {
    reads.subscription.data = backend();
    writes.cancel.mockImplementation((_input: unknown, done: Done) => done.onSuccess?.(undefined));
    renderSection();
    // Free beside the paid plan: choosing it is cancelling.
    const free = screen.getByRole("article", { name: "Free plan" });
    fireEvent.click(within(free).getByRole("button", { name: "Choose" }));
    expect(screen.getByText("Starter ends on")).toBeInTheDocument();
    press("Cancel plan");
    expect(writes.cancel).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith(
      "Your plan ends on Jan 16, 2027. Choose it again before then to keep it.",
    );
  });

  it("offers a paid plan from an active Free row as a new plan, card first, and pays the balance as a change", () => {
    reads.subscription.data = backend({ plan: "free" });
    writes.change.mockImplementation((_input: unknown, done: Done) =>
      done.onSuccess?.(backend({ plan: "solo" })),
    );
    renderSection();
    press("Choose");
    // The way to pay is chosen, as for any first plan.
    expect(screen.getByRole("radio", { name: /Card/ })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: /Account Balance/ }));
    press("Pay");
    // The Free row is changed, not a second row made beside it.
    expect(writes.change).toHaveBeenCalledTimes(1);
    expect(writes.subscribe).not.toHaveBeenCalled();
  });

  it("blocks a change while a plan payment is still being charged", () => {
    const undo = withPlus();
    try {
      reads.subscription.data = backend({ pending_purchase: { plan: "solo", kind: "purchase" } });
      renderSection();
      const plus = screen.getByRole("article", { name: "Plus plan" });
      expect(within(plus).getByRole("button", { name: "Choose" })).toBeDisabled();
      expect(within(plus).getByRole("button", { name: "Choose" })).toHaveAttribute(
        "title",
        "A plan payment is still being charged",
      );
    } finally {
      undo();
    }
  });
});
