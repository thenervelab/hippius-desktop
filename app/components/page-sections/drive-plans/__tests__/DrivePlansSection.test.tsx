// What "Try again" pays with. The dialogs and cards are the real ones; only
// the calls to Rust are stand-ins.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { DriveCheckoutIntent, DrivePlan } from "@/lib/types/drive-plans";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock("@/components/ui/ConfettiCanvas", () => ({ default: () => null }));
vi.mock("@/components/ui/PixelGridLoader", () => ({ default: () => null }));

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
  intent: undefined as Partial<DriveCheckoutIntent> | undefined,
}));
type Done = { onSuccess?: (out: unknown) => void; onError?: (err: Error) => void };
const writes = vi.hoisted(() => ({ subscribe: vi.fn(), change: vi.fn(), cancel: vi.fn(), card: vi.fn() }));
vi.mock("@/lib/hooks/api/useDrivePlans", () => ({ default: () => ({ data: plans, isLoading: false }) }));
vi.mock("@/lib/hooks/api/useUserCredits", () => ({
  useUserCredits: () => ({ data: { planck: "100000000000000000000" } }),
}));
vi.mock("@/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => ({ data: { freeTierEntitled: true } }),
}));
vi.mock("@/lib/hooks/api/useDriveSubscription", () => ({
  useDriveSubscription: () => ({ data: { active: false }, isLoading: false }),
  useSubscribeDrivePlan: () => ({ mutate: writes.subscribe, isPending: false }),
  useChangeDrivePlan: () => ({ mutate: writes.change, isPending: false }),
  useCancelDriveSubscription: () => ({ mutate: writes.cancel, isPending: false }),
  useStartDriveCardCheckout: () => ({ mutate: writes.card, isPending: false }),
  useDriveCheckoutIntent: (id: string | null) => ({ data: id ? reads.intent : undefined }),
}));

import DrivePlansSection from "../DrivePlansSection";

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
const payFromBalance = () => {
  press(/Subscribe/);
  fireEvent.click(screen.getByRole("radio", { name: /Credits/ }));
  press("Make Payment");
};
const checkout = (id: string) => ({ intent_id: id, checkout_url: `https://checkout.stripe.com/${id}` });
const startsCheckout = (id: string) => (_input: unknown, done: Done) => done.onSuccess?.(checkout(id));

beforeEach(() => {
  vi.clearAllMocks();
  for (const write of Object.values(writes)) write.mockReset();
  reads.intent = undefined;
});

describe("Try again after a failed payment", () => {
  it("starts the card payment again after a failed card payment, never the balance", () => {
    writes.card.mockImplementation(startsCheckout("one"));
    const view = renderSection();
    press(/Subscribe/);
    press("Make Payment");
    expect(openUrl).toHaveBeenCalledWith("https://checkout.stripe.com/one");

    reads.intent = { status: "failed", plan: "solo", error: "Your card was declined." };
    act(view.again);
    expect(screen.getByText("Your card was declined.")).toBeInTheDocument();

    reads.intent = undefined;
    writes.card.mockImplementation(startsCheckout("two"));
    press("Try again");
    expect(writes.subscribe).not.toHaveBeenCalled();
    expect(writes.card).toHaveBeenCalledTimes(2);
    expect(openUrl).toHaveBeenLastCalledWith("https://checkout.stripe.com/two");
    expect(screen.getByText("Finish your payment in the browser")).toBeInTheDocument();
  });

  it("says so, and still offers the card, when the second card payment cannot be started", () => {
    writes.card.mockImplementationOnce(startsCheckout("one"));
    const view = renderSection();
    press(/Subscribe/);
    press("Make Payment");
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
    payFromBalance();
    expect(screen.getByText("The network is busy.")).toBeInTheDocument();
    press("Try again");
    expect(writes.subscribe).toHaveBeenCalledTimes(2);
    expect(writes.card).not.toHaveBeenCalled();
  });

  it("only looks again for a payment that was accepted but has not shown up", () => {
    vi.useFakeTimers();
    try {
      writes.subscribe.mockImplementation((_input: unknown, done: Done) => done.onSuccess?.({}));
      renderSection();
      payFromBalance();
      expect(writes.subscribe).toHaveBeenCalledTimes(1);

      act(() => void vi.advanceTimersByTime(60_000));
      press("Try again");
      expect(writes.subscribe).toHaveBeenCalledTimes(1);
      expect(screen.getByText("Processing your plan")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });
});
