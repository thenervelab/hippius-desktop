"use client";

import React from "react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";

/**
 * `remove` is the plain own-drive flow. `leave` is the member-drive flow
 * (shared drives): same dialog shell, but the copy must say what actually
 * happens — the account's membership ends server-side, not just this
 * device's sync. The caller routes the confirm to `leave_shared_drive`
 * when it opened the dialog in `leave` mode.
 */
export type RemoveFolderMode = "remove" | "leave";

interface RemoveFolderDialogProps {
  open: boolean;
  folderName: string | null;
  isRemoving: boolean;
  mode?: RemoveFolderMode;
  onClose: () => void;
  onConfirm: () => void;
}

export function RemoveFolderDialog({
  open,
  folderName,
  isRemoving,
  mode = "remove",
  onClose,
  onConfirm,
}: RemoveFolderDialogProps) {
  const handleClose = () => {
    if (isRemoving) return;
    onClose();
  };

  const leave = mode === "leave";
  const name = `\u201c${folderName ?? ""}\u201d`;

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={leave ? `Leave ${name}?` : `Stop syncing ${name}?`}
      description={
        leave
          ? "You lose access to this shared drive and it stops syncing. Files already on this computer stay."
          : "It stays in My Drive and on this computer. Changes are no longer copied between them."
      }
      footer={
        <>
          <Button variant="secondary" size="xs" onClick={handleClose} disabled={isRemoving}>
            Cancel
          </Button>
          {/* Red only for leaving a shared drive, which ends access. Stopping
              sync deletes nothing on either side (`remove_drive` drops this
              computer's sync of the drive; the drive stays on the server), so
              it takes the plain primary button, as only Delete forever is red. */}
          <Button
            variant={leave ? "destructiveSolid" : "primary"}
            size="xs"
            onClick={onConfirm}
            loading={isRemoving}
            disabled={isRemoving}
          >
            {leave ? "Leave drive" : "Stop syncing"}
          </Button>
        </>
      }
    />
  );
}
