"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useRef } from "react";

import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { getPlanActionView } from "@/components/ui/plan-chip/planActionView";
import {
  getPlanHeading,
  getPlanView,
} from "@/components/page-sections/home/storage-overview/storageOverviewState";
import { cn } from "@/lib/utils";
import { nextSkeletonState } from "@/lib/utils/skeletonGate";

/**
 * The plan in the top bar: its name, and the one thing the account is
 * offered (Upgrade or Top up) when Rust says it needs it.
 *
 * It reads the same `get_storage_overview` decision as the plan chip on the
 * pages: the heading from `getPlanView` and `getPlanHeading`, the button
 * from `getPlanActionView`. Nothing here decides an offer.
 */
const TopBarPlanChip: React.FC = () => {
  const { data: overview, isLoading, isError } = useStorageOverview();

  const settledRef = useRef(false);
  const gate = nextSkeletonState(settledRef.current, isLoading);
  settledRef.current = gate.settled;

  const planView = getPlanView({
    showSkeleton: gate.showSkeleton,
    isError,
    source: overview?.source,
  });
  const pathname = usePathname();
  const offered = getPlanActionView(overview?.planAction);
  // On the page the button would open, it would only link to itself.
  const action = offered && pathname?.startsWith(offered.href) ? null : offered;

  // A plan that could not be read is left out: any name here would be a guess.
  if (isError && !overview) return null;

  return (
    <div
      className={cn(
        "flex h-9 shrink-0 items-center gap-3 rounded-lg border border-drive-method bg-grey-light-600 py-px pl-[9px] dark:border-drive-border dark:bg-drive-muted",
        // The design's width holds the name and its button. With no button
        // the chip fits the name: a wide pill with nothing on its right
        // reads as an empty field.
        action ? "min-w-[235px] pr-px" : "pr-[9px]",
      )}
      data-testid="topbar-plan-chip"
    >
      <span className="flex items-center gap-1">
        <span
          aria-hidden
          className="grid size-4 shrink-0 place-items-center rounded-full bg-drive-accent-soft"
        >
          <span className="size-[7px] rounded-full bg-drive-accent-deep dark:bg-drive-accent" />
        </span>
        {planView === "skeleton" ? (
          <span
            className="h-[18px] w-20 animate-pulse rounded bg-drive-skeleton"
            aria-label="Loading plan"
          />
        ) : (
          <span className="whitespace-nowrap font-mono text-[12px] font-medium uppercase leading-5 tracking-[-0.24px] text-drive-accent-deep">
            {planView === "none" ? "No plan" : getPlanHeading(planView, overview?.plan?.name)}
          </span>
        )}
      </span>
      {action ? (
        <Link
          href={action.href}
          className="ml-auto flex h-8 items-center rounded-md bg-drive-accent-soft px-4 text-[14px] font-medium leading-5 tracking-[-0.28px] text-drive-accent-link outline-none transition-colors hover:bg-drive-accent/30 focus-visible:ring-2 focus-visible:ring-drive-accent"
        >
          {action.label}
        </Link>
      ) : null}
    </div>
  );
};

export default TopBarPlanChip;
