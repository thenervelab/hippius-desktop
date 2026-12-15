import React from "react";

import { cn } from "@/lib/utils";

import { formatEta, type StatusTone } from "./syncStatusText";

interface SyncStatusTooltipProps {
  statusText: string;
  tone: StatusTone;
  /** The cycle's error, when it failed or waits to retry. */
  lastError: string | null;
  /** Time left, while a transfer runs and a rate is known. */
  etaSeconds: number | null;
  isPreparing: boolean;
}

/** What hovering the overall progress says: the status in words, then why or how long. */
const SyncStatusTooltip: React.FC<SyncStatusTooltipProps> = ({
  statusText,
  tone,
  lastError,
  etaSeconds,
  isPreparing,
}) => {
  return (
    <div className="flex max-w-[14rem] flex-col gap-1.5">
      <span
        className={cn(
          "inline-flex w-fit items-center rounded-full px-[4.45px] py-[2.25px] text-[10px] font-medium leading-none tracking-[-0.2px]",
          tone === "error"
            ? "bg-error-100/70 text-error-40 dark:bg-error-50/15 dark:text-error-50"
            : tone === "success"
              ? "bg-success-100/70 text-success-40 dark:bg-success-50/15 dark:text-success-50"
              : "bg-primary-100/70 text-primary-40 dark:bg-primary-50/20 dark:text-primary-80",
        )}
      >
        {statusText}
      </span>

      {lastError ? (
        <span className="text-[10px] font-medium leading-[1.3] tracking-[-0.2px] text-error-50">
          {lastError}
        </span>
      ) : etaSeconds !== null && etaSeconds > 0 ? (
        <span className="text-[10px] font-medium leading-[1.3] tracking-[-0.2px] text-grey-40 dark:text-grey-light-600">
          ~{formatEta(etaSeconds)} remaining
        </span>
      ) : isPreparing ? (
        <span className="text-[10px] font-medium leading-[1.3] tracking-[-0.2px] text-grey-40 dark:text-grey-light-600">
          Scanning the sync folder for changes.
        </span>
      ) : null}
    </div>
  );
};

export default SyncStatusTooltip;
