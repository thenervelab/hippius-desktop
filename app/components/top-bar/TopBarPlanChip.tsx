"use client";

import Link from "next/link";
import { useRef } from "react";

import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { getPlanActionView } from "@/components/ui/plan-chip/planActionView";
import {
  getPlanHeading,
  getPlanView,
} from "@/components/page-sections/home/storage-overview/storageOverviewState";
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
  const action = getPlanActionView(overview?.planAction);

  return (
    <div
      className="flex h-9 shrink-0 items-center gap-3 rounded-lg border border-drive-border bg-drive-muted py-0.5 pl-2.5 pr-0.5"
      data-testid="topbar-plan-chip"
    >
      <span className="flex items-center gap-2">
        <span
          aria-hidden
          className="grid size-4 shrink-0 place-items-center rounded-full bg-drive-accent-soft"
        >
          <span className="size-1.5 rounded-full bg-drive-accent" />
        </span>
        {planView === "skeleton" ? (
          <span
            className="h-[18px] w-20 animate-pulse rounded bg-drive-skeleton"
            aria-label="Loading plan"
          />
        ) : (
          <span className="whitespace-nowrap font-mono text-[12px] font-medium uppercase leading-5 tracking-[-0.24px] text-drive-accent">
            {getPlanHeading(planView, overview?.plan?.name)}
          </span>
        )}
      </span>
      {action ? (
        <Link
          href={action.href}
          className="ml-auto rounded-md bg-drive-accent-soft px-4 py-1.5 text-[14px] font-medium leading-5 tracking-[-0.28px] text-drive-accent-link transition-colors hover:bg-drive-accent-soft/80"
        >
          {action.label}
        </Link>
      ) : null}
    </div>
  );
};

export default TopBarPlanChip;
