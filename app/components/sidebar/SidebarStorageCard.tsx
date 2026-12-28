"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useAtom } from "jotai";
import cn from "@/app/lib/utils/cn";
import { ArrowRight, ChevronDown, ChevronUp } from "lucide-react";

import ChartSquare from "@/components/ui/icons/ChartSquare";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { BILLING_ROUTE } from "@/app/lib/routes";
import { trimSizeZeros } from "@/app/lib/utils/trimSizeZeros";
import { storageCardCollapsedAtom } from "./sideBarAtoms";
import { nextSkeletonState } from "@/lib/utils/skeletonGate";
import { getPlanActionView } from "@/components/ui/plan-chip/planActionView";
import {
  getPlanView,
  formatPercentLabel,
  getUsageTone,
  getUsedBytesDisplay,
  shouldShowUsageBar,
  type UsageTone,
} from "@/components/page-sections/home/storage-overview/storageOverviewState";
import { RAIL_LABEL, RAIL_LABELS, RailTooltip, railTileClass } from "./RailTile";

/**
 * Below this window height the card starts folded, so the whole list of pages
 * stays on screen (the 1280x800 and 1440x900 windows). The person's own
 * choice always wins.
 */
export const SHORT_WINDOW_HEIGHT = 950;

/** The most characters of "2.4 GB of 10 GB used" the card holds at full size. */
const LONG_USAGE = 22;
/** The same for the folded card's "2.4 GB of 10 GB". */
const LONG_FOLDED_USAGE = 19;

function useIsShortWindow(): boolean {
  const [short, setShort] = useState(false);
  useEffect(() => {
    const update = () => setShort(window.innerHeight < SHORT_WINDOW_HEIGHT);
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);
  return short;
}

/**
 * How much of the plan is used, above the account row, with the way to more
 * space. On the collapsed rail it is a small ring with the percent under it
 * (`RailStorageMeter`), the figures in its tooltip. A button folds it to one line; the
 * choice is kept (`storageCardCollapsedAtom`).
 *
 * Every figure and the prompt come from `get_storage_overview` (the same
 * decision the plan chip and the Overview card render): used and total as
 * Rust formatted them, the plan from `getPlanView`, and the link from
 * `getPlanActionView`. Nothing here formats bytes or decides an offer.
 */
const SidebarStorageCard: React.FC<{ collapsed: boolean }> = ({ collapsed }) => {
  const { data: overview, isLoading, isError } = useStorageOverview();

  const settledRef = useRef(false);
  const gate = nextSkeletonState(settledRef.current, isLoading);
  settledRef.current = gate.settled;

  const [choice, setChoice] = useAtom(storageCardCollapsedAtom);
  const shortWindow = useIsShortWindow();
  const folded = choice ?? shortWindow;

  const planView = getPlanView({
    showSkeleton: gate.showSkeleton,
    isError,
    source: overview?.source,
  });
  const plan = overview?.plan ?? null;
  const action = getPlanActionView(overview?.planAction);

  const used = overview
    ? getUsedBytesDisplay(overview.usedPending, overview.usedBytes)
    : null;
  const usedLabel = used?.kind === "pending" ? "Updating…" : trimSizeZeros(overview?.usedDisplay ?? "");
  const capacityLabel = trimSizeZeros(
    planView === "plan" && plan ? plan.storageDisplay : (overview?.totalDisplay ?? ""),
  );
  const noCapacity = overview?.source === "none";
  const usage =
    used?.kind === "pending"
      ? usedLabel
      : noCapacity
        ? `${usedLabel} used`
        : `${usedLabel} of ${capacityLabel} used`;

  const foldedUsage = isError
    ? "Couldn\u2019t load storage"
    : used?.kind === "pending" || noCapacity
      ? usage
      : `${usedLabel} of ${capacityLabel}`;

  let planLine: string;
  if (planView === "free") planLine = "Free plan";
  else if (planView === "plan") planLine = plan?.name ? `${plan.name} plan` : "Your plan";
  else planLine = "No active plan";
  if (action?.label === "Upgrade") planLine += ". Upgrade for more space.";

  const linkLabel = action?.label === "Upgrade" ? "Upgrade plan" : (action?.label ?? "Manage plan");

  if (collapsed) {
    return (
      <RailStorageMeter
        href={action?.href ?? BILLING_ROUTE}
        loading={planView === "skeleton"}
        isError={isError}
        // Only a plan or the free tier quotes a capacity to measure against.
        percent={shouldShowUsageBar(planView) && used?.kind !== "pending" ? (overview?.percent ?? 0) : null}
        usage={isError ? "Couldn\u2019t load storage" : usage}
        planLine={planLine}
      />
    );
  }

  return (
    <section
      aria-label="Storage"
      data-testid="sidebar-storage-card"
      className="shrink-0 px-3 pt-3"
    >
      <div className={cn("flex flex-col rounded-lg bg-drive-text/[0.03] p-4", !folded && "gap-4")}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex min-w-0 items-center gap-2">
            <span className="flex size-6 shrink-0 items-center justify-center rounded bg-drive-accent text-drive-on-accent">
              <ChartSquare aria-hidden className="size-[14.4px]" />
            </span>
            {folded && planView !== "skeleton" ? (
              <span
                className={cn(
                  "truncate font-medium leading-5 text-drive-text",
                  !isError && foldedUsage.length > LONG_FOLDED_USAGE
                    ? "text-[12px] tracking-[-0.24px]"
                    : "text-[14px] tracking-[-0.28px]",
                )}
              >
                {foldedUsage}
              </span>
            ) : null}
          </span>
          <button
            type="button"
            onClick={() => setChoice(!folded)}
            aria-expanded={!folded}
            aria-label={folded ? "Show storage details" : "Hide storage details"}
            className="flex size-6 shrink-0 items-center justify-center rounded bg-drive-row-active text-drive-text-label outline-none transition-colors hover:text-drive-text focus-visible:ring-2 focus-visible:ring-drive-accent"
          >
            {folded ? (
              <ChevronDown aria-hidden className="size-3.5" strokeWidth={1.5} />
            ) : (
              <ChevronUp aria-hidden className="size-3.5" strokeWidth={1.5} />
            )}
          </button>
        </div>

        {folded ? null : planView === "skeleton" ? (
          <div className="flex flex-col gap-2" aria-hidden="true">
            <span className="h-[21px] w-36 animate-pulse rounded bg-drive-text/[0.06]" />
            <span className="h-[19px] w-28 animate-pulse rounded bg-drive-text/[0.06]" />
          </div>
        ) : isError ? (
          <p className="text-[14px] font-medium leading-[19px] tracking-[-0.28px] text-drive-text-muted">
            Couldn&apos;t load storage
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            <p
              className={cn(
                "whitespace-nowrap font-medium leading-[21px] text-drive-text",
                // One line always: the longest sizes ("999.99 GB of 999.99 GB
                // used") take a smaller type rather than a second line.
                usage.length > LONG_USAGE
                  ? "text-[15px] tracking-[-0.3px]"
                  : "text-[18px] tracking-[-0.36px]",
              )}
            >
              {usage}
            </p>
            <p className="text-[14px] font-medium leading-[19px] tracking-[-0.28px] text-grey-dark-800 dark:text-drive-text-muted">
              {planLine}
            </p>
          </div>
        )}

        {folded ? null : (
        <Link
          href={action?.href ?? BILLING_ROUTE}
          className="group inline-flex items-center gap-2 text-[14px] font-medium leading-5 tracking-[-0.28px] text-drive-accent-link outline-none hover:underline focus-visible:underline"
        >
          {linkLabel}
          <ArrowRight
            aria-hidden
            className="size-[18px] transition-transform duration-200 group-hover:translate-x-0.5"
            strokeWidth={1.5}
          />
        </Link>
        )}
      </div>
    </section>
  );
};

/** The ring's colour by fullness: the plan chip's scale (brand, amber at 80%, red at 95%). */
const RING_TONE: Record<UsageTone, string> = {
  ok: "text-primary-50 dark:text-primary-brand-dark",
  warn: "text-warning-50",
  critical: "text-error-50",
};

/** The ring's radius in its 20px box, and the length of its line. */
const RING_R = 8;
const RING_LENGTH = 2 * Math.PI * RING_R;

/**
 * The storage card on the collapsed rail: a ring filled as far as the plan
 * is used, the percent under it in place of a word, and the card's two lines
 * as the tooltip and the accessible name. It opens the same page the card's
 * link does. With no capacity to measure (loading, an error, no plan) the
 * ring is empty and the word is "Storage".
 */
export function RailStorageMeter({
  href,
  loading,
  isError,
  percent,
  usage,
  planLine,
}: {
  href: string;
  loading: boolean;
  isError: boolean;
  percent: number | null;
  usage: string;
  planLine: string;
}) {
  const measured = !loading && !isError && percent !== null;
  const tone = measured ? getUsageTone(percent) : "ok";
  // A sliver for "<1%", so a drive with files never draws an empty ring.
  const filled = measured ? (percent > 0 ? Math.max(percent, 3) : 0) : 0;
  // The percent is clamped to 100 in Rust; past it the tooltip says by how much.
  const word = measured ? formatPercentLabel(percent) : RAIL_LABELS.storage;
  const details = loading ? "Storage" : isError ? usage : `${usage}. ${planLine}`;

  return (
    <section aria-label="Storage" data-testid="sidebar-storage-card" className="shrink-0 px-2 pt-2">
      <RailTooltip
        name={
          loading || isError ? (
            details
          ) : (
            <span className="flex flex-col">
              <span className="text-drive-text">{usage}</span>
              <span>{planLine}</span>
            </span>
          )
        }
      >
        <Link href={href} aria-label={`Storage: ${details}`} className={railTileClass(false)}>
          <svg aria-hidden viewBox="0 0 20 20" className="size-[18px] shrink-0 -rotate-90">
            <circle cx="10" cy="10" r={RING_R} fill="none" strokeWidth="2.5" className="stroke-drive-text/10 dark:stroke-white/15" />
            {filled > 0 ? (
              <circle
                cx="10"
                cy="10"
                r={RING_R}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeDasharray={`${(filled / 100) * RING_LENGTH} ${RING_LENGTH}`}
                className={RING_TONE[tone]}
              />
            ) : null}
          </svg>
          <span
            className={cn(
              RAIL_LABEL,
              "tabular-nums",
              tone === "ok" ? "text-drive-text-nav" : RING_TONE[tone],
            )}
          >
            {loading ? "\u00a0" : word}
          </span>
        </Link>
      </RailTooltip>
    </section>
  );
}

export default SidebarStorageCard;
