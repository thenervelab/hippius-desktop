"use client";

import React from "react";

import { Button } from "@/components/ui/button";
import Dialog from "@/components/ui/Dialog";

export interface ArchiveAllConfirmationProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  loading?: boolean;
}

/* "Delete all notifications" confirmation on the shared Dialog. It stays open
 * with "Deleting…" until the caller closes it, so it is not a ConfirmDialog,
 * which closes itself as soon as the answer returns. */
const ArchiveAllConfirmationDialog: React.FC<ArchiveAllConfirmationProps> = ({
  open,
  onClose,
  onConfirm,
  loading = false,
}) => {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Delete all notifications?"
      description="This will permanently remove all notifications from your history. This action cannot be undone."
      footer={
        <>
          <Button
            type="button"
            variant="plain"
            size="compact"
            onClick={onClose}
            disabled={loading}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructiveSolid"
            size="compact"
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? "Deleting…" : "Delete All"}
          </Button>
        </>
      }
    />
  );
};

export default ArchiveAllConfirmationDialog;
