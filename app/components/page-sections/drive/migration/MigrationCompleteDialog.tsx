"use client";

import React from "react";
import { useRouter } from "next/navigation";
import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import Banner from "@/components/ui/Banner";

export interface MigrationCompleteDialogProps {
  open: boolean;
  onClose: () => void;
  successCount: number;
  totalCount: number;
  migrationSucceeded: boolean;
  transitionError?: string | null;
  onDismiss?: () => void;
  /** When true, the transition is in progress — disables the action button to prevent double-invocation. */
  isTransitioning?: boolean;
}

const MigrationCompleteDialog: React.FC<MigrationCompleteDialogProps> = ({
  open,
  onClose,
  successCount,
  totalCount,
  migrationSucceeded,
  transitionError,
  onDismiss,
  isTransitioning,
}) => {
  const router = useRouter();

  // A pending transition error means "migrated, but sync setup failed" — the
  // dismiss path clears that state instead of the normal close/navigate flow.
  const handleClose = () => {
    if (transitionError) {
      onDismiss?.();
      return;
    }
    onClose();
  };

  const handleAction = () => {
    if (transitionError) {
      onDismiss?.();
      return;
    }
    onClose();
    if (migrationSucceeded) {
      router.push("/files");
    }
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={migrationSucceeded ? "Your files are here" : "Your files couldn't be moved"}
      layer="gate"
      description={
        migrationSucceeded
          ? `${successCount.toLocaleString()} of ${totalCount.toLocaleString()} ${totalCount === 1 ? "file" : "files"} moved to Hippius Drive.`
          : "The move stopped before it finished. Try again later."
      }
      footer={
        <Button variant="primary" size="xs" disabled={isTransitioning} onClick={handleAction}>
          {migrationSucceeded ? "Open My Drive" : "Close"}
        </Button>
      }
    >
      {transitionError ? (
        <Banner tone="warning" title="Syncing is not set up yet">
          Set it up from Settings, Synced folders.
        </Banner>
      ) : null}
    </Dialog>
  );
};

export default MigrationCompleteDialog;
