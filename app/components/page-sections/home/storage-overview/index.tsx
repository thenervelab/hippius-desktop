"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";

import { toast } from "sonner";

import { RefreshButton } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { isLoadError, loadFailureCopy } from "@/app/lib/utils/errorUtils";
import { nextSkeletonState } from "@/lib/utils/skeletonGate";
import { cn } from "@/app/lib/utils";
import {
  useFileTypeSummary,
  useSourceSummary,
} from "@/app/lib/hooks/api/useDriveSummaries";
import SegmentedControl from "@/components/ui/SegmentedControl";

import { BILLING_ROUTE } from "@/app/lib/routes";
import UsageBars, { type UsageBucket } from "./UsageBars";
import {
  getPlanView,
  getCapacitySourceLabel,
  getStorageOverviewView,
  getUsedBytesDisplay,
  NO_PLAN_DESCRIPTION,
  NO_PLAN_TITLE,
} from "./storageOverviewState";

type BreakdownView = "types" | "sources";

const BREAKDOWN_VIEWS = [
  { value: "types", label: "File types" },
  { value: "sources", label: "Upload sources" },
] as const;

/**
 * The simple storage card: bytes used against the effective capacity —
 * the subscription plan's allowance, or the free tier's when there is no
 * plan. The decision comes from Rust (`get_storage_overview.source`); the
 * footer names the source so the free allowance is never mistaken for a
 * paid plan.
 */
const StorageOverviewCard: React.FC<{ className?: string }> = ({
  className,
}) => {
  const {
    data: overview,
    isLoading,
    isError,
    error,
    isFetching,
    refetch,
  } = useStorageOverview();

  // Skeleton latches to the FIRST settle and never re-shows on background
  // refetches (poll cadence), mirroring the old cards' anti-flicker gate.
  const settledRef = useRef(false);
  const gate = nextSkeletonState(settledRef.current, isLoading);
  settledRef.current = gate.settled;

  const [isRefreshing, setIsRefreshing] = useState(false);
  const handleRefresh = useCallback(async () => {
    if (isRefreshing || isFetching) return;
    setIsRefreshing(true);
    try {
      await refetch();
      toast.success("Storage refreshed successfully!");
    } catch (error) {
      console.error("Failed to refresh storage:", error);
      toast.error("Failed to refresh storage");
    } finally {
      setIsRefreshing(false);
    }
  }, [isRefreshing, isFetching, refetch]);

  // A boot-gap "no session yet" rejection (e.g. mid account switch) is not a
  // failure: with nothing cached, hold the skeleton rather than flash an
  // error card or a "no plan" state until the next fetch lands.
  const showError = isLoadError(isError, error);
  const showSkeleton =
    gate.showSkeleton || (isError && !showError && !overview);

  const view = getStorageOverviewView({
    showSkeleton,
    isError: showError,
    source: overview?.source,
  });

  // The same decision the Plan card made, from the same fetch: a held plan
  // is managed, the free tier is upgraded. Anything else (error, unknown
  // source) offers nothing rather than guessing at a route.
  const planView = getPlanView({
    showSkeleton,
    isError: showError,
    source: overview?.source,
  });

  const usedDisplay = overview
    ? getUsedBytesDisplay(overview.usedPending, overview.usedBytes)
    : null;

  // Both summaries are fetched, not just the visible one: they are two
  // cached counter reads, and fetching on toggle would make the switch wait
  // on the network.
  const [breakdown, setBreakdown] = useState<BreakdownView>("types");
  const types = useFileTypeSummary();
  const sources = useSourceSummary();
  const query = breakdown === "types" ? types : sources;

  const buckets: UsageBucket[] = useMemo(
    () =>
      breakdown === "types"
        ? [
            { key: "images", label: "Images", colorClass: "bg-drive-usage-images", count: types.data?.images ?? 0 },
            { key: "videos", label: "Videos", colorClass: "bg-drive-usage-videos", count: types.data?.videos ?? 0 },
            { key: "docs", label: "Docs", colorClass: "bg-drive-usage-docs", count: types.data?.docs ?? 0 },
            { key: "others", label: "Others", colorClass: "bg-drive-usage-others", count: types.data?.others ?? 0 },
          ]
        : [
            { key: "desktop", label: "Desktop", colorClass: "bg-drive-usage-desktop", count: sources.data?.desktop ?? 0 },
            { key: "console", label: "Console", colorClass: "bg-drive-usage-web", count: sources.data?.console ?? 0 },
            { key: "mobile", label: "Mobile", colorClass: "bg-drive-usage-mobile", count: sources.data?.mobile ?? 0 },
            {
              key: "other",
              label: "Other",
              colorClass: "bg-drive-usage-others",
              count: sources.data?.other ?? 0,
              detail: "Uploaded before tracking began.",
            },
          ],
    [breakdown, types.data, sources.data],
  );

  // In every state but the skeleton: after a failed load it is the way back.
  const refreshButton = (
    <RefreshButton
      onClick={handleRefresh}
      refetching={isRefreshing}
      ariaLabel="Refresh storage"
    />
  );

  return (
    <div
      className={cn(
        "@container",
        "flex w-full flex-col rounded-lg border border-drive-border bg-drive-surface shadow-bevel",
        className,
      )}
    >
      <div className="flex w-full flex-col gap-4 px-5 py-5">
        {view === "skeleton" && (
          <div className="flex items-center justify-between">
            <div
              className="h-[30px] w-[180px] animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none"
              aria-label="Loading storage"
            />
            <div
              className="h-7 w-[65px] animate-pulse rounded-md bg-drive-skeleton motion-reduce:animate-none"
              aria-hidden="true"
            />
          </div>
        )}

        {view === "error" && (
          // A failed fetch must NOT read as a real "0 B of 0 B" (the same
          // rule as the old credits card, audit M-16).
          <div className="flex items-start justify-between gap-3">
            <div role="alert" className="flex min-w-0 flex-col items-start gap-1">
              <p className="text-body-02 text-drive-text">Couldn&apos;t load storage</p>
              <p className="text-body-04 text-drive-text-muted">
                {loadFailureCopy(error)}
              </p>
            </div>
            {refreshButton}
          </div>
        )}

        {/* No capacity at all. Quiet: the banner above the card carries the
            alarm and the reason, and a full bar here would claim the
            account had used storage it never had. */}
        {view === "no-plan" && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-col items-start gap-1">
              <p className="text-body-02 text-drive-text">{NO_PLAN_TITLE}</p>
              <p className="text-body-04 text-drive-text-muted">
                {NO_PLAN_DESCRIPTION}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              {refreshButton}
              <Button asLink href={BILLING_ROUTE} variant="accent" size="mini">
                Get Storage
              </Button>
            </div>
          </div>
        )}

        {view === "usage" && overview && (
          <>
            {/* Wraps rather than squeezes: over the plan the aside is a
                sentence ("617.82 GB over your plan"), and the figure must
                never break across two lines. */}
            <div
              data-testid="storage-usage-row"
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2"
            >
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="whitespace-nowrap text-title text-drive-text">
                  {usedDisplay?.kind === "pending"
                    ? "Updating…"
                    : overview.usedDisplay}
                </span>
                <span className="whitespace-nowrap text-body-03 text-drive-text-muted">
                  of {overview.totalDisplay} used
                </span>
              </div>
              <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
                {overview.overDisplay ? (
                  <span
                    data-testid="storage-usage-aside"
                    className="whitespace-nowrap text-body-04 text-drive-danger"
                  >
                    {overview.overDisplay}
                  </span>
                ) : null}
                <SegmentedControl
                  size="compact"
                  ariaLabel="Break the drive down by"
                  options={BREAKDOWN_VIEWS}
                  value={breakdown}
                  onChange={setBreakdown}
                />
                {refreshButton}
                {planView === "plan" || planView === "free" ? (
                  <Button
                    asLink
                    href={BILLING_ROUTE}
                    variant="accent"
                    size="mini"
                  >
                    {planView === "plan" ? "Manage" : "Upgrade"}
                  </Button>
                ) : null}
              </div>
            </div>

            <UsageBars
              buckets={buckets}
              isLoading={query.isLoading}
              isError={query.isError}
              ariaLabel={
                breakdown === "types"
                  ? "Files by type"
                  : "Files by where they were uploaded from"
              }
            />

            {/* Name the source: the free tier's allowance must never be
                mistaken for a paid plan. */}
            <p className="truncate text-body-04 text-drive-text-muted">
              {getCapacitySourceLabel(overview.source, overview.plan?.name)}
              {" · "}
              {overview.freeDisplay} free
            </p>
          </>
        )}
      </div>
    </div>
  );
};

export default StorageOverviewCard;
