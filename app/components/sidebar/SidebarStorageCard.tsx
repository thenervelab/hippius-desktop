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
  getUsedBytesDisplay,
} from "@/components/page-sections/home/storage-overview/storageOverviewState";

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
 * space. Hidden on the collapsed rail. A button folds it to one line; the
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

  if (collapsed) return null;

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

export default SidebarStorageCard;
