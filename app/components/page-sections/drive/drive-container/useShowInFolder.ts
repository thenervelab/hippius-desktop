"use client";

import { useCallback, useState } from "react";
import { invoke } from "@tauri-apps/api/core";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

import { useDriveHighlight } from "../useDriveHighlight";
import type { BrowsePaging } from "./useBrowsePaging";
import type { DriveRouteState } from "./useDriveRouteState";

// "Show in folder" → point the file out once its folder is listed.
//
// Which page holds it depends on the order the level is SHOWN in. A local
// level in list view is sorted by the table (its comparators live there),
// so the table reports that order while a request is pending; the card
// view shows the level unsorted; a server-paged level is the page in hand
// and Rust walks the server's pages to find the one that lists it.
export function useShowInFolder({
  isRecentFiles,
  polkadotAddress,
  viewMode,
  route,
  paging,
  filterDriveLabel,
  isLoading,
  statusFilteredData,
  rendered,
  browsePagedOnServer,
  browsePagingActive,
  refreshNestedListing,
  refetchUserFiles,
}: {
  isRecentFiles: boolean;
  polkadotAddress: string | null | undefined;
  viewMode: "list" | "card";
  route: DriveRouteState;
  paging: BrowsePaging;
  filterDriveLabel: string | null;
  isLoading: boolean;
  statusFilteredData: FormattedUserFile[];
  /** The rows on screen. */
  rendered: FormattedUserFile[];
  browsePagedOnServer: boolean;
  browsePagingActive: boolean;
  refreshNestedListing: () => void;
  refetchUserFiles: () => unknown;
}) {
  const {
    isNested,
    isRemoteRoot,
    isOnLocalView,
    remoteUploadLabel,
    browsedSharedDrive,
    urlSubFolderPath,
    pendingSubfolderRef,
    highlightRequest,
    setHighlightRequest,
  } = route;
  const { browsePage, setBrowsePage, browsePageSize, browseSort } = paging;

  const [tableOrder, setTableOrder] = useState<{
    source: readonly FormattedUserFile[];
    rows: readonly FormattedUserFile[];
  } | null>(null);
  const handleSortedLevel = useCallback(
    (source: readonly FormattedUserFile[], rows: readonly FormattedUserFile[]) =>
      setTableOrder({ source, rows }),
    [],
  );
  const needsTableOrder = viewMode === "list" && !browsePagedOnServer;
  const tableOrderReady = !needsTableOrder || tableOrder?.source === statusFilteredData;
  const highlightOrdered =
    needsTableOrder && tableOrder?.source === statusFilteredData
      ? tableOrder.rows
      : statusFilteredData;
  const clearHighlightRequest = useCallback(() => {
    setHighlightRequest(null);
    setTableOrder(null);
  }, [setHighlightRequest]);
  const refreshHighlightListing = useCallback(() => {
    if (isNested || isRemoteRoot) refreshNestedListing();
    else void refetchUserFiles();
  }, [isNested, isRemoteRoot, refreshNestedListing, refetchUserFiles]);
  const highlightSubfolder = isNested ? (urlSubFolderPath ?? "") : "";
  const locateHighlight = useCallback(
    (name: string) =>
      invoke<number | null>("locate_remote_folder_entry", {
        accountId: polkadotAddress,
        label: remoteUploadLabel ?? "",
        subfolder: highlightSubfolder,
        name,
        pageSize: browsePageSize,
        sortBy: browseSort.sortBy ?? null,
        sortOrder: browseSort.sortDir ?? null,
        ownerSs58: browsedSharedDrive?.ownerSs58 ?? null,
        folderHash: browsedSharedDrive?.folderHash ?? null,
      }),
    [
      polkadotAddress,
      remoteUploadLabel,
      highlightSubfolder,
      browsePageSize,
      browseSort.sortBy,
      browseSort.sortDir,
      browsedSharedDrive?.ownerSs58,
      browsedSharedDrive?.folderHash,
    ],
  );
  useDriveHighlight({
    request: highlightRequest,
    onDone: clearHighlightRequest,
    level: { label: filterDriveLabel, folder: isRecentFiles || isOnLocalView ? null : highlightSubfolder },
    ready: !isLoading && tableOrderReady && pendingSubfolderRef.current === null,
    ordered: highlightOrdered,
    rendered,
    serverPaged: browsePagedOnServer,
    paged: browsePagingActive,
    page: browsePage,
    pageSize: browsePageSize,
    setPage: setBrowsePage,
    refresh: refreshHighlightListing,
    locate: locateHighlight,
  });

  // Only while a "Show in folder" is pending: reporting the sorted level
  // costs a pass over it on every sort.
  return highlightRequest ? handleSortedLevel : undefined;
}
