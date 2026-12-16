"use client";

import type { FC } from "react";

import { Button } from "@/components/ui/button";
import { CheckCircle2 } from "lucide-react";
import {
  formatPlanPrice,
  formatPlanStorage,
  hasSharedTeamDrive,
  MOST_POPULAR_PLAN_CODE,
  type DrivePlan,
} from "@/lib/types/drive-plans";
import CustomTooltip2 from "@/components/ui/CustomTooltip2";
import { cn } from "@/lib/utils";

/** What the button on a card does, decided by the section and passed down. */
export type DrivePlanAction =
  | "current"
  | "subscribe"
  | "upgrade"
  | "downgrade"
  | "cancel"
  /**
   * The free tier, for an account that is on a PAID plan. Not "current" —
   * that would put two cards on the page both claiming to be the one in
   * use — and not an action either: the way back to free is cancelling
   * the paid plan, on the paid plan's own card.
   */
  | "default"
  | "none";

export interface DrivePlanCardProps {
  plan: DrivePlan;
  action: DrivePlanAction;
  isCurrent: boolean;
  isBusy: boolean;
  disabled?: boolean;
  /** Disables the action and says why, on hover. */
  disabledReason?: string;
  onAction: () => void;
}

const ACTION_LABEL: Record<DrivePlanAction, string> = {
  current: "Current Plan",
  subscribe: "Subscribe",
  upgrade: "Upgrade",
  downgrade: "Downgrade",
  cancel: "Cancel subscription",
  default: "Default Plan",
  none: "Current Plan",
};

const BUSY_LABEL: Record<DrivePlanAction, string> = {
  current: "Current Plan",
  subscribe: "Subscribing…",
  upgrade: "Upgrading…",
  downgrade: "Downgrading…",
  cancel: "Cancelling…",
  default: "Default Plan",
  none: "Current Plan",
};

/**
 * One plan as a card: the name, the price, what it holds, what it does, and
 * one button.
 */
const DrivePlanCard: FC<DrivePlanCardProps> = ({
  plan,
  action,
  isCurrent,
  isBusy,
  disabled,
  disabledReason,
  onAction,
}) => {
  const isInert = action === "current" || action === "none" || action === "default";
  const isCancel = action === "cancel";
  const storage = formatPlanStorage(plan.storage_bytes);
  // `pending` greys a line and explains it as coming soon, for a perk a
  // plan includes before it can be used. Shared drives are live, so their
  // line reads as available, and says how many people a drive can hold
  // when Rust sent the number.
  const features: { label: string; pending?: boolean }[] = [
    // A free plan never renews, so it does not claim to.
    ...(plan.is_free ? [] : [{ label: "Automatic renewal" }]),
    ...(hasSharedTeamDrive(plan) ? [{ label: sharedDriveLine(plan.included_people) }] : []),
    {
      label: plan.is_free
        ? "Upgrade whenever you need more"
        : "Change or cancel anytime",
    },
  ];

  return (
    <article
      aria-current={isCurrent ? "true" : undefined}
      aria-label={`${plan.name} plan`}
      className={cn(
        "flex min-w-0 flex-col gap-3 rounded-panel border bg-drive-surface p-4",
        // The popular plan's heavier line is drawn inside the 1px border, so
        // its content starts where every other card's does.
        plan.code === MOST_POPULAR_PLAN_CODE
          ? "border-drive-accent ring-[0.5px] ring-inset ring-drive-accent"
          : "border-drive-border",
      )}
    >
      {/* A fixed height: a pill beside the name never pushes this card's
          price below its neighbours'. */}
      <div className="flex h-6 items-center justify-between gap-2">
        <p className="min-w-0 truncate text-body-03 text-drive-text-menu">
          {plan.name}
        </p>
        {plan.code === MOST_POPULAR_PLAN_CODE ? (
          <span className="shrink-0 whitespace-nowrap rounded-full bg-drive-accent/10 px-2 py-[3px] text-body-04 text-drive-accent-link">
            Most popular
          </span>
        ) : null}
      </div>

      <p className="flex items-baseline gap-1">
        <span className="text-[28px] font-semibold leading-[34px] tracking-[-0.56px] tabular-nums text-drive-text-menu">
          {formatPlanPrice(plan)}
        </span>
        {plan.is_free ? null : (
          <span className="text-[13px] leading-[18px] text-drive-text-stat">
            /Mo
          </span>
        )}
      </p>

      {/* Storage only: the price above already states the cost. */}
      <p className="font-mono text-mono-stat uppercase text-drive-text-account">
        {storage} storage
      </p>

      <hr className="border-drive-border" />

      <ul className="flex flex-1 flex-col gap-1.5">
        {features.map((line) => {
          const body = (
            <>
              <CheckCircle2
                aria-hidden
                className={cn(
                  "mt-px size-3.5 shrink-0",
                  line.pending ? "text-drive-text-stat" : "text-drive-success",
                )}
              />
              <span
                className={cn(
                  "min-w-0 text-[13px] leading-[17px]",
                  line.pending
                    ? "text-drive-text-stat"
                    : "text-drive-text-account",
                )}
              >
                {line.label}
              </span>
            </>
          );

          if (!line.pending) {
            return (
              <li key={line.label} className="flex items-start gap-2">
                {body}
              </li>
            );
          }

          // Grey alone does not say why the line is dimmed, so the row is
          // the tooltip trigger, focusable so the reason is reachable by
          // keyboard.
          return (
            <li key={line.label}>
              <CustomTooltip2 tooltipContent="Coming soon">
                <span
                  tabIndex={0}
                  className="flex cursor-help items-start gap-2"
                >
                  {body}
                  <span className="sr-only">, coming soon</span>
                </span>
              </CustomTooltip2>
            </li>
          );
        })}
      </ul>

      <Button
        variant={
          action === "subscribe" || action === "upgrade"
            ? "primary"
            : isInert
              ? "soft"
              : "secondary"
        }
        size="compact"
        className={cn(
          "w-full",
          isCancel && "text-drive-danger",
          // A state, not an action (Current Plan): flat grey, quiet text.
          isInert && "text-drive-text-stat shadow-none disabled:opacity-100",
        )}
        title={disabledReason}
        onClick={onAction}
        disabled={isInert || isBusy || disabled || !!disabledReason}
      >
        {isBusy ? BUSY_LABEL[action] : ACTION_LABEL[action]}
      </Button>
    </article>
  );
};

/**
 * The shared drive perk, with the people a drive holds when known: "Share a
 * drive with up to 8 people". The owner is not one of them.
 */
export function sharedDriveLine(includedPeople: number | undefined): string {
  if (!includedPeople || includedPeople <= 0) return "Shared team drive";
  return `Share a drive with up to ${includedPeople} ${includedPeople === 1 ? "person" : "people"}`;
}

export default DrivePlanCard;
