"use client";

import { useMemo } from "react";
import { SyncConnectivityAlert } from "@/components/ui/SyncConnectivityAlert";
import { Pagination } from "@/components/ui/table";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";

import { BROWSE_PAGE_SIZE_OPTIONS } from "../browsePager";
import DriveContent from "../DriveContent";
import DriveHeader from "../DriveHeader";
import { folderTotals } from "../folderTotals";
import { DriveIndexerBanner } from "../driveIndexerStatus";
import DriveMoveProvider from "../move/DriveMoveProvider";
import { SelectionToolbarProvider } from "../SelectionToolbarSlot";
import { SelectionScopeContext } from "../SelectionToolbar";
import type { BrowsedDrive } from "./useBrowsedDrive";
import type { DriveActions } from "./useDriveActions";
import type { DriveListing } from "./useDriveListing";
import type { DriveNavigation } from "./useDriveNavigation";
import type { DriveRouteState } from "./useDriveRouteState";
import type { DriveSetup } from "./useDriveSetup";
import type { DriveHeaderStats, DriveSources } from "./useDriveSources";
import type { DriveUploadRoom } from "./useDriveUploadRoom";
import type { OpenDrive } from "./useOpenDrive";

interface DriveViewProps {
  viewMode: "list" | "card";
  onViewModeChange: (mode: "list" | "card") => void;
  /** The open drive's own figures; `null` when they are not known here. */
  driveTotals: DriveHeaderStats | null;
  sources: DriveSources;
  route: DriveRouteState;
  browsedDrive: BrowsedDrive;
  listing: DriveListing;
  setup: DriveSetup;
  navigation: DriveNavigation;
  openDrive: OpenDrive;
  room: DriveUploadRoom;
  actions: DriveActions;
}

/** A drive's files on screen: the header, the table or cards, and the pager. */
export default function DriveView({
  viewMode,
  onViewModeChange,
  driveTotals,
  sources,
  route,
  browsedDrive,
  listing,
  setup,
  navigation,
  openDrive,
  room,
  actions,
}: DriveViewProps) {
  const { error } = sources;
  const {
    pinned,
    parent,
    activeSyncFolderLabel,
    isNested,
    nestedDrive,
    isRemoteView,
    browsedSharedDrive,
    drivePathsByLabel,
    urlFolderName,
    urlMainFolderActualName,
    urlSubFolderPath,
  } = route;
  const {
    storageLabel,
    showAddedByFilter,
    addedByOptions,
    addedByOwnerSs58,
    addedByOwnerName,
  } = browsedDrive;
  const {
    isLoading,
    allData,
    statusFilteredData,
    visibleData,
    searchTerm,
    searchTermTooShort,
    clearSearchAndFilters,
    loadError,
    retryLoad,
    filterState,
    activeFilters,
    showExcludedFilter,
    handleRemoveFilter,
    handleSearchChange,
    handleFileExtensionChange,
    handleDateRangeChange,
    handleFileSizesChange,
    handleExcludedOnlyChange,
    handleUploadedByChange,
    handleManualRefresh,
    refreshNestedListing,
    browsePagingActive,
    browsePagedOnServer,
    browsePageRows,
    browseWindowStart,
    browseTotalItems,
    browseTotalPages,
    showBrowsePager,
    browsePage,
    setBrowsePage,
    browsePageSize,
    handleBrowsePageSizeChange,
    browseSorting,
    handleBrowseSortingChange,
    noopLoadMore,
    effectiveHasMore,
    effectiveLoadMore,
    remoteIsLoadingMore,
    onSortedLevel,
  } = listing;
  const {
    isCurrentSyncPathEmpty,
    handleStartSyncing,
  } = setup;
  const {
    newFolderTarget,
    openDriveLabel,
    openDriveName,
    openDriveCanWrite,
    moveTarget,
    breadcrumbSegments,
  } = openDrive;
  const { isStorageFull, indexerBannerError } = room;
  const {
    uploadFileRef,
    isFolderUploadOpen,
    folderUploadInitialPath,
    handleFolderUploadOpenChange,
    handleContextUploadFile,
    handleContextAddFolder,
    handleContextAddSyncFolder,
    isDownloadingFolder,
    handleDownloadNestedFolder,
  } = actions;

  // A remote drive has no local sync path by definition: the "set up sync"
  // empty state would be wrong there, and an empty remote folder just renders
  // the plain no-entries state.
  const effectiveSyncPathEmpty = !isRemoteView && isCurrentSyncPathEmpty;

  // The files themselves, drawn inside the panel DriveHeader lays out.
  const driveContent = (
    <DriveContent
      isLoading={isLoading}
      filteredData={statusFilteredData}
      // Paging owns what is on screen: the reveal-on-scroll
      // window is the thing it replaces, so a paged view must
      // not also be sliced by it.
      displayedData={browsePageRows ?? visibleData}
      searchTerm={searchTerm}
      searchTermTooShort={searchTermTooShort}
      onClearSearch={clearSearchAndFilters}
      loadError={loadError}
      onRetryLoad={loadError ? retryLoad : undefined}
      activeFilters={activeFilters}
      viewMode={viewMode}
      error={error}
      hasMore={browsePagingActive ? false : effectiveHasMore}
      loadMore={browsePagingActive ? noopLoadMore : effectiveLoadMore}
      isLoadingMore={browsePagingActive ? false : remoteIsLoadingMore}
      isSyncPathEmpty={effectiveSyncPathEmpty}
      isStorageFull={isStorageFull}
      isRemoteView={isRemoteView}
      // The skeleton stands in for a PAGE, so it is the height of
      // one. The old fixed count was sized for a lazily revealed
      // window and left the table jumping when the rows landed.
      skeletonRows={browsePagingActive ? browsePageSize : undefined}
      sorting={browseSorting}
      onSortingChange={handleBrowseSortingChange}
      // Only a server-paged level arrives pre-ordered. A local
      // level is held whole here, so the table still sorts it
      // itself and gets a globally correct order for free.
      serverSorted={browsePagedOnServer}
      windowStart={browseWindowStart}
      onSortedLevel={onSortedLevel}
      newFolderTarget={newFolderTarget}
      readOnly={!openDriveCanWrite}
      onSyncPathConfigured={handleStartSyncing}
      onUploadFile={
        isRemoteView ? undefined : handleContextUploadFile
      }
      onAddFolder={isRemoteView ? undefined : handleContextAddFolder}
      onAddSyncFolder={
        isRemoteView ? undefined : handleContextAddSyncFolder
      }
      drivePathsByLabel={drivePathsByLabel}
      currentSubfolderPath={
        isNested ? (urlSubFolderPath ?? "") : null
      }
      showUploadedBy={showAddedByFilter}
      driveOwnerSs58={addedByOwnerSs58}
      driveOwnerName={addedByOwnerName}
    />
  );

  // The pager sits under the rows it pages, and only for the
  // browsed listing: a filter replaces the whole view with a
  // server-side search result that spans every folder.
  const browsePager =
    showBrowsePager ? (
      <Pagination
        currentPage={browsePage}
        totalPages={browseTotalPages}
        setPage={setBrowsePage}
        totalCount={browseTotalItems}
        pageSize={browsePageSize}
        setPageSize={handleBrowsePageSizeChange}
        pageSizeOptions={BROWSE_PAGE_SIZE_OPTIONS}
      />
    ) : null;

  // A level cut into pages: the selection says how much of it the page is.
  const selectionScope = useMemo(
    () =>
      showBrowsePager && browsePageRows
        ? { pageRows: browsePageRows.length, total: browseTotalItems }
        : null,
    [showBrowsePager, browsePageRows, browseTotalItems],
  );

  // Inside a folder the drive's totals would answer another question: the
  // folder's own are given instead, as far as its level says them. So are a
  // drive's whose totals are not known here (a shared drive at its root).
  const totals =
    isNested || !driveTotals
      ? folderTotals(isLoading ? [] : allData, !browsePagedOnServer || allData.length === browseTotalItems)
      : { size: driveTotals.formattedStorageSize, files: driveTotals.displayedFileCount };

  const driveHeader = (
    <DriveHeader
      formattedStorageSize={totals.size}
      storageLabel={isNested ? undefined : storageLabel}
      allFilteredDataLength={totals.files}
      viewMode={viewMode}
      setViewMode={onViewModeChange}
      searchTerm={searchTerm}
      handleSearchChange={handleSearchChange}
      activeFilters={activeFilters}
      handleRemoveFilter={handleRemoveFilter}
      refetchUserFiles={handleManualRefresh}
      sorting={browsePagingActive ? browseSorting : undefined}
      onSortingChange={browsePagingActive ? handleBrowseSortingChange : undefined}
      uploadFileRef={uploadFileRef}
      isSyncPathEmpty={effectiveSyncPathEmpty}
      // A browsed shared drive is no longer excluded: its wire
      // identity travels in the label, so uploads and New Folder
      // address the owner's namespace rather than this account's.
      // Whether the viewer MAY write is the role's business, and
      // that is `isReadOnlyDrive`.
      hideUploads={isRemoteView}
      onStartSyncing={handleStartSyncing}
      isStorageFull={isStorageFull}
      selectedFileExtension={filterState.fileExtension}
      selectedDateRange={filterState.dateRange}
      selectedFileSizes={filterState.fileSizes}
      excludedOnly={filterState.excludedOnly}
      onFileExtensionChange={handleFileExtensionChange}
      onDateRangeChange={handleDateRangeChange}
      onFileSizesChange={handleFileSizesChange}
      onExcludedOnlyChange={handleExcludedOnlyChange}
      showExcludedFilter={showExcludedFilter}
      addedByOptions={showAddedByFilter ? addedByOptions : undefined}
      selectedUploadedBy={filterState.uploadedBy}
      onUploadedByChange={
        showAddedByFilter ? handleUploadedByChange : undefined
      }
      defaultFolderLabel={activeSyncFolderLabel}
      isFolderUploadOpen={isFolderUploadOpen}
      onSetFolderUploadOpen={handleFolderUploadOpenChange}
      folderUploadInitialPath={folderUploadInitialPath}
      breadcrumbSegments={breadcrumbSegments}
      onBreadcrumbLocalClick={navigation.handleNavigateToLocalView}
      // A pinned page has no folder list for the root crumb to open.
      hideBreadcrumbRoot={Boolean(pinned)}
      breadcrumbRootLabel={parent?.label}
      openDriveLabel={openDriveLabel}
      browsedSharedDrive={browsedSharedDrive}
      isReadOnlyDrive={!openDriveCanWrite}
      openDriveDisplayName={openDriveName}
      isNested={isNested}
      nestedFolderName={isNested ? urlFolderName : null}
      nestedSubfolderPath={isNested ? urlSubFolderPath : null}
      nestedSyncBasePath={
        isNested ? (nestedDrive?.syncPath ?? null) : null
      }
      nestedMainFolderActualName={
        isNested ? urlMainFolderActualName : null
      }
      onNestedUploadSuccess={
        isNested && !isRemoteView ? refreshNestedListing : undefined
      }
      onDownloadFolder={
        // Local nested only: the zip export packs from the local
        // sync root, which a remote drive doesn't have.
        isNested && !isRemoteView
          ? handleDownloadNestedFolder
          : undefined
      }
      isDownloadingFolder={isDownloadingFolder}
      footer={browsePager}
    >
      {driveContent}
    </DriveHeader>
  );

  return (
    <FileSelectionProvider place={`${activeSyncFolderLabel ?? ""}/${isNested ? urlSubFolderPath : ""}`}>
      <div className="relative w-full px-3 pb-3">
        {/* Sync connectivity alert. `SyncReauthRequiredAlert` is
            mounted globally in `ResponsiveContent` so it's visible
            on every authenticated route (not just /files). */}
        <SyncConnectivityAlert variant="banner" />

        <DriveIndexerBanner error={indexerBannerError} />

        <SelectionToolbarProvider>
          <SelectionScopeContext.Provider value={selectionScope}>
            {/* The move provider wraps the header and the files, so a breadcrumb
                crumb takes a drop like a folder row. */}
            <DriveMoveProvider target={moveTarget}>{driveHeader}</DriveMoveProvider>
          </SelectionScopeContext.Provider>
        </SelectionToolbarProvider>
      </div>
    </FileSelectionProvider>
  );
}
