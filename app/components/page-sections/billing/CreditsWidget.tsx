"use client";

import { FC } from "react";
import TimeAgo, { type Formatter } from "react-timeago";

import { Button } from "@/components/ui/button";
import Panel, { PANEL_FIGURE_CLASS, PanelRefresh } from "@/components/ui/Panel";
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
    <Panel
      label="Account Balance"
      icon={<Wallet />}
      stretch
      className={className}
      action={
        <Button variant="secondary" size="xs" onClick={() => openLinkByKey("CREDITS")}>
          Top up
        </Button>
      }
    >
      <div className="flex flex-col gap-1 px-2.5 py-3">
        {isLoading ? (
          <div aria-hidden className="flex flex-col gap-3">
            <div className="h-8 w-[120px] animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
            <div className="h-4 w-36 animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none" />
          </div>
        ) : (
          <>
            {/* No unit beside the figure: the dollar sign is the unit. */}
            <p data-testid="account-balance" className={PANEL_FIGURE_CLASS}>
              {formatBalanceUsd(credits?.planck)}
            </p>
            <div className="-ml-1.5 flex items-center gap-0.5">
              <PanelRefresh
                onClick={() => void refetch()}
                refetching={isFetching}
                ariaLabel="Refresh account balance"
              />
              {credits ? (
                <span className="whitespace-nowrap text-body-04 text-drive-text-muted">
                  Last updated <TimeAgo date={dataUpdatedAt} formatter={justNowFormatter} />
                </span>
              ) : (
                <span role="alert" className="text-body-04 text-drive-text-muted">
                  Couldn&apos;t load your balance right now.
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </Panel>
  );
};

export default CreditsWidget;
