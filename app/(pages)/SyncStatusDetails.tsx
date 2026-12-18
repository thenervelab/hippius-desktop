import React from "react";

import { formatEta } from "./syncStatusText";

interface SyncStatusDetailsProps {
  statusText: string;
  /** The cycle's error, when it failed or waits to retry. */
  lastError: string | null;
  /** "41.6MB/260.07MB", while a transfer runs. */
  transferText: string | null;
  /** The speed, or what is happening before there is one. */
  activityText: string | null;
  /** Time left, while a transfer runs and a rate is known. */
  etaSeconds: number | null;
  isPreparing: boolean;
}

/** The whole sync in words: its state, then why, or how far, how fast and how long. */
const SyncStatusDetails: React.FC<SyncStatusDetailsProps> = ({
  statusText,
  lastError,
  transferText,
  activityText,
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
          {activityText && <span>{activityText}</span>}
          {etaSeconds !== null && etaSeconds > 0 && (
            <span>{formatEta(etaSeconds)} left</span>
          )}
        </>
      )}
    </div>
  );
};

export default SyncStatusDetails;
