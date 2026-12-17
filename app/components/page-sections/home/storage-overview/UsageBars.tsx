"use client";

import { useEffect, useMemo, useState, type CSSProperties, type FC } from "react";

import { cn } from "@/app/lib/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/tooltip";

import { allocateBars } from "./allocateBars";
import { useBarRow } from "./useBarRow";
import styles from "./UsageBars.module.css";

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

/** The design's bar and the space after it, in pixels. */
const BAR_WIDTH = 7;
const BAR_GAP = 6.5;
/** The bars of the design's own card, until the row has been measured. */
export const USAGE_BAR_COUNT = 36;

/** Each bar starts this long after the one before it as the row grows in. */
const BAR_STAGGER_MS = 14;
/** The longest the row's entrance can take: its last bar's delay plus the grow. */
const entranceMs = (bars: number) => bars * BAR_STAGGER_MS + 420;

const countLabel = (count: number) =>
  `${count.toLocaleString()} ${count === 1 ? "file" : "files"}`;

interface UsageBarsProps {
  buckets: readonly UsageBucket[];
  isLoading: boolean;
  isError: boolean;
  /** Names the chart for a screen reader. */
  ariaLabel: string;
  /**
   * How full the plan is, 0 to 1. The kinds then share that part of the row,
   * and the rest is grey: the room that is left. Left out, they share the
   * whole row.
   */
  usedShare?: number;
}

const BAR = "h-full w-[7px] shrink-0";
/** Between any two bars, of one kind or of two. */
const GAP = "gap-[var(--usage-gap)]";
const ROW = cn("flex h-[61px] items-center", GAP);

/** The bars in colour: at least one once anything is stored. */
export function usedBarCount(usedShare: number, barCount: number): number {
  if (usedShare <= 0) return 0;
  return Math.min(barCount, Math.max(1, Math.round(usedShare * barCount)));
}

/**
 * A row of thin bars, as many as the card has room for, split between the
 * kinds of file in proportion to how many there are, with a legend under it.
 * Pointing at a kind (bar or legend entry) dims the others and names the count.
 *
 * As on Drive web, the whole row is what the drive is made of, by number of
 * files; how full the plan is, is the figure above the row. (`usedShare`, the
 * older way that coloured only the used part of the row, is left for the
 * Storage & Plan card until it moves over too.) An empty drive is a row of grey
 * bars and no legend.
 *
 * The bars grow in from the left once the counts arrive, and not again on a
 * background refresh; with reduced motion they are simply there.
 */
const UsageBars: FC<UsageBarsProps> = ({
  buckets,
  isLoading,
  isError,
  ariaLabel,
  usedShare,
}) => {
  const { ref: rowRef, count: barCount, gap } = useBarRow(BAR_WIDTH, BAR_GAP, USAGE_BAR_COUNT);
  const [hovered, setHovered] = useState<string | null>(null);
  const active = useMemo(() => buckets.filter((b) => b.count > 0), [buckets]);
  const coloured = active.length === 0 ? 0 : usedShare === undefined ? barCount : usedBarCount(usedShare, barCount);
  const bars = useMemo(() => allocateBars(active, coloured), [active, coloured]);

  // The entrance plays once, when the row first has its counts. Dropping the
  // class afterwards keeps a refresh that moves a bar from one kind to another
  // from growing it in again.
  const [entering, setEntering] = useState(true);
  useEffect(() => {
    if (isLoading || !entering) return;
    const timer = setTimeout(() => setEntering(false), entranceMs(barCount));
    return () => clearTimeout(timer);
  }, [isLoading, entering, barCount]);
  const grow = (index: number): { className?: string; style?: CSSProperties } =>
    entering ? { className: styles.barIn, style: { animationDelay: `${index * BAR_STAGGER_MS}ms` } } : {};
  // Where each kind's first bar sits in the row, for its bars' delays.
  const starts = bars.reduce<number[]>((acc, n, i) => [...acc, (acc[i] ?? 0) + n], [0]);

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
        ref={rowRef}
        className="flex min-w-0 flex-col gap-[13px]"
        style={{ "--usage-gap": `${gap}px` } as CSSProperties}
      >
        {isLoading ? (
          <div aria-hidden="true" className={ROW}>
            {Array.from({ length: barCount }).map((_, i) => (
              <span key={i} className="h-full w-[7px] shrink-0 animate-pulse rounded-[2px] bg-drive-skeleton motion-reduce:animate-none" />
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
                          "flex h-full shrink-0 items-center rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent",
                          GAP,
                        )}
                        onMouseEnter={() => setHovered(bucket.key)}
                        onFocus={() => setHovered(bucket.key)}
                        onBlur={() => setHovered(null)}
                      >
                        {Array.from({ length: bars[index] }).map((_, i) => {
                          const entrance = grow(starts[index] + i);
                          return (
                            <span
                              key={i}
                              style={entrance.style}
                              className={cn(
                                BAR,
                                "rounded-[2px] transition-opacity duration-150",
                                bucket.colorClass,
                                entrance.className,
                                hovered !== null && hovered !== bucket.key && "opacity-30",
                              )}
                            />
                          );
                        })}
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
            {Array.from({ length: barCount - coloured }).map((_, i) => {
              const entrance = grow(coloured + i);
              return (
                <span
                  key={`free-${i}`}
                  aria-hidden
                  style={entrance.style}
                  className={cn(BAR, "rounded-[2px] bg-drive-usage-free", entrance.className)}
                />
              );
            })}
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
        ) : (
          // The legend's line, so the bars stay where they are when it comes.
          <span aria-hidden className="h-[11px]" />
        )}
      </div>
    </TooltipProvider>
  );
};

export default UsageBars;
