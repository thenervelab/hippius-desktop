"use client";

import React from "react";

import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { nextSkeletonState } from "@/lib/utils/skeletonGate";
import { cn } from "@/app/lib/utils";
import { CalendarNew } from "@/components/ui/icons";

import { getNextChargeView } from "./nextChargeState";

/**
 * What is leaving the balance, and when.
 *
 * Billing could say what the account HAS (the balance card beside this) and
 * what it could BUY (the plans below), but not what it is already committed
 * to. The amount and the date were on the wire the whole time and only ever
 * surfaced as a warning when the balance would not cover the renewal, so a
 * healthy account was told nothing about a charge it is signed up for.
 *
 * Same fetch as the storage card, so the two cannot quote different plans.
 */
const NextChargeCard: React.FC<{ className?: string }> = ({ className }) => {
  const { data: overview, isLoading, isError } = useStorageOverview();

  // Latch to the first settle, the storage card's rule: never flash "no
  // recurring charge" at an account whose plan is merely still loading.
  const settledRef = React.useRef(false);
  const gate = nextSkeletonState(settledRef.current, isLoading);
  settledRef.current = gate.settled;

  const view = getNextChargeView({
    showSkeleton: gate.showSkeleton,
    source: isError ? undefined : overview?.source,
    plan: overview?.plan,
  });

  return (
    <section
      aria-labelledby="next-charge-title"
      className={cn(
        "flex min-w-0 flex-col justify-between gap-4 rounded-lg border border-drive-border bg-drive-surface p-4 shadow-bevel",
        className,
      )}
    >
      <h2
        id="next-charge-title"
        className="flex items-center gap-2 text-body-03 text-drive-text-menu"
      >
        <CalendarNew
          aria-hidden
          className="size-4 shrink-0 text-drive-accent"
        />
        Next charge
      </h2>

      {view.kind === "skeleton" && (
        <div aria-hidden className="flex flex-col gap-3">
          <div className="h-[34px] w-[140px] animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
          <div className="h-4 w-40 animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
        </div>
      )}

      {view.kind === "none" && (
        <div className="flex flex-col gap-1">
          <span className="text-[28px] font-semibold leading-[34px] tracking-[-0.56px] text-drive-text-menu">
            None
          </span>
          <span className="text-body-04 text-drive-text-stat">
            No plan is charging this account.
          </span>
        </div>
      )}

      {view.kind === "charge" && (
        <>
          <div className="flex items-baseline gap-1.5">
            <span className="text-[28px] font-semibold leading-[34px] tracking-[-0.56px] tabular-nums text-drive-text-menu">
              {view.amount}
            </span>
            <span className="text-body-04 text-drive-text-stat">
              {view.cadence}
            </span>
          </div>

          <dl className="flex flex-col">
            <Row label="Plan">{view.planName}</Row>
            <Row label={view.whenText ? "Renews" : "Renewal"}>
              {/* A card plan renews itself and reports no countdown, so the
                  card says how it renews rather than inventing a date. */}
              {view.whenText ?? "Automatic"}
            </Row>
            <Row label="Paid with">{view.fundingLabel}</Row>
          </dl>
        </>
      )}
    </section>
  );
};

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({
  label,
  children,
}) => (
  <div className="flex items-center justify-between gap-3 border-t border-drive-border py-2 first:border-t-0">
    <dt className="text-body-04 text-drive-text-stat">{label}</dt>
    <dd className="min-w-0 truncate text-body-04 text-drive-text-menu">
      {children}
    </dd>
  </div>
);

export default NextChargeCard;
