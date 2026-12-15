import React from "react";

import { formatEta } from "./syncStatusText";

interface SyncStatusFooterProps {
  /** The overall state, which the header shows while the panel is collapsed. */
  status: React.ReactNode;
  /** "41.6MB/260.07MB", while a transfer runs. */
  transferText: string | null;
  /** The speed, or what is happening before there is one. */
  activityText: string | null;
  /** Time left, while a transfer runs and a rate is known. */
  etaSeconds: number | null;
}

/** Under the open list: how far the whole sync has got, how fast, and how long is left. */
const SyncStatusFooter: React.FC<SyncStatusFooterProps> = ({
  status,
  transferText,
  activityText,
  etaSeconds,
}) => {
  return (
    <div
      data-testid="sync-status-footer"
      className="flex shrink-0 items-center gap-2 border-t border-drive-border px-3 py-2.5 text-body-04 tabular-nums text-drive-text-muted"
    >
      {status}
      {transferText && <span className="truncate">{transferText}</span>}
      <div className="ml-auto flex shrink-0 items-center gap-2">
        {activityText && <span>{activityText}</span>}
        {etaSeconds !== null && etaSeconds > 0 && (
          <span>{formatEta(etaSeconds)} left</span>
        )}
      </div>
    </div>
  );
};

export default SyncStatusFooter;
