import { formatBytes } from "@/lib/utils/formatBytes";

import type { FileProgress, SyncSnapshot } from "../lib/types/syncSnapshot";

// The words the sync status widget shows. Pure, so every part of it, and the
// minimized ring, reads the same ones.

export type StatusTone = "progress" | "success" | "error";

export function formatEta(totalSeconds: number): string {
  if (totalSeconds < 5) return "a few seconds";
  if (totalSeconds < 60) return `${Math.round(totalSeconds)}s`;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  if (minutes < 60)
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return remainingMinutes > 0 ? `${hours}h ${remainingMinutes}m` : `${hours}h`;
}

export function formatCompactBytes(value: number): string {
  return formatBytes(value).replace(/\s+/g, "");
}

export function getStatusTone(options: {
  isUnhealthy: boolean;
  hasFailed: boolean;
  isComplete: boolean;
}): StatusTone {
  if (options.isUnhealthy || options.hasFailed) return "error";
  // A successfully-finished sync gets the green "success" tone (collapsed ring
  // check + tooltip). Without this branch tone could only be "error"/"progress",
  // so a completed sync rendered as a blue in-progress ring and the success
  // palette in SyncStatusMini/the tooltip was unreachable.
  if (options.isComplete) return "success";
  return "progress";
}

function getFileProcessedBytes(file: FileProgress): number {
  if (file.status === "completed") {
    return file.totalBytes;
  }

  if (file.status === "pending") {
    return 0;
  }

  return Math.min(
    file.totalBytes,
    Math.max(file.bytesTransferred, file.bytesEncrypted),
  );
}

/** Whether the row is a file that was deleted, here or on the server. */
export function isDeletedRow(file: FileProgress): boolean {
  return (
    file.status === "completed" &&
    (file.action === "local_delete" || file.action === "remote_delete")
  );
}

/**
 * The size under a row's name: "20.53" of "29.21 GB" while the file waits or
 * moves, both in the total's unit so they read as one fraction, and the total
 * alone (`done` null) once it has settled.
 */
export function getFileSizeText(
  file: FileProgress,
): { done: string | null; total: string } | null {
  if (file.totalBytes <= 0) return null;

  const total = formatBytes(file.totalBytes);
  if (file.status === "completed" || file.status === "error") {
    return { done: null, total };
  }

  // The unit `formatBytes` picks for the total.
  const unit = 1000 ** Math.max(0, Math.floor(Math.log(file.totalBytes) / Math.log(1000)));
  const done = parseFloat((getFileProcessedBytes(file) / unit).toFixed(2));
  return { done: String(done), total };
}

type PanelDirection = "upload" | "download" | "delete" | "mixed";

/**
 * What the session is doing. Read from the expected counts when they name one
 * kind of work, because an upload straight to the server adds to those counts
 * and not to the engine's `syncDirection`.
 */
function getPanelDirection(snapshot: SyncSnapshot): PanelDirection {
  const uploads = snapshot.expectedUploads > 0;
  const downloads = snapshot.expectedDownloads > 0;
  const deletes =
    snapshot.expectedLocalDeletes + snapshot.expectedRemoteDeletes > 0;
  if (uploads && !downloads && !deletes) return "upload";
  if (downloads && !uploads && !deletes) return "download";
  if (deletes && !uploads && !downloads) return "delete";
  if (uploads || downloads || deletes) return "mixed";

  const direction = snapshot.syncDirection;
  return direction === "upload" || direction === "download" || direction === "delete"
    ? direction
    : "mixed";
}

function countFiles(count: number): string {
  return `${count.toLocaleString()} file${count === 1 ? "" : "s"}`;
}

const RUNNING_VERB: Record<PanelDirection, string> = {
  upload: "Uploading",
  download: "Downloading",
  delete: "Deleting",
  mixed: "Syncing",
};

const DONE_VERB: Record<PanelDirection, string> = {
  upload: "Uploaded",
  download: "Downloaded",
  delete: "Deleted",
  mixed: "Synced",
};

/**
 * The panel's title: "Uploading 3 files" while it runs, then how it ended.
 * The states are the caller's, in the order the pill beside it reads them.
 */
export function getPanelTitle(
  snapshot: SyncSnapshot,
  state: {
    isRetrying: boolean;
    hasFailed: boolean;
    isDone: boolean;
    isPreparing: boolean;
  },
): string {
  const direction = getPanelDirection(snapshot);

  if (state.isRetrying) return "Retrying sync";
  if (state.hasFailed) return `${countFiles(snapshot.failedFiles)} failed`;
  if (state.isDone) {
    const done = snapshot.syncedCount + snapshot.deletedCount;
    return done > 0 ? `${DONE_VERB[direction]} ${countFiles(done)}` : "Sync complete";
  }
  if (state.isPreparing) return "Preparing sync";
  return snapshot.actualTotal > 0
    ? `${RUNNING_VERB[direction]} ${countFiles(snapshot.actualTotal)}`
    : RUNNING_VERB[direction];
}

/**
 * What the preparing scan has found so far, or null before it has anything.
 *
 * Before the engine's first session snapshot it is the local-pending summary
 * ("12 files · 1.2GB") the backend computed from the on-disk-vs-baseline diff.
 * File-watcher cycles have no such summary, so the live indexing counters
 * ("1,234 files scanned") stand in and a long scan reads as active work.
 */
export function getPreparingText(snapshot: SyncSnapshot): string | null {
  const pending = snapshot.preparingPendingFiles ?? 0;
  if (pending > 0) {
    return `${countFiles(pending)} · ${formatCompactBytes(snapshot.preparingPendingBytes ?? 0)}`;
  }
  const scanned = snapshot.preparingScannedFiles ?? 0;
  if (scanned > 0) return `${countFiles(scanned)} scanned`;
  const fetchTotal = snapshot.preparingFetchTotalEntries ?? 0;
  if (fetchTotal > 0) {
    const fetched = snapshot.preparingFetchedEntries ?? 0;
    return `${fetched.toLocaleString()}/${fetchTotal.toLocaleString()} entries`;
  }
  return null;
}

/** The status in full words, for the pill's tooltip and the minimized ring. */
export function getHeaderBadgeText(
  snapshot: SyncSnapshot,
  retryCountdown: number,
  connectivityLabel: string,
): string {
  const completedTotal = snapshot.syncedCount + snapshot.deletedCount;

  if (
    connectivityLabel !== "Connected" &&
    snapshot.widgetState !== "preparing" &&
    !snapshot.isActive &&
    snapshot.retryInSecs === 0 &&
    snapshot.failedFiles === 0
  ) {
    return connectivityLabel;
  }

  if (snapshot.retryInSecs > 0) {
    return retryCountdown > 0 ? `Retry in ${retryCountdown}s` : "Retrying";
  }

  if (snapshot.widgetState === "preparing") {
    return "Preparing sync";
  }

  if (snapshot.statusVariant === "error") {
    const verb =
      snapshot.syncDirection === "download"
        ? "download"
        : snapshot.syncDirection === "upload"
          ? "upload"
          : "sync";
    return `${snapshot.failedFiles} of ${snapshot.actualTotal} files failed to ${verb}`;
  }

  if (snapshot.effectiveCompleted) {
    if (snapshot.syncDirection === "download") {
      return `${completedTotal} of ${snapshot.actualTotal} files downloaded`;
    }

    if (snapshot.syncDirection === "delete") {
      return `${snapshot.deletedCount} file${snapshot.deletedCount === 1 ? "" : "s"} deleted`;
    }

    return `${completedTotal} of ${snapshot.actualTotal} files synced`;
  }

  if (snapshot.syncDirection === "download") {
    return `${completedTotal} of ${snapshot.actualTotal} files downloaded`;
  }

  if (snapshot.syncDirection === "delete") {
    return `Deleting ${snapshot.actualTotal} file${snapshot.actualTotal === 1 ? "" : "s"}`;
  }

  return `${completedTotal} of ${snapshot.actualTotal} files synced`;
}
