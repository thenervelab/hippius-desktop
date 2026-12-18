"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useState,
} from "react";
import { useAtomValue } from "jotai";

import { requestUploadPicker } from "@/app/lib/drive/uploadDialogRequest";
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";

import UploadFileDialog, { type NestedUploadTarget } from "./UploadFileDialog";

// An empty folder's "Upload a File" asks for the dialog with this.
const HIPPIUS_OPEN_MODAL_EVENT = "hippius:open-modal";

interface UploadFileHostProps {
  /**
   * The polled eligibility check already says uploads will be refused.
   * Nothing opens except for a drop, which explains itself in the dialog.
   */
  storageBlocked?: boolean;
  defaultFolderLabel?: string | null;
  /**
   * The drive an upload from here lands in, when a drive is open. A drive
   * shared with this account is paid for by its owner, so the upload gate
   * asks about that drive, not this account's plan.
   */
  driveLabel?: string | null;
  /**
   * When set, files go into this folder of the open drive
   * (`UploadFilesFlow`'s folder mode) instead of a drive's root.
   */
  nestedUpload?: NestedUploadTarget;
}

// The open functions are async because they perform a live credit-eligibility
// check via Rust before opening the dialog. Callers that don't care about the
// result can fire-and-forget; the hook handles surfacing the
// insufficient-credits dialog itself.
export interface UploadFileHostRef {
  /** Open the picker with nothing preselected. */
  open: () => Promise<void>;
  openWithPaths: (paths: string[]) => Promise<void>;
  isDialogOpen: () => boolean;
}

/**
 * The "Upload File" dialog of the view on screen, and the gates in front of
 * it. It draws no button of its own: the New menus and the right-click menu
 * open it through the ref, and an empty folder's "Upload a File" through a
 * window event.
 */
const UploadFileHost = forwardRef<UploadFileHostRef, UploadFileHostProps>(
  (
    { storageBlocked = false, defaultFolderLabel, driveLabel = null, nestedUpload },
    ref,
  ) => {
    const [isOpen, setIsOpen] = useState(false);

    const [droppedPaths, setDroppedPaths] = useState<string[] | null>(null);

    const hasConfiguredDrives = useAtomValue(hasConfiguredDrivesAtom);
    const { requireUploadRoom } = useCreditCheck();

    // Expose methods to parent components
    useImperativeHandle(
      ref,
      () => ({
        // Eligibility first. When blocked the menus say why themselves, so
        // this must not open the subscribe dialog. With no drive synced here
        // there is no drive folder to upload into, so the upload picker asks
        // where (any drive, online or here): never a "sync a folder first".
        open: async () => {
          if (storageBlocked) return;
          if (!(await requireUploadRoom("file-upload", false, driveLabel))) return;
          if (!hasConfiguredDrives && !nestedUpload) {
            requestUploadPicker("files");
            return;
          }
          setDroppedPaths(null);
          setIsOpen(true);
        },
        // Drag-and-drop: still explain via the dialog when blocked. The
        // dialog's drive list has the drives online too.
        openWithPaths: async (paths: string[]) => {
          if (!(await requireUploadRoom("file-upload", storageBlocked, driveLabel))) return;
          setDroppedPaths(paths);
          setIsOpen(true);
        },
        isDialogOpen: () => isOpen,
      }),
      [isOpen, hasConfiguredDrives, requireUploadRoom, storageBlocked, driveLabel, nestedUpload],
    );

    // Close and reset everything - use useCallback to prevent re-renders
    const closeDialog = useCallback(() => {
      setIsOpen(false);
      setDroppedPaths(null);
    }, []);

    // Behind the same gate, so the empty-state "Upload a File" cannot open the
    // picker on a no-plan or full account.
    useEffect(() => {
      // Empty-state "Upload a File" click. When blocked that empty state
      // already swaps to Subscribe/Upgrade; do not open the dialog here.
      const handleOpenModal = () => {
        if (isOpen || storageBlocked) return;
        void (async () => {
          if (!(await requireUploadRoom("file-upload", false, driveLabel))) {
            return;
          }
          setIsOpen(true);
        })();
      };

      window.addEventListener(HIPPIUS_OPEN_MODAL_EVENT, handleOpenModal);

      return () => {
        window.removeEventListener(HIPPIUS_OPEN_MODAL_EVENT, handleOpenModal);
      };
    }, [isOpen, requireUploadRoom, storageBlocked, driveLabel]);

    return (
      <UploadFileDialog
        open={isOpen}
        onClose={closeDialog}
        initialPaths={droppedPaths}
        defaultFolderLabel={defaultFolderLabel}
        nestedUpload={nestedUpload}
      />
    );
  },
);

UploadFileHost.displayName = "UploadFileHost";

export default UploadFileHost;
