import React from "react";

import { formatEta } from "./syncStatusText";

interface SyncStatusTooltipProps {
  statusText: string;
  /** The cycle's error, when it failed or waits to retry. */
  lastError: string | null;
  /** The bytes moved and the speed, while a transfer runs. */
  transferText: string | null;
  /** Time left, while a transfer runs and a rate is known. */
  etaSeconds: number | null;
  isPreparing: boolean;
}

/** What hovering the overall state says: the status in words, then why or how long. */
const SyncStatusTooltip: React.FC<SyncStatusTooltipProps> = ({
  statusText,
  lastError,
  transferText,
  etaSeconds,
  isPreparing,
}) => {
  return (
    <div className="flex flex-col tabular-nums">
      <span className="text-drive-text">{statusText}</span>
      {lastError ? (
        <span className="text-drive-danger">{lastError}</span>
      ) : isPreparing ? (
        <span>Scanning the sync folder for changes.</span>
      ) : (
        <>
          {transferText && <span>{transferText}</span>}
          {etaSeconds !== null && etaSeconds > 0 && (
            <span>{formatEta(etaSeconds)} left</span>
          )}
        </>
      )}
    </div>
  );
};

export default SyncStatusTooltip;
