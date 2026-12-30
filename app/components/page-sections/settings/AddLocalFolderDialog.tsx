"use client";

import React from "react";
import { Folder, FolderPlus } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import PickArea from "@/components/ui/PickArea";
import { Button } from "@/components/ui/button";
import { SYNC_FOLDER_LABEL } from "@/app/components/page-sections/drive/uploadActions";
import { useClaimOsDrops } from "@/app/lib/drive/useOsDropTarget";

import { HcfsSetupDialog } from "./HcfsSetupDialog";
import HostedRootNote from "./multi-folder-sync/HostedRootNote";
import { useAddLocalFolder } from "./useAddLocalFolder";

interface AddLocalFolderDialogProps {
  open: boolean;
  onClose: () => void;
  // The optional `newLabel` is the unique label that Rust assigned to the
  // newly added folder (returned by `add_local_sync_folder`). Callers like
  // DriveContainer use it to auto-select the new folder in the breadcrumb.
  onSuccess: (newLabel?: string) => void;
  /** A folder already chosen when it opens, such as one dropped on the window. */
  initialPath?: string;
}

/**
 * Sync a folder: choose one on this computer, by clicking or by dropping it
 * here, and add it as a drive. Only a folder can be dropped, and one at a
 * time (`useAddLocalFolder`). Why a folder could not be added is said here,
 * under it, so the person can pick another one without losing the dialog.
 */
export const AddLocalFolderDialog: React.FC<AddLocalFolderDialogProps> = ({
  open,
  onClose,
  onSuccess,
  initialPath,
}) => {
  // While open, a dropped folder is this dialog's, never a page upload.
  useClaimOsDrops(open);
  const {
    selectedPath,
    hostedBy,
    error,
    isAdding,
    isDragging,
    showHcfsSetup,
    handleHcfsSetupCancel,
    handleClearSelection,
    handleSelectFolder,
    handleAddFolder,
    handleHcfsSetupComplete,
    handleClose,
  } = useAddLocalFolder({ open, onClose, onSuccess, initialPath });

  return (
    <>
      <Dialog
        open={open}
        onClose={handleClose}
        title={SYNC_FOLDER_LABEL}
        description="Its files are encrypted on this computer, then kept in sync with your other devices."
        footer={
          <>
            <Button variant="secondary" size="xs" onClick={handleClose} disabled={isAdding}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="xs"
              onClick={handleAddFolder}
              disabled={!selectedPath || isAdding}
              loading={isAdding}
            >
              {SYNC_FOLDER_LABEL}
            </Button>
          </>
        }
      >
        <PickArea
          icon={selectedPath ? Folder : FolderPlus}
          label="Choose a folder, or drop one here"
          path={selectedPath}
          onPick={handleSelectFolder}
          onClear={handleClearSelection}
          dragging={isDragging}
          disabled={isAdding}
        />
        {error && (
          <p role="alert" className="-mt-2 break-words text-body-04 text-drive-danger">
            {error}
          </p>
        )}
        {hostedBy && <HostedRootNote host={hostedBy} />}
      </Dialog>

      <HcfsSetupDialog
        open={showHcfsSetup}
        onClose={handleHcfsSetupCancel}
        onComplete={handleHcfsSetupComplete}
        loading={isAdding}
      />
    </>
  );
};
