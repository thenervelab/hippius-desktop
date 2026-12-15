"use client";

import { SyncConnectivityAlert } from "@/components/ui/SyncConnectivityAlert";
import { Pagination } from "@/components/ui/table";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import { cn } from "@/app/lib/utils";

import { BROWSE_PAGE_SIZE_OPTIONS } from "../browsePager";
import DriveContent from "../DriveContent";
import DriveHeader from "../DriveHeader";
import { DriveIndexerBanner } from "../driveIndexerStatus";
import DriveMoveProvider from "../move/DriveMoveProvider";
import { pagerStripeClass } from "../pagerStripe";
import { SelectionBarRoom } from "../SelectionActionBar";
import UploadingHereStrip from "../UploadingHereStrip";
import type { BrowsedDrive } from "./useBrowsedDrive";
import type { DriveActions } from "./useDriveActions";
import type { DriveListing } from "./useDriveListing";
import type { DriveNavigation } from "./useDriveNavigation";
import type { DriveRouteState } from "./useDriveRouteState";
import type { DriveSetup } from "./useDriveSetup";
import type { DriveSources } from "./useDriveSources";
import type { DriveUploadRoom } from "./useDriveUploadRoom";
import type { OpenDrive } from "./useOpenDrive";

interface DriveViewProps {
  isRecentFiles: boolean;
  viewMode: "list" | "card";
  onViewModeChange: (mode: "list" | "card") => void;
  formattedStorageSize: string;
  displayedFileCount: number | string;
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
  isRecentFiles,
  viewMode,
  onViewModeChange,
  formattedStorageSize,
  displayedFileCount,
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
  const { regularFilesData, error } = sources;
  const {
    pinned,
    parent,
    activeSyncFolderLabel,
    isOnLocalView,
    isNested,
    nestedDrive,
    isRemoteView,
    remoteUploadLabel,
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
    statusFilteredData,
    visibleData,
    searchTerm,
    searchTermTooShort,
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
    hasAnySyncPath,
    hasNoSyncPaths,
    isCurrentSyncPathEmpty,
    handleNavigateToSettings,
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
    addButtonRef,
    isFolderUploadOpen,
    folderUploadInitialPath,
    handleFolderUploadOpenChange,
    handleContextUploadFile,
    handleContextAddFolder,
    handleContextAddSyncFolder,
    isDownloadingFolder,
    handleDownloadNestedFolder,
  } = actions;

  // Compute whether sync path is effectively empty
  let effectiveSyncPathEmpty = false;

  if (isRecentFiles) {
    effectiveSyncPathEmpty = !hasAnySyncPath;
  } else if (isRemoteView) {
    // A remote drive has no local sync path by definition — the "set up
    // sync" empty state would be wrong here. An empty remote folder just
    // renders the plain no-entries state.
    effectiveSyncPathEmpty = false;
  } else {
    effectiveSyncPathEmpty = isCurrentSyncPathEmpty;
  }

  // Get file count for view all button
  const privateFileCount =
    regularFilesData?.files.filter((f) => f.type?.toLowerCase() === "private")
      .length || 0;

  // Drive content node — used both as a sibling (recent files) and
  // as children of DriveHeader (drive view, so it lives inside the
  // inner white card per Figma).
  const driveContent = (
    <DriveContent
      isRecentFiles={isRecentFiles}
      isLoading={isLoading}
      filteredData={statusFilteredData}
      // Paging owns what is on screen: the reveal-on-scroll
      // window is the thing it replaces, so a paged view must
      // not also be sliced by it.
      displayedData={browsePageRows ?? visibleData}
      searchTerm={searchTerm}
      searchTermTooShort={searchTermTooShort}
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
      onSyncPathConfigured={
        isRecentFiles ? handleNavigateToSettings : handleStartSyncing
      }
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
  // browsed listing: Recent Files is a synthetic cross-drive merge
  // with no level to page, and a filter replaces the whole view
  // with a server-side search result that spans every folder.
  const browsePager =
    showBrowsePager ? (
      // `pt-4`: the pager is a control under the table, not the
      // table's last row. Without it the page numbers sat flush
      // against the final row's bottom rule and read as part of it.
      <div
        className={cn(
          "px-3 pb-3 pt-4 sm:px-5",
          // Carries the row striping past the last row, so the block
          // does not end on two bands of the same tone. Which band
          // that is depends on how many rows the page rendered, so
          // it cannot be a fixed class: see `pagerStripeClass`.
          pagerStripeClass((browsePageRows ?? visibleData).length),
        )}
      >
        <Pagination
          currentPage={browsePage}
          totalPages={browseTotalPages}
          setPage={setBrowsePage}
          totalCount={browseTotalItems}
          pageSize={browsePageSize}
          setPageSize={handleBrowsePageSizeChange}
          pageSizeOptions={BROWSE_PAGE_SIZE_OPTIONS}
        />
      </div>
    ) : null;

  const driveHeader = (
    <DriveHeader
      isRecentFiles={isRecentFiles}
      isRefetching={false}
      isFetching={false}
      formattedStorageSize={formattedStorageSize}
      storageLabel={storageLabel}
      allFilteredDataLength={displayedFileCount}
      viewMode={viewMode}
      setViewMode={onViewModeChange}
      searchTerm={searchTerm}
      handleSearchChange={handleSearchChange}
      activeFilters={activeFilters}
      handleRemoveFilter={handleRemoveFilter}
      refetchUserFiles={handleManualRefresh}
      addButtonRef={addButtonRef}
      privateFileCount={privateFileCount}
      isSyncPathEmpty={effectiveSyncPathEmpty}
      // A browsed shared drive is no longer excluded: its wire
      // identity travels in the label, so uploads and New Folder
      // address the owner's namespace rather than this account's.
      // Whether the viewer MAY write is the role's business, and
      // that is `isReadOnlyDrive`.
      hideUploads={isRemoteView}
      remoteUpload={
        // The label the remote listing itself reads, so the
        // upload lands in the folder on screen rather than in
        // whichever drive happened to be active before.
        isRemoteView && remoteUploadLabel
          ? {
              label: remoteUploadLabel,
              parentPath: isNested ? (urlSubFolderPath || undefined) : undefined,
              onUploaded: refreshNestedListing,
            }
          : undefined
      }
      onStartSyncing={handleStartSyncing}
      hasNoSyncPaths={hasNoSyncPaths}
      isStorageFull={isStorageFull}
      onNavigateToSettings={handleNavigateToSettings}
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
    >
      {!isRecentFiles && (
        <>
          <div className="empty:hidden px-3 pt-3 sm:px-4">
            <UploadingHereStrip
              label={
                remoteUploadLabel ??
                (isOnLocalView ? null : activeSyncFolderLabel)
              }
              subPath={isNested ? (urlSubFolderPath ?? "") : ""}
            />
          </div>
          {driveContent}
          {browsePager}
        </>
      )}
    </DriveHeader>
  );

  return (
    <FileSelectionProvider>
      {/* `pb-10` keeps a long, fully-scrolled drive list from sitting flush
          against the bottom of the page scroll. Applied on this outermost
          drive-content wrapper (a plain block in the page scroll) rather than
          inside the table — the table lives in `TableWrapper`, whose
          `overflow-y-auto` clips any padding added below it. Recent Files is
          excluded here: it renders on the Overview/home page, which owns the
          equivalent bottom gap on its `#recent-files` wrapper. */}
      <div className={cn("w-full relative", !isRecentFiles && "px-3 pb-10")}>
        {/* Sync connectivity alert. `SyncReauthRequiredAlert` is
            mounted globally in `ResponsiveContent` so it's visible
            on every authenticated route (not just /files). */}
        <SyncConnectivityAlert
          variant={isRecentFiles ? "compact" : "banner"}
        />

        <DriveIndexerBanner error={indexerBannerError} />

        {isRecentFiles ? (
          // Recent Files card — the OUTER wrapper owns the full card
          // chrome (border + radius + clip), mirroring the drive page's
          // outer grey card. Previously the wrapper painted only bg +
          // shadow with square corners while the header inside rounded
          // its own corners: the wrapper's light corners peeked out
          // behind the header, and the header's bottom radius dangled
          // over the card grid. DriveContent sits as a sibling of
          // DriveHeader inside this one closed card.
          <div
            className={cn(
              "overflow-hidden rounded-[8px]",
              "bg-grey-light-300 border border-grey-dark-100",
              "shadow-[0px_1px_1.1px_0px_rgba(0,0,0,0.04)]",
              "dark:bg-black-primary-bg dark:border-black-300",
              "dark:shadow-[0px_1px_1.1px_0px_rgba(0,0,0,0.4)]",
            )}
          >
            {driveHeader}
            {driveContent}
          </div>
        ) : (
          // Drive view — DriveHeader owns the nested card structure and
          // hosts DriveContent as its children. The move provider wraps
          // both, so a breadcrumb crumb takes a drop like a folder row.
          <DriveMoveProvider target={moveTarget}>{driveHeader}</DriveMoveProvider>
        )}
        <SelectionBarRoom />
      </div>
    </FileSelectionProvider>
  );
}
