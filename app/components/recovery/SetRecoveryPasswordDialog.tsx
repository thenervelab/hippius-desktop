"use client";

import React, { useCallback, useState } from "react";
import { toast } from "sonner";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { focusFirstControl } from "@/app/lib/utils/focus-first-control";
import { sealAndUploadMnemonic } from "@/app/lib/utils/recovery";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { NewPasswordFields, RecoveryNote, useNewPassword } from "./_shared";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful save so the parent can refresh state. */
  onSuccess?: () => void;
  /**
   * Called after a failed save. Rust refuses to seal when an unlock
   * password already exists for the account (set on Hippius Console or
   * another device), so the parent re-probes and flips its row to
   * "Change Unlock Password" instead of offering "Set" again.
   */
  onError?: () => void;
}

/**
 * Dialog to set a recovery password for the first time from Settings.
 * Used when the user has not yet configured a recovery password
 * (no server blob exists).
 */
const SetRecoveryPasswordDialog: React.FC<Props> = ({
  open,
  onOpenChange,
  onSuccess,
  onError,
}) => {
  const newPassword = useNewPassword();
  const { password, reset } = newPassword;
  const [submitting, setSubmitting] = useState(false);

  const handleClose = () => {
    reset();
    onOpenChange(false);
  };

  const canSubmit = !submitting && newPassword.ready;

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await sealAndUploadMnemonic(password);
      toast.success(
        "Unlock password set. You can now access your files on other devices and Console."
      );
      reset();
      onOpenChange(false);
      onSuccess?.();
    } catch (err) {
      toast.error(`Could not save unlock password: ${errorMessage(err)}`);
      onError?.();
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, password, reset, onOpenChange, onSuccess, onError]);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      layer="gate"
      title="Protect your account"
      subtitle="Set an unlock password to open your files on other computers and in Hippius Console."
      onOpenAutoFocus={focusFirstControl}
      footer={
        <Button
          type="button"
          variant="primary"
          size="compact"
          onClick={handleSubmit}
          disabled={!canSubmit}
          loading={submitting}
        >
          {submitting ? "Creating..." : "Create password"}
        </Button>
      }
    >
      <NewPasswordFields
        value={newPassword}
        label="Create unlock password"
        placeholder="Create a strong password"
        onSubmit={handleSubmit}
      />

      <RecoveryNote>
        This password doesn&apos;t encrypt your files, so changing it later
        never touches them.
      </RecoveryNote>
    </Dialog>
  );
};

export default SetRecoveryPasswordDialog;
