"use client";

import { useEffect, useMemo, type FC, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { Wallet } from "@/components/ui/icons";
import useDrivePlans from "@/lib/hooks/api/useDrivePlans";
import { useDriveSubscription } from "@/lib/hooks/api/useDriveSubscription";
import { useUserCredits } from "@/lib/hooks/api/useUserCredits";
import { formatBalanceUsd } from "@/lib/utils/formatBalanceUsd";
import { openLinkByKey } from "@/app/lib/utils/links";
import { cn } from "@/lib/utils";

import {
  STORAGE_PLAN_CARD,
  STORAGE_PLAN_HEADING,
  STORAGE_PLAN_NOTE,
  balanceCoverLine,
  currentPlanOf,
  renewalShortfall,
} from "./storagePlan";

/**
 * The account balance every plan can be paid from, as Drive web draws it:
 * what is on it, how long it keeps the plan going (or that it will not cover
 * the next renewal), and its own Top up.
 *
 * The balance is read again whenever the window comes back to the front,
 * because a top up is paid in the browser: coming back to the app is when
 * it may have moved.
 */
const BalanceCard: FC<{
  className?: string;
  /** What Top up does. Opens Drive web's top up when not given. */
  onTopUp?: () => void;
  /** A row under the balance, such as the auto top up switch. */
  footer?: ReactNode;
}> = ({ className, onTopUp, footer }) => {
  const { data: creditsData, isError: isCreditsError, refetch } = useUserCredits();
  const { data: subscription } = useDriveSubscription();
  const { data: plans } = useDrivePlans();

  useEffect(() => {
    const onFocus = () => void refetch();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [refetch]);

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
            onClick={onTopUp ?? (() => void openLinkByKey("CREDITS"))}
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
      {footer}
    </section>
  );
};

export default BalanceCard;
