"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useAtomValue } from "jotai";
import { invoke } from "@tauri-apps/api/core";
import { FolderSync, RefreshCw } from "lucide-react";
import { toast } from "sonner";

import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/app/lib/hooks/api/useDriveStorageStats";
import { GET_USER_IPFS_FILES_QUERY_KEY } from "@/app/lib/hooks/use-user-files";
import { driveStatusesAtom, triggerSyncPathRefreshAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { refreshSharedWithMe, useSharedDriveRoles } from "@/app/lib/hooks/useSharedDriveRoles";
import { useRefreshWhileSyncing } from "@/app/lib/hooks/useRefreshWhileSyncing";
import { driveFolderRoute } from "@/app/lib/routes";
import { isSharedDrivesUnavailable, leaveSharedDrive } from "@/app/lib/tauri/sharedDrives";
import { fetchSyncFoldersWithStats } from "@/app/lib/tauri/syncFolders";
import type { SyncFolder } from "@/app/lib/types/sync-folder";
import { applyDriveStatusToRow } from "@/app/lib/utils/driveRowStatus";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { removeSyncPath } from "@/app/lib/utils/syncPathUtils";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import FolderList from "@/components/page-sections/drive/folder-list/FolderList";
import FolderListEmptyState from "@/components/page-sections/drive/folder-list/FolderListEmptyState";
import { buildFolderActions } from "@/components/page-sections/drive/folder-list/buildFolderActions";
import { folderRowLabel, toFolderRows, type FolderRow } from "@/components/page-sections/drive/folder-list/folderRows";
import { SYNC_FOLDER_LABEL } from "@/components/page-sections/drive/uploadActions";
import { Button } from "@/components/ui/button";
import { appStore } from "@/lib/store/jotaiStore";

import { AddLocalFolderDialog } from "./AddLocalFolderDialog";
import { ExclusionsDialog, PauseSyncDialog, RemoveFolderDialog } from "./multi-folder-sync";
import { SettingGroup } from "./SettingRow";
import type { RemoveFolderMode } from "./multi-folder-sync/RemoveFolderDialog";

/** Nothing from the server: this page lists what is synced here. */
const NO_REMOTE_FOLDERS: [] = [];

/**
 * Settings > Synced folders: the folders this computer keeps in sync, the
 * account's own and the ones shared with it, with what can be done about
 * their syncing.
 *
 * It is not a second My Drive. A drive that is only on the server, and
 * starring, sharing or deleting one, are on My Drive; drives shared with the
 * account that are not synced here are on Shared.
 */
export default function MultiFolderSyncManager() {
  const { polkadotAddress, getMnemonic } = useWalletAuth();
  const queryClient = useQueryClient();
  const driveStatuses = useAtomValue(driveStatusesAtom);
  const router = useRouter();
  const sharedDriveRoles = useSharedDriveRoles();
  const [syncFolders, setSyncFolders] = useState<SyncFolder[]>([]);

  // Reconcile each SyncFolder.status with the per-drive atom on every
  // change. The pause/resume buttons in this manager and in sibling
  // surfaces (the tray submenu, My Drive) all flow through the same Rust
  // events, which land in driveStatusesAtom — this effect makes the local
  // list reflect them without optimistic mutations that would lie when
  // the user pauses from another surface.
  useEffect(() => {
    setSyncFolders((prev) =>
      // Three-state mapping (syncing / paused / error) lives in the shared
      // `applyDriveStatusToRow` resolver — DriveOnboarding uses the same
      // one, so the two surfaces cannot diverge. An errored drive (init
      // failure, revoked shared drive) renders the error treatment in
      // the folder list instead of being collapsed into "paused".
      prev.map((f) => applyDriveStatusToRow(driveStatuses.get(f.id), f))
    );
  }, [driveStatuses]);
  const folderRows = useMemo(() => toFolderRows(syncFolders, NO_REMOTE_FOLDERS), [syncFolders]);
  const [isLoading, setIsLoading] = useState(true);
  // The read failed: an empty list is then "not known", never "none". The
  // server's half failing alone does not count, since the folders synced here
  // are this computer's own record.
  const [loadFailed, setLoadFailed] = useState(false);
  const [showAddDialog, setShowAddDialog] = useState(false);

  // Remove folder dialog state. `mode: "leave"` is the member-drive
  // variant (shared drives): the confirm routes through
  // `leave_shared_drive` instead of the plain local remove.
  const [removeDialog, setRemoveDialog] = useState<{
    open: boolean;
    folderId: string | null;
    folderName: string | null;
    mode: RemoveFolderMode;
  }>({ open: false, folderId: null, folderName: null, mode: "remove" });
  const [isRemoving, setIsRemoving] = useState(false);

  // Drive label whose exclusions are being edited, or null when closed.
  const [exclusionsLabel, setExclusionsLabel] = useState<string | null>(null);
  const [pauseDialog, setPauseDialog] = useState<{
    open: boolean;
    folder: SyncFolder | null;
  }>({ open: false, folder: null });
  const [isPausing, setIsPausing] = useState(false);

  // ── Data loading ──────────────────────────────────────────────────────

  const loadFolders = useCallback(async (opts?: { silent?: boolean }) => {
    if (!polkadotAddress) {
      setIsLoading(false);
      return;
    }

    try {
      // `silent` refreshes (the during-sync poll below) must NOT toggle
      // `isLoading`, or the folder list would flash its skeleton on every
      // poll. Only the initial / user-action loads show the skeleton.
      if (!opts?.silent) setIsLoading(true);

      const { local } = await fetchSyncFoldersWithStats(polkadotAddress);
      setSyncFolders(local);
      setLoadFailed(false);
    } catch (error) {
      console.error("Failed to load folders:", error);
      setLoadFailed(true);
      // A background poll failure must stay quiet — only the visible
      // initial / user-action load surfaces a toast.
      if (!opts?.silent) toast.error("Failed to load sync folders");
    } finally {
      if (!opts?.silent) setIsLoading(false);
    }
  }, [polkadotAddress]);

  useEffect(() => {
    loadFolders();
  }, [loadFolders]);

  // Keep each folder's size + file count climbing as the sync uploads. See
  // useRefreshWhileSyncing — silent refresh so the list updates in place.
  useRefreshWhileSyncing(
    useCallback(() => loadFolders({ silent: true }), [loadFolders]),
    !!polkadotAddress,
  );

  const refreshFoldersAndStats = useCallback(() => {
    loadFolders();
    queryClient.invalidateQueries({ queryKey: [DRIVE_STORAGE_STATS_QUERY_KEY] });
    queryClient.invalidateQueries({ queryKey: [GET_USER_IPFS_FILES_QUERY_KEY] });
  }, [loadFolders, queryClient]);

  // ── Folder actions ────────────────────────────────────────────────────

  const handleRemoveFolder = async () => {
    const { folderId, mode } = removeDialog;
    if (!folderId || !polkadotAddress) return;

    setIsRemoving(true);
    try {
      if (mode === "leave") {
        // Member drive: leaving ends the account's membership server-side
        // AND removes the local drive (leave_shared_drive does both). On a
        // feature-off server the command refuses whole with
        // SHARED_DRIVES_UNAVAILABLE — the documented escape hatch is the
        // plain local remove, so the drive doesn't strand un-removable.
        try {
          await leaveSharedDrive(folderId);
          toast.success("Left shared drive");
          void refreshSharedWithMe(queryClient);
        } catch (error) {
          if (!isSharedDrivesUnavailable(error)) throw error;
          await removeSyncPath(polkadotAddress, folderId);
          toast.success("Folder removed from sync on this device");
        }
      } else {
        await removeSyncPath(polkadotAddress, folderId);
        toast.success("Folder removed from sync");
      }
      refreshFoldersAndStats();

      // The other lists of drives read theirs again. No "configured" flag to
      // reset: `hasConfiguredDrivesAtom` is derived from `driveStatusesAtom`,
      // which Rust keeps in sync through its drive events.
      appStore.set(triggerSyncPathRefreshAtom, (prev) => prev + 1);
    } catch (error) {
      console.error("Failed to remove folder:", error);
      toast.error(
        mode === "leave"
          ? `Failed to leave shared drive: ${errorMessage(error)}`
          : "Failed to remove folder",
      );
    } finally {
      setIsRemoving(false);
      setRemoveDialog({ open: false, folderId: null, folderName: null, mode: "remove" });
    }
  };

  const handlePauseSync = async () => {
    const folder = pauseDialog.folder;
    if (!folder || !polkadotAddress) return;

    setIsPausing(true);
    try {
      await invoke("pause_drive", { label: folder.id });
      toast.success(`Sync paused for "${folder.folderName}"`);
      // Status flips via the driveStatusesAtom reconciliation effect.
    } catch (error) {
      console.error("Failed to pause sync:", error);
      toast.error("Failed to pause sync");
    } finally {
      setIsPausing(false);
      setPauseDialog({ open: false, folder: null });
    }
  };

  const handleResumeSync = async (folder: SyncFolder) => {
    if (!polkadotAddress) return;
    try {
      const mnemonic = (await getMnemonic()) ?? undefined;
      await invoke("resume_drive", { label: folder.id, mnemonic });

      // Per-drive Active status is emitted by Rust via the
      // hcfs_drive_status_changed event — see useDriveStatuses.
      // hasConfiguredDrivesAtom recomputes from that automatically.

      toast.success(`Sync resumed for "${folder.folderName}"`);
      // Status flips via the driveStatusesAtom reconciliation effect.
    } catch (error) {
      console.error("Failed to resume sync:", error);
      toast.error("Failed to resume sync");
    }
  };

  // My Drive, inside the folder that was clicked: that is where a folder's
  // contents live. By its sync label, not its name: two folders with one
  // name have labels of their own ("tags-2").
  const openFolder = (row: FolderRow) => router.push(driveFolderRoute(folderRowLabel(row), false));

  // ── Render ────────────────────────────────────────────────────────────

  return (
    <>
      {/* A band like the others, its rows as My Drive draws drives, as wide
          as a setting's row, so each row's menu sits under "Sync a folder".
          Every folder at once: a Settings page scrolls. */}
      <SettingGroup
        label="On this computer"
        settingId="synced-folders"
        icon={<FolderSync />}
        wide
        className="gap-3"
        action={
          <Button variant="secondary" size="xs" onClick={() => setShowAddDialog(true)}>
            <RefreshCw className="size-4" strokeWidth={1.75} />
            {SYNC_FOLDER_LABEL}
          </Button>
        }
      >
        {/* The rows' own 9px inset hangs outside the band's edge, so the
            folder icons start on the label's line and a hovered row's tint
            reaches past the words. */}
        <div className="-mx-[9px] max-w-[658px] overflow-hidden rounded-lg">
        <FolderList
          bare
          rolesByLabel={sharedDriveRoles}
          rows={folderRows}
          isLoading={isLoading}
          onOpenRow={openFolder}
          // The sync controls of My Drive's own menu, from the same builder.
          buildActions={(row) =>
            buildFolderActions(row, {
              onOpen: openFolder,
              onPause: (folder) => setPauseDialog({ open: true, folder }),
              onResume: (folder) => void handleResumeSync(folder),
              onManageExclusions: (folder) => setExclusionsLabel(folder.id),
              onRemove: (folder, mode) =>
                setRemoveDialog({
                  open: true,
                  folderId: folder.id,
                  folderName: folder.folderName,
                  mode,
                }),
            })
          }
          onRetry={loadFailed ? () => void loadFolders() : undefined}
          emptyState={
            <FolderListEmptyState title="No synced folders yet" onSyncFolder={() => setShowAddDialog(true)} />
          }
        />
        </div>
      </SettingGroup>

      {/* Dialogs */}

      <AddLocalFolderDialog
        open={showAddDialog}
        onClose={() => setShowAddDialog(false)}
        // Settings doesn't track an "active" folder, so we discard the
        // returned label and run the standard refresh — the drive page
        // uses the label to navigate to the new folder via its breadcrumb.
        onSuccess={() => refreshFoldersAndStats()}
      />

      <RemoveFolderDialog
        open={removeDialog.open}
        folderName={removeDialog.folderName}
        isRemoving={isRemoving}
        mode={removeDialog.mode}
        onClose={() =>
          setRemoveDialog({ open: false, folderId: null, folderName: null, mode: "remove" })
        }
        onConfirm={handleRemoveFolder}
      />

      <ExclusionsDialog
        open={exclusionsLabel !== null}
        label={exclusionsLabel ?? undefined}
        onClose={() => setExclusionsLabel(null)}
      />

      <PauseSyncDialog
        open={pauseDialog.open}
        folderName={pauseDialog.folder?.folderName}
        isPausing={isPausing}
        onClose={() => setPauseDialog({ open: false, folder: null })}
        onConfirm={handlePauseSync}
      />
    </>
  );
}
