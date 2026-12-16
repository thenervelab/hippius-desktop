"use client";

import React from "react";
import { Folder, FolderPlus, X } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import IconButton from "@/components/ui/IconButton";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
}

/**
 * Sync a folder: choose one on this computer, by clicking or by dropping it
 * here, and add it as a drive. Only a folder can be dropped, and one at a
 * time (`useAddLocalFolder`).
 */
export const AddLocalFolderDialog: React.FC<AddLocalFolderDialogProps> = ({
  open,
  onClose,
  onSuccess,
}) => {
  // While open, a dropped folder is this dialog's, never a page upload.
  useClaimOsDrops(open);
  const {
    selectedPath,
    hostedBy,
    isAdding,
    isDragging,
    showHcfsSetup,
    setShowHcfsSetup,
    handleClearSelection,
    handleSelectFolder,
    handleAddFolder,
    handleHcfsSetupComplete,
    handleClose,
  } = useAddLocalFolder({ open, onClose, onSuccess });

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
        <div
          className={cn(
            "rounded-lg border border-dashed transition-colors",
            isDragging
              ? "border-drive-accent bg-drive-accent/5"
              : "border-drive-border-strong bg-drive-surface",
            isAdding && "opacity-60",
          )}
        >
          {selectedPath ? (
            <div className="flex min-h-[52px] items-center gap-1 py-2 pl-3 pr-2">
              <button
                type="button"
                onClick={handleSelectFolder}
                disabled={isAdding}
                title="Choose another folder"
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed"
              >
                <Folder aria-hidden className="size-[18px] shrink-0 text-drive-accent-link" strokeWidth={1.75} />
                <span className="min-w-0 break-all text-body-03 text-drive-text">{selectedPath}</span>
              </button>
              <IconButton
                label="Clear selected folder"
                size="xs"
                onClick={handleClearSelection}
                disabled={isAdding}
              >
                <X />
              </IconButton>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleSelectFolder}
              disabled={isAdding}
              className="flex w-full flex-col items-center gap-2 rounded-lg px-4 py-8 text-center transition-colors hover:bg-drive-row-unread focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed"
            >
              <FolderPlus aria-hidden className="size-6 text-drive-accent-link" strokeWidth={1.5} />
              <span className="text-body-03 text-drive-text">Choose a folder, or drop one here</span>
            </button>
          )}
        </div>
        {hostedBy && <HostedRootNote host={hostedBy} />}
      </Dialog>

      <HcfsSetupDialog
        open={showHcfsSetup}
        onClose={() => setShowHcfsSetup(false)}
        onComplete={handleHcfsSetupComplete}
        loading={isAdding}
      />
    </>
  );
};
