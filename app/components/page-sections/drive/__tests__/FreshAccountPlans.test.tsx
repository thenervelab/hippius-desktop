// A new account is offered the plans Billing sells, and the one it picks is
// the one Billing opens.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import type { DrivePlan, DriveSubscription } from "@/lib/types/drive-plans";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

const GB = 1024 ** 3;
const plan = (code: DrivePlan["code"], name: string, gb: number, price: number): DrivePlan => ({
  code,
  name,
  storage_bytes: gb * GB,
  price_credits_monthly: price,
  price_credits_annual: price,
  is_free: code === "free",
});
const reads = vi.hoisted(() => ({ subscription: undefined as DriveSubscription | undefined }));
vi.mock("@/lib/hooks/api/useDrivePlans", () => ({
  default: () => ({ data: [plan("free", "Free", 10, 0), plan("solo", "Starter", 500, 4)] }),
}));
vi.mock("@/lib/hooks/api/useDriveSubscription", () => ({
  useDriveSubscription: () => ({ data: reads.subscription }),
}));
vi.mock("@/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => ({ data: { source: "free", freeTierEntitled: true }, isLoading: false }),
}));

import FreshAccountPlans from "../FreshAccountPlans";

beforeEach(() => {
  push.mockReset();
  reads.subscription = { active: false } as DriveSubscription;
});

describe("the plans under an empty Drive", () => {
  it("opens the plan picked on Billing", () => {
    render(<FreshAccountPlans hasFolders={false} isLoading={false} />);
    expect(screen.getByText("Starter")).toBeTruthy();
    // Every plan the account can take says Choose, as on Drive web.
    fireEvent.click(screen.getByRole("button", { name: "Choose" }));
    expect(push).toHaveBeenCalledWith("/billing?plan=solo");
  });

  it("offers nothing while the account's own plan is not known", () => {
    reads.subscription = undefined;
    render(<FreshAccountPlans hasFolders={false} isLoading={false} />);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
