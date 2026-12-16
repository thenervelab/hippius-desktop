"use client";

import React from "react";
import { Link2 } from "lucide-react";
import { useRouter } from "next/navigation";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAtomValue } from "jotai";
import { driveTrashEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { DELETE_DRIVE_LINKS_ACTION, DELETE_DRIVE_LINKS_NOTE, deleteDriveCopy } from "./deleteDriveCopy";

interface DeleteServerDialogProps {
  open: boolean;
  folderName: string;
  confirmInput: string;
  isDeletingServer: boolean;
  onConfirmInputChange: (value: string) => void;
  onClose: () => void;
  onConfirm: () => void;
}

export function DeleteServerDialog({
  open,
  folderName,
  confirmInput,
  isDeletingServer,
  onConfirmInputChange,
  onClose,
  onConfirm,
}: DeleteServerDialogProps) {
  const handleClose = () => {
    if (isDeletingServer) return;
    onClose();
  };

  const mismatch = confirmInput.length > 0 && confirmInput !== folderName;
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  const copy = deleteDriveCopy(trashEnabled);
  const router = useRouter();
  const openSharedLinks = () => {
    if (isDeletingServer) return;
    onClose();
    router.push("/shares");
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={copy.title}
      description={
        <>
          {copy.lead}
          <span className="text-drive-text">&quot;{folderName}&quot;</span>
          {copy.tail}
        </>
      }
      footer={
        <>
          <Button variant="secondary" size="xs" onClick={handleClose} disabled={isDeletingServer}>
            Cancel
          </Button>
          <Button
            variant="destructiveSolid"
            size="xs"
            onClick={onConfirm}
            disabled={confirmInput !== folderName || isDeletingServer}
            loading={isDeletingServer}
          >
            {isDeletingServer ? "Deleting..." : copy.button}
          </Button>
        </>
      }
    >
      {/* The share links point in its own quiet card, so it reads apart from
          what the delete does instead of trailing it as a loose paragraph. */}
      <div
        className="flex items-start gap-2 rounded-lg border border-drive-border bg-drive-surface px-3 py-2.5 text-body-03 text-drive-text-muted"
        data-testid="delete-drive-links-note"
      >
        <Link2 className="mt-0.5 size-4 shrink-0" aria-hidden />
        <p className="min-w-0">
          {DELETE_DRIVE_LINKS_NOTE}{" "}
          <button
            type="button"
            onClick={openSharedLinks}
            disabled={isDeletingServer}
            className="whitespace-nowrap text-drive-accent-link hover:underline focus-visible:underline focus-visible:outline-none disabled:opacity-50"
          >
            {DELETE_DRIVE_LINKS_ACTION}
          </button>
        </p>
      </div>

      <Input
        id="delete-confirm"
        fieldSize="compact"
        label="Type the folder name to confirm:"
        placeholder={folderName}
        value={confirmInput}
        onChange={(e) => onConfirmInputChange(e.target.value)}
        disabled={isDeletingServer}
        autoComplete="off"
        spellCheck={false}
        error={mismatch ? `That is not "${folderName}". Type it exactly.` : undefined}
      />
    </Dialog>
  );
}
