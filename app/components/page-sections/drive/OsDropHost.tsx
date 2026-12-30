"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSetAtom, useStore } from "jotai";
import { useQueryClient } from "@tanstack/react-query";
import { CloudUploadIcon } from "lucide-react";
import { toast } from "sonner";

import UploadFileDialog, {
  type NestedUploadTarget,
} from "@/app/components/page-sections/drive/UploadFileDialog";
import FolderUploadDialog from "@/app/components/page-sections/drive/FolderUploadDialog";
import FolderToFolderUploadDialog from "@/app/components/page-sections/drive/FolderToFolderUploadDialog";
import { AddLocalFolderDialog } from "@/app/components/page-sections/settings/AddLocalFolderDialog";
import { SYNC_FOLDER_LABEL } from "@/app/components/page-sections/drive/uploadActions";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import {
  currentOsDropTarget,
  OS_DROP_FOLDER_ATTR,
  onOsDropTargetRegistered,
  osDropsClaimed,
  planClassifiedDrop,
  refusalBeforeReading,
  type OsDropTarget,
} from "@/app/lib/drive/osDrop";
import { lastUploadDrive, menuUploadDrive } from "@/app/lib/drive/lastUploadDrive";
import { driveStatusesAtom, triggerSyncPathRefreshAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  fetchSharedUploadTargets,
  REMOTE_UPLOAD_TARGETS_QUERY_KEY,
  SHARED_UPLOAD_TARGETS_QUERY_KEY,
  takesFiles,
} from "@/components/ui/SyncFolderSelect";
import { useSharedDriveRoles } from "@/app/lib/hooks/useSharedDriveRoles";
import { listRemoteFolders } from "@/app/lib/utils/restoreUtils";
import { OPEN_UPLOAD_PICKER_EVENT, type UploadPickerKind } from "@/app/lib/drive/uploadDialogRequest";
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

/** A folder dropped on a folder row of a drive synced here: into that folder. */
type NestedFolderDialog = {
  path: string;
  label: string;
  folder: { name: string; subfolder?: string; syncBasePath?: string };
  onUploaded?: () => void;
};

/** Set on the folder row a drag from the computer is over, for its light. */
const DROP_OVER_ATTR = "data-os-drop-over";

/**
 * The folder row under a drag from the computer, if any. Tauri gives the
 * point in physical pixels from the webview's corner; the page's are CSS
 * pixels. The overlay lets the pointer through, so the row is what is hit.
 */
export function folderRowAt(position: { x: number; y: number } | undefined): HTMLElement | null {
  if (!position || typeof document === "undefined") return null;
  const scale = window.devicePixelRatio || 1;
  const hit = document.elementFromPoint(position.x / scale, position.y / scale);
  return hit?.closest<HTMLElement>(`[${OS_DROP_FOLDER_ATTR}]`) ?? null;
}

const folderNameOf = (path: string) => path.split("/").filter(Boolean).pop() ?? path;

/**
 * An upload with no drive anywhere: files always go into a drive, and on the
 * desktop a drive comes from Sync a folder. The toast carries that button.
 */
export const NO_DRIVE_FOR_DROP = "Sync a folder first, then add files to it.";

/**
 * Every file or folder dropped on the main window from the OS, on every
 * page. The view on screen says where its drops go (`useOsDropTarget`);
 * this decides what to do with them and opens the same upload the view's
 * Upload buttons open:
 *
 * - inside a drive synced here, the "Upload File" dialog for that drive or
 *   folder, and the drive's own folder dialog for a folder;
 * - on a folder row of a drive (lit while the drag is over it), into that
 *   folder, as on drive.hippius.com: the view says where with `intoFolder`;
 * - inside a drive that is not synced here, straight to the server, as its
 *   Upload buttons do once something is picked;
 * - where no drive is on screen (Overview, the drive list, Shared Drives),
 *   the short upload dialog with what was dropped already in it and the
 *   drive in its "Upload to" select, as Upload files and Upload folder open
 *   from the New menus, the empty states and the tray.
 *
 * That short dialog is the one a drive's own buttons open: choose or drop
 * first, the drive in an "Upload to" select, opened on the drive last
 * uploaded to (`menuUploadDrive`). Nothing needs a folder synced here: the
 * select offers the drives online too. With no drive anywhere, a folder
 * dropped opens Sync a folder with it chosen, so it becomes the first drive,
 * and anything else is told so in a toast with that button.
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
  const [nestedFolderDialog, setNestedFolderDialog] = useState<NestedFolderDialog | null>(null);
  // Sync a folder, for an account with no drive yet: the folder dropped (or
  // nothing, from the toast's button) already in it.
  const [syncDialog, setSyncDialog] = useState<{ path: string } | null>(null);
  // An upload dialog is up: a drop or a menu's upload waits for it.
  const dialogOpenRef = useRef(false);
  dialogOpenRef.current =
    fileDialog !== null || folderDialog !== null || nestedFolderDialog !== null || syncDialog !== null;
  const refreshDriveLists = useSetAtom(triggerSyncPathRefreshAtom);

  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const { requireUploadRoom } = useCreditCheck();
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useQueryClient();
  const store = useStore();
  // A Viewer's drive synced here is not offered, as in the dialog's select.
  const roles = useSharedDriveRoles();

  // The short upload dialog, outside a drive folder: from the New menus,
  // the right-click menu, the empty states and the tray with nothing chosen
  // yet, or with what was dropped where no drive is on screen. The drive in
  // its select is the one last uploaded to. It opens at once when that
  // drive, or any, is synced here; the drives online are read first only
  // when they decide it (the select reads the same cached lists): the
  // account's own, and the drives shared with it that it can add to. Never
  // while another upload dialog is up.
  const openShortUpload = useCallback(
    async (kind: UploadPickerKind, paths: string[] = []) => {
      const synced = Array.from(store.get(driveStatusesAtom).entries())
        .filter(([label, drive]) => Boolean(drive.path) && takesFiles(label, roles))
        .map(([label]) => label);
      const last = lastUploadDrive(polkadotAddress);
      let online: string[] = [];
      if ((last && !synced.includes(last)) || synced.length === 0) {
        if (!polkadotAddress) return;
        const [own, shared] = await Promise.allSettled([
          queryClient.fetchQuery({
            queryKey: [REMOTE_UPLOAD_TARGETS_QUERY_KEY, polkadotAddress],
            queryFn: () => listRemoteFolders(polkadotAddress),
            staleTime: 60_000,
          }),
          queryClient.fetchQuery({
            queryKey: [SHARED_UPLOAD_TARGETS_QUERY_KEY, polkadotAddress],
            queryFn: () => fetchSharedUploadTargets(polkadotAddress),
            staleTime: 60_000,
          }),
        ]);
        if (own.status === "fulfilled") online = own.value.map((f) => f.label).filter(Boolean);
        if (shared.status === "fulfilled") online.push(...shared.value.map((d) => d.label));
        if (own.status === "rejected" && synced.length === 0 && online.length === 0) {
          toast.error(`Couldn't list your drives: ${errorMessage(own.reason)}`);
          return;
        }
        if (synced.length === 0 && online.length === 0) {
          if (dialogOpenRef.current) return;
          // A dropped folder can become the first drive: Sync a folder,
          // with it chosen. Anything else is told the way to one.
          if (kind === "folder" && paths[0]) {
            setSyncDialog({ path: paths[0] });
            return;
          }
          toast.warning(NO_DRIVE_FOR_DROP, {
            action: { label: SYNC_FOLDER_LABEL, onClick: () => setSyncDialog({ path: "" }) },
          });
          return;
        }
      }
      if (dialogOpenRef.current) return;
      const defaultFolderLabel = menuUploadDrive(last, synced, online);
      if (kind === "files") setFileDialog({ paths, defaultFolderLabel });
      else setFolderDialog({ path: paths[0] ?? "", defaultFolderLabel });
    },
    [store, polkadotAddress, queryClient, roles],
  );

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

      // No drive on screen: the short dialog with the drop in it, the drive
      // to choose in its select, as from the New menus. Their gate too: a
      // folder asks about room first, files only when it is known to be full.
      const reason = plan.action === "files" ? "file-upload" : "folder-upload";
      if (destination.kind === "choose") {
        if (plan.action === "files") {
          if (target.storageBlocked && !(await requireUploadRoom(reason, true, null))) return;
          await openShortUpload("files", plan.files);
        } else {
          if (!(await requireUploadRoom(reason, Boolean(target.storageBlocked), null))) return;
          await openShortUpload("folder", [plan.folder]);
        }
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
        // A drive's own folder dialog knows where in the drive it is; a
        // folder row's is opened here, on that folder.
        if (target.openFolder) target.openFolder(plan.folder);
        else if (destination.folder) {
          setNestedFolderDialog({ path: plan.folder, label, folder: destination.folder, onUploaded: target.onUploaded });
        } else setFolderDialog({ path: plan.folder, defaultFolderLabel: label });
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
    [requireUploadRoom, queryClient, polkadotAddress, setInsufficient, openShortUpload],
  );

  // Read through a ref so the listener is registered once: re-subscribing
  // on every change would drop a drop that lands in between.
  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  const handleDrop = useCallback((paths: string[], row: HTMLElement | null) => {
    // A row dragged inside the app is a move, never an upload.
    if (isInAppDragActive()) return;
    // An open dialog with its own drop area takes it.
    if (osDropsClaimed() || dialogOpenRef.current) return;
    let target = currentOsDropTarget();
    if (!target) return;
    // Let go on a folder row: into that folder, by the same uploads.
    const rowPath = row?.getAttribute(OS_DROP_FOLDER_ATTR);
    const into = rowPath && target.intoFolder ? target.intoFolder(rowPath) : null;
    if (into && rowPath) {
      target = { ...target, destination: into, name: folderNameOf(rowPath), openFolder: undefined };
    }
    void dispatchRef.current(paths, target).catch((err) => {
      console.error("[OsDrop] drop failed:", err);
      toast.error("Couldn't start the upload. Try again.");
    });
  }, []);

  useEffect(() => {
    let live = true;
    let unlisten: (() => void) | undefined;
    // The folder row lit under the drag, and the view's own name.
    let lit: HTMLElement | null = null;
    let viewName: string | null = null;
    const light = (row: HTMLElement | null) => {
      if (row === lit) return;
      lit?.removeAttribute(DROP_OVER_ATTR);
      row?.setAttribute(DROP_OVER_ATTR, "");
      lit = row;
    };
    // The row under the point, where this view's rows take drops.
    const rowFor = (position: { x: number; y: number } | undefined) =>
      currentOsDropTarget()?.intoFolder ? folderRowAt(position) : null;
    const follow = (position: { x: number; y: number } | undefined) => {
      if (viewName === null) return;
      const row = rowFor(position);
      light(row);
      const rowPath = row?.getAttribute(OS_DROP_FOLDER_ATTR);
      setOverlayName(rowPath ? folderNameOf(rowPath) : viewName);
    };
    const hide = () => {
      viewName = null;
      light(null);
      setOverlayName(null);
    };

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
            viewName = shows ? target.name : null;
            setOverlayName(viewName);
            follow(payload.position);
          } else if (payload.type === "over") {
            follow(payload.position);
          } else if (payload.type === "leave") {
            hide();
          } else if (payload.type === "drop") {
            const row = rowFor(payload.position);
            hide();
            handleDrop(payload.paths ?? [], row);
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
      light(null);
    };
  }, [handleDrop]);

  const openShortUploadRef = useRef(openShortUpload);
  openShortUploadRef.current = openShortUpload;

  useEffect(() => {
    const onRequest = (event: Event) => {
      if (dialogOpenRef.current) return;
      const kind = (event as CustomEvent<UploadPickerKind>).detail === "folder" ? "folder" : "files";
      void openShortUploadRef.current(kind).catch((err) => {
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
        // One calm pill over a dashed edge, as on drive.hippius.com: where
        // the drop goes, in one line. Never takes the pointer, so the folder
        // row under it can still light.
        <div
          data-testid="os-drop-overlay"
          className={cn(
            "fixed inset-0 z-[60] pointer-events-none flex flex-col items-center justify-center",
            "border-2 border-dashed border-drive-accent bg-drive-canvas/60",
          )}
        >
          <CloudUploadIcon className="size-10 text-drive-accent animate-slide-up motion-reduce:animate-none" />
          <div className="mt-2 max-w-[min(32rem,calc(100vw-32px))] truncate rounded-lg bg-drive-accent px-4 py-3 text-center text-body-03 font-medium text-drive-on-accent shadow-overlay">
            Drop to upload to {overlayName}
          </div>
        </div>
      )}

      <UploadFileDialog
        open={fileDialog !== null}
        onClose={() => setFileDialog(null)}
        initialPaths={fileDialog?.paths ?? null}
        defaultFolderLabel={fileDialog?.defaultFolderLabel ?? null}
        nestedUpload={fileDialog?.nestedUpload}
      />
      {nestedFolderDialog ? (
        <FolderToFolderUploadDialog
          open
          onClose={() => setNestedFolderDialog(null)}
          onRefresh={() => {
            nestedFolderDialog.onUploaded?.();
            void notifyFilesMutated(queryClient, polkadotAddress);
          }}
          parentFolderName={nestedFolderDialog.folder.name}
          mainFolderActualName={nestedFolderDialog.folder.subfolder?.split("/")[0] ?? nestedFolderDialog.folder.name}
          subFolderPath={nestedFolderDialog.folder.subfolder}
          syncBasePath={nestedFolderDialog.folder.syncBasePath}
          initialFolderPath={nestedFolderDialog.path}
          driveLabel={nestedFolderDialog.label}
        />
      ) : null}
      <FolderUploadDialog
        open={folderDialog !== null}
        onClose={() => setFolderDialog(null)}
        defaultFolderLabel={folderDialog?.defaultFolderLabel ?? null}
        initialFolderPath={folderDialog?.path}
      />
      <AddLocalFolderDialog
        open={syncDialog !== null}
        initialPath={syncDialog?.path || undefined}
        onClose={() => setSyncDialog(null)}
        onSuccess={() => {
          setSyncDialog(null);
          // Every drive list hears of the new drive, as after the New menu's.
          refreshDriveLists((n) => n + 1);
          void notifyFilesMutated(queryClient, polkadotAddress);
        }}
      />
    </>
  );
}
