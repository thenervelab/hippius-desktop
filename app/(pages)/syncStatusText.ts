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

export function getFileMetaText(file: FileProgress): string | null {
  if (file.totalBytes <= 0) return null;

  if (
    file.status === "inProgress" ||
    file.status === "encrypting" ||
    file.status === "decrypting"
  ) {
    return `${formatBytes(getFileProcessedBytes(file))} / ${formatBytes(file.totalBytes)}`;
  }

  return formatBytes(file.totalBytes);
}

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
