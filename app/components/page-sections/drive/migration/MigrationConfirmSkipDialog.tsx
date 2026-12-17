"use client";

import React, { useState } from "react";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui";

export interface MigrationConfirmSkipDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  fileCount: number;
}

const MigrationConfirmSkipDialog: React.FC<MigrationConfirmSkipDialogProps> = ({
  open,
  onClose,
  onConfirm,
  fileCount,
}) => {
  const [confirmText, setConfirmText] = useState("");
  const isConfirmValid = confirmText.toUpperCase() === "DELETE";

  const handleConfirm = () => {
    if (isConfirmValid) {
      onConfirm();
      setConfirmText("");
    }
  };

  const handleClose = () => {
    setConfirmText("");
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Start without your files?"
      layer="gate"
      description={`Your ${fileCount.toLocaleString()} older ${fileCount === 1 ? "file" : "files"} will not be moved to Hippius Drive, and you can't change this later. They stay on the older storage, so to have them here you would upload them again yourself.`}
      footer={
        <>
          <Button variant="secondary" size="xs" onClick={handleClose}>
            Cancel
          </Button>
          <Button variant="destructiveSolid" size="xs" onClick={handleConfirm} disabled={!isConfirmValid}>
            Start without them
          </Button>
        </>
      }
    >
      <Input
        fieldSize="compact"
        label="Type DELETE to confirm"
        value={confirmText}
        onChange={(e) => setConfirmText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") handleConfirm();
        }}
        placeholder="DELETE"
        autoComplete="off"
        spellCheck={false}
      />
    </Dialog>
  );
};

export default MigrationConfirmSkipDialog;
