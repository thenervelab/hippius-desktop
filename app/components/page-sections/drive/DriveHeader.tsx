"use client";

import { FC, ReactNode, useState } from "react";
import { Button, Icons, RefreshButton, SearchInput } from "@/components/ui";
import { ArrowUpToLine } from "@/components/ui/icons";
import { cn } from "@/lib/utils";
import AddButton, { type AddButtonRef } from "./AddFileButton";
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
import { useAtomValue } from "jotai";
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { shareFeatureEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { toast } from "sonner";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";
import {
  resolveUploadAction,
  SECONDARY_PILL_CLASSES,
  TOOLBAR_BUTTON_GAP,
  UPLOAD_FILE_BUTTON_LABEL,
  UPLOAD_FILE_LABEL,
  UPLOAD_FOLDER_BUTTON_LABEL,
  UPLOAD_FOLDER_LABEL,
} from "./uploadActions";
import RemoteUploadButton from "./RemoteUploadButton";
import RemoteNewFolderButton from "./RemoteNewFolderButton";
import RemoteFolderUploadButton from "./RemoteFolderUploadButton";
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
  addButtonRef: React.RefObject<AddButtonRef | null>;
  privateFileCount?: number;
  publicFileCount?: number;
  isSyncPathEmpty?: boolean;
  /** Hide the upload CTAs entirely — a REMOTE (server-only) drive has no
   *  local folder to drop files into, so the upload actions would send
   *  files somewhere else and read as data loss. This is the single gate
   *  the shared-drive viewer and frozen-drive cases belong in. */
  hideUploads?: boolean;
  /** Browsing a folder that is not synced here. Files go straight to the
   *  server instead of through a local sync folder, so this view gets its
   *  own upload controls — a file, a folder, and a new empty folder. The
   *  folder upload walks the directory in Rust and posts each file under
   *  the wire path that reproduces its structure. */
  remoteUpload?: {
    label: string;
    parentPath?: string;
    onUploaded?: () => void;
  };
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
  /** No "Drive" root crumb: the page is pinned to one drive (Captures). */
  hideBreadcrumbRoot?: boolean;
  /** The root crumb's words when the drive was opened from another page ("Shared Drives"). */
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
  //  - a "Download Folder" pill is shown next to Upload Folder.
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
  /** Click handler for the "Download Folder" pill, shown only when nested. */
  onDownloadFolder?: () => void;
  /** Disable the download button while a download is in flight. */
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
  addButtonRef,
  isSyncPathEmpty = false,
  hideUploads = false,
  remoteUpload,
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
  const hasConfiguredDrives = useAtomValue(hasConfiguredDrivesAtom);
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const { requireUploadRoom } = useCreditCheck();
  const triggerSync = useTriggerSync();

  const { navigateToFilesView } = useFilesNavigation();
  const { push } = useNavigationLoader();

  const handleViewAllFiles = () => {
    navigateToFilesView();
    push("/files");
  };

  // On the Drive page the trail is the page's title. A page with a title of
  // its own (Captures, Shared Drives, Starred) keeps it as a small line.
  const trailIsPageTitle = !hideBreadcrumbRoot && !breadcrumbRootLabel;

  // One decision for both upload buttons — see `resolveUploadAction`.
  const uploadAction = resolveUploadAction({
    hideUploads,
    isReadOnlyDrive,
    isRecentFiles: Boolean(isRecentFiles),
    hasNoSyncPaths: Boolean(hasNoSyncPaths),
    isSyncPathEmpty: Boolean(isSyncPathEmpty),
  });

  // Action buttons shared by both header layouts. Hoisted into a const so the
  // recent-files row and the drive row don't fork the gated/conditional logic
  // (Folder Upload eligibility, hasNoSyncPaths disabled fallback, etc.).
  const actionButtons = (
    <>
      {/* Upload Folder. Both this and Upload File resolve through the
          shared `resolveUploadAction` so they can never disagree about
          whether this view accepts uploads — they used to. */}
      {uploadAction === "enabled" && (
          <Button
            variant="defaultStable"
            size="auto"
            disabled={isStorageFull}
            onClick={async () => {
              // Disabled when blocked: do not open dialog from the button.
              // Drag-and-drop still opens the dialog via DriveContent.
              if (isStorageFull) return;
              if (
                !(await requireUploadRoom("folder-upload", false, openDriveLabel))
              ) {
                return;
              }
              if (!hasConfiguredDrives) {
                toast.warning(
                  "Set up a sync folder in Settings → Sync & Storage before uploading.",
                );
                return;
              }
              setIsFolderUploadOpen(true);
            }}
            className={SECONDARY_PILL_CLASSES}
            title={
              isStorageFull
                ? "Storage full. Upgrade your plan to upload."
                : UPLOAD_FOLDER_LABEL
            }
          >
            <ArrowUpToLine className="size-4 shrink-0" />
            {UPLOAD_FOLDER_BUTTON_LABEL}
          </Button>
        )}
      {uploadAction === "disabled" && (
        <Button
          variant="defaultStable"
          size="auto"
          disabled
          className={SECONDARY_PILL_CLASSES}
          title={UPLOAD_FOLDER_LABEL}
        >
          <ArrowUpToLine className="size-4 shrink-0" />
          {UPLOAD_FOLDER_BUTTON_LABEL}
        </Button>
      )}

      {/* Download Folder — only when browsing inside a nested folder.
          Same secondary pill style as Upload Folder so it doesn't compete
          with the primary Upload File CTA. Saves a store-only .zip
          (export_folder_zip), not a copied directory tree. */}
      {isNested && onDownloadFolder && (
        <Button
          variant="defaultStable"
          size="auto"
          onClick={onDownloadFolder}
          disabled={isDownloadingFolder}
          className={SECONDARY_PILL_CLASSES}
        >
          {isDownloadingFolder ? (
            <Icons.Loader className="size-4 animate-spin" />
          ) : (
            <Icons.DocumentDownload className="size-4" />
          )}
          Download Folder
        </Button>
      )}

      {/* A folder that is not synced here uploads straight to the server,
          so it gets its own button rather than the local flow's. */}
      {/* `isReadOnlyDrive` as well as `remoteUpload`: these three bypass
          `resolveUploadAction` entirely, so the role gate that hides the
          local upload buttons never reached them and a Viewer was offered
          New Folder, Folder and File on a drive the server refuses every
          write to. */}
      {remoteUpload && !isReadOnlyDrive && (
        <>
          <RemoteNewFolderButton
            label={remoteUpload.label}
            parentPath={remoteUpload.parentPath}
            onCreated={remoteUpload.onUploaded}
          />
          <RemoteFolderUploadButton
            label={remoteUpload.label}
            parentPath={remoteUpload.parentPath}
            onUploaded={remoteUpload.onUploaded}
            storageBlocked={isStorageFull}
          />
          <RemoteUploadButton
            label={remoteUpload.label}
            parentPath={remoteUpload.parentPath}
            onUploaded={remoteUpload.onUploaded}
            storageBlocked={isStorageFull}
          />
        </>
      )}

      {/* Upload File — the primary CTA, same gate as Upload Folder above. */}
      {uploadAction === "disabled" ? (
        <Button
          variant="primary"
          size="auto"
          disabled
          className={cn(
            "h-[30px] px-3 py-[10px] rounded-[6px] font-geist text-[14px] tracking-[-0.28px] leading-[1.109]",
            TOOLBAR_BUTTON_GAP,
          )}
          title={UPLOAD_FILE_LABEL}
        >
          <ArrowUpToLine className="size-4 shrink-0" />
          {UPLOAD_FILE_BUTTON_LABEL}
        </Button>
      ) : uploadAction === "enabled" ? (
        <AddButton
            ref={addButtonRef}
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
      ) : null}

      {/* Start Syncing: when storage is blocked the control is disabled
          (not a dialog-on-click). Drops still explain via the dialog. */}
      {(isSyncPathEmpty || (isRecentFiles && hasNoSyncPaths)) && (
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
      )}

      {/* Shared Links navigation — secondary white pill style so it does
          not compete with the primary "Upload File" CTA. Hidden when
          the connected hcfs-server doesn't advertise `shares: true`. */}
      {shareEnabled && (
        <Button
          variant="defaultStable"
          size="auto"
          onClick={() => push("/shares")}
          className={SECONDARY_PILL_CLASSES}
        >
          <Icons.Link className="size-4" />
          Shared Links
        </Button>
      )}
    </>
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
              {/* Beside Folder and File, as in a drive's own toolbar. The
                  capture goes to the capture drive, not a drive on screen. */}
              <CaptureButtons />
              {actionButtons}
            </>
          }
        >
          {children}
        </FilesPanel>
      ) : (
        <>
          {/* Where this is, and what can be added to it.
              Right-aligned, and NOT via `justify-between`. That rule pushes
              the two groups apart on a shared line but leaves the actions at
              the START of a wrapped one, so the toolbar moved depending on
              how deep the folder was. `ml-auto` on the actions group is a
              property of the group itself, so it holds the right edge on
              whichever line it lands on. */}
          <div
            className={cn(
              "flex w-full min-w-0 flex-wrap items-center gap-x-4 gap-y-2",
              trailIsPageTitle ? "pb-5 pt-3" : "pb-3",
            )}
          >
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <SyncFolderBreadcrumb
                segments={breadcrumbSegments}
                onLocalClick={onBreadcrumbLocalClick ?? (() => {})}
                hideRoot={hideBreadcrumbRoot}
                rootLabel={breadcrumbRootLabel}
                asPageTitle={trailIsPageTitle}
                className="mt-0 mb-0"
              />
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
            <div className="ml-auto flex flex-wrap items-center gap-3">
              {/* Not gated on the open drive's role: a capture is filed in
                  the capture drive the user chose, not the one on screen. */}
              <CaptureButtons />
              {actionButtons}
            </div>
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
                  placeholder="Search file"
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

      {/* Folder Upload Dialog. In nested mode the Upload Folder button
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
