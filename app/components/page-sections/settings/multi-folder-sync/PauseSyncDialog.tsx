"use client";

import React from "react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";

interface PauseSyncDialogProps {
  open: boolean;
  folderName: string | undefined;
  isPausing: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function PauseSyncDialog({
  open,
  folderName,
  isPausing,
  onClose,
  onConfirm,
}: PauseSyncDialogProps) {
  const handleClose = () => {
    if (isPausing) return;
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={`Pause syncing \u201c${folderName ?? ""}\u201d?`}
      description="Nothing is uploaded or downloaded until you resume."
      footer={
        <>
          <Button variant="secondary" size="xs" onClick={handleClose} disabled={isPausing}>
            Cancel
          </Button>
          <Button variant="primary" size="xs" onClick={onConfirm} loading={isPausing} disabled={isPausing}>
            Pause syncing
          </Button>
        </>
      }
    />
  );
}
