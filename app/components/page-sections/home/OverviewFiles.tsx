"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { useSessionSort } from "@/app/lib/drive/sessionSort";

import { useShowQueuedFileInFolder } from "@/app/(pages)/useShowQueuedFileInFolder";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import {
  pendingRemovalsAtom,
  useRemovalClock,
  withoutPendingRemovals,
} from "@/app/lib/drive/pendingRemovals";
import { withClearDrives } from "@/app/lib/drive/unclearDrive";
import { requestUploadDialog, requestUploadPicker } from "@/app/lib/drive/uploadDialogRequest";
import { useOsDropTarget } from "@/app/lib/drive/useOsDropTarget";
import { useUploadTargetState, type UploadTargetState } from "@/app/lib/drive/uploadTargets";
import type { PageContextActions } from "@/app/lib/global-atoms/contextMenuAtoms";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { driveStatusesAtom, triggerSyncPathRefreshAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { useDriveStorageStats } from "@/app/lib/hooks/api/useDriveStorageStats";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import usePageContextActions from "@/app/lib/hooks/usePageContextActions";
import { useRecentFiles, type RecentFilesFilters } from "@/app/lib/hooks/useRecentFiles";
import { useUnclearDrives } from "@/app/lib/hooks/useUnclearDrives";
import { generateActiveFilters } from "@/app/lib/utils/fileFilterUtils";
import { trimSizeZeros } from "@/app/lib/utils/trimSizeZeros";
import DriveContent from "@/components/page-sections/drive/DriveContent";
import FilesPanel from "@/components/page-sections/drive/FilesPanel";
import FilesToolbar from "@/components/page-sections/drive/FilesToolbar";
import { SelectionToolbarProvider } from "@/components/page-sections/drive/SelectionToolbarSlot";
import {
  DRIVE_PAGE_ROUTE,
  DriveRouteContext,
  type DriveRoute,
} from "@/components/page-sections/drive/driveRoute";
import { useDriveUploadRoom } from "@/components/page-sections/drive/drive-container/useDriveUploadRoom";
import { useDriveViewMode } from "@/components/page-sections/drive/drive-container/useDriveViewMode";
import { DriveIndexerBanner } from "@/components/page-sections/drive/driveIndexerStatus";
import { AddLocalFolderDialog } from "@/components/page-sections/settings/AddLocalFolderDialog";
import { SYNC_FOLDER_LABEL, UPLOAD_FILE_LABEL } from "@/components/page-sections/drive/uploadActions";
import { Button } from "@/components/ui/button";
import { SyncConnectivityAlert } from "@/components/ui/SyncConnectivityAlert";

import { useRowsThatFit } from "./useRowsThatFit";

const SKELETON_ROWS = 12;
/** Where the rest of the files are: the drives, on My Drive. */
const VIEW_ALL_ROUTE = DRIVE_PAGE_ROUTE.basePath;
const noMore = () => {};

/**
 * The Overview's Recent files: the account's latest files, from every drive and every
 * device, in the Drive's own table and cards. The filters and the sort run on
 * the server, over all of them. The drives themselves are on My Drive.
 *
 * It draws only the rows the window has room for, so neither the card nor the
 * page scrolls (`useRowsThatFit`), and counts again on every resize. The
 * rest are a filter away, or on My Drive through View all.
 */
export default function OverviewFiles() {
  const { viewMode, handleViewModeChange } = useDriveViewMode();
  const [filters, setFilters] = useState<RecentFilesFilters>({});
  // Kept for the session, so coming back to the Overview keeps its order.
  const [sorting, setSorting] = useSessionSort("overview");
  const recent = useRecentFiles(filters, sorting);

  const change = useCallback(
    (next: RecentFilesFilters) => setFilters((prev) => ({ ...prev, ...next })),
    [],
  );
  const activeFilters = useMemo(
    () => generateActiveFilters(filters.fileExtension, filters.dateRange, 0, filters.fileSizes),
    [filters],
  );

  // A file deleted or moved to Trash here leaves the list at once.
  const removals = useAtomValue(pendingRemovalsAtom);
  const now = useRemovalClock(removals);
  const unclearDrives = useUnclearDrives();
  const rows = useMemo(
    () =>
      withoutPendingRemovals(
        withClearDrives(recent.files, unclearDrives),
        removals,
        (file) => ({ label: file.label, path: file.actualFileName || file.name }),
        now,
      ),
    [recent.files, unclearDrives, removals, now],
  );

  // The whole account's size and file count, whatever the filters.
  const stats = useDriveStorageStats();
  const { data: overview } = useStorageOverview();
  const totalSize = overview && !overview.usedPending ? trimSizeZeros(overview.usedDisplay) : undefined;

  const { isStorageFull, requireUploadRoom, indexerBannerError } = useDriveUploadRoom({
    driveStatsError: stats.error,
    uploadsGoToSharedDrive: false,
  });

  const drives = useAtomValue(driveStatusesAtom);
  const drivePathsByLabel = useMemo(() => {
    const paths: Record<string, string> = {};
    for (const [label, drive] of drives) if (drive?.path) paths[label] = drive.path;
    return paths;
  }, [drives]);

  // Files dropped here ask which drive, as on the Drive page's list.
  useOsDropTarget({
    destination: { kind: "choose" },
    name: "Drive",
    storageBlocked: isStorageFull,
  });

  // A file's details belong to the row they were opened from.
  const setFileDetails = useSetAtom(fileDetailsPanelAtom);
  useEffect(() => () => setFileDetails(null), [setFileDetails]);

  const [syncFolderOpen, setSyncFolderOpen] = useState(false);
  const refreshDriveLists = useSetAtom(triggerSyncPathRefreshAtom);
  // Where it goes is asked in the upload picker: any drive, online or here.
  const uploadFolder = useCallback(async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-upload", false))) return;
    requestUploadPicker("folder");
  }, [isStorageFull, requireUploadRoom]);
  const syncFolder = useCallback(async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-sync", false))) return;
    setSyncFolderOpen(true);
  }, [isStorageFull, requireUploadRoom]);

  // These rows are away from their folders, so their menu opens it.
  const showFileInFolder = useShowQueuedFileInFolder();
  const route = useMemo<DriveRoute>(
    () => ({
      ...DRIVE_PAGE_ROUTE,
      showInFolder: (file) => {
        if (file.label) showFileInFolder({ label: file.label, path: file.actualFileName || file.name });
      },
    }),
    [showFileInFolder],
  );

  // As many as fit; more are fetched when the window has room for them.
  const fit = useRowsThatFit(SKELETON_ROWS);
  const shown = useMemo(() => rows.slice(0, fit.count), [rows, fit.count]);
  const { hasMore, isLoadingMore, loadMore } = recent;
  useEffect(() => {
    if (fit.count > rows.length && hasMore && !isLoadingMore) loadMore();
  }, [fit.count, rows.length, hasMore, isLoadingMore, loadMore]);
  const moreThanShown = rows.length > shown.length || hasMore;

  // With no drive anywhere, the first file goes into a synced folder.
  const targets = useUploadTargetState();
  const filtered = activeFilters.length > 0;
  const isNew =
    !recent.isLoading && !recent.error && !filtered && rows.length === 0 && !recent.hasMore;
  let body: ReactNode;
  if (isNew) {
    body = <NoFiles onSyncFolder={syncFolder} blocked={isStorageFull} targets={targets} />;
  } else {
    body = (
      <DriveContent
        listsDrives
        isLoading={recent.isLoading}
        skeletonRows={fit.count}
        filteredData={rows}
        displayedData={shown}
        searchTerm=""
        activeFilters={activeFilters}
        onClearSearch={() => setFilters({})}
        viewMode={viewMode}
        loadError={recent.error}
        onRetryLoad={() => void recent.refetch()}
        // No reveal on scroll: there is nothing to scroll.
        hasMore={false}
        loadMore={noMore}
        isLoadingMore={false}
        sorting={sorting}
        onSortingChange={setSorting}
        serverSorted
        // Uploads go through the upload picker, which needs no drive synced here.
        isSyncPathEmpty={false}
        isStorageFull={isStorageFull}
        onUploadFile={requestUploadDialog}
        onAddFolder={uploadFolder}
        onAddSyncFolder={syncFolder}
        drivePathsByLabel={drivePathsByLabel}
      />
    );
  }

  return (
    <DriveRouteContext.Provider value={route}>
      <FileSelectionProvider>
        <SyncConnectivityAlert variant="compact" />
        <DriveIndexerBanner error={indexerBannerError} />

        <SelectionToolbarProvider>
          <FilesPanel
            title="Recent files"
            bodyRef={fit.bodyRef}
            scrolls={false}
            titleAction={
              moreThanShown && !isNew ? (
                <Button asLink href={VIEW_ALL_ROUTE} variant="link" size="compact" className="shrink-0">
                  View all
                </Button>
              ) : undefined
            }
            // Nothing to add up, filter or lay out before the first file.
            controls={isNew ? undefined : (
              <FilesToolbar
                storage={totalSize}
                fileCount={stats.data?.fileCount.toLocaleString()}
                filters={{
                  selectedFileExtension: filters.fileExtension,
                  selectedFileSizes: filters.fileSizes ?? [],
                  selectedDateRange: filters.dateRange,
                  onFileExtensionChange: (fileExtension) => change({ fileExtension }),
                  onFileSizesChange: (fileSizes) => change({ fileSizes }),
                  onDateRangeChange: (dateRange) => change({ dateRange }),
                }}
                viewMode={viewMode}
                onViewModeChange={handleViewModeChange}
              />
            )}
          >
            {body}
          </FilesPanel>
        </SelectionToolbarProvider>
      </FileSelectionProvider>

      <AddLocalFolderDialog
        open={syncFolderOpen}
        onClose={() => setSyncFolderOpen(false)}
        onSuccess={() => {
          setSyncFolderOpen(false);
          void recent.refetch();
          // Every drive list hears of the new drive, as after the New menu's.
          refreshDriveLists((n) => n + 1);
        }}
      />
    </DriveRouteContext.Provider>
  );
}

/**
 * A new account: one line, and the way to the first file. Uploading needs no
 * folder synced here (the upload picker offers the drives online too), but it
 * needs a drive: with none anywhere, the way in is Sync a folder, by its
 * button or by dropping a folder on the window, which opens the same dialog.
 * Upload comes back once a drive exists.
 */
function NoFiles({
  onSyncFolder,
  blocked,
  targets,
}: {
  onSyncFolder: () => Promise<void>;
  blocked: boolean;
  targets: UploadTargetState;
}) {
  const noDrive = targets === "none";
  // The right-click menu keeps its uploads and Sync a Folder while there are
  // no rows; with no drive, only Sync a Folder, which is what works.
  const actions = useMemo<PageContextActions>(
    () => ({
      onUploadFile: noDrive ? undefined : requestUploadDialog,
      onSyncFolder: () => void onSyncFolder(),
      uploadsBlocked: blocked,
    }),
    [onSyncFolder, blocked, noDrive],
  );
  usePageContextActions(actions);
  return (
    <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 px-4 py-16 text-center">
      <p className="text-body-02 text-drive-text">Files from all your devices show up here</p>
      {noDrive ? (
        <div className="flex flex-col items-center gap-2">
          <Button variant="primary" size="compact" disabled={blocked} onClick={() => void onSyncFolder()}>
            {SYNC_FOLDER_LABEL}
          </Button>
          <p className="text-body-04 text-drive-text-muted">Or drop a folder here</p>
        </div>
      ) : (
        <Button variant="primary" size="compact" disabled={blocked} onClick={requestUploadDialog}>
          {UPLOAD_FILE_LABEL}
        </Button>
      )}
    </div>
  );
}
