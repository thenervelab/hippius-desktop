"use client";

import { useState, type FC, type ReactNode } from "react";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
import DriveSubscriptionHistory from "@/components/page-sections/drive-plans/DriveSubscriptionHistory";
import { useDriveSubscription } from "@/lib/hooks/api/useDriveSubscription";
import { cn } from "@/lib/utils";

import { STORAGE_PLAN_CARD, STORAGE_PLAN_HEADING, STORAGE_PLAN_MONO, paidWithText } from "./storagePlan";

/** One tab of the card: its name, its quiet line on the right, its body. */
export interface PaymentsTab {
  value: string;
  label: string;
  /** The line on the right of the head. The history's is how the plan is paid. */
  note?: string;
  body: ReactNode;
}

/**
 * How the plan is paid, on the right of the History tab. Nothing until the
 * plan is read: "No payment method yet" would be a guess while it loads, and
 * wrong when it fails.
 */
const PaidWithLine: FC = () => {
  const { data: subscription } = useDriveSubscription();
  if (!subscription) return null;
  return (
    <p className={cn(STORAGE_PLAN_MONO, "truncate text-drive-text-stat")}>
      {paidWithText(subscription)}
    </p>
  );
};

/**
 * Drive web's Payments card, at the foot of the page: a head with the tabs
 * (or the one tab's name) and a quiet line on the right, then the tab's
 * table. History lists the plan's charges; more tabs are handed in.
 */
const PaymentsCard: FC<{ extraTabs?: PaymentsTab[]; className?: string }> = ({
  extraTabs = [],
  className,
}) => {
  const tabs: PaymentsTab[] = [
    { value: "history", label: "History", body: <DriveSubscriptionHistory /> },
    ...extraTabs,
  ];
  const [active, setActive] = useState("history");
  const current = tabs.find((tab) => tab.value === active) ?? tabs[0];

  return (
    <section
      id="payments"
      aria-label="Payments"
      className={cn(STORAGE_PLAN_CARD, "scroll-mt-4 overflow-hidden", className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 px-4 py-3">
        {tabs.length > 1 ? (
          <SegmentedControl
            tabs
            ariaLabel="Payments"
            options={tabs.map(({ value, label }) => ({ value, label }))}
            value={current.value}
            onChange={setActive}
            fitLabels
          />
        ) : (
          <h2 className={STORAGE_PLAN_HEADING}>{current.label}</h2>
        )}
        <div className="flex min-w-0 items-center gap-3">
          {current.value === "history" ? (
            <PaidWithLine />
          ) : current.note ? (
            <p className={cn(STORAGE_PLAN_MONO, "truncate text-drive-text-stat")}>{current.note}</p>
          ) : null}
        </div>
      </div>
      <div role={tabs.length > 1 ? "tabpanel" : undefined}>{current.body}</div>
    </section>
  );
};

export default PaymentsCard;
