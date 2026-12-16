"use client";

import { useMemo, useState, type CSSProperties, type FC } from "react";

import { cn } from "@/app/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { allocateBars } from "./allocateBars";

/** One kind of file on the bar: images, or files from one app. */
export interface UsageBucket {
  key: string;
  /** Upper case in the legend. */
  label: string;
  /** The token background for its bars and dot (`bg-drive-usage-images`). */
  colorClass: string;
  count: number;
  /** A second tooltip line, such as what "Other" means. */
  detail?: string;
}

/** How many bars the row holds, whatever the counts. */
export const USAGE_BAR_COUNT = 36;

const countLabel = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "file" : "files"}`;

interface UsageBarsProps {
  buckets: readonly UsageBucket[];
  isLoading: boolean;
  isError: boolean;
  /** Names the chart for a screen reader. */
  ariaLabel: string;
  /**
   * How many bars the row holds. A wide card passes more, so its bars stay as
   * thin as on the Overview card.
   */
  barCount?: number;
  /**
   * How full the plan is, 0 to 1. The kinds then share that part of the row,
   * and the rest is grey: the room that is left. Left out, they share the
   * whole row.
   */
  usedShare?: number;
}

const BAR = "h-full min-w-px flex-1";
/** Between any two bars, of one kind or of two. */
const GAP = "gap-[var(--usage-gap)]";
const ROW = cn("flex h-[61px] items-center", GAP);

/** The bars in colour: at least one once anything is stored. */
export function usedBarCount(usedShare: number, barCount: number): number {
  if (usedShare <= 0) return 0;
  return Math.min(barCount, Math.max(1, Math.round(usedShare * barCount)));
}

/**
 * A row of thin bars split between the kinds of file in proportion to how
 * many there are, with a legend under it. Pointing at a kind (bar or legend
 * entry) dims the others and names the count.
 *
 * The split is by number of files; how many bars are in colour at all is how
 * full the plan is (`usedShare`). An empty drive is a row of grey bars and no
 * legend.
 */
const UsageBars: FC<UsageBarsProps> = ({
  buckets,
  isLoading,
  isError,
  ariaLabel,
  barCount = USAGE_BAR_COUNT,
  usedShare,
}) => {
  const [hovered, setHovered] = useState<string | null>(null);
  const active = useMemo(() => buckets.filter((b) => b.count > 0), [buckets]);
  const coloured = active.length === 0 ? 0 : usedShare === undefined ? barCount : usedBarCount(usedShare, barCount);
  const bars = useMemo(() => allocateBars(active, coloured), [active, coloured]);

  if (isError && !isLoading) {
    return (
      <p
        role="alert"
        className="flex h-[61px] items-center text-body-04 text-drive-text-muted"
      >
        Couldn&apos;t load this breakdown.
      </p>
    );
  }

  return (
    <TooltipProvider delayDuration={0}>
      <div
        className="flex flex-col gap-4 @container"
        // A little less than a bar's own width, at any width of the row.
        style={{ "--usage-gap": `calc(100cqw / ${(barCount * 2.08).toFixed(1)})` } as CSSProperties}
      >
        {isLoading ? (
          <div aria-hidden="true" className={ROW}>
            {Array.from({ length: barCount }).map((_, i) => (
              <span key={i} className="h-full flex-1 animate-pulse rounded-[2px] bg-drive-skeleton motion-reduce:animate-none" />
            ))}
          </div>
        ) : (
          <div
            role="group"
            aria-label={ariaLabel}
            className={ROW}
            onMouseLeave={() => setHovered(null)}
          >
            {active.map((bucket, index) =>
              bars[index] === 0 ? null : (
                  <Tooltip key={bucket.key}>
                    <TooltipTrigger asChild>
                      <button
                        type="button"
                        aria-label={`${bucket.label.toLowerCase()}: ${countLabel(bucket.count)}`}
                        className={cn(
                          "flex h-full items-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent",
                          GAP,
                        )}
                        // Room for its own gaps first, then a share per bar,
                        // so every bar in the row is the same width.
                        style={{ flex: `${bars[index]} 1 calc(${bars[index] - 1} * var(--usage-gap))` }}
                        onMouseEnter={() => setHovered(bucket.key)}
                        onFocus={() => setHovered(bucket.key)}
                        onBlur={() => setHovered(null)}
                      >
                        {Array.from({ length: bars[index] }).map((_, i) => (
                          <span
                            key={i}
                            className={cn(
                              BAR,
                              "rounded-[2px] transition-opacity duration-150",
                              bucket.colorClass,
                              hovered !== null && hovered !== bucket.key && "opacity-30",
                            )}
                          />
                        ))}
                      </button>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={8}>
                      <span className="flex items-center gap-1.5">
                        <span className={cn("size-2 shrink-0 rounded-full", bucket.colorClass)} />
                        <span className="text-drive-text-muted">{bucket.label}:</span>
                        <span className="text-drive-text">{countLabel(bucket.count)}</span>
                      </span>
                      {bucket.detail ? (
                        <span className="mt-0.5 block text-drive-text-muted">{bucket.detail}</span>
                      ) : null}
                    </TooltipContent>
                  </Tooltip>
              ),
            )}
            {Array.from({ length: barCount - coloured }).map((_, i) => (
              <span key={`free-${i}`} aria-hidden className={cn(BAR, "rounded-[2px] bg-drive-usage-free")} />
            ))}
          </div>
        )}

        {!isLoading && active.length > 0 ? (
          <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[9px] font-medium uppercase leading-[11px] tracking-[-0.2px]">
            {active.map((bucket) => (
              <li
                key={bucket.key}
                className={cn(
                  "flex items-center gap-1 transition-opacity",
                  hovered !== null && hovered !== bucket.key && "opacity-40",
                )}
                onMouseEnter={() => setHovered(bucket.key)}
                onMouseLeave={() => setHovered(null)}
              >
                <span aria-hidden="true" className={cn("size-1 shrink-0 rounded-full", bucket.colorClass)} />
                <span className="text-drive-text">{bucket.label}</span>
                <span className="text-drive-text/40 dark:text-drive-text-muted">{bucket.count.toLocaleString()}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </TooltipProvider>
  );
};

export default UsageBars;
