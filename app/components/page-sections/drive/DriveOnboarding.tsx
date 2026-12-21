"use client";

import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { refreshSharedWithMe, useSharedDriveRoles } from "@/app/lib/hooks/useSharedDriveRoles";
import { useOwnedDriveSharing } from "@/app/lib/hooks/useOwnedDriveSharing";
import { useSharedDrivesInPlan } from "@/app/lib/hooks/useSharedDrivesInPlan";
import {
  shareDialogAtom,
  shareDriveModalAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { useRefreshWhileSyncing } from "@/app/lib/hooks/useRefreshWhileSyncing";
import { toast } from "sonner";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import type { SyncFolder, RemoteFolder } from "@/app/lib/types/sync-folder";
import { AddLocalFolderDialog } from "@/components/page-sections/settings/AddLocalFolderDialog";
import { removeSyncPath } from "@/app/lib/utils/syncPathUtils";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import {
  isSharedDrivesUnavailable,
  leaveSharedDrive,
} from "@/app/lib/tauri/sharedDrives";
import type { RemoveFolderMode } from "@/components/page-sections/settings/multi-folder-sync/RemoveFolderDialog";
import { deleteFolderErrorToast } from "@/app/lib/utils/deleteFolderError";
import {
  restoreRemoteFolders,
  deleteRemoteFolder,
} from "@/app/lib/utils/restoreUtils";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { fetchSyncFoldersWithStats } from "@/app/lib/tauri/syncFolders";
import {
  getHcfsConfig,
  saveHcfsConfig,
} from "@/app/lib/utils/hcfsConfigUtils";
import { HcfsSetupDialog } from "@/components/page-sections/settings/HcfsSetupDialog";
import { Button } from "@/components/ui/button";
import FolderList from "./folder-list/FolderList";
import { DRIVE_LIST_PAGE_SIZE } from "./folder-list/folderListPaging";
import InfoTooltip from "@/components/ui/info-tooltip";
import NewMenu from "@/components/new-menu/NewMenu";
import { requestUploadDialog, requestUploadPicker } from "@/app/lib/drive/uploadDialogRequest";
import FolderListEmptyState from "./folder-list/FolderListEmptyState";
import DriveStatusBanner from "./service-status/DriveStatusBanner";
import FreshAccountPlans from "./FreshAccountPlans";
import usePageContextActions from "@/app/lib/hooks/usePageContextActions";
import { useSyncDestination } from "./useSyncDestination";
import {
  folderRowLabel,
  folderRowShareTarget,
  toFolderRows,
  type FolderRow,
} from "./folder-list/folderRows";
import { refuseSharedName } from "./folder-list/refuseSharedName";
import { useDriveStars } from "./folder-list/useDriveStars";
import { buildFolderActions } from "./folder-list/buildFolderActions";
import { SYNC_FOLDER_HINT, SYNC_FOLDER_LABEL } from "./uploadActions";
import { RefreshCw } from "lucide-react";
import {
  RemoveFolderDialog,
  PauseSyncDialog,
  SyncDestinationDialog,
  DeleteServerDialog,
  RemoteFolderBrowser,
  ExclusionsDialog,
} from "@/components/page-sections/settings/multi-folder-sync";
import {
  triggerSyncPathRefreshAtom,
  driveStatusesAtom,
} from "@/app/lib/global-atoms/unpinAtoms";
import { applyDriveStatusToRow } from "@/app/lib/utils/driveRowStatus";
import { useAtomValue, useSetAtom } from "jotai";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";

const DRIVE_DOCS_URL = "https://docs.hippius.com/use/desktop/drive";

interface DriveOnboardingProps {
  // Fired when a folder is added or a remote folder is synced. `newLabel`
  // is the unique label of a remote folder now synced here; the parent
  // opens it. A folder added with Sync a folder sends none: the person
  // stays on this list.
  onSyncStarted: (newLabel?: string) => void;
  // When provided, clicking an existing local folder card switches the
  // drive's active folder to that label instead of just showing actions.
  // Used by the Local view inside DriveContainer.
  onSelectFolder?: (label: string) => void;
  // When provided, clicking a REMOTE folder card opens it as a browsable
  // drive in the files view (server-only browsing — no local sync needed).
  onOpenRemoteFolder?: (label: string) => void;
  /**
   * Polled plan gate: uploads / sync will be refused. Clicks open the
   * upgrade dialog instead of the folder picker.
   */
  isStorageFull?: boolean;
}

const DriveOnboarding: React.FC<DriveOnboardingProps> = ({
  onSyncStarted,
  onSelectFolder,
  onOpenRemoteFolder,
  isStorageFull = false,
}) => {
  const { polkadotAddress, getMnemonic } = useWalletAuth();
  const syncPathRefreshTrigger = useAtomValue(triggerSyncPathRefreshAtom);
  const driveStatuses = useAtomValue(driveStatusesAtom);
  const { requireUploadRoom } = useCreditCheck();
  const sharedDriveRoles = useSharedDriveRoles();
  const queryClient = useQueryClient();
  const sharedDrivesInPlan = useSharedDrivesInPlan();
  const setShareDriveTarget = useSetAtom(shareDriveModalAtom);
  const setInviteDialogTarget = useSetAtom(shareDialogAtom);
  const [syncFolders, setSyncFolders] = useState<SyncFolder[]>([]);

  // Reconcile each SyncFolder.status with the per-drive atom on every
  // change. This makes the per-folder pause/resume buttons reflect
  // pauses initiated from ANY surface (settings, tray submenu,
  // sibling components) instead of only the local handlers below.
  // The previous local-only mutations would silently lie when the
  // user paused from another surface.
  useEffect(() => {
    setSyncFolders((prev) =>
      // Three-state mapping (syncing / paused / error) lives in the shared
      // `applyDriveStatusToRow` resolver — MultiFolderSyncManager uses the
      // same one, so the two surfaces cannot diverge. An errored drive
      // (init failure, revoked shared drive) renders the error treatment
      // in the folder list instead of being collapsed into "paused".
      prev.map((f) => applyDriveStatusToRow(driveStatuses.get(f.id), f))
    );
  }, [driveStatuses]);
  const [remoteFolders, setRemoteFolders] = useState<RemoteFolder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  // The last read failed, the server's half of it included: an empty list is
  // then "not known", never "no drives".
  const [loadFailed, setLoadFailed] = useState(false);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [showHcfsSetup, setShowHcfsSetup] = useState(false);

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

  // Pause sync dialog state
  // Drive label whose exclusions are being edited, or null when closed.
  const [exclusionsLabel, setExclusionsLabel] = useState<string | null>(null);

  // The drive list is the one view with no folder open, so New Folder and
  // the uploads ask which drive, as the Add menu above the list does.
  const contextActions = useMemo(
    () => ({
      // Keep handlers registered so the menu can list the items as
      // disabled when blocked, rather than hiding them.
      onUploadFile: () => {
        if (isStorageFull) return;
        requestUploadDialog();
      },
      onUploadFolder: async () => {
        if (isStorageFull) return;
        if (!(await requireUploadRoom("folder-upload", false))) return;
        // Any drive, online or synced here, then a folder in it.
        requestUploadPicker("folder");
      },
      onSyncFolder: async () => {
        if (isStorageFull) return;
        if (!(await requireUploadRoom("folder-sync", false))) return;
        setShowAddDialog(true);
      },
      uploadsBlocked: isStorageFull,
    }),
    [requireUploadRoom, isStorageFull],
  );
  usePageContextActions(contextActions);
  const [pauseDialog, setPauseDialog] = useState<{
    open: boolean;
    folder: SyncFolder | null;
  }>({ open: false, folder: null });
  const [isPausing, setIsPausing] = useState(false);

  // Sync destination dialog state
  const { destination, ...syncDestination } = useSyncDestination();
  const [isSyncing, setIsSyncing] = useState(false);
  const [pendingAction, setPendingAction] = useState<"sync" | "browse" | null>(null);

  // Browse remote folder dialog state
  const [browseDialog, setBrowseDialog] = useState<{
    open: boolean;
    folder: RemoteFolder | null;
    isLocal: boolean;
  }>({ open: false, folder: null, isLocal: false });

  // Delete from server dialog state
  const [deleteDialog, setDeleteDialog] = useState<{
    open: boolean;
    folderName: string;
    folderId: string | null;
  }>({ open: false, folderName: "", folderId: null });
  const [deleteConfirmInput, setDeleteConfirmInput] = useState("");
  const [isDeletingServer, setIsDeletingServer] = useState(false);

  // Set once a list has been shown: reading it again (after a folder is
  // added or removed, or the drives change elsewhere) updates the rows in
  // place instead of putting the skeleton back over them.
  const listShownRef = useRef(false);
  const loadFolders = useCallback(async (opts?: { silent?: boolean }) => {
    if (!polkadotAddress) {
      setIsLoading(false);
      return;
    }

    try {
      // `silent` refreshes (the during-sync poll) must NOT toggle isLoading or
      // the folder list flashes its skeleton on every poll.
      if (!opts?.silent && !listShownRef.current) setIsLoading(true);

      // Single Rust call: fetches local + remote folders, joins data, determines status
      const { local: localFolders, remote: remoteFoldersData, remoteFailed } =
        await fetchSyncFoldersWithStats(polkadotAddress);

      setSyncFolders(localFolders);
      setRemoteFolders(remoteFoldersData);
      setLoadFailed(remoteFailed);
      listShownRef.current = true;
    } catch (error) {
      console.error("Failed to load folders:", error);
      setLoadFailed(true);
    } finally {
      if (!opts?.silent) setIsLoading(false);
    }
  }, [polkadotAddress]);

  useEffect(() => {
    loadFolders();
  }, [loadFolders]);

  // Keep each folder's size + file count climbing as the sync uploads (the
  // server-side totals grow per committed file). Silent so the list updates in
  // place. See useRefreshWhileSyncing.
  useRefreshWhileSyncing(
    useCallback(() => loadFolders({ silent: true }), [loadFolders]),
    !!polkadotAddress,
  );

  // Refresh when sync path state changes (e.g., Settings dialog closed)
  useEffect(() => {
    if (syncPathRefreshTrigger > 0) {
      loadFolders();
    }
  }, [syncPathRefreshTrigger, loadFolders]);

  // After a successful add, refresh folders + signal parent. The person
  // stays on this list, where the new drive's row shows it syncing, as
  // from every other Sync a folder; the toast's Open goes into it. So no
  // label goes up: with one, the parent would open the drive.
  const handleAddSuccess = useCallback(() => {
    loadFolders();
    onSyncStarted();
  }, [loadFolders, onSyncStarted]);

  // ── Local folder actions ──────────────────────────────────────────────

  const handleRemoveFolder = async () => {
    const { folderId, mode } = removeDialog;
    if (!folderId || !polkadotAddress) return;

    setIsRemoving(true);
    try {
      if (mode === "leave") {
        // Member drive: leave_shared_drive ends the server membership and
        // removes the local drive. Feature-off server → the documented
        // escape hatch: the plain local remove, so the drive doesn't
        // strand un-removable.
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
      loadFolders();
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
      // The per-drive Paused status from Rust lands in
      // driveStatusesAtom and the reconciliation effect above
      // flips this folder's status — no manual mutation needed.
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
      // `resume_drive`, not `initialize_sync`: resume must clear the
      // persisted `is_paused` flag (and emit the right Error status on
      // failure). Plain `initialize_sync` started the drive but left the
      // DB row paused, so the next auto_init pass re-paused the folder.
      // Same IPC the settings page and tray submenu use.
      await invoke("resume_drive", { label: folder.id, mnemonic });

      // Per-drive Active status is emitted by Rust via the
      // hcfs_drive_status_changed event — see useDriveStatuses.
      // hasConfiguredDrivesAtom recomputes from that automatically.

      toast.success(`Sync resumed for "${folder.folderName}"`);
      // Per-drive Active status from Rust lands in driveStatusesAtom
      // and the reconciliation effect flips this folder's status.
    } catch (error) {
      console.error("Failed to resume sync:", error);
      toast.error("Failed to resume sync");
    }
  };

  // ── Remote folder sync ────────────────────────────────────────────────

  const handleSyncRemoteFolder = (folder: RemoteFolder) => syncDestination.ask(folder);

  const handleBrowseFolder = async (folder: RemoteFolder, isLocal = false) => {
    if (!isLocal && polkadotAddress) {
      try {
        const config = await getHcfsConfig(polkadotAddress);
        if (!config.has_password) {
          setBrowseDialog({ open: false, folder, isLocal });
          setPendingAction("browse");
          setShowHcfsSetup(true);
          return;
        }
      } catch (err) {
        // A failed config read ≠ "no password set" (audit FE-low).
        console.error("Failed to read sync config:", err);
        toast.error("Couldn't check your sync configuration. Please try again.");
        return;
      }
    }
    setBrowseDialog({ open: true, folder, isLocal });
  };

  const handleSyncSelectedFromBrowse = (
    folder: RemoteFolder,
    excludedPaths: string[]
  ) => {
    setBrowseDialog({ open: false, folder: null, isLocal: false });
    syncDestination.ask(folder, excludedPaths);
  };

  const handleSelectSyncDestination = async () => {
    try {
      let defaultPath: string | undefined;
      try {
        const { homeDir } = await import("@tauri-apps/api/path");
        defaultPath = await homeDir();
      } catch {
        // Fall back to OS default if homeDir is unavailable
      }
      const path = await openDialog({
        directory: true,
        multiple: false,
        title: "Select Destination for Synced Files",
        defaultPath,
      });
      if (typeof path === "string") {
        syncDestination.choosePath(path);
      }
    } catch (error) {
      console.error("Failed to select path:", error);
      toast.error("Failed to select destination folder");
    }
  };

  const doRestore = async () => {
    const { folder, localPath, exclude } = destination;
    if (!polkadotAddress || !folder || !localPath) return;

    setIsSyncing(true);
    try {
      const mnemonic = await getMnemonic();
      const results = await restoreRemoteFolders(
        polkadotAddress,
        [folder.folderName],
        localPath,
        mnemonic ?? undefined
      );

      const result = results[0];
      if (result && !result.success) {
        throw new Error(result.error ?? "Unknown error");
      }

      // Per-drive Active status is emitted by Rust via the
      // hcfs_drive_status_changed event — see useDriveStatuses.
      // hasConfiguredDrivesAtom recomputes from that automatically.

      // Files unticked in the browse dialog are paths, not globs: the
      // selection IPC escapes each one so a bracket in a name cannot change
      // which file the rule matches.
      if (exclude.length > 0) {
        await invoke("apply_sync_selection", {
          label: folder.folderName,
          include: [],
          exclude,
        }).catch((err: unknown) => {
          console.warn("Failed to apply browse exclusions:", err);
          toast.error("The files you left out are syncing too", {
            description: `They can be left out again in the menu of ${folder.folderName}, under Sync exclusions.`,
          });
        });
      }

      toast.success(`Started syncing ${folder.folderName}`);
      syncDestination.close();
      loadFolders();
      // Remote folders use folderName as their label on this device.
      onSyncStarted(folder.folderName);
    } catch (error) {
      console.error("Failed to sync remote folder:", error);
      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to start syncing remote folder"
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleStartSync = async () => {
    if (!polkadotAddress) {
      toast.error("Wallet authentication is required");
      return;
    }
    if (!destination.folder) return;
    if (!destination.localPath) {
      toast.error("Please select a local destination");
      return;
    }

    try {
      const config = await getHcfsConfig(polkadotAddress);
      if (!config.has_password) {
        setPendingAction("sync");
        syncDestination.hide();
        setShowHcfsSetup(true);
        return;
      }
    } catch (err) {
      // A failed config read ≠ "no password set" (audit FE-low).
      console.error("Failed to read sync config:", err);
      toast.error("Couldn't check your sync configuration. Please try again.");
      return;
    }

    await doRestore();
  };

  const handleHcfsSetupComplete = async (result: {
    serverUrl: string;
    password: string;
  }) => {
    if (!polkadotAddress) return;
    try {
      await saveHcfsConfig(polkadotAddress, result.serverUrl, result.password);
      setShowHcfsSetup(false);
      if (pendingAction === "sync") {
        await doRestore();
      } else if (pendingAction === "browse" && browseDialog.folder) {
        setBrowseDialog((prev) => ({ ...prev, open: true }));
      }
      setPendingAction(null);
    } catch (err) {
      console.error("Failed to save HCFS config:", err);
      toast.error("Sync setup failed. Please try again.");
    }
  };

  // ── Delete from server ────────────────────────────────────────────────

  const openDeleteServerDialog = (folderName: string, folderId?: string) => {
    setDeleteDialog({ open: true, folderName, folderId: folderId ?? null });
    setDeleteConfirmInput("");
  };

  const handleDeleteFromServer = async () => {
    if (!polkadotAddress) return;
    setIsDeletingServer(true);
    try {
      const label = deleteDialog.folderId ?? deleteDialog.folderName;
      // delete_remote_folder also stops the drive and removes the sync path if local
      const result = await deleteRemoteFolder(polkadotAddress, label);

      toast.success(
        `Folder deleted from server (${result.files_deleted} file${result.files_deleted !== 1 ? "s" : ""} removed)`
      );
      setDeleteDialog({ open: false, folderName: "", folderId: null });
      setDeleteConfirmInput("");
      loadFolders();
    } catch (error) {
      console.error("Failed to delete folder:", errorMessage(error));
      toast.error(deleteFolderErrorToast(error));
      // Refetch so a folder the server actually deleted (despite a client-side
      // error) drops off the list instead of lingering as "failed" (F-2).
      loadFolders();
    } finally {
      setIsDeletingServer(false);
    }
  };

  // One list, built from the two sources the page already loads.
  const folderRows = toFolderRows(syncFolders, remoteFolders);
  // Star / Unstar a whole drive from its row menu.
  const driveStars = useDriveStars(folderRows);
  // Own drives only: a member drive's sharing is described by the role
  // badge, and asking the server for its members would be the owner's
  // question, not ours.
  const ownDriveSharing = useOwnedDriveSharing(
    useMemo(
      // Every OWN drive, local or cloud-only. Scoping this to local rows
      // meant a drive synced only from another device -- which is most of
      // them on a second machine -- never had its members counted, so the
      // badge could not appear on the drives most likely to be shared.
      () => folderRows.filter((r) => !r.ownerSs58).map(folderRowLabel),
      [folderRows],
    ),
  );

  // The Sync a folder action, wherever it is offered on this page.
  const startSyncFolder = async () => {
    if (isStorageFull) return;
    if (!(await requireUploadRoom("folder-sync", false))) {
      return;
    }
    setShowAddDialog(true);
  };

  // Opening a row: a local folder selects it, a remote one opens the
  // browsable server view. Both were row clicks before; they still are.
  const handleOpenRow = (row: FolderRow) => {
    if (row.local) {
      onSelectFolder?.(row.local.id);
      return;
    }
    if (row.remote) {
      onOpenRemoteFolder?.(row.remote.folderName);
    }
  };

  const buildRowActions = (row: FolderRow) =>
    buildFolderActions(row, {
      planSupportsSharedDrives: sharedDrivesInPlan,
      star: driveStars,
      // A manager reaches the mint on a drive they do not own; the row's
      // own `ownerSs58` cannot say which member drives those are.
      role: sharedDriveRoles.get(folderRowLabel(row)),
      // Nothing to manage until a drive has been shared, so the first
      // share goes straight to the mint. Once it has members or a live
      // link the row offers Manage access, which opens the panel.
      onShareDrive: () => setInviteDialogTarget(folderRowShareTarget(row)),
      onShareRemoteDrive: () => setInviteDialogTarget(folderRowShareTarget(row)),
      onOpen: handleOpenRow,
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
      onDeleteFromServer: openDeleteServerDialog,
      onSyncRemote: handleSyncRemoteFolder,
      onBrowseRemote: (folder) => void handleBrowseFolder(folder),
    });

  return (
    <>
      {/* `px-3` mirrors the 12px gutter the drive page applies to the
          files view (see DriveContainer), so the Local cards line up
          with the files table when switching between the breadcrumb's
          "Local" and folder views. Settings renders the same FolderList
          without this wrapper, so its gutter is unaffected. */}
      {/* What Drive says about the plan itself — a renewal that failed, a
          cancellation, a plan still provisioning. Read from the same
          `/api/services/status/` the console reads, so one account is not
          told two different stories by two clients. Renders nothing when
          there is nothing to say. */}
      <DriveStatusBanner />

      {/* The page's heading for screen readers. Seen, the top bar names the
          page; inside a drive the breadcrumb's last crumb is the heading. */}
      <h1 className="sr-only">My Drive</h1>

      <div className="w-full flex flex-col gap-3 px-3">
        {/* One list for every folder on the account. */}
        <FolderList
          rolesByLabel={sharedDriveRoles}
          sharingByLabel={ownDriveSharing}
          onManageAccess={(row) => {
            if (!refuseSharedName(row)) setShareDriveTarget(folderRowShareTarget(row));
          }}
          rows={folderRows}
          isLoading={isLoading}
          // Ten a page, like Shared Drives: drives shared with you moved
          // there, so this list no longer makes room for them below it.
          pageSize={DRIVE_LIST_PAGE_SIZE}
          labelInfo={
            <InfoTooltip
              ariaLabel="About your folders"
              align="start"
              contentClassName="max-w-[280px]"
              className="relative size-[19px] rounded border-transparent bg-drive-row-active before:absolute before:-inset-1 before:content-[''] dark:border-transparent [&_svg]:size-3"
              learnMoreUrl={DRIVE_DOCS_URL}
            >
              Every folder you sync from this computer shows up here. Files are
              encrypted on your device before they upload, so only your unlock
              password can open them.
            </InfoTooltip>
          }
          headerAction={
            /* Add puts something INTO a drive, so it waits for there to be
               one; Sync a folder sets a drive up. */
            <>
              {/* Also while the list loads, so the header does not shift when it arrives. */}
              {(isLoading || folderRows.length > 0) && (
                <NewMenu align="end" sync={false}>
                  <Button variant="secondary" size="xs">
                    + Add
                  </Button>
                </NewMenu>
              )}
              {/* With no folder yet, the list itself offers this, once. */}
              {(isLoading || loadFailed || folderRows.length > 0) && (
                <Button
                  variant="secondary"
                  size="xs"
                  title={
                    isStorageFull
                      ? "Storage full. Upgrade or subscribe to sync a folder."
                      : SYNC_FOLDER_HINT
                  }
                  disabled={isStorageFull}
                  onClick={startSyncFolder}
                >
                  <RefreshCw className="size-4" strokeWidth={1.75} />
                  {SYNC_FOLDER_LABEL}
                </Button>
              )}
            </>
          }
          onRetry={loadFailed ? () => void loadFolders() : undefined}
          onOpenRow={handleOpenRow}
          buildActions={buildRowActions}
          emptyState={
            <FolderListEmptyState
              disabled={isStorageFull}
              onSyncFolder={startSyncFolder}
            />
          }
        />

        {/* A brand-new account — nothing synced, no plan — is the one
            place the plans belong on this page: there is no drive to look
            at yet, and how much room they get is the next thing they need
            to decide. An account with folders, or one already on a plan,
            sees nothing here. */}
        <FreshAccountPlans hasFolders={folderRows.length > 0 || loadFailed} isLoading={isLoading} />
      </div>

      {/* ──────── Dialogs ──────── */}

      <AddLocalFolderDialog
        open={showAddDialog}
        onClose={() => setShowAddDialog(false)}
        onSuccess={handleAddSuccess}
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

      <HcfsSetupDialog
        open={showHcfsSetup}
        onClose={() => {
          setShowHcfsSetup(false);
          setPendingAction(null);
        }}
        onComplete={handleHcfsSetupComplete}
      />

      <SyncDestinationDialog
        open={destination.open}
        folder={destination.folder}
        syncLocalPath={destination.localPath}
        isSyncing={isSyncing}
        onClose={() => {
          if (!isSyncing) syncDestination.close();
        }}
        onSelectDestination={handleSelectSyncDestination}
        onStartSync={handleStartSync}
      />

      <DeleteServerDialog
        open={deleteDialog.open}
        folderName={deleteDialog.folderName}
        confirmInput={deleteConfirmInput}
        isDeletingServer={isDeletingServer}
        onConfirmInputChange={setDeleteConfirmInput}
        onClose={() => {
          setDeleteDialog({ open: false, folderName: "", folderId: null });
          setDeleteConfirmInput("");
        }}
        onConfirm={handleDeleteFromServer}
      />

      {browseDialog.folder && (
        <RemoteFolderBrowser
          open={browseDialog.open}
          onClose={() => setBrowseDialog({ open: false, folder: null, isLocal: false })}
          folder={browseDialog.folder}
          accountId={polkadotAddress ?? ""}
          onSyncSelected={handleSyncSelectedFromBrowse}
          isLocal={browseDialog.isLocal}
        />
      )}
    </>
  );
};

export default DriveOnboarding;
