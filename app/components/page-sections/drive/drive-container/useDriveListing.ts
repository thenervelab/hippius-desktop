"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAtomValue } from "jotai";

import { useFilteredFiles } from "@/app/lib/hooks/useFilteredFiles";
import { useRecursiveFileSearch } from "@/app/lib/hooks/useRecursiveFileSearch";
import { useDriveScopedSearch } from "@/app/lib/hooks/useDriveScopedSearch";
import { useHasExclusions } from "@/app/lib/hooks/useDriveExclusions";
import { useNestedFolderListing } from "@/app/lib/hooks/use-nested-folder-listing";
import {
  pendingRemovalsAtom,
  useRemovalClock,
  withoutPendingRemovals,
} from "@/app/lib/drive/pendingRemovals";
import { matchesUploader } from "@/app/lib/shared-drives/uploaderFilter";
import { driveRelativePathFor } from "@/app/lib/utils/driveRelativePath";
import { FILES_MUTATED_EVENT } from "@/app/lib/utils/fileMutationEvents";
import { useInfiniteScroll } from "@/lib/hooks/use-infinite-scroll";
import {
  filterCriteriaAreActive,
  shouldHintSearchTermTooShort,
  shouldUseDriveScopedSearch,
  shouldUseRecursiveSearch,
} from "@/lib/utils/filesViewMode";
import { isLoadError } from "@/lib/utils/errorUtils";
import { isExcludedSyncStatus } from "@/lib/utils/syncStatusDisplay";

import { shouldShowBrowsePager } from "../browsePager";
import { shouldOfferExcludedFilter } from "../excludedFilterVisibility";
import type { BrowsedDrive } from "./useBrowsedDrive";
import { useBrowsePaging } from "./useBrowsePaging";
import { useDriveFilterActions, useDriveFilterState } from "./useDriveFilters";
import type { DriveRouteState } from "./useDriveRouteState";
import type { DriveSources } from "./useDriveSources";
import { useShowInFolder } from "./useShowInFolder";

/**
 * The rows on screen: the level (or search result) the route names, filtered,
 * paged and loading.
 */
export function useDriveListing({
  isRecentFiles,
  polkadotAddress,
  viewMode,
  sources,
  route,
  browsedDrive,
}: {
  isRecentFiles: boolean;
  polkadotAddress: string | null | undefined;
  viewMode: "list" | "card";
  sources: DriveSources;
  route: DriveRouteState;
  browsedDrive: BrowsedDrive;
}) {
  const {
    regularFilesData,
    isRegularFilesLoading,
    refetchUserFiles,
    recentFilesData,
    isRecentFilesLoading,
    refreshUserFilesCallback,
    refreshRecentFilesCallback,
  } = sources;
  const {
    activeSyncFolderLabel,
    activeRemoteLabel,
    isOnLocalView,
    isNested,
    nestedDrive,
    isRemoteRoot,
    isRemoteView,
    remoteUploadLabel,
    browsedSharedDrive,
    urlSubFolderPath,
  } = route;
  const { filterDriveLabel, addedByOwnerSs58, addedByOptions } = browsedDrive;

  const filters = useDriveFilterState();
  const { searchTerm, filterState, clearSearchAndFilters, fileExtensionsCriteria } = filters;

  // Bumping this re-fetches the nested listing. Used by the Refresh button,
  // by upload-success callbacks, and by sync-completed window events so the
  // nested view stays in step with the rest of the app.
  const [nestedRefreshKey, setNestedRefreshKey] = useState(0);
  useEffect(() => {
    if (!isNested && !isRemoteView) return;
    const handler = () => setNestedRefreshKey((prev) => prev + 1);

    // Sync-cycle events are for LOCAL views only. An active sync
    // dispatches them every ~3s, and each bump would re-walk a remote
    // level's server pages for content a local sync cycle does not
    // change anyway.
    if (!isRemoteView) {
      window.addEventListener("sync_files_completed_changed", handler);
    }

    // In-app mutations are a different thing, and remote views DO need
    // them: a rename here is a server-side write the user just made, so
    // the listing is stale the moment it returns. Without this the row
    // kept its old name until the user navigated away and back, which
    // reads as the rename having silently failed.
    window.addEventListener(FILES_MUTATED_EVENT, handler);

    return () => {
      window.removeEventListener("sync_files_completed_changed", handler);
      window.removeEventListener(FILES_MUTATED_EVENT, handler);
    };
  }, [isNested, isRemoteView]);

  const paging = useBrowsePaging(route);
  const {
    browsePage,
    setBrowsePage,
    browsePageSize,
    browseSort,
    browseLevelKey,
  } = paging;

  // Open drive + folder location for search/filter reset (console #920).
  // Includes the cards/local view and the active sync label so switching
  // drives clears the same way as diving into a nested folder.
  const searchScopeKey = `${activeSyncFolderLabel ?? ""}|${activeRemoteLabel ?? ""}|${browseLevelKey}|${isOnLocalView}`;
  const lastSearchScopeRef = useRef(searchScopeKey);
  useEffect(() => {
    if (lastSearchScopeRef.current === searchScopeKey) return;
    lastSearchScopeRef.current = searchScopeKey;
    clearSearchAndFilters();
  }, [searchScopeKey, clearSearchAndFilters]);

  const nestedListing = useNestedFolderListing({
    accountId: polkadotAddress,
    syncPath: nestedDrive?.syncPath ?? null,
    subfolder: isNested ? urlSubFolderPath || null : null,
    label: remoteUploadLabel,
    sharedDrive: browsedSharedDrive,
    refreshKey: nestedRefreshKey,
    enabled: isNested || isRemoteRoot,
    remote: isRemoteView,
    page: browsePage,
    pageSize: browsePageSize,
    sortBy: browseSort.sortBy,
    sortDir: browseSort.sortDir,
  });

  const refreshNestedListing = useCallback(() => {
    setNestedRefreshKey((prev) => prev + 1);
  }, []);

  // `isLoading` (computed after `useFilteredFiles` below so it can fold in
  // `isFiltering`) branches across the three view modes — recent files, nested
  // browsing, root drive — and surfaces the skeleton only on first load. The
  // background-fetch flags are no longer tracked here: background refetches are
  // intentionally silent (see the manual-refresh handling below).

  // The refresh icon's spin is owned by `RefreshButton` itself: any click shows
  // a fixed-duration spinner (the manual refetch is a local IPC that resolves
  // too fast to otherwise see), and a background refetch never clicks it — so it
  // stays silent. We therefore don't drive `refetching` from any fetch flag.

  // On a MANUAL refresh we also want the files table/card to show their
  // skeleton — not just the icon. The refetch resolves in tens of ms, so we
  // hold this flag for a fixed window and OR it into `isLoading` below. Only a
  // user click sets it (see `refetchUserFiles` wiring), so background sync
  // refetches stay silent.
  const [isManualRefreshing, setIsManualRefreshing] = useState(false);
  const manualRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  useEffect(
    () => () => {
      if (manualRefreshTimerRef.current) {
        clearTimeout(manualRefreshTimerRef.current);
      }
    },
    [],
  );

  // Get the appropriate data based on view mode
  const allData = useMemo(() => {
    if (isRecentFiles) {
      return recentFilesData || [];
    }
    if (isNested || isRemoteRoot) {
      return nestedListing.data;
    }
    if (regularFilesData?.files) {
      return regularFilesData.files.filter((file) => !file.deleted);
    }
    return [];
  }, [
    isRecentFiles,
    isNested,
    isRemoteRoot,
    nestedListing.data,
    recentFilesData,
    regularFilesData?.files,
  ]);

  // Prune the list down to the private-files universe the files page
  // displays. The folder-tab cut is delegated to Rust's filter along with
  // every other filter — keeping the type cut here keeps recents vs.
  // private as a TS-owned concern (it's part of *which view* the user
  // picked, not a filter the chip UI exposes). Nested listings are already
  // pre-scoped to one private sync drive so the type cut would be a no-op.
  const allFilteredData = useMemo(() => {
    if (isRecentFiles || isNested || isRemoteRoot) return allData;
    return allData.filter(
      (file) => (file.type?.toLowerCase() || "") === "private",
    );
  }, [allData, isRecentFiles, isNested, isRemoteRoot]);

  // Rust owns the filter chain — search, type, date, size, folder tab.
  // `useFilteredFiles` debounces fast typing so we don't IPC per keystroke.
  // In nested mode the listing is already scoped to one folder, so
  // `folderTab` is null (no second-pass label filter needed).
  // `isFiltering` is true while the IPC for the current inputs hasn't
  // landed yet — folded into the loading derivation below so transitions
  // like nested→root or sync-folder switches show the skeleton instead
  // of the previous filter result.

  // Recursive cross-folder search — fires only when an active filter is
  // set AND we have a real drive context (root view of a drive or a
  // nested folder under it). Matches the web console's `/search_files`
  // behaviour: results are a flat list of leaf files spanning every
  // nested folder under the drive (scoped to `subfolder` when nested).
  //
  // Recent Files is excluded because its dataset is already a synthetic
  // cross-drive merge — running another recursive search on top would
  // be misleading. The drive root and nested-folder paths share the
  // same hook so the user gets identical deep-search behaviour at any
  // depth.
  // Remote drives are excluded: the recursive search IPC walks the LOCAL
  // disk, which a server-only drive has nothing on — filtering falls back
  // to the in-memory pass over the current listing level.
  const recursiveSearchLabel =
    isRecentFiles || isRemoteView
      ? null
      : isNested
        ? (nestedDrive?.label ?? null)
        : activeSyncFolderLabel;
  const recursiveSearchSubfolder = isNested ? (urlSubFolderPath ?? null) : null;

  // The Excluded chip is only worth offering on a drive that actually
  // excludes something. `recursiveSearchLabel` is already the LOCAL drive
  // in view (null on a remote drive or Recent Files), which is exactly
  // where exclusions can exist.
  const hasExclusions = useHasExclusions(recursiveSearchLabel);
  const showExcludedFilter = shouldOfferExcludedFilter({
    driveLabel: recursiveSearchLabel,
    hasExclusions,
    excludedOnly: filterState.excludedOnly,
  });
  const hasActiveSearchOrFilter = filterCriteriaAreActive({
    searchTerm,
    fileExtension: filterState.fileExtension,
    dateRange: filterState.dateRange,
    fileSizes: filterState.fileSizes,
    excludedOnly: filterState.excludedOnly,
    uploadedBy: filterState.uploadedBy,
  });
  const useRecursiveResults = shouldUseRecursiveSearch({
    hasActiveSearchOrFilter,
    recursiveSearchLabel,
    isRecentFiles,
  });

  const { data: inMemoryFilteredData, isFiltering } = useFilteredFiles(
    allFilteredData,
    {
      searchTerm,
      fileExtensions: fileExtensionsCriteria,
      dateRange: filterState.dateRange,
      fileSizes: filterState.fileSizes,
      folderTab:
        isRecentFiles || isNested || isRemoteRoot
          ? null
          : activeSyncFolderLabel,
    },
    150,
    !useRecursiveResults,
  );
  // Same memoisation discipline as `fileExtensionsCriteria` — the
  // criteria object itself needs a stable identity across renders so
  // the hook's internal `useMemo` for `currentInputs` doesn't drift,
  // which would otherwise keep `isFetching: true` forever.
  const recursiveCriteria = useMemo(
    () => ({
      searchTerm,
      fileExtensions: fileExtensionsCriteria,
      dateRange: filterState.dateRange,
      fileSizes: filterState.fileSizes,
      excludedOnly: filterState.excludedOnly,
      uploadedBy: filterState.uploadedBy,
    }),
    [
      searchTerm,
      fileExtensionsCriteria,
      filterState.dateRange,
      filterState.fileSizes,
      filterState.excludedOnly,
      filterState.uploadedBy,
    ],
  );

  // A browsed drive searches the server instead — see
  // `shouldUseDriveScopedSearch`. "Added by" also forces server search
  // on a synced shared drive, because attribution is not on local disk.
  const scopedSearchLabel =
    remoteUploadLabel ?? activeSyncFolderLabel ?? activeRemoteLabel ?? null;
  const useRemoteSearch = shouldUseDriveScopedSearch({
    hasActiveSearchOrFilter,
    isRemoteView,
    remoteLabel: remoteUploadLabel,
    isRecentFiles: Boolean(isRecentFiles),
    uploadedBy: filterState.uploadedBy,
    driveLabel: scopedSearchLabel,
  });
  const searchTermTooShort = shouldHintSearchTermTooShort({
    usesDriveScopedSearch: useRemoteSearch,
    searchTerm,
    fileExtension: filterState.fileExtension,
    uploadedBy: filterState.uploadedBy,
  });
  const {
    data: remoteSearchResults,
    isFetching: isRemoteSearching,
    error: remoteSearchError,
    refetch: retryRemoteSearch,
  } = useDriveScopedSearch({
      accountId: polkadotAddress,
      label: scopedSearchLabel,
      criteria: recursiveCriteria,
      enabled: useRemoteSearch,
    });

  const { data: recursiveResults, isFetching: isRecursiveSearching } =
    useRecursiveFileSearch({
      accountId: polkadotAddress,
      label: recursiveSearchLabel,
      subfolder: recursiveSearchSubfolder,
      criteria: recursiveCriteria,
      enabled: hasActiveSearchOrFilter && !isRecentFiles && !useRemoteSearch,
    });

  // When the recursive search is active (filter set + drive context),
  // show its flat result; otherwise fall back to the in-memory filter
  // applied to the current level's listing. This is the console-parity
  // behaviour the user asked for: filters reach across every nested
  // folder instead of stopping at the rows currently loaded in memory.
  // Rust already asks the server for exactly the rows the chosen "Added by"
  // covers (the owner is two queries, merged). Checking them here against
  // the column's own rule means a row is never listed under a person the
  // column would not name, whatever the server sent.
  const uploaderFilteredSearchResults = useMemo(
    () =>
      filterState.uploadedBy
        ? remoteSearchResults.filter((f) =>
            matchesUploader(f, filterState.uploadedBy, {
              sessionSs58: polkadotAddress ?? undefined,
              driveOwnerSs58: addedByOwnerSs58,
            }),
          )
        : remoteSearchResults,
    [remoteSearchResults, filterState.uploadedBy, polkadotAddress, addedByOwnerSs58],
  );
  const filteredData = useRemoteSearch
    ? uploaderFilteredSearchResults
    : useRecursiveResults
      ? recursiveResults
      : inMemoryFilteredData;

  // How many pages the browsed level has, and whether a pager is warranted.
  // `totalCount` is the level's own size: the server's count for a remote
  // drive, the listing's length for a local one. A filter is excluded
  // because the view is then a search result, not this level.
  //
  // It covers the drive ROOT as well as a folder inside one. The root was
  // excluded before, which is why the main Drive page had no pager at all
  // and still grew as the reader scrolled.
  const browsePagingActive = !isRecentFiles && !hasActiveSearchOrFilter;
  // Stable identity, so a paged view does not hand the memoized table a new
  // `loadMore` every render and defeat its row memo.
  const noopLoadMore = useCallback(() => {}, []);
  // A remote level is paged by the SERVER, so its count comes from there and
  // the rows in hand are already the page. Everything else arrives whole and
  // is counted and sliced here.
  const browsePagedOnServer = browsePagingActive && isRemoteView;

  // Rows a delete or a move took away leave the list at once, before the
  // listing is read again (`pendingRemovals`); a failure brings them back.
  const pendingRemovals = useAtomValue(pendingRemovalsAtom);
  const removalNow = useRemovalClock(pendingRemovals);
  const removalFolder = isNested ? urlSubFolderPath || "" : "";
  const statusFilteredData = useMemo(() => {
    const shown = filterState.excludedOnly
      ? filteredData.filter((file) => isExcludedSyncStatus(file.syncStatus))
      : filteredData;
    return withoutPendingRemovals(
      shown,
      pendingRemovals,
      (file) => ({ label: file.label, path: driveRelativePathFor(file, removalFolder) }),
      removalNow,
    );
  }, [filteredData, filterState.excludedOnly, pendingRemovals, removalNow, removalFolder]);

  // How big the level is. A server-paged remote level reports its own size;
  // every other view holds all of its rows, so the list IS the count.
  const browseTotalItems = browsePagedOnServer
    ? nestedListing.totalCount
    : statusFilteredData.length;
  const browseTotalPages = Math.max(
    1,
    Math.ceil(browseTotalItems / Math.max(1, browsePageSize)),
  );
  // Not simply `totalPages > 1`: the size control lives inside the pager, so
  // that rule left a reader who picked 50 stranded on it the moment a folder
  // fitted on one page. See `shouldShowBrowsePager`.
  const showBrowsePager = shouldShowBrowsePager({
    pagingActive: browsePagingActive,
    totalPages: browseTotalPages,
    pageSize: browsePageSize,
  });

  // The rows for the page on screen.
  //
  // A server-paged level already holds exactly them. Everything else is
  // sliced here, and this is the ONLY slice: the listing hook returns local
  // levels whole for precisely this reason.
  const browsePageRows = useMemo(() => {
    if (!browsePagingActive) return null;
    if (browsePagedOnServer) return statusFilteredData;
    const start = (browsePage - 1) * browsePageSize;
    return statusFilteredData.slice(start, start + browsePageSize);
  }, [
    browsePagingActive,
    browsePagedOnServer,
    statusFilteredData,
    browsePage,
    browsePageSize,
  ]);

  // Where the page begins inside the SORTED level.
  //
  // The table sorts the whole level and renders a window of it, so it needs
  // the window's start, not just its length. A server-paged remote level is
  // handed only its own page as `allFiles`, so that window starts at 0.
  const browseWindowStart =
    !browsePagingActive || browsePagedOnServer
      ? 0
      : (browsePage - 1) * browsePageSize;

  // A page that no longer exists (files deleted, a smaller page size, a
  // filter cleared) would render empty with a pager pointing past the end.
  useEffect(() => {
    if (browsePagingActive && browsePage > browseTotalPages) {
      setBrowsePage(browseTotalPages);
    }
  }, [browsePagingActive, browsePage, browseTotalPages, setBrowsePage]);

  // Folded into `isLoading` so transitions where the underlying dataset
  // swaps — nested→root navigation, switching `activeSyncFolderLabel`
  // from the Local cards — surface the skeleton instead of the previous
  // filter result during the ~150ms debounce + IPC window.
  // `isRecursiveSearching` / `isRemoteSearching` cover the two cross-folder
  // filter paths (local disk, and the server for a browsed drive): the user
  // typed into search and we're still waiting on the new IPC. Folding it
  // in keeps the loading shell consistent whether the active filter
  // path is in-memory or recursive.
  const isLoading =
    isManualRefreshing ||
    (isRecentFiles
      ? isRecentFilesLoading || isFiltering
      : isNested || isRemoteRoot
        ? nestedListing.isLoading || isFiltering || isRecursiveSearching || isRemoteSearching
        : isRegularFilesLoading || isFiltering || isRecursiveSearching || isRemoteSearching);

  // Infinite scroll state for list and card views. Cheap keyFn (no row
  // serialization) so the source-changed check stays O(1) during sync refetches.
  const { visibleData, hasMore, loadMore, resetScroll } = useInfiniteScroll(
    statusFilteredData,
    (f) =>
      `${f.label ?? ""}::${f.actualFileName ?? f.arionHash}::${f.lastChargedAt}`,
  );

  // Remote views chain TWO pagination layers behind one scroll sentinel:
  // first the in-memory render window walks the rows already fetched, then —
  // once that window is exhausted — the next SERVER page is fetched and
  // appended (console/mobile-style lazy loading). Local views only ever have
  // the first layer.
  //
  // Destructured ONCE: the hook returns a fresh object every render, and
  // using it whole as a dependency handed the memoized FilesTable a new
  // `loadMore` prop per render (defeating its memo — every unrelated
  // container re-render repainted all visible rows) and re-armed the
  // prefetch effect below on every render. The destructured pieces are
  // referentially stable (useCallback / primitives).
  const {
    hasMore: remoteListingHasMore,
    loadMore: remoteListingLoadMore,
    isLoadingMore: remoteIsLoadingMore,
  } = nestedListing;
  const remoteHasMore = isRemoteView && remoteListingHasMore;
  const effectiveHasMore = hasMore || remoteHasMore;

  const onSortedLevel = useShowInFolder({
    isRecentFiles,
    polkadotAddress,
    viewMode,
    route,
    paging,
    filterDriveLabel,
    isLoading,
    statusFilteredData,
    rendered: browsePageRows ?? visibleData,
    browsePagedOnServer,
    browsePagingActive,
    refreshNestedListing,
    refetchUserFiles,
  });
  const effectiveLoadMore = useCallback(() => {
    if (hasMore) {
      loadMore();
      return;
    }
    if (remoteHasMore) {
      // `loadMore` with nothing buffered arms the render window to grow when
      // the fetched page appends — without it the page lands entirely beyond
      // the window, nothing paints, and (since the sentinel fires only on
      // enter transitions) pagination stalls until the user jiggles the
      // scroll.
      loadMore();
      remoteListingLoadMore();
    }
  }, [hasMore, loadMore, remoteHasMore, remoteListingLoadMore]);

  // PREFETCH: keep roughly one server page of un-rendered buffer ahead of the
  // scroll position, so reaching the bottom appends instantly instead of
  // waiting a round-trip at every page boundary. The hook's single-flight
  // latch + failure cooldown make redundant calls free.
  //
  // The buffer is measured against the UNFILTERED fetched rows on purpose:
  // measuring the filtered set turned an active search over a large level
  // into an unbounded chain-fetch (few matches ⇒ buffer never fills ⇒ every
  // page completion immediately pulled the next — thousands of requests).
  // With a filter active the unfiltered buffer fills after one page and
  // prefetch idles; explicit scrolling still pages via the sentinel.
  const remoteBuffered = nestedListing.data.length - visibleData.length;
  useEffect(() => {
    if (!remoteHasMore) return;
    if (remoteBuffered < 50) {
      remoteListingLoadMore();
    }
  }, [remoteHasMore, remoteBuffered, remoteListingLoadMore]);

  const filterActions = useDriveFilterActions({
    filters,
    addedByOptions,
    activeSyncFolderLabel,
    resetScroll,
  });

  const refreshForCurrentView = isRecentFiles
    ? refreshRecentFilesCallback
    : isNested || isRemoteRoot
      ? refreshNestedListing
      : refreshUserFilesCallback;
  const handleManualRefresh = () => {
    if (manualRefreshTimerRef.current) {
      clearTimeout(manualRefreshTimerRef.current);
    }
    setIsManualRefreshing(true);
    refreshForCurrentView();
    manualRefreshTimerRef.current = setTimeout(
      () => setIsManualRefreshing(false),
      600,
    );
  };

  // Why there is nothing to list, when that is because it could not be read:
  // the server's search, or the folder on screen. An account with no session
  // yet is not a failure (`isLoadError`).
  const readError = useRemoteSearch
    ? remoteSearchError
    : !hasActiveSearchOrFilter && (isNested || isRemoteRoot)
      ? nestedListing.error
      : null;
  const loadError = isLoadError(Boolean(readError), readError) ? readError : null;
  const retryLoad = useRemoteSearch ? retryRemoteSearch : handleManualRefresh;

  return {
    ...paging,
    ...filterActions,
    loadError,
    retryLoad,
    searchTerm,
    filterState,
    searchTermTooShort,
    showExcludedFilter,
    allData,
    statusFilteredData,
    visibleData,
    isLoading,
    refreshNestedListing,
    handleManualRefresh,
    browsePagingActive,
    browsePagedOnServer,
    browsePageRows,
    browseWindowStart,
    browseTotalItems,
    browseTotalPages,
    showBrowsePager,
    noopLoadMore,
    effectiveHasMore,
    effectiveLoadMore,
    remoteIsLoadingMore,
    onSortedLevel,
  };
}

export type DriveListing = ReturnType<typeof useDriveListing>;
