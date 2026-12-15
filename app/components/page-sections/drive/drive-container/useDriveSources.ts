"use client";

import { useCallback, useEffect, useMemo } from "react";

import useUserFiles from "@/app/lib/hooks/use-user-files";
import { useUploadFeed } from "@/app/lib/hooks/useUploadFeed";
import { useDriveStorageStats } from "@/app/lib/hooks/api/useDriveStorageStats";
import { formatBytes } from "@/app/lib/utils/formatBytes";
import { isLoadError } from "@/lib/utils/errorUtils";

import { STATS_UNAVAILABLE } from "../driveIndexerStatus";

/** The account-wide reads a Drive view starts from: stats, files, last uploads. */
export function useDriveSources(isRecentFiles: boolean) {
  // Indexer-based drive stats (same source as Home page for consistency).
  // Single round-trip returns size + count from the same snapshot.
  const {
    data: driveStats,
    isError: isDriveStatsError,
    error: driveStatsError,
  } = useDriveStorageStats();
  const remoteStorageStats = driveStats;
  const remoteFileCount = driveStats?.fileCount;
  // A boot-gap "no session yet" rejection keeps the plain zero fallback; only
  // a real failure blanks the header stats.
  const driveStatsFailed = isLoadError(isDriveStatsError, driveStatsError);

  // Regular files hook
  const {
    data: regularFilesData,
    isLoading: isRegularFilesLoading,
    refetch: refetchUserFiles,
    error,
  } = useUserFiles();

  // Recent files: account-wide "last uploads" (same source as the search
  // palette) overlaid with this device's live sync progress, so files that
  // are currently uploading or failed appear alongside completed uploads.
  // Capped at 10 (product decision 2026-08-27 — same cap as the sync widget
  // and tray feed); ordered uploading → failed → completed by `mergeUploadFeed`.
  const {
    data: recentFilesData,
    isLoading: isRecentFilesLoading,
    refetch: refetchRecentFiles,
  } = useUploadFeed(10);

  // Sync folder labels from the query data
  const syncFolderLabels = useMemo(() => {
    if (regularFilesData && "syncFolderLabels" in regularFilesData) {
      return (
        (regularFilesData as { syncFolderLabels?: string[] })
          .syncFolderLabels ?? []
      );
    }
    return [];
  }, [regularFilesData]);

  const refreshUserFilesCallback = useCallback(() => {
    refetchUserFiles();
  }, [refetchUserFiles]);

  const refreshRecentFilesCallback = useCallback(() => {
    refetchRecentFiles();
  }, [refetchRecentFiles]);

  // Load data on mount and set up interval refresh
  useEffect(() => {
    if (isRecentFiles) {
      return;
    }

    refreshUserFilesCallback();
  }, [refreshUserFilesCallback, isRecentFiles]);

  // Log error for debugging
  useEffect(() => {
    if (error) {
      console.error("Error in useUserFiles:", error);
    }
  }, [error]);

  return {
    remoteStorageStats,
    remoteFileCount,
    driveStatsError,
    driveStatsFailed,
    regularFilesData,
    isRegularFilesLoading,
    refetchUserFiles,
    error,
    recentFilesData,
    isRecentFilesLoading,
    syncFolderLabels,
    refreshUserFilesCallback,
    refreshRecentFilesCallback,
  };
}

export type DriveSources = ReturnType<typeof useDriveSources>;

/** The drive header's two figures, size and file count. */
export function useDriveHeaderStats({
  isRecentFiles,
  activeSyncFolderLabel,
  sources,
}: {
  isRecentFiles: boolean;
  activeSyncFolderLabel: string | null;
  sources: DriveSources;
}) {
  const { regularFilesData, remoteStorageStats, remoteFileCount, driveStatsFailed } = sources;

  // Header size figure:
  //   - active folder: raw per-drive bytes from the Rust aggregator. Raw
  //     (not CID-deduplicated) is intentional — it matches what the user
  //     sees in the folder's rows. See 2026-04-17-folder-tab-stats-fix.md.
  //   - fallback (no active folder, e.g. mid-bootstrap): keep the indexer
  //     value so it stays consistent with the Home page / Available
  //     Credits numbers.
  // Label is "Drive size:" vs "Storage Used:" — see `storageLabel` above.
  const formattedStorageSize = useMemo(() => {
    if (isRecentFiles) return "";

    if (activeSyncFolderLabel) {
      const bytes =
        regularFilesData?.labelStats?.[activeSyncFolderLabel]?.totalBytes ?? 0;
      return formatBytes(bytes, 2);
    }

    if (remoteStorageStats?.totalBytes) {
      return formatBytes(remoteStorageStats.totalBytes, 2);
    }

    if (driveStatsFailed) {
      return STATS_UNAVAILABLE;
    }

    return "0 B";
  }, [
    isRecentFiles,
    activeSyncFolderLabel,
    regularFilesData?.labelStats,
    remoteStorageStats,
    driveStatsFailed,
  ]);

  // Header "Number of Files" — drive-level stat, NOT filter-aware.
  //   - Folder tab: Rust-aggregated per-label count (one entry per leaf
  //     file; empty folders contribute 0).
  //   - No active folder (mid-bootstrap): indexer count (deduplicated).
  // Search / filter activity intentionally does NOT change this number:
  // users asked for the header to stay anchored to the drive's totals
  // so they can see how a filtered result compares to the whole drive.
  const displayedFileCount = useMemo(() => {
    if (activeSyncFolderLabel) {
      return (
        regularFilesData?.labelStats?.[activeSyncFolderLabel]?.fileCount ?? 0
      );
    }

    if (remoteFileCount !== undefined) {
      return remoteFileCount;
    }

    if (driveStatsFailed) {
      return STATS_UNAVAILABLE;
    }

    return 0;
  }, [
    activeSyncFolderLabel,
    remoteFileCount,
    regularFilesData?.labelStats,
    driveStatsFailed,
  ]);

  return { formattedStorageSize, displayedFileCount };
}
