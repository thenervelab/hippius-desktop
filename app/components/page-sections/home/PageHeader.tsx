"use client";

import { FC, ReactNode } from "react";

import PlanChip from "@/components/ui/plan-chip";
import PlanActionButton from "@/components/ui/plan-chip/PlanActionButton";
import { usePlanActionView } from "@/components/ui/plan-chip/usePlanActionView";
import { cn } from "@/app/lib/utils";

interface PageHeaderProps {
  title?: string;
  subtitle?: string;
  infoButton?: ReactNode;
  showTopUpCredits?: boolean;
  /**
   * Whether the header carries the plan card at all.
   *
   * Off on the Overview page: the Storage and Plan cards directly below it
   * already state the plan, the usage and the way to change it, so a third
   * copy in the header said nothing new and competed with the two that
   * have room to say it properly.
   */
  showPlanCard?: boolean;
  /** When provided, replaces the default right-side block (Active Plan
   * chip + Top-up button) with the supplied node. Used by the Referrals
   * page for its referral link block. */
  rightSlot?: ReactNode;
}

const PageHeader: FC<PageHeaderProps> = ({
  title = "Welcome to Hippius Drive",
  subtitle = "Your files, encrypted, always yours.",
  infoButton,
  showTopUpCredits = true,
  showPlanCard = true,
  rightSlot,
}) => {
  // The cell exists only when there is something to put in it. The caller's
  // `showTopUpCredits` says whether this PAGE wants a CTA at all (Billing
  // does not — it is where you would act); Rust says whether this ACCOUNT
  // needs one. A healthy plan used to leave the padded cell behind with the
  // button gone, ending the card in a strip of empty space.
  // Called unconditionally — `showTopUpCredits && usePlanActionView()`
  // would skip the hook on the pages that pass false.
  const planAction = usePlanActionView();
  const showAction = showTopUpCredits && planAction !== null;

  return (
    // The compact plan card (Active Plan + Top-up) fits beside the title at
    // practically any width/zoom, so this is a wrapping flex row: the card
    // only drops below the title when there is genuinely no room.
    <div className="flex flex-wrap items-center justify-between gap-4 mt-3">
      <div className="flex flex-col items-start justify-center gap-0.5 px-1">
        <div className="flex items-center gap-2">
          <p className="text-[24px] font-medium leading-8 text-black-700 dark:text-white">
            {title}
          </p>
          {infoButton}
        </div>
        <p className="text-[16px] font-medium leading-[22px] tracking-[-0.32px] text-grey-dark-800">
          {subtitle}
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
      {rightSlot ? (
        <div className="flex items-center justify-end">{rightSlot}</div>
      ) : showPlanCard ? (
      <div
        className={cn(
          "flex items-stretch rounded-[8px]",
          "border border-grey-light-500 bg-grey-light-600",
          "dark:border-black-300 dark:bg-black-primary-bg",
          showAction ? "gap-3.5 px-3.5" : "px-0",
          // Content-sized so justify-between pushes it to the right edge.
          "w-fit",
        )}
      >
        <div className="flex flex-1 min-w-0 items-stretch">
          {/* Active plan section, border-r only when the top-up button is
              visible. */}
          <div
            className={cn(
              "flex flex-col items-start justify-center gap-[3px] py-[11px] dark:border-black-500",
              "flex-none",
              // NO left padding of our own when the top-up button shows: the
              // outer card's px-3.5 already provides the intended 14px inset.
              showAction ? "border-r border-grey-dark-100 pr-4" : "pl-5 pr-3.5",
            )}
          >
            {/* Shared chip: plan → credits → none, decided by
                get_storage_overview.source (same fetch as the home cards). */}
            <PlanChip />
          </div>
        </div>

        {showAction && (
          <div className="flex shrink-0 items-center py-[11px] pr-3.5">
            {/* What this offers depends on the account: Upgrade on the free
                tier or a plan filling up, Top up Credits only for a
                credits-funded plan that cannot cover its renewal, and
                nothing at all for a healthy plan. Decided in Rust. */}
            <PlanActionButton />
          </div>
        )}
      </div>
      ) : null}
      </div>
    </div>
  );
};

export default PageHeader;
