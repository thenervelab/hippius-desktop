"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useQuery } from "@tanstack/react-query";

import useUserFiles from "@/app/lib/hooks/use-user-files";
import { useDriveStorageStats } from "@/app/lib/hooks/api/useDriveStorageStats";
import { driveListQuery } from "@/app/lib/hooks/useDriveList";
import { parseSharedDriveLabel } from "@/app/lib/shared-drives/sharedDriveLabel";
import type { RemoteFolder } from "@/app/lib/types/sync-folder";
import { formatBytes } from "@/app/lib/utils/formatBytes";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { isLoadError } from "@/lib/utils/errorUtils";

import { STATS_UNAVAILABLE } from "../driveIndexerStatus";

/** The account-wide reads a Drive view starts from: stats and files. */
export function useDriveSources() {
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

  // Load data on mount and set up interval refresh
  useEffect(() => {
    refreshUserFilesCallback();
  }, [refreshUserFilesCallback]);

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
    // A list already loaded stays up when reading it again fails.
    error: regularFilesData === undefined ? error : null,
    syncFolderLabels,
    refreshUserFilesCallback,
  };
}

export type DriveSources = ReturnType<typeof useDriveSources>;

/** A drive's size and file count, as its row in My Drive gives them. */
export interface DriveTotals {
  totalBytes: number;
  fileCount: number;
}

/**
 * The drive list's entry for an online-only drive (another computer's, or
 * one not synced here) called `label`: `undefined` while the list is read,
 * `null` when the list cannot say (it failed, it has no such drive, or two
 * drives answer to the name).
 */
export function onlineDriveTotals(
  remote: readonly RemoteFolder[] | undefined,
  label: string,
): DriveTotals | null | undefined {
  if (remote === undefined) return undefined;
  const matches = remote.filter((drive) => drive.folderName === label);
  if (matches.length !== 1) return null;
  return { totalBytes: matches[0].totalBytes, fileCount: matches[0].fileCount };
}

/**
 * An online-only drive's totals, from the drive list My Drive is drawn from
 * (`driveListQuery`), so the header and the drive's row agree. A shared
 * drive browsed by its owner's identity is not in that list: `null`.
 */
function useOnlineDriveTotals(label: string | null): DriveTotals | null | undefined {
  const { polkadotAddress } = useWalletAuth();
  const wanted = Boolean(label) && !parseSharedDriveLabel(label);
  const { data, isError } = useQuery({
    ...driveListQuery(polkadotAddress),
    enabled: Boolean(polkadotAddress) && wanted,
    staleTime: 60_000,
  });
  if (!label || !wanted || isError || data?.remoteFailed) return null;
  return onlineDriveTotals(data?.remote, label);
}

/** The drive header's two figures, size and file count. */
export interface DriveHeaderStats {
  formattedStorageSize: string;
  displayedFileCount: number | string;
}

/**
 * The drive header's two figures, size and file count. `null` when the
 * open drive's own totals are not known here (a shared drive opened at its
 * root): the view then gives the level's own, as inside a folder.
 *
 * `onlineDriveLabel` is the online-only drive open at its root, if any. It
 * wins over `activeSyncFolderLabel`, which still names the last drive
 * opened on this computer and would otherwise lend that drive's figures to
 * this one.
 */
export function useDriveHeaderStats({
  activeSyncFolderLabel,
  onlineDriveLabel = null,
  sources,
}: {
  activeSyncFolderLabel: string | null;
  onlineDriveLabel?: string | null;
  sources: DriveSources;
}): DriveHeaderStats | null {
  const { regularFilesData, remoteStorageStats, remoteFileCount, driveStatsFailed } = sources;
  const online = useOnlineDriveTotals(onlineDriveLabel);

  // Header size figure:
  //   - active folder: raw per-drive bytes from the Rust aggregator. Raw
  //     (not CID-deduplicated) is intentional — it matches what the user
  //     sees in the folder's rows. See 2026-04-17-folder-tab-stats-fix.md.
  //   - fallback (no active folder, e.g. mid-bootstrap): keep the indexer
  //     value so it stays consistent with the Home page / Available
  //     Credits numbers.
  // Label is "Drive size:" vs "Total Storage:" — see `storageLabel` above.
  const formattedStorageSize = useMemo(() => {
    if (activeSyncFolderLabel) {
      // Not read yet: no figure, rather than a "0 B" that says the drive is empty.
      if (regularFilesData == null) return STATS_UNAVAILABLE;
      const bytes =
        regularFilesData.labelStats?.[activeSyncFolderLabel]?.totalBytes ?? 0;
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
    activeSyncFolderLabel,
    regularFilesData,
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
      if (regularFilesData == null) return STATS_UNAVAILABLE;
      return regularFilesData.labelStats?.[activeSyncFolderLabel]?.fileCount ?? 0;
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
    regularFilesData,
    driveStatsFailed,
  ]);

  if (onlineDriveLabel) {
    if (online === null) return null;
    if (online === undefined) {
      return { formattedStorageSize: STATS_UNAVAILABLE, displayedFileCount: STATS_UNAVAILABLE };
    }
    return { formattedStorageSize: formatBytes(online.totalBytes, 2), displayedFileCount: online.fileCount };
  }
  return { formattedStorageSize, displayedFileCount };
}
