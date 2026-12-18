import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const sub = vi.hoisted(() => ({ data: undefined as unknown }));

vi.mock("@/lib/hooks/api/useDriveSubscription", () => ({ useDriveSubscription: () => ({ data: sub.data }) }));
vi.mock("@/components/page-sections/drive-plans/DriveSubscriptionHistory", () => ({ default: () => <div>History rows</div> }));

import PaymentsCard from "../PaymentsCard";

beforeEach(() => {
  sub.data = undefined;
});

describe("PaymentsCard", () => {
  // While the plan is read (or when it can't be), nothing is said about how it is paid.
  it("says nothing about the payment method before the plan is read", () => {
    render(<PaymentsCard />);
    expect(screen.getByText("History rows")).toBeInTheDocument();
    expect(screen.queryByText("No payment method yet")).not.toBeInTheDocument();
  });

  it("says there is no payment method once a free account is read", () => {
    sub.data = { active: false };
    render(<PaymentsCard />);
    expect(screen.getByText("No payment method yet")).toBeInTheDocument();
  });
});
