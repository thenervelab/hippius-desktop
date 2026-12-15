import React, { useMemo } from "react";

import type { FileProgress, SyncSnapshot } from "../lib/types/syncSnapshot";
import SyncFileItem from "./SyncStatusRow";

const BODY_MAX_HEIGHT_REM = 11.5;

interface SyncStatusListProps {
  snapshot: SyncSnapshot;
  isExpanded: boolean;
  /** Show the cycle's own error above the rows. */
  showLastError: boolean;
  onShowInFolder: (file: FileProgress) => void;
}

/** The widget's body: the cycle's error, then one row per file. */
const SyncStatusList: React.FC<SyncStatusListProps> = ({
  snapshot,
  isExpanded,
  showLastError,
  onShowInFolder,
}) => {
  // Rust flags the errored rows that retry themselves; the row joins by path.
  // A Set (not `.includes`) so a large failing batch stays O(1) per row.
  const retryingPaths = useMemo(
    () => new Set(snapshot.transientErrorPaths ?? []),
    [snapshot.transientErrorPaths],
  );

  return (
    <div
      className="overflow-hidden transition-[max-height,opacity] duration-300 ease-in-out"
      data-testid="sync-status-body"
      style={{
        maxHeight: isExpanded ? `${BODY_MAX_HEIGHT_REM}rem` : "0",
        opacity: isExpanded ? 1 : 0,
      }}
    >
      <div className="border-t border-black/10 dark:border-white/10">
        {snapshot.lastError && showLastError && (
          <p className="px-[10px] pt-2 text-[10px] font-medium leading-[1.3] tracking-[-0.2px] text-error-50 line-clamp-2 break-words">
            {snapshot.lastError}
          </p>
        )}

        <div className="max-h-[11.5rem] overflow-y-auto px-[10px] py-1.5 flex flex-col gap-1.5">
          {/* Only build the per-file rows when the body is actually visible.
              The collapsed body is CSS-hidden (max-height:0) but the dialog
              re-renders up to ~4x/sec during a sync; mapping the whole file
              list each time was wasted reconciliation. The wrapper stays
              mounted so the open/close transition still animates, and the
              list renders synchronously on first expand (no empty flash). */}
          {isExpanded &&
            snapshot.files.map((file) => (
              <SyncFileItem
                key={file.path}
                file={file}
                isRetrying={retryingPaths.has(file.path)}
                onShowInFolder={onShowInFolder}
              />
            ))}
        </div>
      </div>
    </div>
  );
};

export default SyncStatusList;
