"use client";

import React, { useMemo, useRef } from "react";

import { Button } from "@/components/ui/button";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { useFileTypeSummary } from "@/app/lib/hooks/api/useDriveSummaries";
import { isLoadError, loadFailureDetail } from "@/app/lib/utils/errorUtils";
import { nextSkeletonState } from "@/lib/utils/skeletonGate";
import { cn } from "@/app/lib/utils";
import { trimSizeZeros } from "@/app/lib/utils/trimSizeZeros";
import useDrivePlans from "@/lib/hooks/api/useDrivePlans";
import { useDriveSubscription } from "@/lib/hooks/api/useDriveSubscription";
import { STORAGE_PLAN_CARD, scrollToPlans, usageOffer } from "./storagePlan";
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
 * file type bars (the whole row is the drive's files by kind, as on the
 * Overview and Drive web; the figure says how full the plan is) and the plan
 * the capacity comes from. As on Drive web, its
 * button (Subscribe, or Upgrade while a bigger plan exists) scrolls to the
 * plans below rather than opening anything of its own.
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
  const { data: subscription } = useDriveSubscription();
  const { data: plans } = useDrivePlans();
  const offer = usageOffer(subscription, plans);
  const offerButton = offer ? (
    <Button variant="accent" size="mini" className="shrink-0" onClick={scrollToPlans}>
      {offer}
    </Button>
  ) : null;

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
        STORAGE_PLAN_CARD,
        "flex min-w-0 flex-col justify-between gap-5 px-4 pb-3 pt-4 sm:px-5",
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
            {loadFailureDetail(error) && (
              <p className="text-body-04 text-drive-text-muted">{loadFailureDetail(error)}</p>
            )}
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
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <p className="text-body-02 text-drive-text">{NO_PLAN_TITLE}</p>
            <p className="text-body-04 text-drive-text-muted">
              {NO_PLAN_DESCRIPTION}
            </p>
          </div>
          {offerButton}
        </div>
      )}

      {view === "usage" && overview && (
        <>
          <div className="flex min-h-[30px] flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <div className="flex min-w-0 items-baseline gap-1.5">
              {/* Drive web's quota line: the figure at 16px, the rest quiet. */}
              <span className="whitespace-nowrap text-body-02 text-drive-text">
                {usedDisplay?.kind === "pending"
                  ? "Updating…"
                  : trimSizeZeros(overview.usedDisplay)}
              </span>
              <span className="whitespace-nowrap text-body-03 text-drive-text-muted">
                of {trimSizeZeros(overview.totalDisplay)} used
              </span>
            </div>
            <div className="ml-auto flex items-center gap-2">
              {overview.overDisplay ? (
                <span className="whitespace-nowrap text-body-04 text-drive-danger">
                  {overview.overDisplay}
                </span>
              ) : null}
              {offerButton}
            </div>
          </div>

          <UsageBars
            buckets={buckets}
            isLoading={types.isLoading}
            isError={types.isError}
            ariaLabel="Files by type"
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
