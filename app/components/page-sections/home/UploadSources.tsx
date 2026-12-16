"use client";

import { Globe, Monitor, Package, Smartphone, UploadCloud } from "lucide-react";
import type { FC } from "react";

import { cn } from "@/app/lib/utils";
import { useSourceSummary } from "@/app/lib/hooks/api/useDriveSummaries";
import { formatBytes } from "@/app/lib/utils/formatBytes";
import { Button } from "@/components/ui/button";

import OverviewPanel from "./OverviewPanel";
import {
  filledBars,
  shareLabel,
  uploadSources,
  type UploadSource,
  type UploadSourceKey,
} from "./sourceShares";
import { useBarRow } from "./storage-overview/useBarRow";

const LOOK: Record<UploadSourceKey, { label: string; icon: typeof Monitor; bar: string; ink: string }> = {
  desktop: { label: "Desktop", icon: Monitor, bar: "bg-drive-usage-desktop", ink: "text-drive-usage-desktop" },
  console: { label: "Web", icon: Globe, bar: "bg-drive-usage-web", ink: "text-drive-usage-web" },
  mobile: { label: "Mobile", icon: Smartphone, bar: "bg-drive-usage-mobile", ink: "text-drive-usage-mobile" },
  other: { label: "Others", icon: Package, bar: "bg-drive-usage-others", ink: "text-drive-usage-others" },
};

/** As wide as each other, so the bars in one can be read against the next. */
const GRID = "grid flex-1 auto-cols-fr grid-flow-col gap-1.5 p-3 @4xl:gap-[9px] @4xl:p-[17px]";
const TILE =
  "@container/tile flex min-w-0 flex-col rounded-[10px] border border-drive-border bg-drive-row-unread p-2 @4xl:p-[11px]";

/**
 * Where the account's files were uploaded from: one tile per app with what it
 * holds, and its part of the whole in the storage card's bars.
 */
const UploadSources: FC<{ className?: string }> = ({ className }) => {
  const { data, isPending, isError, isFetching, refetch } = useSourceSummary();
  const sources = uploadSources(data);

  return (
    <OverviewPanel
      title="Upload sources"
      icon={<UploadCloud aria-hidden className="size-[18px]" strokeWidth={1.75} />}
      className={className}
    >
      {isPending ? (
        <div aria-label="Loading upload sources" className={GRID}>
          {Array.from({ length: 4 }).map((_, i) => (
            <span key={i} className={cn(TILE, "animate-pulse motion-reduce:animate-none")} />
          ))}
        </div>
      ) : isError ? (
        <div role="alert" className="flex flex-1 items-center justify-center gap-3 p-4">
          <p className="text-body-03 text-drive-text-muted">Couldn&apos;t load upload sources</p>
          <Button variant="secondary" size="mini" disabled={isFetching} onClick={() => void refetch()}>
            Try again
          </Button>
        </div>
      ) : sources.length === 0 ? (
        <p className="flex flex-1 items-center justify-center p-4 text-body-03 text-drive-text-muted">
          Nothing uploaded yet
        </p>
      ) : (
        <ul className={GRID}>
          {sources.map((source) => (
            <SourceTile key={source.key} source={source} />
          ))}
        </ul>
      )}
    </OverviewPanel>
  );
};

function SourceTile({ source }: { source: UploadSource }) {
  const { label, icon: Icon, bar, ink } = LOOK[source.key];
  // The storage card's bars, smaller. Every tile is as wide as the next, so
  // every row has the same number of them.
  const { ref, count, gap } = useBarRow(4, 3.5, 16);
  const filled = filledBars(source.share, count);
  const share = shareLabel(source.share);
  return (
    <li className={TILE} title={`${label}: ${share} of everything uploaded`}>
      <div className="flex h-4 items-center gap-1.5 leading-4">
        <Icon aria-hidden className={cn("hidden size-4 shrink-0 @[78px]/tile:block", ink)} strokeWidth={1.75} />
        <span className="truncate text-body-03 leading-4 text-drive-text">{label}</span>
        <span className="ml-auto shrink-0">
          <span className="sr-only text-body-04 leading-4 tabular-nums text-drive-text-muted @[116px]/tile:not-sr-only">
            {share}
          </span>
        </span>
      </div>
      {source.bytes > 0 ? (
        <p className="mt-2 whitespace-nowrap text-[14px] font-medium leading-5 tracking-[-0.28px] text-drive-text @[80px]/tile:text-[16px] @[80px]/tile:tracking-[-0.32px]">
          {formatBytes(source.bytes)}
        </p>
      ) : null}
      <p
        className={cn(
          "truncate text-[10px] font-medium leading-[14px] tracking-[-0.2px] text-drive-text-muted",
          source.bytes === 0 && "mt-2",
        )}
      >
        {source.files.toLocaleString()} {source.files === 1 ? "file" : "files"}
      </p>
      <div ref={ref} aria-hidden className="mt-auto flex h-[18px] overflow-hidden" style={{ gap }}>
        {Array.from({ length: count }).map((_, i) => (
          <span
            key={i}
            className={cn("w-1 shrink-0 rounded-[1.5px]", i < filled ? bar : "bg-drive-usage-free")}
          />
        ))}
      </div>
    </li>
  );
}

export default UploadSources;
