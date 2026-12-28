import React, { useMemo } from "react";

import type { FileProgress, SyncSnapshot } from "../lib/types/syncSnapshot";
import SyncFileItem from "./SyncStatusRow";

interface SyncStatusListProps {
  snapshot: SyncSnapshot;
  /** Show the cycle's own error above the rows. */
  showLastError: boolean;
  onShowInFolder: (file: FileProgress) => void;
}

/**
 * The open panel's body: the cycle's error, then one row per file, in the
 * snapshot's order. Mounted only while the panel is open: the snapshot
 * changes up to ~4x/sec during a sync, and rows nobody sees are wasted work.
 */
const SyncStatusList: React.FC<SyncStatusListProps> = ({
  snapshot,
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
    <div data-testid="sync-status-body" className="flex min-h-0 flex-col">
      {snapshot.lastError && showLastError && (
        <p className="line-clamp-2 shrink-0 break-words px-4 py-3 text-body-04 text-drive-danger">
          {snapshot.lastError}
        </p>
      )}

      {snapshot.files.length > 0 && (
        <div
          role="list"
          aria-label="Files"
          className="flex max-h-[min(360px,50dvh)] min-h-0 flex-col gap-3 overflow-y-auto p-3 pb-[11px]"
        >
          {snapshot.files.map((file) => (
            <SyncFileItem
              // A path is only unique inside its drive: two drives can sync
              // a README.md at the same place at the same time.
              key={`${file.label}\u0000${file.path}`}
              file={file}
              isRetrying={retryingPaths.has(file.path)}
              onShowInFolder={onShowInFolder}
            />
          ))}
        </div>
      )}
    </div>
  );
};

export default SyncStatusList;
