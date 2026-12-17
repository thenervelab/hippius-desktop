"use client";

import React, { useCallback, useState } from "react";
import { toast } from "sonner";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { resumeRecoveryPasswordRotation } from "@/app/lib/utils/recovery";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { PasswordField } from "./_shared";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Finish a recovery password rotation whose local-rewrite step failed
 * on the previous launch. Verifies the entered password matches the
 * server blob, then rewrites the local file and clears the sidecar.
 *
 * The user has ALREADY successfully rotated the server blob, so this
 * is strictly a "re-enter the new password you just set" prompt, not
 * a fresh-password wizard.
 */
const FinishRotationDialog: React.FC<Props> = ({ open, onOpenChange }) => {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const reset = () => {
    setPassword("");
    setError(null);
  };

  // Closing drops what was typed and any refusal, so opening it again starts
  // empty. It stays up while the answer is out: closing then would hide it.
  const handleClose = () => {
    if (submitting) return;
    reset();
    onOpenChange(false);
  };

  const handleSubmit = useCallback(async () => {
    if (!password || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      await resumeRecoveryPasswordRotation(password);
      toast.success("Password update finished.");
      reset();
      onOpenChange(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }, [password, submitting, onOpenChange]);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title="Finish password change"
      subtitle="Your new password was saved, but this computer didn't finish updating. Enter it again to finish."
      footer={
        <Button
          type="button"
          variant="primary"
          size="compact"
          onClick={handleSubmit}
          disabled={!password || submitting}
          loading={submitting}
        >
          Finish
        </Button>
      }
    >
      <PasswordField
        label="New password"
        value={password}
        onChange={setPassword}
        errorMessage={error ?? undefined}
        onSubmit={handleSubmit}
      />
    </Dialog>
  );
};

export default FinishRotationDialog;
