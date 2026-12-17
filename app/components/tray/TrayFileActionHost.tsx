"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useRouter } from "next/navigation";
import { useAtomValue, useSetAtom } from "jotai";
import { toast } from "sonner";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import {
  parseTrayFileActionRequest,
  trayDriveLocation,
  trayRowRelativePath,
  TRAY_FILE_ACTION_EVENT,
  type TrayFileActionRequest,
} from "@/app/lib/tray/trayRowActions";
import { driveFolderRoute } from "@/app/lib/routes";
import { capturesDriveFromStatus, capturesPageRoute, type CapturesDrive } from "@/app/lib/drive/syncQueueLocation";
import { refuseUnclearDrive, storeUnclearDrives, withClearDrives } from "@/app/lib/drive/unclearDrive";
import { useUnclearDrives } from "@/app/lib/hooks/useUnclearDrives";
import { getCaptureDriveStatus } from "@/app/lib/tauri/capture";
import { downloadFile } from "@/app/lib/utils/downloadFile";
import {
  offersShareAction,
  offersWriteAction,
  shareTargetFor,
} from "@/app/lib/utils/folderShareGating";
import {
  canRenameFile,
  RENAME_DISABLED_TOOLTIP,
} from "@/app/lib/utils/renameGating";
import {
  insightsSheetAtom,
  shareFeatureEnabledAtom,
  shareInsightsEnabledAtom,
  shareModalFileAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { captureLinkSource } from "@/app/components/page-sections/drive/useCaptureInsightsItem";
import { renameModalFileAtom } from "@/app/lib/global-atoms/renameAtoms";
import {
  useMemberDriveLabels,
  useWritableMemberDriveLabels,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import { UnifiedMediaDialog } from "@/app/components/page-sections/drive/file-preview";
import DeleteFileConfirmDialog from "@/app/components/page-sections/drive/DeleteFileConfirmDialog";

/** Said when a file in somebody else's drive cannot be renamed by this account. */
export const TRAY_RENAME_NOT_ALLOWED =
  "You can view this drive but not change it, so this file can't be renamed.";

/** Said when the server has no Insights, so "View insights" has nothing to open. */
export const TRAY_INSIGHTS_UNAVAILABLE = "Insights aren't available for your account yet.";

/**
 * Runs the tray popover's row actions that need the main window: the popover
 * is a separate, provider-free webview, so it reveals this window and sends
 * `{ action, file }` through {@link TRAY_FILE_ACTION_EVENT}. Mounted once in
 * the protected layout.
 *
 * Each action goes to the same place the Drive's row menu sends it: the
 * global Share and Rename dialogs (`shareModalFileAtom`,
 * `renameModalFileAtom`), `downloadFile`, the one preview dialog
 * (`UnifiedMediaDialog`, mounted here like the sidebar search mounts it),
 * the Drive page at the file (`driveFolderRoute`), a capture's Insights
 * panel on the Captures page (`insightsSheetAtom`), and the Drive's delete
 * behind a confirm. The Drive's role gates (`offersWriteAction`,
 * `canRenameFile`) are applied here again, because the popover cannot read
 * shared-drive roles; a refusal is a toast, never a silent no-op.
 */
export default function TrayFileActionHost() {
  const router = useRouter();
  const { polkadotAddress } = useWalletAuth();
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const insightsEnabled = useAtomValue(shareInsightsEnabledAtom);
  const setShareModalFile = useSetAtom(shareModalFileAtom);
  const setInsights = useSetAtom(insightsSheetAtom);
  const setRenameModalFile = useSetAtom(renameModalFileAtom);
  const memberDriveLabels = useMemberDriveLabels();
  const writableMemberDriveLabels = useWritableMemberDriveLabels();

  // Left for the popover, which may not ask for the drives itself.
  const unclearDrives = useUnclearDrives();
  useEffect(() => {
    storeUnclearDrives(unclearDrives);
    return () => storeUnclearDrives(new Set());
  }, [unclearDrives]);

  // The file on screen and the list its arrows and thumbnail rail walk:
  // the popover tab it was opened from, else the file alone.
  const [preview, setPreview] = useState<{
    file: FormattedUserFile;
    list: FormattedUserFile[];
  } | null>(null);
  const [fileToDelete, setFileToDelete] = useState<FormattedUserFile | null>(
    null,
  );

  // Where a row opens: the Captures page when the file is where captures go
  // (their own drive, or a folder inside another), as the sync queue and the
  // capture card open it; else the Drive page in its folder. The captures
  // location is asked of Rust at the click; no answer opens Drive.
  const openRowFolder = useCallback(
    (at: NonNullable<ReturnType<typeof trayDriveLocation>>) => {
      const path = at.subfolder ? `${at.subfolder}/${at.fileName}` : at.fileName;
      const captures: Promise<CapturesDrive | null> = Promise.resolve()
        .then(getCaptureDriveStatus)
        .then(capturesDriveFromStatus)
        .catch(() => null);
      void captures.then((drive) => {
        router.push(
          capturesPageRoute({ label: at.label, path }, drive) ??
            driveFolderRoute(at.label, at.remote, at.subfolder, at.fileName),
        );
      });
    },
    [router],
  );

  const handle = useCallback(
    ({ action, file: asked, siblings }: TrayFileActionRequest) => {
      const [file] = withClearDrives([asked], unclearDrives);
      if (refuseUnclearDrive(file)) return;
      switch (action) {
        case "show-in-drive": {
          const at = trayDriveLocation(file);
          if (!at) return;
          openRowFolder(at);
          return;
        }
        case "insights": {
          // The Captures page with the capture pointed out, its Insights
          // panel open beside it. The panel finds the capture's newest link
          // in the listing, or offers to make one, so nothing is asked of
          // the server here. It opens where "Show in Hippius" opens it.
          if (!insightsEnabled) {
            toast.error(TRAY_INSIGHTS_UNAVAILABLE);
            return;
          }
          const at = trayDriveLocation(file);
          if (!at) return;
          openRowFolder(at);
          setInsights({
            shareToken: null,
            fileName: at.fileName,
            file,
            capture: captureLinkSource(file, trayRowRelativePath(file)),
          });
          return;
        }
        case "preview":
          setPreview({ file, list: withClearDrives(siblings ?? [file], unclearDrives) });
          return;
        case "download":
          void downloadFile(file, polkadotAddress ?? "");
          return;
        case "share":
          if (!shareEnabled || !offersShareAction(file, memberDriveLabels)) {
            toast.error("Links can't be made for this file.");
            return;
          }
          setShareModalFile(shareTargetFor(file, ""));
          return;
        case "rename":
          if (
            !offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels)
          ) {
            toast.error(TRAY_RENAME_NOT_ALLOWED);
            return;
          }
          if (!canRenameFile(file)) {
            toast.error(RENAME_DISABLED_TOOLTIP);
            return;
          }
          setRenameModalFile(file);
          return;
        case "delete":
          setFileToDelete(file);
          return;
      }
    },
    [
      openRowFolder,
      unclearDrives,
      polkadotAddress,
      shareEnabled,
      insightsEnabled,
      setInsights,
      memberDriveLabels,
      writableMemberDriveLabels,
      setShareModalFile,
      setRenameModalFile,
    ],
  );

  // The listener is registered once; it reads the latest handler through a
  // ref so the role sets settling later never re-subscribe (an event sent
  // while re-subscribing would be lost).
  const handleRef = useRef(handle);
  handleRef.current = handle;
  useEffect(() => {
    const unlisten = listen(TRAY_FILE_ACTION_EVENT, (event) => {
      const request = parseTrayFileActionRequest(event.payload);
      if (request) handleRef.current(request);
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  const closePreview = useCallback(() => setPreview(null), []);
  const navigatePreview = useCallback(
    (file: FormattedUserFile) =>
      setPreview((current) => (current ? { ...current, file } : current)),
    [],
  );
  const closeDelete = useCallback(() => setFileToDelete(null), []);

  return (
    <>
      {preview && (
        // `FileViewerLayout` reads the file selection context; a scoped
        // provider keeps this viewer's selection apart from the Drive page's.
        <FileSelectionProvider>
          <UnifiedMediaDialog
            file={preview.file}
            allFiles={preview.list}
            onCloseClicked={closePreview}
            onNavigate={navigatePreview}
            handleFileDownload={(file, address) =>
              void downloadFile(file, address)
            }
            onDelete={(file) => {
              setPreview(null);
              setFileToDelete(file);
            }}
          />
        </FileSelectionProvider>
      )}
      <DeleteFileConfirmDialog file={fileToDelete} onClose={closeDelete} />
    </>
  );
}
