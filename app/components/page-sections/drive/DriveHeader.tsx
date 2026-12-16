"use client";

import { FC, ReactNode, useState } from "react";
import { Button, Icons, RefreshButton, SearchInput } from "@/components/ui";
import { cn } from "@/lib/utils";
import UploadFileHost, { type UploadFileHostRef } from "./UploadFileHost";
import StorageStateList from "./storage-stats";
import { ActiveFilter } from "@/lib/utils/fileFilterUtils";
import FilterChips from "./filter-chips";
import FilesPanel from "./FilesPanel";
import FolderUploadDialog from "./FolderUploadDialog";
import FolderToFolderUploadDialog from "./FolderToFolderUploadDialog";
import DriveSharingHeaderMark from "./DriveSharingHeaderMark";
import { FolderSharingHeaderMark } from "./FolderSharingMark";
import SyncFolderBreadcrumb, {
  BreadcrumbSegment,
} from "./SyncFolderBreadcrumb";
import { useFilesNavigation } from "@/lib/hooks/useFilesNavigation";
import { useTriggerSync } from "@/app/lib/hooks/useTriggerSync";

import useNavigationLoader from "@/app/lib/hooks/useNavigationLoader";
import StartSyncingButton from "@/app/components/StartSyncingButton";
import FilterPills from "./FilterPills";
import type { UploaderOption } from "./AddedByFilter";
import type { FileExtension } from "@/app/lib/utils/fileTypeMapper";
import type { DateRange } from "@/app/lib/types/dateRange";
import { resolveUploadAction, SECONDARY_PILL_CLASSES } from "./uploadActions";
import OpenFolderMenu from "./OpenFolderMenu";
import CaptureButtons from "@/app/components/capture/CaptureButtons";
import ViewModeToggle from "./ViewModeToggle";

interface DriveHeaderProps {
  isRecentFiles?: boolean;
  isRefetching?: boolean;
  isFetching?: boolean;
  formattedStorageSize: string;
  /** Console parity — see StorageStateList. Defaults to "Storage Used:". */
  storageLabel?: string;
  allFilteredDataLength: number | string;
  viewMode: "list" | "card";
  setViewMode: (mode: "list" | "card") => void;
  searchTerm: string;
  handleSearchChange: (value: string) => void;
  activeFilters: ActiveFilter[];
  handleRemoveFilter: (filter: ActiveFilter) => void;
  refetchUserFiles: () => void;
  /** Opens the upload dialog for this view (the New and right-click menus). */
  uploadFileRef: React.RefObject<UploadFileHostRef | null>;
  privateFileCount?: number;
  publicFileCount?: number;
  isSyncPathEmpty?: boolean;
  /** No local upload dialog here: a drive that is not synced on this
   *  computer has no local folder to drop files into. Its uploads go straight
   *  to the server from the New and right-click menus (`DriveContent`). */
  hideUploads?: boolean;
  onStartSyncing?: () => void;
  hasNoSyncPaths?: boolean;
  /** When true, the header "Start Syncing" button is dimmed and its
   *  click is rerouted to the billing plans page — without credits the
   *  sync flow can't succeed anyway, so the button doubles as the
   *  top-up entry point. */
  isStorageFull?: boolean;
  onNavigateToSettings?: () => void;
  // Filter props — single-select extension + date-range match console UX.
  selectedFileExtension?: FileExtension;
  selectedDateRange?: DateRange;
  selectedFileSizes: number[];
  excludedOnly?: boolean;
  onFileExtensionChange: (extension: FileExtension | undefined) => void;
  onDateRangeChange: (range: DateRange | undefined) => void;
  onFileSizesChange: (sizes: number[]) => void;
  onExcludedOnlyChange?: (excludedOnly: boolean) => void;
  /** See `shouldOfferExcludedFilter` — hidden on a drive with no rules. */
  showExcludedFilter?: boolean;
  /** Shared-drive "Added by" options; omit when the drive is not shared. */
  addedByOptions?: UploaderOption[];
  selectedUploadedBy?: string;
  onUploadedByChange?: (ss58: string | undefined) => void;
  defaultFolderLabel?: string | null;
  isFolderUploadOpen?: boolean;
  onSetFolderUploadOpen?: (open: boolean) => void;
  /** Pre-populates the FolderUploadDialog's path field — used when a
   *  folder is dropped onto the files table and the dialog is opened
   *  with that folder already selected. */
  folderUploadInitialPath?: string;
  // Breadcrumb props: the line above the files panel, with the actions.
  breadcrumbSegments?: BreadcrumbSegment[];
  onBreadcrumbLocalClick?: () => void;
  /** No "My Drive" root crumb: the page is pinned to one drive (Captures). */
  hideBreadcrumbRoot?: boolean;
  /** The root crumb's words when the drive was opened from another page ("Shared"). */
  breadcrumbRootLabel?: string;
  /**
   * The drive currently open, by local label. Drives the header's shared
   * badge and its way in to managing access, so standing inside a drive says
   * the same thing its row in the list does.
   */
  openDriveLabel?: string | null;
  openDriveDisplayName?: string | null;
  /** True when the open drive is one this account may only read. */
  isReadOnlyDrive?: boolean;
  /**
   * Set when the open drive is one somebody shared with this account and it
   * is being browsed WITHOUT being synced here — there is no local label, so
   * the header identifies it by its wire identity.
   */
  browsedSharedDrive?: { ownerSs58: string; folderHash: string } | null;
  // Nested folder browsing mode. When `isNested` is true:
  //  - the Upload File and Upload Folder actions target
  //    `nestedSubfolderPath` instead of the active sync drive's root,
  //  - per-folder stats (StorageStateList) are hidden,
  //  - the title's menu offers "Download folder".
  isNested?: boolean;
  /** Display name of the folder the user is currently inside. Used as the upload dialog title. */
  nestedFolderName?: string | null;
  /** Sync-root-relative path of the current folder (e.g. "Photos/2024"). */
  nestedSubfolderPath?: string | null;
  /** Absolute filesystem path of the active sync drive's root. */
  nestedSyncBasePath?: string | null;
  /** "mainFolderActualName" portion expected by FolderToFolderUploadDialog. */
  nestedMainFolderActualName?: string | null;
  /** Fires when a nested upload (file or folder) completes successfully. */
  onNestedUploadSuccess?: () => void;
  /** "Download folder" in the title's menu, shown only when nested. */
  onDownloadFolder?: () => void;
  /** A download of this folder is in flight. */
  isDownloadingFolder?: boolean;
  /** The files themselves, drawn inside the panel. */
  children?: ReactNode;
}

const DriveHeader: FC<DriveHeaderProps> = ({
  isRecentFiles = false,
  isRefetching = false,
  isFetching = false,
  formattedStorageSize,
  storageLabel = "Storage Used:",
  allFilteredDataLength,
  viewMode,
  setViewMode,
  searchTerm,
  handleSearchChange,
  activeFilters,
  handleRemoveFilter,
  refetchUserFiles,
  uploadFileRef,
  isSyncPathEmpty = false,
  hideUploads = false,
  onStartSyncing,
  hasNoSyncPaths = false,
  isStorageFull = false,
  onNavigateToSettings,
  // Filter props
  selectedFileExtension,
  selectedDateRange,
  selectedFileSizes,
  excludedOnly = false,
  onFileExtensionChange,
  onDateRangeChange,
  onFileSizesChange,
  onExcludedOnlyChange,
  showExcludedFilter = false,
  addedByOptions,
  selectedUploadedBy,
  onUploadedByChange,
  defaultFolderLabel,
  isFolderUploadOpen: isFolderUploadOpenProp,
  onSetFolderUploadOpen,
  folderUploadInitialPath,
  breadcrumbSegments = [],
  openDriveLabel,
  openDriveDisplayName,
  isReadOnlyDrive = false,
  browsedSharedDrive = null,
  onBreadcrumbLocalClick,
  hideBreadcrumbRoot = false,
  breadcrumbRootLabel,
  isNested = false,
  nestedFolderName = null,
  nestedSubfolderPath = null,
  nestedSyncBasePath = null,
  nestedMainFolderActualName = null,
  onNestedUploadSuccess,
  onDownloadFolder,
  isDownloadingFolder = false,
  children,
}) => {
  const [isFolderUploadOpenLocal, setIsFolderUploadOpenLocal] = useState(false);
  const isFolderUploadOpen = isFolderUploadOpenProp ?? isFolderUploadOpenLocal;
  const setIsFolderUploadOpen =
    onSetFolderUploadOpen ?? setIsFolderUploadOpenLocal;
  const triggerSync = useTriggerSync();

  const { navigateToFilesView } = useFilesNavigation();
  const { push } = useNavigationLoader();

  const handleViewAllFiles = () => {
    navigateToFilesView();
    push("/files");
  };

  // At the root of a page pinned to one drive (Captures) the top bar already
  // says where this is: no trail, and no menu, whose one item there is the
  // sidebar's Shared.
  const atPinnedRoot = hideBreadcrumbRoot && breadcrumbSegments.length <= 1;

  // What the panel's search looks through, which tells it from the top bar's
  // search of every drive. Inside a folder synced here it is that folder and
  // what is under it; anything else is searched by drive.
  const searchPlaceholder = isNested && !hideUploads ? "Search this folder" : "Search this drive";

  // Whether this view takes uploads through the local dialogs.
  const uploadAction = resolveUploadAction({
    hideUploads,
    isReadOnlyDrive,
    isRecentFiles: Boolean(isRecentFiles),
    hasNoSyncPaths: Boolean(hasNoSyncPaths),
    isSyncPathEmpty: Boolean(isSyncPathEmpty),
  });

  // Where the open drive has no folder on this computer yet. Uploads and
  // captures have no button here: both New menus add to the open folder.
  const startSyncing = (isSyncPathEmpty || (isRecentFiles && hasNoSyncPaths)) && (
    // Disabled, not a dialog on click, while storage is blocked. Drops still
    // explain via the dialog.
    <StartSyncingButton
      onClick={
        isStorageFull
          ? undefined
          : isRecentFiles && hasNoSyncPaths
            ? onNavigateToSettings
            : onStartSyncing
      }
      disabled={isStorageFull}
    />
  );

  const refreshButton = (
    <RefreshButton
      refetching={isRefetching || isFetching}
      className="size-8 border-drive-chip-border bg-drive-raised hover:bg-drive-row-active dark:border-drive-chip-border dark:bg-drive-raised dark:hover:bg-drive-row-active"
      iconClassName="size-4"
      onClick={() => {
        triggerSync();
        refetchUserFiles();
      }}
    />
  );

  const folderMenu = (
    <OpenFolderMenu
      onDownloadFolder={isNested ? onDownloadFolder : undefined}
      isDownloadingFolder={isDownloadingFolder}
    />
  );

  const viewModeToggle = <ViewModeToggle viewMode={viewMode} setViewMode={setViewMode} />;

  return (
    <>
      {isRecentFiles ? (
        <FilesPanel
          title="Recent Files"
          controls={
            <>
              {refreshButton}
              {viewModeToggle}
              <Button
                variant="defaultStable"
                size="auto"
                onClick={handleViewAllFiles}
                className={SECONDARY_PILL_CLASSES}
              >
                View All Files
                <Icons.ArrowRight className="size-[0.875rem]" />
              </Button>
              {startSyncing}
            </>
          }
        >
          {children}
        </FilesPanel>
      ) : (
        <>
          {/* Where this is. Anything beside it keeps the right edge with
              `ml-auto`, not `justify-between`, which would leave it at the
              START of a wrapped line, so it moved with the folder's depth. */}
          <div
            className={cn(
              "flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2",
              atPinnedRoot ? "pb-3 pt-2" : "pb-5 pt-3",
            )}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {!atPinnedRoot && (
                <SyncFolderBreadcrumb
                  segments={breadcrumbSegments}
                  onLocalClick={onBreadcrumbLocalClick ?? (() => {})}
                  hideRoot={hideBreadcrumbRoot}
                  rootLabel={breadcrumbRootLabel}
                  className="mt-0 mb-0"
                />
              )}
              {!atPinnedRoot && folderMenu}
              <DriveSharingHeaderMark
                label={openDriveLabel}
                displayName={openDriveDisplayName}
                browsedSharedDrive={browsedSharedDrive}
              />
              {/* Inside a folder shared on its own, that folder's mark. The
                  drive mark above counts whole-drive people only, this one
                  the folder's, so nobody is counted twice. */}
              {isNested && !browsedSharedDrive ? (
                <FolderSharingHeaderMark
                  label={openDriveLabel}
                  folderPath={nestedSubfolderPath}
                />
              ) : null}
            </div>
            {hideBreadcrumbRoot || startSyncing ? (
              <div className="ml-auto flex flex-wrap items-center gap-3">
                {/* The Captures page is where captures are taken, so it keeps
                    its own buttons. */}
                {hideBreadcrumbRoot && <CaptureButtons />}
                {/* At the root of Captures the menu sits with those buttons,
                    so no row holds only the menu. */}
                {atPinnedRoot && isNested && onDownloadFolder && folderMenu}
                {startSyncing}
              </div>
            ) : null}
          </div>

          <FilesPanel
            title="Files"
            className="mb-2.5"
            controls={
              <>
                {/* Stats are hidden inside a nested folder: the totals
                    relate to the active sync drive as a whole, which is
                    a confusing reference once the user has dived in. */}
                {!isNested && (
                  <StorageStateList
                    storageUsed={formattedStorageSize}
                    storageLabel={storageLabel}
                    numberOfFiles={allFilteredDataLength ?? 0}
                  />
                )}
                <FilterPills
                  selectedFileExtension={selectedFileExtension}
                  selectedDateRange={selectedDateRange}
                  selectedFileSizes={selectedFileSizes}
                  excludedOnly={excludedOnly}
                  onFileExtensionChange={onFileExtensionChange}
                  onDateRangeChange={onDateRangeChange}
                  onFileSizesChange={onFileSizesChange}
                  onExcludedOnlyChange={onExcludedOnlyChange}
                  showExcludedFilter={showExcludedFilter}
                  addedByOptions={addedByOptions}
                  selectedUploadedBy={selectedUploadedBy}
                  onUploadedByChange={onUploadedByChange}
                />
                <SearchInput
                  value={searchTerm}
                  onChange={handleSearchChange}
                  placeholder={searchPlaceholder}
                  className="w-[180px]"
                />
                {refreshButton}
                {viewModeToggle}
              </>
            }
            chips={
              activeFilters.length > 0 ? (
                <FilterChips
                  filters={activeFilters}
                  onRemoveFilter={handleRemoveFilter}
                />
              ) : null
            }
          >
            {children}
          </FilesPanel>
        </>
      )}

      {uploadAction === "enabled" && (
        <UploadFileHost
          ref={uploadFileRef}
          defaultFolderLabel={defaultFolderLabel}
          driveLabel={openDriveLabel}
          storageBlocked={isStorageFull}
          nestedUpload={
            isNested && nestedFolderName
              ? {
                  folderName: nestedFolderName,
                  subfolder: nestedSubfolderPath ?? undefined,
                  syncBasePath: nestedSyncBasePath ?? undefined,
                  onSuccess: onNestedUploadSuccess,
                  driveLabel: openDriveLabel,
                }
              : undefined
          }
        />
      )}

      {/* Folder Upload Dialog. In nested mode Upload folder
          uploads a directory INTO the current nested location, so we use
          the to-folder variant. In root mode it uploads into the sync
          drive's root and we use the existing FolderUploadDialog. */}
      {isNested && nestedFolderName ? (
        <FolderToFolderUploadDialog
          open={isFolderUploadOpen}
          onClose={() => setIsFolderUploadOpen(false)}
          onRefresh={() => {
            onNestedUploadSuccess?.();
            refetchUserFiles();
          }}
          parentFolderName={nestedFolderName}
          mainFolderActualName={nestedMainFolderActualName ?? undefined}
          subFolderPath={nestedSubfolderPath ?? undefined}
          syncBasePath={nestedSyncBasePath ?? undefined}
          initialFolderPath={folderUploadInitialPath}
          driveLabel={openDriveLabel}
        />
      ) : (
        <FolderUploadDialog
          open={isFolderUploadOpen}
          onClose={() => setIsFolderUploadOpen(false)}
          onRefresh={refetchUserFiles}
          defaultFolderLabel={defaultFolderLabel}
          initialFolderPath={folderUploadInitialPath}
        />
      )}
    </>
  );
};

export default DriveHeader;
