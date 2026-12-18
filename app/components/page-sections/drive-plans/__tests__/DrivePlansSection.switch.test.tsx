// Switch payment on the plans section, between and after the two steps:
// the Step 2 banner in each stage Rust reports, every way out of it, and
// step 2 going through the page's own subscribe and card checkout. Rust
// (`payment_switch.rs`) decides the stage; here it is a stand-in.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import type { DrivePaymentSwitchView } from "@/lib/hooks/api/useDrivePaymentSwitch";
import type { DrivePlan, DriveSubscription } from "@/lib/types/drive-plans";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() } }));
vi.mock("@/components/ui/ConfettiCanvas", () => ({ default: () => null }));
vi.mock("@/components/ui/PixelGridLoader", () => ({ default: () => null }));
vi.mock("@/components/page-sections/billing/AutoTopUpDialog", () => ({
  default: () => <div role="dialog" aria-label="Auto top up" />,
}));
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
const plans = [plan("free", "Free", 10, 0), plan("solo", "Starter", 2000, 4), plan("duo", "Plus", 2000, 7)];

const END = "2026-12-16T12:00:00+00:00";
const visa = {
  saved: { id: "pm_1", brand: "visa", last4: "4417", exp: "12/30" },
  next_charge: { date: "Dec 16, 2026", credits: "4", covered_by_balance: false, topup_planned: true },
};
const byCard: DriveSubscription = {
  active: true,
  plan: "solo",
  plan_name: "Starter",
  funding: "card",
  card: visa,
  managed_by: "console",
  billed_by: "backend",
  period_end: END,
  cancel_at_period_end: false,
};
const byBalance: DriveSubscription = { ...byCard, funding: "credits", card: null };
const onFree: DriveSubscription = { ...byBalance, plan: "free", plan_name: "Free", period_end: null };

const sw = (to: "credits" | "card") => ({
  to,
  plan: "solo",
  planName: "Starter",
  endsAt: END,
  endsNow: false,
  startedAt: 1,
  sawEnded: false,
  subscribing: false,
});

const reads = vi.hoisted(() => ({
  subscription: undefined as DriveSubscription | undefined,
  view: undefined as DrivePaymentSwitchView | undefined,
}));
type Done = { onSuccess?: (out: unknown) => void; onError?: (err: Error) => void };
const writes = vi.hoisted(() => ({
  subscribe: vi.fn(),
  change: vi.fn(),
  cancel: vi.fn(),
  card: vi.fn(),
  funding: vi.fn(),
  start: vi.fn(),
  mark: vi.fn(),
  clear: vi.fn(),
}));
vi.mock("@/lib/hooks/api/useDrivePlans", () => ({ default: () => ({ data: plans, isLoading: false, refetch: vi.fn() }) }));
vi.mock("@/lib/hooks/api/useUserCredits", () => ({
  // As the hook hands it over: planck as a bigint.
  useUserCredits: () => ({ data: { planck: 2420n * 10n ** 16n } }),
}));
vi.mock("@/lib/hooks/api/useStorageOverview", () => ({ useStorageOverview: () => ({ data: { freeTierEntitled: true } }) }));
vi.mock("@/lib/hooks/api/useDriveSubscription", () => ({
  useDriveSubscription: () => ({ data: reads.subscription, isLoading: false, refetch: vi.fn() }),
  useSubscribeDrivePlan: () => ({ mutate: writes.subscribe, isPending: false }),
  useChangeDrivePlan: () => ({ mutate: writes.change, isPending: false }),
  useCancelDriveSubscription: () => ({ mutate: writes.cancel, isPending: false }),
  useStartDriveCardCheckout: () => ({ mutate: writes.card, isPending: false }),
  useSetDriveFunding: () => ({ mutate: writes.funding, isPending: false }),
  useDriveCheckoutIntent: () => ({ data: undefined }),
}));
vi.mock("@/lib/hooks/api/useDrivePaymentSwitch", () => ({
  useDrivePaymentSwitch: () => ({ data: reads.view }),
  useStartDrivePaymentSwitch: () => ({ mutate: writes.start, isPending: false }),
  useMarkDrivePaymentSwitchSubscribing: () => ({ mutate: writes.mark }),
  useClearDrivePaymentSwitch: () => ({ mutate: writes.clear }),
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

const region = (name: string) => screen.queryByRole("region", { name });

beforeEach(() => {
  vi.clearAllMocks();
  openUrl.mockResolvedValue(undefined);
  reads.subscription = byCard;
  reads.view = { switch: null, stage: { kind: "none" } };
});

describe("step 1 from the plan's menu", () => {
  it("opens Figma's dialog and asks Rust to cancel, never to move renewals in place", async () => {
    writes.start.mockImplementation((_to: unknown, done: Done) => done.onSuccess?.({}));
    renderSection();
    fireEvent.keyDown(screen.getByRole("button", { name: "Starter plan options" }), { key: "Enter" });
    fireEvent.click(screen.getByRole("menuitem", { name: /Switch payment/ }));
    const dialog = await screen.findByRole("dialog", { name: "Pay from Account Balance" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel card subscription (Stripe)" }));
    expect(writes.start).toHaveBeenCalledTimes(1);
    expect(writes.start.mock.calls[0][0]).toBe("credits");
    expect(writes.funding).not.toHaveBeenCalled();
    expect(writes.cancel).not.toHaveBeenCalled();
  });
});

describe("between the steps", () => {
  it("waits for the end date, with Undo that resumes the plan and forgets the switch", () => {
    reads.subscription = { ...byCard, cancel_at_period_end: true };
    reads.view = { switch: sw("credits"), stage: { kind: "waiting", endsAt: END, due: false } };
    renderSection();
    const banner = region("Step 2 of 2: subscribe with Account Balance") as HTMLElement;
    expect(banner).toHaveTextContent("Your card subscription is cancelled. Starter stays active until Dec 16, 2026.");
    expect(
      within(banner).getByRole("button", { name: "Subscribe with Account Balance, available on Dec 16, 2026" }),
    ).toBeDisabled();
    fireEvent.click(within(banner).getByRole("button", { name: "Undo, keep paying by card" }));
    expect(writes.change).toHaveBeenCalledTimes(1);
    expect(writes.change.mock.calls[0][0]).toEqual({ plan: "solo", period: "monthly" });
    (writes.change.mock.calls[0][1] as Done).onSuccess?.({});
    expect(writes.clear).toHaveBeenCalledTimes(1);
    expect(writes.subscribe).not.toHaveBeenCalled();
    expect(writes.card).not.toHaveBeenCalled();
  });

  it("a chain cancel still confirming waits, with no Undo", () => {
    reads.view = { switch: { ...sw("credits"), endsAt: null, endsNow: true }, stage: { kind: "ending" } };
    renderSection();
    const banner = region("Step 2 of 2: subscribe with Account Balance") as HTMLElement;
    expect(banner).toHaveTextContent("Your card subscription is being cancelled.");
    expect(within(banner).getByRole("button", { name: /available once Starter ends/ })).toBeDisabled();
    expect(within(banner).queryByRole("button", { name: /Undo/ })).toBeNull();
  });
});

describe("the period ending without step 2", () => {
  it("says the plan ended and opens the subscribe dialog on the balance; Cancel backs out", () => {
    reads.subscription = onFree;
    reads.view = { switch: { ...sw("credits"), sawEnded: true }, stage: { kind: "ended" } };
    renderSection();
    const banner = region("Step 2 of 2: subscribe with Account Balance") as HTMLElement;
    expect(banner).toHaveTextContent("Your Starter plan has ended and you're on Free now.");
    fireEvent.click(within(banner).getByRole("button", { name: "Subscribe with Account Balance" }));
    expect(writes.mark).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("radio", { name: /Account Balance/ })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(writes.subscribe).not.toHaveBeenCalled();
    expect(writes.change).not.toHaveBeenCalled();
    expect(region("Step 2 of 2: subscribe with Account Balance")).not.toBeNull();
  });

  it("Pay is the page's own balance write, from the Free row", () => {
    reads.subscription = onFree;
    reads.view = { switch: { ...sw("credits"), sawEnded: true }, stage: { kind: "ended" } };
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Subscribe with Account Balance" }));
    fireEvent.click(screen.getByRole("button", { name: "Pay" }));
    expect(writes.change).toHaveBeenCalledTimes(1);
    expect(writes.change.mock.calls[0][0]).toEqual({ plan: "solo", period: "monthly" });
    expect(writes.card).not.toHaveBeenCalled();
  });

  it("Subscribe with Card is the card checkout itself, with no card dialog", () => {
    reads.subscription = onFree;
    reads.view = { switch: { ...sw("card"), sawEnded: true }, stage: { kind: "ended" } };
    writes.card.mockImplementation((_input: unknown, done: Done) =>
      done.onSuccess?.({ intent_id: "i1", checkout_url: "https://checkout.stripe.com/i1" }),
    );
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Subscribe with Card" }));
    expect(writes.mark).toHaveBeenCalledTimes(1);
    expect(writes.card).toHaveBeenCalledTimes(1);
    expect(writes.card.mock.calls[0][0]).toEqual({ plan: "solo", period: "monthly" });
    expect(openUrl).toHaveBeenCalledWith("https://checkout.stripe.com/i1");
  });

  it("Not now forgets the switch", () => {
    reads.subscription = onFree;
    reads.view = { switch: { ...sw("credits"), sawEnded: true }, stage: { kind: "ended" } };
    renderSection();
    fireEvent.click(screen.getByRole("button", { name: "Not now" }));
    expect(writes.clear).toHaveBeenCalledTimes(1);
  });
});

describe("a switch that no longer applies", () => {
  it("is cleared from the page and draws nothing", () => {
    reads.view = { switch: sw("credits"), stage: { kind: "stale" } };
    renderSection();
    expect(writes.clear).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: /Step 2 of 2/ })).toBeNull();
  });
});

describe("after step 2", () => {
  it("says in green that the plan now renews from the balance, with Auto top up", () => {
    reads.subscription = { ...byBalance, period_end: "2027-01-16T12:00:00+00:00" };
    reads.view = { switch: { ...sw("credits"), sawEnded: true }, stage: { kind: "done", funding: "credits" } };
    renderSection();
    const done = region("You now pay from Account Balance") as HTMLElement;
    expect(done).toHaveTextContent("Starter renews on Jan 16, 2027 for $4.00 from your balance.");
    // Rust's read keeps the switch; the page clears it once it has shown it.
    expect(writes.clear).toHaveBeenCalledTimes(1);
    fireEvent.click(within(done).getByRole("button", { name: "Set up auto top up" }));
    expect(screen.getByRole("dialog", { name: "Auto top up" })).toBeInTheDocument();
  });

  it("names the card and the balance kept, with no Auto top up", () => {
    reads.view = { switch: { ...sw("card"), sawEnded: true }, stage: { kind: "done", funding: "card" } };
    renderSection();
    const done = region("You now pay by card") as HTMLElement;
    expect(done).toHaveTextContent(
      "Starter renews on Dec 16, 2026 for $4.00 on Visa •••• 4417. Your Account Balance of $24.20 is still there.",
    );
    expect(within(done).queryByRole("button", { name: /auto top up/i })).toBeNull();
  });
});
