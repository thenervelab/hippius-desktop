"use client";

import type { FC } from "react";

import type { DrivePlan } from "@/lib/types/drive-plans";
import { cn } from "@/lib/utils";

import DrivePlanCard, { type DrivePlanAction, type DrivePlanCardProps } from "./DrivePlanCard";

/**
 * The grid's columns for so many plans, so no plan is ever left alone on a
 * row: five fill a row of five or split three and two, four fill a row of
 * four or split two and two. auto-fit would leave the last one alone at a
 * laptop's width or in a narrow window.
 *
 * Keyed on the content area's width (the page's `@container`), not the
 * window's: the same window is 263px narrower with the full sidebar open
 * than with the rail. The loading cards use it too, so the page does not
 * jump from one grid to another when the plans arrive.
 */
export function plansGridColumns(count: number): string {
  // Two columns would leave the fifth alone, so five go from one to three.
  if (count === 5) return "grid-cols-1 @xl:grid-cols-3 @6xl:grid-cols-5";
  if (count === 4) return "grid-cols-1 @lg:grid-cols-2 @4xl:grid-cols-4";
  return "[grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]";
}

/**
 * The row of plan cards, shared by the plans page and the empty Drive so
 * the two surfaces cannot draw the same plans two different ways. Wraps to
 * as many columns as fit at the card's minimum width.
 */
const DrivePlansGrid: FC<{
  plans: DrivePlan[];
  actionFor: (plan: DrivePlan) => DrivePlanAction;
  disabledReasonFor?: (
    plan: DrivePlan,
    action: DrivePlanAction,
  ) => string | undefined;
  busyPlanCode?: string | null;
  disabled?: boolean;
  currentCode: string;
  onAction: (plan: DrivePlan, action: DrivePlanAction) => void;
  /** More for one card: its pill, its menu's Switch payment and Update card. */
  extraFor?: (
    plan: DrivePlan,
    action: DrivePlanAction,
  ) => Pick<DrivePlanCardProps, "badge" | "badgeTone" | "onSwitchPayment" | "onUpdateCard">;
  className?: string;
}> = ({
  plans,
  actionFor,
  disabledReasonFor,
  busyPlanCode,
  disabled,
  currentCode,
  onAction,
  extraFor,
  className,
}) => (
  <div
    className={cn("grid gap-3", plansGridColumns(plans.length), className)}
  >
    {plans.map((plan) => {
      const action = actionFor(plan);
      return (
        <DrivePlanCard
          key={plan.code}
          plan={plan}
          plans={plans}
          action={action}
          isCurrent={plan.code === currentCode}
          isBusy={busyPlanCode === plan.code}
          disabled={disabled && busyPlanCode !== plan.code}
          disabledReason={disabledReasonFor?.(plan, action)}
          onAction={() => onAction(plan, action)}
          {...extraFor?.(plan, action)}
        />
      );
    })}
  </div>
);

export default DrivePlansGrid;
