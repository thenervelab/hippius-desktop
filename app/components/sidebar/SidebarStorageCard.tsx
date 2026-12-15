"use client";

import Link from "next/link";
import { useRef } from "react";
import { ArrowRight, ChartColumn } from "lucide-react";

import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { BILLING_ROUTE } from "@/app/lib/routes";
import { nextSkeletonState } from "@/lib/utils/skeletonGate";
import { getPlanActionView } from "@/components/ui/plan-chip/planActionView";
import {
  getPlanView,
  getUsedBytesDisplay,
} from "@/components/page-sections/home/storage-overview/storageOverviewState";

/**
 * How much of the plan is used, above the account row, with the way to more
 * space. Hidden on the collapsed rail.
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
  const usedLabel = used?.kind === "pending" ? "Updating…" : (overview?.usedDisplay ?? "");
  const capacityLabel =
    planView === "plan" && plan ? plan.storageDisplay : (overview?.totalDisplay ?? "");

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
      className="shrink-0 px-3 pb-1.5 pt-3"
    >
      <div className="flex flex-col gap-4 rounded-lg bg-drive-text/[0.03] p-4">
        <span className="flex size-6 items-center justify-center rounded bg-drive-accent text-drive-on-accent">
          <ChartColumn aria-hidden className="size-[14px]" strokeWidth={1.5} />
        </span>

        {planView === "skeleton" ? (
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
            <p className="text-[18px] font-medium leading-[21px] tracking-[-0.36px] text-drive-text">
              {used?.kind === "pending" ? usedLabel : `${usedLabel} of ${capacityLabel} used`}
            </p>
            <p className="text-[14px] font-medium leading-[19px] tracking-[-0.28px] text-drive-text-muted">
              {planLine}
            </p>
          </div>
        )}

        <Link
          href={action?.href ?? BILLING_ROUTE}
          className="group inline-flex items-center gap-2 text-[14px] font-medium leading-5 tracking-[-0.28px] text-drive-accent-link hover:underline"
        >
          {linkLabel}
          <ArrowRight
            aria-hidden
            className="size-[18px] transition-transform duration-200 group-hover:translate-x-0.5"
            strokeWidth={1.5}
          />
        </Link>
      </div>
    </section>
  );
};

export default SidebarStorageCard;
