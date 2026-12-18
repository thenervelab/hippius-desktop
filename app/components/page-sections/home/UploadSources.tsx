"use client";

import { useMemo, useRef, type FC } from "react";

import { cn } from "@/app/lib/utils";
import { useSourceSummary } from "@/app/lib/hooks/api/useDriveSummaries";
import { isLoadError, loadFailureDetail } from "@/app/lib/utils/errorUtils";
import { nextSkeletonState } from "@/lib/utils/skeletonGate";
import { Button } from "@/components/ui/button";

import { sourceBuckets } from "./sourceBuckets";
import UsageBars from "./storage-overview/UsageBars";

/**
 * Where the account's files were uploaded from, drawn as the storage card
 * beside it is: the number of files in big type, one row of bars split
 * between the apps, and a legend with each app's count. The two cards share
 * their frame, so the grid row gives them one height and their bars line up.
 */
const UploadSources: FC<{ className?: string }> = ({ className }) => {
  const { data, isLoading, isError, error, isFetching, refetch } = useSourceSummary();

  // As the storage card: the skeleton holds only until the first answer, and
  // a no-session gap mid account switch is not a failure.
  const settledRef = useRef(false);
  const gate = nextSkeletonState(settledRef.current, isLoading);
  settledRef.current = gate.settled;
  const showError = isLoadError(isError, error) && !data;
  const showSkeleton = gate.showSkeleton || (isError && !showError && !data);

  const { buckets, files } = useMemo(() => sourceBuckets(data), [data]);

  return (
    <section
      aria-label="Upload sources"
      className={cn(
        "@container",
        "flex w-full flex-col rounded-lg border border-drive-border bg-drive-overlay shadow-bevel",
        className,
      )}
    >
      <div className="flex min-h-[186px] w-full flex-1 flex-col justify-between gap-5 px-5 pb-3 pt-4">
        {showSkeleton ? (
          <>
            <div className="flex h-[30px] items-center">
              <div
                aria-label="Loading upload sources"
                className="h-[30px] w-[180px] animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none"
              />
            </div>
            <UsageBars buckets={[]} isLoading isError={false} ariaLabel="Loading upload sources" />
          </>
        ) : showError ? (
          <div className="my-auto flex items-center justify-between gap-3">
            <div role="alert" className="flex min-w-0 flex-col items-start gap-1">
              <p className="text-body-02 text-drive-text">Couldn&apos;t load upload sources</p>
              {loadFailureDetail(error) && (
                <p className="text-body-04 text-drive-text-muted">{loadFailureDetail(error)}</p>
              )}
            </div>
            <Button variant="secondary" size="mini" disabled={isFetching} onClick={() => void refetch()}>
              Try again
            </Button>
          </div>
        ) : (
          <>
            {/* The storage card's figure line, at its height: its Upgrade
                button is 26px in a 30px line, so the bars below sit level. */}
            <div className="flex min-h-[30px] min-w-0 items-baseline gap-1.5">
              <span className="whitespace-nowrap text-title tabular-nums text-drive-text">
                {files.toLocaleString()}
              </span>
              <span className="whitespace-nowrap text-body-03 text-grey-dark-800 dark:text-drive-text-muted">
                {files === 1 ? "file uploaded" : "files uploaded"}
              </span>
            </div>
            {/* Every bar is in colour: the apps share the whole row. With
                nothing uploaded it is a row of grey bars and no legend. */}
            <UsageBars buckets={buckets} isLoading={false} isError={false} ariaLabel="Files by where they were uploaded from" />
          </>
        )}
      </div>
    </section>
  );
};

export default UploadSources;
