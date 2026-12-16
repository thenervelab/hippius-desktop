"use client";

import React, { useCallback, useState } from "react";
import { toast } from "sonner";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { focusFirstControl } from "@/app/lib/utils/focus-first-control";
import {
  PassphraseStrength,
  sealAndUploadMnemonic,
} from "@/app/lib/utils/recovery";
import {
  PasswordField,
  RecoveryNote,
  StrengthMeter,
  errMessage,
  useLiveStrength,
} from "./_shared";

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
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [strength, setStrength] = useState<PassphraseStrength | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useLiveStrength(password, setStrength);

  const reset = () => {
    setPassword("");
    setConfirm("");
    setStrength(null);
  };

  const handleClose = () => {
    reset();
    onOpenChange(false);
  };

  const mismatch = confirm.length > 0 && confirm !== password;
  const canSubmit =
    !submitting &&
    strength?.acceptableForSubmit === true &&
    !mismatch &&
    password === confirm;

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
      toast.error(`Could not save unlock password: ${errMessage(err)}`);
      onError?.();
    } finally {
      setSubmitting(false);
    }
  }, [canSubmit, password, onOpenChange, onSuccess, onError]);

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
      <PasswordField
        label="Create unlock password"
        value={password}
        onChange={setPassword}
        placeholder="Create a strong password"
      />
      <StrengthMeter strength={strength} />
      <PasswordField
        label="Confirm password"
        placeholder="Confirm your password"
        value={confirm}
        onChange={setConfirm}
        errorMessage={mismatch ? "Passwords do not match." : undefined}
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
