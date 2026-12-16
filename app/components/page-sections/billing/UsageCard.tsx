"use client";

import React, { useMemo, useRef } from "react";

import { Button } from "@/components/ui/button";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { useFileTypeSummary } from "@/app/lib/hooks/api/useDriveSummaries";
import { isLoadError, loadFailureCopy } from "@/app/lib/utils/errorUtils";
import { nextSkeletonState } from "@/lib/utils/skeletonGate";
import { cn } from "@/app/lib/utils";
import UsageBars, {
  type UsageBucket,
} from "@/components/page-sections/home/storage-overview/UsageBars";
import {
  getCapacitySourceLabel,
  getStorageOverviewView,
  getUsedBytesDisplay,
  NO_PLAN_DESCRIPTION,
  NO_PLAN_TITLE,
} from "@/components/page-sections/home/storage-overview/storageOverviewState";

/**
 * How full the plan is and what the drive is made of: the used figure, the
 * file type bars and the plan the capacity comes from. The way to a plan is
 * the plans below, so this card carries no upgrade button of its own.
 */
const UsageCard: React.FC<{ className?: string }> = ({ className }) => {
  const {
    data: overview,
    isLoading,
    isError,
    error,
    isFetching,
    refetch,
  } = useStorageOverview();
  const types = useFileTypeSummary();

  // The skeleton latches to the first settle, as on the Overview card.
  const settledRef = useRef(false);
  const gate = nextSkeletonState(settledRef.current, isLoading);
  settledRef.current = gate.settled;

  const showError = isLoadError(isError, error);
  const showSkeleton =
    gate.showSkeleton || (isError && !showError && !overview);
  const view = getStorageOverviewView({
    showSkeleton,
    isError: showError,
    source: overview?.source,
  });
  const usedDisplay = overview
    ? getUsedBytesDisplay(overview.usedPending, overview.usedBytes)
    : null;

  const buckets: UsageBucket[] = useMemo(
    () => [
      { key: "images", label: "Images", colorClass: "bg-drive-usage-images", count: types.data?.images ?? 0 },
      { key: "videos", label: "Videos", colorClass: "bg-drive-usage-videos", count: types.data?.videos ?? 0 },
      { key: "docs", label: "Docs", colorClass: "bg-drive-usage-docs", count: types.data?.docs ?? 0 },
      { key: "others", label: "Others", colorClass: "bg-drive-usage-others", count: types.data?.others ?? 0 },
    ],
    [types.data],
  );

  return (
    <section
      aria-label="Storage used"
      className={cn(
        "flex min-w-0 flex-col gap-4 rounded-lg border border-drive-border bg-drive-overlay px-5 pb-[14px] pt-[18px] shadow-bevel",
        className,
      )}
    >
      {view === "skeleton" && (
        <div
          aria-label="Loading storage"
          className="h-[30px] w-[180px] animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none"
        />
      )}

      {view === "error" && (
        <div className="flex items-start justify-between gap-3">
          <div role="alert" className="flex min-w-0 flex-col gap-1">
            <p className="text-body-02 text-drive-text">
              Couldn&apos;t load storage
            </p>
            <p className="text-body-04 text-drive-text-muted">
              {loadFailureCopy(error)}
            </p>
          </div>
          <Button
            variant="secondary"
            size="compact"
            className="shrink-0"
            onClick={() => void refetch()}
            disabled={isFetching}
          >
            Try again
          </Button>
        </div>
      )}

      {view === "no-plan" && (
        <div className="flex flex-col gap-1">
          <p className="text-body-02 text-drive-text">{NO_PLAN_TITLE}</p>
          <p className="text-body-04 text-drive-text-muted">
            {NO_PLAN_DESCRIPTION}
          </p>
        </div>
      )}

      {view === "usage" && overview && (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <div className="flex min-w-0 items-baseline gap-1.5">
              <span className="whitespace-nowrap text-title text-drive-text">
                {usedDisplay?.kind === "pending"
                  ? "Updating…"
                  : overview.usedDisplay}
              </span>
              <span className="whitespace-nowrap text-body-03 text-grey-dark-800 dark:text-drive-text-muted">
                of {overview.totalDisplay} used
              </span>
            </div>
            {overview.overDisplay ? (
              <span className="whitespace-nowrap text-body-04 text-drive-danger">
                {overview.overDisplay}
              </span>
            ) : null}
          </div>

          <UsageBars
            buckets={buckets}
            isLoading={types.isLoading}
            isError={types.isError}
            ariaLabel="Files by type"
            usedShare={overview.usedPending ? 0 : overview.percent / 100}
            // The card is twice as wide as the Overview's: more bars keep each as thin.
            barCount={60}
          />

          <p className="truncate text-body-04 text-drive-text-muted">
            {getCapacitySourceLabel(overview.source, overview.plan?.name)}
            {" · "}
            {overview.freeDisplay} free
          </p>
        </>
      )}
    </section>
  );
};

export default UsageCard;
