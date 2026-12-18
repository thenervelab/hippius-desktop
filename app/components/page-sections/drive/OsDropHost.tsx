"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSetAtom, useStore } from "jotai";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CloudUploadIcon, HardDrive } from "lucide-react";
import { toast } from "sonner";

import UploadFileDialog, {
  type NestedUploadTarget,
} from "@/app/components/page-sections/drive/UploadFileDialog";
import FolderUploadDialog from "@/app/components/page-sections/drive/FolderUploadDialog";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import MoveDialog from "@/app/components/page-sections/drive/move/MoveDialog";
import {
  currentOsDropTarget,
  onOsDropTargetRegistered,
  osDropsClaimed,
  planClassifiedDrop,
  refusalBeforeReading,
  type DropPlan,
  type OsDropTarget,
} from "@/app/lib/drive/osDrop";
import {
  addFilesToSyncedDrive,
  addFolderToSyncedDrive,
  listUploadDestinations,
  startingDrive,
} from "@/app/lib/drive/uploadDestination";
import { lastUploadDrive, menuUploadDrive } from "@/app/lib/drive/lastUploadDrive";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { REMOTE_UPLOAD_TARGETS_QUERY_KEY } from "@/components/ui/SyncFolderSelect";
import { listRemoteFolders } from "@/app/lib/utils/restoreUtils";
import { OPEN_UPLOAD_PICKER_EVENT, type UploadPickerKind } from "@/app/lib/drive/uploadDialogRequest";
import type { MoveDestination } from "@/app/lib/drive-move/driveMoves";
import { isInAppDragActive } from "@/app/lib/drive-move/inAppDrag";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { useCreditCheck } from "@/app/lib/hooks/useCreditCheck";
import {
  uploadFolderPathToRemoteFolder,
  uploadPathsToRemoteFolder,
} from "@/app/lib/hooks/useRemoteUploadActions";
import { takeTrayDrop, TRAY_DROP_WAITING_EVENT } from "@/app/lib/tray/trayDrop";
import { notifyFilesMutated } from "@/app/lib/utils/fileMutationEvents";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { filterDroppedPaths } from "@/lib/utils/filterDroppedPaths";
import { cn } from "@/lib/utils";

type FileDialog = {
  paths: string[];
  defaultFolderLabel: string | null;
  nestedUpload?: NestedUploadTarget;
};

type FolderDialog = { path: string; defaultFolderLabel: string | null };

/** What was dropped outside a drive. */
type PickPlan = Extract<DropPlan, { action: "files" | "folder" }>;

/** A drop outside a drive, waiting for the person to say where it goes. */
type Pick = { plan: PickPlan; target: OsDropTarget };

export const NO_DRIVE_FOR_DROP = "There is no drive to upload to yet. Make one on My Drive first.";

/** "Upload 3 files", or "Upload "Holiday.jpg"" for one. */
export function dropTitle(plan: PickPlan): string {
  const name = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  if (plan.action === "folder") return `Upload "${name(plan.folder)}"`;
  return plan.files.length === 1 ? `Upload "${name(plan.files[0])}"` : `Upload ${plan.files.length} files`;
}

/**
 * Every file or folder dropped on the main window from the OS, on every
 * page. The view on screen says where its drops go (`useOsDropTarget`);
 * this decides what to do with them and opens the same upload the view's
 * Upload buttons open:
 *
 * - inside a drive synced here, the "Upload File" dialog for that drive or
 *   folder, and the drive's own folder dialog for a folder;
 * - inside a drive that is not synced here, straight to the server, as its
 *   Upload buttons do once something is picked;
 * - where no drive is on screen (Recent Files, the drive list, Shared
 *   Drives), a picker of every drive and its folders, synced here or not
 *   (the Move to… picker, in its upload form); the files then go where the
 *   person chose, by the same commands. Nothing needs a folder synced here.
 *
 * Upload files and Upload folder outside a drive folder (the New menus, the
 * empty states, the tray) open the short upload dialogs a drive's own
 * buttons open: choose or drop first, the drive in an "Upload to" select,
 * opened on the drive last uploaded to (`menuUploadDrive`).
 *
 * It listens through `getCurrentWebview().onDragDropEvent`, which hears
 * this window only: a plain `listen("tauri://drag-drop")` also hears drops
 * on the tray popover. Popover drops arrive through `trayDrop` instead.
 * Mounted once in the protected layout.
 */
export default function OsDropHost() {
  const [overlayName, setOverlayName] = useState<string | null>(null);
  const [fileDialog, setFileDialog] = useState<FileDialog | null>(null);
  const [folderDialog, setFolderDialog] = useState<FolderDialog | null>(null);
  const [pick, setPick] = useState<Pick | null>(null);

  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const { requireUploadRoom } = useCreditCheck();
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useQueryClient();
  const store = useStore();

  const dispatch = useCallback(
    async (paths: string[], target: OsDropTarget) => {
      if (paths.length === 0) return;

      const refusal = refusalBeforeReading(target);
      if (refusal) {
        // The files are already dropped by the time anything can check,
        // so a refusal is said rather than left as nothing happening.
        toast.error(refusal);
        return;
      }
      const destination = target.destination!;

      const plan = planClassifiedDrop(await filterDroppedPaths(paths));
      if (plan.action === "refuse") {
        toast.error(plan.message);
        return;
      }
      if (plan.note) toast.info(plan.note);

      // No drive on screen: ask where, then upload there (`uploadPicked`).
      // The plan is asked about once the drive is known, since a drive
      // shared with this account is judged on its owner's room.
      const reason = plan.action === "files" ? "file-upload" : "folder-upload";
      if (destination.kind === "choose") {
        // Already known to be full: the plan dialog now, not a picker first.
        if (target.storageBlocked && !(await requireUploadRoom(reason, true, null))) return;
        setPick({ plan, target });
        return;
      }

      // No plan or no room: the same plan dialog as the Upload buttons,
      // never a picker or an upload.
      // The drive it lands in, so a drive shared with this account is judged
      // on its owner's room rather than this account's plan.
      const driveLabel = destination.label;
      if (!(await requireUploadRoom(reason, Boolean(target.storageBlocked), driveLabel))) return;

      const uploaded = () => {
        target.onUploaded?.();
        void notifyFilesMutated(queryClient, polkadotAddress);
      };

      if (destination.kind === "remote") {
        if (!polkadotAddress) return;
        const common = {
          account: polkadotAddress,
          label: destination.label,
          parentPath: destination.parentPath,
          onUploaded: uploaded,
        };
        if (plan.action === "files") {
          await uploadPathsToRemoteFolder({
            ...common,
            paths: plan.files,
            onStorageFull: () => setInsufficient("file-upload"),
          });
        } else {
          await uploadFolderPathToRemoteFolder({
            ...common,
            folderPath: plan.folder,
            onStorageFull: () => setInsufficient("folder-upload"),
          });
        }
        return;
      }

      const label = destination.label;
      if (plan.action === "folder") {
        // A drive's own folder dialog knows where in the drive it is.
        if (target.openFolder) target.openFolder(plan.folder);
        else setFolderDialog({ path: plan.folder, defaultFolderLabel: label });
        return;
      }

      const folder = destination.folder;
      setFileDialog({
        paths: plan.files,
        defaultFolderLabel: label,
        nestedUpload: folder
          ? {
              folderName: folder.name,
              subfolder: folder.subfolder,
              syncBasePath: folder.syncBasePath,
              onSuccess: target.onUploaded,
              driveLabel: label,
            }
          : undefined,
      });
    },
    [requireUploadRoom, queryClient, polkadotAddress, setInsufficient],
  );

  // The drives a picked drop can go to, read when one is waiting.
  const destinations = useQuery({
    queryKey: ["upload-destinations", polkadotAddress],
    queryFn: () => listUploadDestinations(polkadotAddress as string),
    enabled: pick !== null && Boolean(polkadotAddress),
    staleTime: 30_000,
    retry: false,
  });
  const drives = destinations.data;
  const start = useMemo(() => (drives ? startingDrive(drives) : null), [drives]);
  useEffect(() => {
    if (!pick) return;
    if (destinations.isError) {
      toast.error(`Couldn't list your drives: ${errorMessage(destinations.error)}`);
      setPick(null);
    } else if (drives && !start) {
      toast.warning(NO_DRIVE_FOR_DROP);
      setPick(null);
    }
  }, [pick, destinations.isError, destinations.error, drives, start]);

  const uploadPicked = useCallback(
    async (waiting: Pick, drive: MoveDestination, folder: string) => {
      const { target, plan } = waiting;
      const reason = plan.action === "files" ? "file-upload" : "folder-upload";
      if (!(await requireUploadRoom(reason, Boolean(target.storageBlocked), drive.label))) return;
      const uploaded = () => {
        target.onUploaded?.();
        void notifyFilesMutated(queryClient, polkadotAddress);
      };
      const onStorageFull = () => setInsufficient(reason);
      if (drive.remote || !drive.syncPath) {
        if (!polkadotAddress) return;
        const common = { account: polkadotAddress, label: drive.label, parentPath: folder || undefined, onUploaded: uploaded, onStorageFull };
        if (plan.action === "files") await uploadPathsToRemoteFolder({ ...common, paths: plan.files });
        else await uploadFolderPathToRemoteFolder({ ...common, folderPath: plan.folder });
        return;
      }
      const common = { syncPath: drive.syncPath, subfolder: folder, onUploaded: uploaded, onStorageFull };
      if (plan.action === "files") await addFilesToSyncedDrive({ ...common, paths: plan.files });
      else await addFolderToSyncedDrive({ ...common, folderPath: plan.folder });
    },
    [requireUploadRoom, queryClient, polkadotAddress, setInsufficient],
  );

  // Read through a ref so the listener is registered once: re-subscribing
  // on every change would drop a drop that lands in between.
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;
  const dialogOpenRef = useRef(false);
  dialogOpenRef.current = fileDialog !== null || folderDialog !== null || pick !== null;

  const handleDrop = useCallback((paths: string[]) => {
    // A row dragged inside the app is a move, never an upload.
    if (isInAppDragActive()) return;
    // An open dialog with its own drop area takes it.
    if (osDropsClaimed() || dialogOpenRef.current) return;
    const target = currentOsDropTarget();
    if (!target) return;
    void dispatchRef.current(paths, target).catch((err) => {
      console.error("[OsDrop] drop failed:", err);
      toast.error("Couldn't start the upload. Try again.");
    });
  }, []);

  useEffect(() => {
    let live = true;
    let unlisten: (() => void) | undefined;
    const hide = () => setOverlayName(null);

    void (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        const un = await getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "enter") {
            const target = currentOsDropTarget();
            // The overlay shows only where a drop will be taken.
            const shows =
              target !== null &&
              !isInAppDragActive() &&
              !osDropsClaimed() &&
              !dialogOpenRef.current &&
              refusalBeforeReading(target) === null;
            setOverlayName(shows ? target.name : null);
          } else if (payload.type === "leave") {
            hide();
          } else if (payload.type === "drop") {
            hide();
            handleDrop(payload.paths ?? []);
          }
        });
        if (live) unlisten = un;
        else un();
      } catch (err) {
        console.error("[OsDrop] could not listen for dropped files:", err);
      }
    })();

    // A drag that leaves through a window blur sends no leave.
    window.addEventListener("blur", hide);
    return () => {
      live = false;
      unlisten?.();
      window.removeEventListener("blur", hide);
    };
  }, [handleDrop]);

  // Upload files or Upload folder from outside a drive folder (the New
  // menus, the right-click menu, the empty states, the tray): the short
  // dialog a drive's own Upload buttons open, on the drive last uploaded to.
  // It opens at once when that drive, or any, is synced here; the drives
  // online are read first only when they decide it (the select reads the
  // same cached list). Never while another upload dialog is up.
  const openMenuUpload = useCallback(
    async (kind: UploadPickerKind) => {
      const synced = Array.from(store.get(driveStatusesAtom).entries())
        .filter(([, drive]) => Boolean(drive.path))
        .map(([label]) => label);
      const last = lastUploadDrive(polkadotAddress);
      let online: string[] = [];
      if ((last && !synced.includes(last)) || synced.length === 0) {
        if (!polkadotAddress) return;
        try {
          const folders = await queryClient.fetchQuery({
            queryKey: [REMOTE_UPLOAD_TARGETS_QUERY_KEY, polkadotAddress],
            queryFn: () => listRemoteFolders(polkadotAddress),
            staleTime: 60_000,
          });
          online = folders.map((f) => f.label).filter(Boolean);
        } catch (err) {
          if (synced.length === 0) {
            toast.error(`Couldn't list your drives: ${errorMessage(err)}`);
            return;
          }
        }
        if (synced.length === 0 && online.length === 0) {
          toast.warning(NO_DRIVE_FOR_DROP);
          return;
        }
      }
      if (dialogOpenRef.current) return;
      const defaultFolderLabel = menuUploadDrive(last, synced, online);
      if (kind === "files") setFileDialog({ paths: [], defaultFolderLabel });
      else setFolderDialog({ path: "", defaultFolderLabel });
    },
    [store, polkadotAddress, queryClient],
  );
  const openMenuUploadRef = useRef(openMenuUpload);
  openMenuUploadRef.current = openMenuUpload;

  useEffect(() => {
    const onRequest = (event: Event) => {
      if (dialogOpenRef.current) return;
      const kind = (event as CustomEvent<UploadPickerKind>).detail === "folder" ? "folder" : "files";
      void openMenuUploadRef.current(kind).catch((err) => {
        console.error("[OsDrop] could not open the upload dialog:", err);
      });
    };
    window.addEventListener(OPEN_UPLOAD_PICKER_EVENT, onRequest);
    return () => window.removeEventListener(OPEN_UPLOAD_PICKER_EVENT, onRequest);
  }, []);

  // Files dropped on the tray popover: `TrayNavigationListener` sends the
  // window to the Drive page and parks them; they are taken as soon as a
  // view that takes drops is on screen.
  useEffect(() => {
    const takeParked = () => {
      const target = currentOsDropTarget();
      if (!target) return;
      const paths = takeTrayDrop();
      if (!paths) return;
      void dispatchRef.current(paths, target).catch((err) => {
        console.error("[OsDrop] tray drop failed:", err);
      });
    };
    window.addEventListener(TRAY_DROP_WAITING_EVENT, takeParked);
    const offRegistered = onOsDropTargetRegistered(() => queueMicrotask(takeParked));
    takeParked();
    return () => {
      window.removeEventListener(TRAY_DROP_WAITING_EVENT, takeParked);
      offRegistered();
    };
  }, []);

  return (
    <>
      {overlayName !== null && (
        <div
          data-testid="os-drop-overlay"
          className={cn(
            "fixed inset-0 z-[60] pointer-events-none flex flex-col items-center justify-center",
            "bg-grey-light-300/50 dark:bg-[#000]/40",
            "border-2 border-dashed border-primary-50 rounded-lg",
          )}
        >
          <CloudUploadIcon className="size-10 text-[#3167dc] animate-slide-up motion-reduce:animate-none" />
          <div className="mt-2 font-medium text-center bg-primary-50 p-4 rounded-lg shadow-lg max-w-[calc(100vw-32px)]">
            <div className="text-white text-base">Drop files here to upload them to</div>
            <div className="flex items-center justify-center min-w-0">
              <HardDrive className="size-6 text-white mr-2 shrink-0" />
              <div className="text-white text-lg font-bold truncate">{overlayName}</div>
            </div>
          </div>
        </div>
      )}

      {pick && start ? (
        <MoveDialog
          items={null}
          upload={{ title: dropTitle(pick.plan) }}
          target={{
            label: start.label,
            remote: start.remote,
            parentPath: "",
            driveName: start.name,
            syncPath: start.syncPath,
            readOnlyReason: null,
          }}
          destinations={drives ?? []}
          onClose={() => setPick(null)}
          onMove={(folder, _name, other) => {
            const waiting = pick;
            setPick(null);
            void uploadPicked(waiting, other ?? start, folder).catch((err) => {
              console.error("[OsDrop] upload to the picked folder failed:", err);
              toast.error("Couldn't start the upload. Try again.");
            });
          }}
        />
      ) : null}

      <UploadFileDialog
        open={fileDialog !== null}
        onClose={() => setFileDialog(null)}
        initialPaths={fileDialog?.paths ?? null}
        defaultFolderLabel={fileDialog?.defaultFolderLabel ?? null}
        nestedUpload={fileDialog?.nestedUpload}
      />
      <FolderUploadDialog
        open={folderDialog !== null}
        onClose={() => setFolderDialog(null)}
        defaultFolderLabel={folderDialog?.defaultFolderLabel ?? null}
        initialFolderPath={folderDialog?.path}
      />
    </>
  );
}
