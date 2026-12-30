// The cancel dialog quotes what is stored in the words the sidebar's storage
// card uses (Rust's decimal `usedDisplay`). It printed its own binary figure,
// so one account read "You store 197.44 GB" here and 212 GB in the sidebar.

import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { DrivePlan } from "@/lib/types/drive-plans";
import DriveCancelPlanDialog, { type DriveCancelPlanDialogProps } from "../DriveCancelPlanDialog";

const FREE: DrivePlan = {
  code: "free",
  name: "Free",
  storage_bytes: 10 * 1024 ** 3,
  price_credits_monthly: 0,
  price_credits_annual: 0,
  is_free: true,
};

// 197.44 GiB, which the storage card words as 212 GB.
const USED = Math.round(197.44 * 1024 ** 3);

function open(props: Partial<DriveCancelPlanDialogProps> = {}) {
  render(
    <DriveCancelPlanDialog
      open
      planName="Starter"
      endsOn={null}
      freePlan={FREE}
      usedBytes={USED}
      usedDisplay="212.00 GB"
      fitPlan={null}
      losesSharedDrives={false}
      busy={false}
      onKeep={vi.fn()}
      onConfirm={vi.fn()}
      {...props}
    />,
  );
}

describe("DriveCancelPlanDialog", () => {
  it("quotes the stored amount as the storage card does", () => {
    open();
    expect(screen.getByText("You store 212 GB. Free has 10 GB.")).toBeInTheDocument();
    expect(screen.queryByText(/197\.44/)).not.toBeInTheDocument();
  });

  it("names only the Free size while the card has no figure yet", () => {
    open({ usedDisplay: null });
    expect(screen.getByText("Free has 10 GB.")).toBeInTheDocument();
    expect(screen.queryByText(/You store/)).not.toBeInTheDocument();
  });

  // Over the free storage: 30 days, then what is over it is deleted. The
  // apps once said "after a grace period" here.
  it("says the 30 days, then what is deleted, to an account over the free storage", () => {
    open();
    expect(
      screen.getByText(
        "If you're still over 10 GB, you have 30 days to download files or pick a plan. After that, files over the free 10 GB are deleted.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/grace period/)).not.toBeInTheDocument();
  });

  it("says the same after the move to a plan that fits cannot be paid", () => {
    const solo: DrivePlan = { ...FREE, code: "solo", name: "Starter", storage_bytes: 1024 ** 4, price_credits_monthly: 5, is_free: false };
    open({ fitPlan: solo });
    expect(screen.getByText(/If it can't be paid, you have 30 days to download files or pick a plan\. After that, files over the free 10 GB are deleted\./)).toBeInTheDocument();
    expect(screen.queryByText(/grace period/)).not.toBeInTheDocument();
  });

  it("says the 30 day deadline to an account with no free tier", () => {
    open({ freePlan: null });
    expect(
      screen.getByText("This account has no free storage. Files are deleted 30 days after the plan ends unless you subscribe again."),
    ).toBeInTheDocument();
  });
});
