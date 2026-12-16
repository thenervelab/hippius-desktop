"use client";

import { FC } from "react";
import TimeAgo, { type Formatter } from "react-timeago";

import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { RefreshButton } from "@/components/ui";
import { Wallet } from "@/components/ui/icons";
import { useUserCredits } from "@/app/lib/hooks/api/useUserCredits";
import { formatBalanceUsd } from "@/lib/utils/formatBalanceUsd";
import { openLinkByKey } from "@/app/lib/utils/links";

/** "Just now" for the first minute, the usual "5 minutes ago" after. */
const justNowFormatter: Formatter = (value, unit, suffix, epochMs, next, now) =>
  unit === "second" ? "just now" : next(value, unit, suffix, epochMs, next, now);

interface CreditsWidgetProps {
  className?: string;
}

/**
 * The account balance every plan can be paid from: what is on it, when it
 * was read, and the way to add to it. An account with no billing set up yet
 * reads as $0.00: the backend has no row for it, so there is nothing more
 * to say.
 */
const CreditsWidget: FC<CreditsWidgetProps> = ({ className }) => {
  const {
    data: credits,
    isLoading,
    isFetching,
    refetch,
    dataUpdatedAt,
  } = useUserCredits();

  return (
    <section
      aria-labelledby="account-balance-title"
      className={cn(
        "flex min-w-0 flex-col justify-between gap-4 rounded-lg border border-drive-border bg-drive-surface p-4 shadow-bevel",
        className,
      )}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center justify-between gap-3">
          <h2
            id="account-balance-title"
            className="flex min-w-0 items-center gap-2 text-body-03 text-drive-text-menu"
          >
            <Wallet
              aria-hidden
              className="size-4 shrink-0 text-drive-accent"
            />
            <span className="truncate">Account Balance</span>
          </h2>
          <Button
            variant="secondary"
            size="compact"
            className="shrink-0"
            onClick={() => openLinkByKey("CREDITS")}
          >
            Top up
          </Button>
        </div>

        {isLoading ? (
          <div
            aria-hidden
            className="h-[34px] w-[120px] animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none"
          />
        ) : (
          // No unit beside the figure: the dollar sign is the unit.
          <p
            data-testid="account-balance"
            className="text-[28px] font-semibold leading-[34px] tracking-[-0.56px] tabular-nums text-drive-text-menu"
          >
            {formatBalanceUsd(credits?.planck)}
          </p>
        )}
      </div>

      <div className="flex items-center gap-2">
        {isLoading ? (
          <div
            aria-hidden
            className="h-4 w-36 animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none"
          />
        ) : (
          <>
            <RefreshButton
              onClick={() => void refetch()}
              refetching={isFetching}
              ariaLabel="Refresh account balance"
            />
            <span className="whitespace-nowrap text-body-04 text-drive-text-stat">
              Last updated <TimeAgo date={dataUpdatedAt} formatter={justNowFormatter} />
            </span>
          </>
        )}
      </div>
    </section>
  );
};

export default CreditsWidget;
