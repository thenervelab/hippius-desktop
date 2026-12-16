"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useState,
} from "react";
import { useAtomValue } from "jotai";
import { toast } from "sonner";

import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";

import UploadFileDialog, { type NestedUploadTarget } from "./UploadFileDialog";

// Custom event names for file drop communication
const HIPPIUS_DROP_EVENT = "hippius:file-drop";
const HIPPIUS_OPEN_MODAL_EVENT = "hippius:open-modal";

export const NO_DRIVE_TO_UPLOAD_TO =
  "Set up a sync folder in Settings \u2192 Sync & Storage before uploading.";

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
  openWithFiles: (files: FileList) => Promise<void>;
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

    const [droppedFiles, setDroppedFiles] = useState<FileList | null>(null);
    const [droppedPaths, setDroppedPaths] = useState<string[] | null>(null);

    const hasConfiguredDrives = useAtomValue(hasConfiguredDrivesAtom);
    const { requireUploadRoom } = useCreditCheck();

    // Expose methods to parent components
    useImperativeHandle(
      ref,
      () => ({
        // Eligibility first, then a configured drive. When blocked the menus
        // say why themselves, so this must not open the subscribe dialog.
        // Drop paths use openWith*.
        open: async () => {
          if (storageBlocked) return;
          if (!(await requireUploadRoom("file-upload", false, driveLabel))) return;
          if (!hasConfiguredDrives) {
            toast.warning(NO_DRIVE_TO_UPLOAD_TO);
            return;
          }
          setDroppedFiles(null);
          setDroppedPaths(null);
          setIsOpen(true);
        },
        // Drag-and-drop: still explain via the dialog when blocked.
        openWithFiles: async (files: FileList) => {
          if (!(await requireUploadRoom("file-upload", storageBlocked, driveLabel))) return;
          if (!hasConfiguredDrives) {
            toast.warning(NO_DRIVE_TO_UPLOAD_TO);
            return;
          }
          setDroppedPaths(null);
          setDroppedFiles(files);
          setIsOpen(true);
        },
        openWithPaths: async (paths: string[]) => {
          if (!(await requireUploadRoom("file-upload", storageBlocked, driveLabel))) return;
          if (!hasConfiguredDrives) {
            toast.warning(NO_DRIVE_TO_UPLOAD_TO);
            return;
          }
          setDroppedFiles(null);
          setDroppedPaths(paths);
          setIsOpen(true);
        },
        isDialogOpen: () => isOpen,
      }),
      [isOpen, hasConfiguredDrives, requireUploadRoom, storageBlocked, driveLabel],
    );

    // Close and reset everything - use useCallback to prevent re-renders
    const closeDialog = useCallback(() => {
      setIsOpen(false);
      setDroppedFiles(null);
      setDroppedPaths(null);
    }, []);

    // Handle external events, behind the same gate, so a drop or the
    // empty-state "Upload a File" cannot open the picker on a no-plan or
    // full account.
    useEffect(() => {
      const handleDroppedFiles = (event: Event) => {
        const customEvent = event as CustomEvent;
        if (customEvent.detail?.files && !isOpen) {
          void (async () => {
            if (!(await requireUploadRoom("file-upload", storageBlocked, driveLabel))) {
              return;
            }
            setDroppedFiles(customEvent.detail.files);
            setIsOpen(true);
          })();
        }
      };

      // Empty-state "Upload a File" click. When blocked that empty state
      // already swaps to Subscribe/Upgrade; do not open the dialog here.
      const handleOpenModal = () => {
        if (isOpen || storageBlocked) return;
        void (async () => {
          if (!(await requireUploadRoom("file-upload", false, driveLabel))) {
            return;
          }
          setDroppedFiles(null);
          setIsOpen(true);
        })();
      };

      window.addEventListener(HIPPIUS_DROP_EVENT, handleDroppedFiles);
      window.addEventListener(HIPPIUS_OPEN_MODAL_EVENT, handleOpenModal);

      return () => {
        window.removeEventListener(HIPPIUS_DROP_EVENT, handleDroppedFiles);
        window.removeEventListener(HIPPIUS_OPEN_MODAL_EVENT, handleOpenModal);
      };
    }, [isOpen, requireUploadRoom, storageBlocked, driveLabel]);

    return (
      <UploadFileDialog
        open={isOpen}
        onClose={closeDialog}
        initialFiles={droppedFiles}
        initialPaths={droppedPaths}
        defaultFolderLabel={defaultFolderLabel}
        nestedUpload={nestedUpload}
      />
    );
  },
);

UploadFileHost.displayName = "UploadFileHost";

export default UploadFileHost;
