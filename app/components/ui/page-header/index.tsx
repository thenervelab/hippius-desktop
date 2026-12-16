"use client";

import React from "react";
import PlanChip from "@/components/ui/plan-chip";
import PlanActionButton from "@/components/ui/plan-chip/PlanActionButton";
import { usePlanActionView } from "@/components/ui/plan-chip/usePlanActionView";
import { cn } from "@/app/lib/utils";

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  className?: string;
  hideStats?: boolean;
  infoTooltip?: React.ReactNode;
  /** Right-aligned actions on the title row. Unlike the stats card (xl-only,
   *  and hidden by `hideStats`), these render at every width — the Drive page
   *  hides the stats card, so this is its only header action slot. */
  actions?: React.ReactNode;
}

const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  className,
  hideStats = false,
  infoTooltip,
  actions,
}) => {
  // Drop the cell, not just its button: an account with a healthy plan has
  // nothing to be offered, and the padded cell left behind ended the card
  // in a strip of empty space.
  const hasPlanAction = usePlanActionView() !== null;

  return (
    <div
      className={cn(
        "flex items-center justify-between gap-3.5 px-3 pb-3 flex-wrap",
        "shadow-[0px_1px_0px_0px_white] dark:shadow-[0px_1px_0px_0px_rgba(255,255,255,0.03)]",
        className,
      )}
    >
      {/* Left: title + optional subtitle */}
      <div className="flex flex-col gap-0.5">
        <div className="flex gap-2">
          <h1 className="text-[24px] font-medium leading-8 text-grey-10 dark:text-white">
            {title}
          </h1>
          {infoTooltip && (
            <div className="animate-fade-in-from-b-0.3 opacity-0 flex items-center shrink-0">
              {infoTooltip}
            </div>
          )}
        </div>
        {subtitle && (
          <p
            className="text-[16px] font-medium leading-[22px] text-grey-dark-800 dark:text-drive-text-muted"
            style={{ letterSpacing: "-0.32px" }}
          >
            {subtitle}
          </p>
        )}
      </div>

      {actions && <div className="flex items-center gap-2">{actions}</div>}

      {/* ─── Right: Active Plan card ─── */}
      {!hideStats && (
        <div className="hidden xl:flex items-stretch rounded-lg overflow-hidden w-fit border border-grey-light-500 bg-grey-light-600 dark:border-black-300 dark:bg-black-primary-bg">
          <div className="flex flex-col items-start justify-center py-3 px-4">
            {/* Shared chip: plan → credits → none, decided by
                get_storage_overview.source — identical to the home header
                and the home cards, with a skeleton until it settles. */}
            <PlanChip />
          </div>
          {/* Was an unconditional "Subscription Plans" button, shown even
              to accounts already on a plan. Now it offers what the account
              actually needs, and nothing when it needs nothing. */}
          {hasPlanAction && (
            <div className="flex items-center pr-4">
              <PlanActionButton variant="raised" />
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default PageHeader;
