"use client";

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useSetAtom } from "jotai";

import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import { requestUploadDialog } from "@/app/lib/drive/uploadDialogRequest";
import { useOsDropTarget } from "@/app/lib/drive/useOsDropTarget";
import type { PageContextActions } from "@/app/lib/global-atoms/contextMenuAtoms";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { useDriveStorageStats } from "@/app/lib/hooks/api/useDriveStorageStats";
import { useStorageOverview } from "@/app/lib/hooks/api/useStorageOverview";
import { useDriveList } from "@/app/lib/hooks/useDriveList";
import usePageContextActions from "@/app/lib/hooks/usePageContextActions";
import { useTriggerSync } from "@/app/lib/hooks/useTriggerSync";
import { loadFailureCopy } from "@/app/lib/utils/errorUtils";
import DriveContent from "@/components/page-sections/drive/DriveContent";
import FilesPanel from "@/components/page-sections/drive/FilesPanel";
import FolderUploadDialog from "@/components/page-sections/drive/FolderUploadDialog";
import { SelectionToolbarProvider } from "@/components/page-sections/drive/SelectionToolbarSlot";
import ViewModeToggle from "@/components/page-sections/drive/ViewModeToggle";
import { useDriveUploadRoom } from "@/components/page-sections/drive/drive-container/useDriveUploadRoom";
import { useDriveViewMode } from "@/components/page-sections/drive/drive-container/useDriveViewMode";
import {
  DriveIndexerBanner,
  STATS_UNAVAILABLE,
} from "@/components/page-sections/drive/driveIndexerStatus";
import {
  DRIVE_PAGE_ROUTE,
  DriveRouteContext,
  type DriveRoute,
} from "@/components/page-sections/drive/driveRoute";
import FolderListEmptyState from "@/components/page-sections/drive/folder-list/FolderListEmptyState";
import { toFolderRows } from "@/components/page-sections/drive/folder-list/folderRows";
import StorageStateList from "@/components/page-sections/drive/storage-stats";
import { AddLocalFolderDialog } from "@/components/page-sections/settings/AddLocalFolderDialog";
import { RefreshButton } from "@/components/ui";
import { SyncConnectivityAlert } from "@/components/ui/SyncConnectivityAlert";
import { Button } from "@/components/ui/button";

import { overviewDriveRow, overviewFolderHref } from "./overviewDriveRows";
import { getUsedBytesDisplay } from "./storage-overview/storageOverviewState";

/** The Drive page's own place, with each row opening in its own drive. */
const OVERVIEW_DRIVE_ROUTE: DriveRoute = {
  ...DRIVE_PAGE_ROUTE,
  folderHref: overviewFolderHref,
};

const SKELETON_ROWS = 5;
const NO_FILTERS: [] = [];
const noop = () => {};

/**
 * The Overview's Files: the account's drives, as the Drive page lists them,
 * in the Drive's own table and cards. A drive expands in place to what is in
 * it; opening one, or a folder inside it, goes to the Drive page there.
 *
 * It lists drives rather than the files in them because an account has
 * several, some only on the server, and no single one is "the" drive.
 *
 * Only the parts of the Drive page that draw rows are used here. Its route,
 * navigation and onboarding belong to `DriveContainer` and do not run.
 */
export default function OverviewFiles() {
  const { data, error, isPending, isError, refresh } = useDriveList();
  const { viewMode, handleViewModeChange } = useDriveViewMode();
  const triggerSync = useTriggerSync();

  // The account's totals. The size is the storage card's own reading, in its
  // own words, so the two figures on this page cannot differ.
  const stats = useDriveStorageStats();
  const { data: overview } = useStorageOverview();
  const storageUsed = !overview
    ? STATS_UNAVAILABLE
    : getUsedBytesDisplay(overview.usedPending, overview.usedBytes).kind === "pending"
      ? "Updating…"
      : overview.usedDisplay;

  const { isStorageFull, requireUploadRoom, indexerBannerError } = useDriveUploadRoom({
    driveStatsError: stats.error,
    uploadsGoToSharedDrive: false,
  });

  const rows = useMemo(
    () => (data ? toFolderRows(data.local, data.remote).map(overviewDriveRow) : []),
    [data],
  );
  // Where each synced drive is on disk, so its row expands from there.
  const drivePathsByLabel = useMemo(() => {
    const paths: Record<string, string> = {};
    for (const folder of data?.local ?? []) {
      if (folder.localPath) paths[folder.id] = folder.localPath;
    }
    return paths;
  }, [data]);
  const firstLocalLabel = data?.local[0]?.id ?? null;

  // Files dropped here ask which drive, as on the Drive page's list.
  useOsDropTarget({
    destination: { kind: "choose" },
    name: "Drive",
    storageBlocked: isStorageFull,
  });

  // A file's details belong to the row they were opened from.
  const setFileDetails = useSetAtom(fileDetailsPanelAtom);
  useEffect(() => () => setFileDetails(null), [setFileDetails]);

  const [folderUploadOpen, setFolderUploadOpen] = useState(false);
  const [syncFolderOpen, setSyncFolderOpen] = useState(false);
  const uploadFolder = useCallback(async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-upload", false))) return;
    setFolderUploadOpen(true);
  }, [isStorageFull, requireUploadRoom]);
  const syncFolder = useCallback(async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-sync", false))) return;
    setSyncFolderOpen(true);
  }, [isStorageFull, requireUploadRoom]);

  // The server's half of the list could not be read and nothing is synced
  // here: that is "not known", never "no drives".
  const failed = rows.length === 0 && (isError || Boolean(data?.remoteFailed));

  let body: ReactNode;
  if (!isPending && failed) {
    body = <FilesLoadError error={error} onRetry={() => void refresh()} />;
  } else if (!isPending && rows.length === 0) {
    body = <NoDrives onSyncFolder={syncFolder} blocked={isStorageFull} />;
  } else {
    body = (
      <DriveContent
        listsDrives
        isLoading={isPending}
        skeletonRows={SKELETON_ROWS}
        filteredData={rows}
        displayedData={rows}
        searchTerm=""
        activeFilters={NO_FILTERS}
        viewMode={viewMode}
        hasMore={false}
        loadMore={noop}
        // With no drive synced here there is nothing to upload into.
        isSyncPathEmpty={!firstLocalLabel}
        isStorageFull={isStorageFull}
        onUploadFile={requestUploadDialog}
        onAddFolder={uploadFolder}
        onAddSyncFolder={syncFolder}
        drivePathsByLabel={drivePathsByLabel}
      />
    );
  }

  return (
    <DriveRouteContext.Provider value={OVERVIEW_DRIVE_ROUTE}>
      <FileSelectionProvider>
        <SyncConnectivityAlert variant="compact" />
        <DriveIndexerBanner error={indexerBannerError} />

        <SelectionToolbarProvider>
          <FilesPanel
            title="Files"
            controls={
              <>
                <StorageStateList
                  storageUsed={storageUsed}
                  numberOfFiles={stats.data?.fileCount ?? STATS_UNAVAILABLE}
                />
                <RefreshButton
                  ariaLabel="Refresh files"
                  className="size-8 border-drive-chip-border bg-drive-raised hover:bg-drive-row-active dark:border-drive-chip-border dark:bg-drive-raised dark:hover:bg-drive-row-active"
                  iconClassName="size-4"
                  onClick={() => {
                    triggerSync();
                    void refresh();
                  }}
                />
                <ViewModeToggle viewMode={viewMode} setViewMode={handleViewModeChange} />
              </>
            }
          >
            {body}
          </FilesPanel>
        </SelectionToolbarProvider>
      </FileSelectionProvider>

      <FolderUploadDialog
        open={folderUploadOpen}
        onClose={() => setFolderUploadOpen(false)}
        onRefresh={() => void refresh()}
        defaultFolderLabel={firstLocalLabel}
      />
      <AddLocalFolderDialog
        open={syncFolderOpen}
        onClose={() => setSyncFolderOpen(false)}
        onSuccess={() => {
          setSyncFolderOpen(false);
          void refresh();
        }}
      />
    </DriveRouteContext.Provider>
  );
}

/** No drive on the account yet: the Drive page's own words and button. */
function NoDrives({
  onSyncFolder,
  blocked,
}: {
  onSyncFolder: () => Promise<void>;
  blocked: boolean;
}) {
  // The right-click menu keeps Sync a Folder while there are no rows.
  const actions = useMemo<PageContextActions>(
    () => ({ onSyncFolder: () => void onSyncFolder(), uploadsBlocked: blocked }),
    [onSyncFolder, blocked],
  );
  usePageContextActions(actions);
  return (
    <div className="px-3 py-6">
      <FolderListEmptyState onSyncFolder={onSyncFolder} disabled={blocked} />
    </div>
  );
}

/** The list could not be read: the Drive page's sentence, and Try again. */
function FilesLoadError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-col items-center justify-center gap-3 px-4 py-12 text-center"
    >
      <p className="text-body-02 text-drive-text">Couldn&apos;t load your files right now.</p>
      <p className="max-w-md text-body-04 text-drive-text-muted">{loadFailureCopy(error)}</p>
      <Button variant="secondary" size="mini" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
