"use client";

import { useEffect, useMemo, useState, type FC } from "react";

import { Button } from "@/components/ui/button";
import { Wallet } from "@/components/ui/icons";
import ToggleSwitch from "@/components/ui/ToggleSwitch";
import useDrivePlans from "@/lib/hooks/api/useDrivePlans";
import { useDriveSubscription } from "@/lib/hooks/api/useDriveSubscription";
import { useUserCredits } from "@/lib/hooks/api/useUserCredits";
import { formatBalanceUsd } from "@/lib/utils/formatBalanceUsd";
import { cn } from "@/lib/utils";

import TopUpDialog from "./TopUpDialog";
import AutoTopUpDialog, { useHeldAutoTopUp, type HeldAutoTopUp } from "./AutoTopUpDialog";
import {
  STORAGE_PLAN_CARD,
  STORAGE_PLAN_HEADING,
  STORAGE_PLAN_MONO,
  STORAGE_PLAN_NOTE,
  balanceCoverLine,
  currentPlanOf,
  renewalShortfall,
} from "./storagePlan";

/**
 * The account balance every plan can be paid from, as Drive web draws it:
 * what is on it, how long it keeps the plan going (or that it will not cover
 * the next renewal), its own Top up, and whether a monthly card top up
 * refills it. The switch does not turn that on or off by itself: starting
 * one is a Stripe checkout and ending one is Stripe's billing page, so it
 * opens the Auto top up dialog.
 *
 * The balance is read again whenever the window comes back to the front,
 * because a top up is paid in the browser: coming back to the app is when
 * it may have moved.
 */
const BalanceCard: FC<{
  className?: string;
  /** What Top up does. Opens the Top up dialog when not given. */
  onTopUp?: () => void;
}> = ({ className, onTopUp }) => {
  const { data: creditsData, isError: isCreditsError, refetch } = useUserCredits();
  const { data: subscription } = useDriveSubscription();
  const { data: plans } = useDrivePlans();

  const auto = useHeldAutoTopUp();
  const [autoOpen, setAutoOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const refetchAuto = auto.refetchActiveSubscription;

  useEffect(() => {
    const onFocus = () => {
      void refetch();
      void refetchAuto();
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch, refetchAuto]);

  // Plan prices are plain credits; the balance comes in 18-decimal planck.
  // A float is fine for these sentences: the figure itself is formatted
  // from the exact bigint.
  const credits = useMemo(
    () => (creditsData ? Number(creditsData.planck) / 1e18 : null),
    [creditsData],
  );
  const cover = balanceCoverLine(credits, subscription, plans);
  const short = renewalShortfall({
    subscription,
    current: currentPlanOf(subscription, plans),
    credits,
  });

  return (
    <section
      aria-labelledby="account-balance-title"
      className={cn(STORAGE_PLAN_CARD, "flex min-w-0 flex-col justify-between gap-4 p-4", className)}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2
            id="account-balance-title"
            className={cn(STORAGE_PLAN_HEADING, "flex min-w-0 items-center gap-2")}
          >
            <Wallet aria-hidden className="size-4 shrink-0 text-drive-accent" />
            <span className="truncate">Account Balance</span>
          </h2>
          <Button
            variant="secondary"
            size="compact"
            className="shrink-0"
            onClick={onTopUp ?? (() => setTopUpOpen(true))}
          >
            Top up
          </Button>
        </div>
        {credits === null && isCreditsError ? (
          // A failed read must not pulse forever as if it were loading.
          <p role="alert" className={cn(STORAGE_PLAN_NOTE, "flex h-[34px] items-center")}>
            Balance unavailable
          </p>
        ) : credits === null ? (
          <div
            aria-label="Loading balance"
            className="h-[34px] w-[110px] animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none"
          />
        ) : (
          <p
            data-testid="account-balance"
            className="text-[28px] font-semibold leading-[34px] tracking-[-0.56px] text-drive-text-menu tabular-nums"
          >
            {formatBalanceUsd(creditsData?.planck)}
          </p>
        )}
        {short ? (
          <p className={cn(STORAGE_PLAN_NOTE, "text-drive-danger")}>
            {short.on ? `Not enough for the ${short.on} renewal.` : "Not enough for the next renewal."}
          </p>
        ) : cover ? (
          <p className={STORAGE_PLAN_NOTE}>{cover}</p>
        ) : credits === 0 ? (
          <p className={STORAGE_PLAN_NOTE}>Add funds with a card or crypto, then pay for plans from it.</p>
        ) : null}
      </div>
      {/* A row in the shape of the real one while the read is out; left out
          when it failed, since a state that is not known is not Off. */}
      {auto.isLoadingActive ? (
        <div className="flex items-center justify-between gap-3" aria-hidden>
          <div className="h-3.5 w-[150px] animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
          <div className="h-4 w-6 animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
        </div>
      ) : auto.activeError ? null : (
        <div className="flex items-center justify-between gap-3">
          <p className={cn(STORAGE_PLAN_MONO, "flex min-w-0 items-center gap-1")}>
            <span className="shrink-0 text-drive-text-stat">Auto top up:</span>
            <span className={cn("truncate", auto.held?.failed ? "text-drive-danger" : "text-drive-text-menu")}>
              {autoTopUpStatus(auto.held)}
            </span>
          </p>
          {auto.held?.failed ? (
            <Button variant="link" size="mini" className="shrink-0 px-0" onClick={() => setAutoOpen(true)}>
              Update card
            </Button>
          ) : (
            <ToggleSwitch checked={auto.held !== null} onChange={() => setAutoOpen(true)} ariaLabel="Auto top up" />
          )}
        </div>
      )}

      {/* Mounted only while open, so a closed one asks for nothing. */}
      {autoOpen ? <AutoTopUpDialog open onClose={() => setAutoOpen(false)} /> : null}
      {topUpOpen ? <TopUpDialog open onClose={() => setTopUpOpen(false)} /> : null}
    </section>
  );
};

/** "Off", "Card failed", "Ends Dec 16, 2026" or "On, $25 a month". */
export function autoTopUpStatus(held: HeldAutoTopUp | null): string {
  if (!held) return "Off";
  if (held.failed) return "Card failed";
  if (held.endsSoon) return held.periodEnd ? `Ends ${held.periodEnd}` : "Ends this period";
  return `On, $${held.amount} a ${held.interval || "month"}`;
}

export default BalanceCard;
