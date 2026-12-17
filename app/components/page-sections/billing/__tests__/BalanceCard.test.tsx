// The Account Balance card: the figure, the line under it, and Top up.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const reads = vi.hoisted(() => ({
  credits: { data: undefined as unknown, isError: false, refetch: vi.fn() },
  subscription: { data: undefined as unknown },
  plans: { data: undefined as unknown },
}));
vi.mock("@/lib/hooks/api/useUserCredits", () => ({ useUserCredits: () => reads.credits }));
vi.mock("@/lib/hooks/api/useDriveSubscription", () => ({
  useDriveSubscription: () => reads.subscription,
}));
vi.mock("@/lib/hooks/api/useDrivePlans", () => ({ default: () => reads.plans }));
const { openLinkByKey } = vi.hoisted(() => ({ openLinkByKey: vi.fn() }));
const auto = vi.hoisted(() => ({
  value: {
    activeSubscription: null as unknown,
    subscriptionPlans: [],
    isLoadingActive: false,
    isLoadingPlans: false,
    activeError: null as string | null,
    refetchActiveSubscription: vi.fn(),
  },
}));
vi.mock("@/app/lib/hooks/useSubscriptionData", () => ({ default: () => auto.value }));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Account" }) }));
vi.mock("@/app/lib/utils/links", () => ({ openLinkByKey }));

import BalanceCard from "../BalanceCard";

const planck = (dollars: number) => BigInt(Math.round(dollars * 100)) * 10n ** 16n;
const STARTER = {
  code: "solo",
  name: "Starter",
  storage_bytes: 1024 ** 4,
  price_credits_monthly: 4,
  price_credits_annual: 4,
  is_free: false,
};

beforeEach(() => {
  reads.credits = { data: { planck: planck(14.04), hip: "14.04" }, isError: false, refetch: vi.fn() };
  reads.subscription = { data: { active: false } };
  reads.plans = { data: [STARTER] };
  openLinkByKey.mockReset();
  auto.value = { ...auto.value, activeSubscription: null, isLoadingActive: false, activeError: null };
});

describe("the Account Balance card", () => {
  it("shows the balance as money, and Top up opens the Top up dialog in the app", () => {
    render(<BalanceCard />);
    expect(screen.getByRole("region", { name: "Account Balance" })).toBeInTheDocument();
    expect(screen.getByTestId("account-balance")).toHaveTextContent("$14.04");
    fireEvent.click(screen.getByRole("button", { name: "Top up" }));
    expect(screen.getByRole("dialog", { name: "Top up" })).toBeInTheDocument();
    expect(openLinkByKey).not.toHaveBeenCalled();
  });

  it("hands Top up to the page when the page has its own", () => {
    const onTopUp = vi.fn();
    render(<BalanceCard onTopUp={onTopUp} />);
    fireEvent.click(screen.getByRole("button", { name: "Top up" }));
    expect(onTopUp).toHaveBeenCalledTimes(1);
    expect(openLinkByKey).not.toHaveBeenCalled();
  });

  it("says the balance could not be read, never a confident amount", () => {
    reads.credits = { data: undefined, isError: true, refetch: vi.fn() };
    render(<BalanceCard />);
    expect(screen.getByRole("alert")).toHaveTextContent("Balance unavailable");
    expect(screen.queryByTestId("account-balance")).toBeNull();
  });

  it("says how long the balance keeps a balance-paid plan going", () => {
    reads.subscription = { data: { active: true, plan: "solo" } };
    render(<BalanceCard />);
    expect(screen.getByText("Covers about 3 months of Starter.")).toBeInTheDocument();
  });

  it("says in red when it will not cover the next renewal", () => {
    reads.credits = { data: { planck: planck(3.2), hip: "3.2" }, isError: false, refetch: vi.fn() };
    reads.subscription = { data: { active: true, plan: "solo", period_end: "2027-01-16T12:00:00Z" } };
    render(<BalanceCard />);
    expect(screen.getByText("Not enough for the Jan 16, 2027 renewal.")).toHaveClass("text-drive-danger");
  });

  // A top up is paid in the browser; the app learns of it when it is back.
  it("reads the balance again when the window comes back", () => {
    render(<BalanceCard />);
    window.dispatchEvent(new Event("focus"));
    expect(reads.credits.refetch).toHaveBeenCalledTimes(1);
  });
});

describe("the auto top up row", () => {
  const held = (status = "active", cancel_at_period_end = false) => ({
    has_subscription: true,
    subscription: { status, amount: 25, interval: "month", current_period_end: "2027-01-16T12:00:00Z", cancel_at_period_end },
  });

  it("says Off, and its switch opens the dialog rather than changing anything", () => {
    render(<BalanceCard />);
    expect(screen.getByText("Off")).toBeInTheDocument();
    const toggle = screen.getByRole("switch", { name: "Auto top up" });
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(screen.getByRole("dialog", { name: "Auto top up" })).toBeInTheDocument();
  });

  it("says what runs each month", () => {
    auto.value = { ...auto.value, activeSubscription: held() };
    render(<BalanceCard />);
    expect(screen.getByText("On, $25 a month")).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "Auto top up" })).toBeChecked();
  });

  it("says a failed card in red, with Update card in the switch's place", () => {
    auto.value = { ...auto.value, activeSubscription: held("past_due") };
    render(<BalanceCard />);
    expect(screen.getByText("Card failed")).toHaveClass("text-drive-danger");
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("button", { name: "Update card" })).toBeInTheDocument();
  });

  it("is left out when it could not be read, since an unknown state is not Off", () => {
    auto.value = { ...auto.value, activeError: "boom" };
    render(<BalanceCard />);
    expect(screen.queryByText(/Auto top up/)).toBeNull();
  });
});
