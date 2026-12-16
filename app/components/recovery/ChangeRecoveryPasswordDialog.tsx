"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { openUrl } from "@tauri-apps/plugin-opener";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui/button";
import { focusFirstControl } from "@/app/lib/utils/focus-first-control";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import {
  changeRecoveryPassword,
  resetUnlockPassword,
  restoreWithMnemonic,
} from "@/app/lib/utils/recovery";
import {
  PasswordField,
  MnemonicField,
  RECOVERY_LINK_CLASS,
  RecoveryNote,
  NewPasswordFields,
  seedWordsFor,
  type SeedWords,
  useNewPassword,
  UNLOCK_PASSWORD_DOCS_URL,
} from "./_shared";
import {
  canSubmitPasswordChange,
  isSameAsCurrent,
  type ChangeMode,
  classifyRotationError,
} from "./recoveryRotationLogic";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** What this account calls its 12 words; recovery seed unless given. */
  seedWords?: SeedWords;
}

/**
 * Rotate the recovery password protecting the sealed mnemonic blob on
 * hcfs-server. The mnemonic itself is unchanged, so no sync re-init or
 * session invalidation happens.
 *
 * All domain rules (decryption, strength, derivation guard) live in Rust.
 * This component just renders inputs and surfaces errors.
 */
const ChangeRecoveryPasswordDialog: React.FC<Props> = ({
  open,
  onOpenChange,
  seedWords = seedWordsFor("oauth"),
}) => {
  const [mode, setMode] = useState<ChangeMode>("rotate");
  const [current, setCurrent] = useState("");
  const newPassword = useNewPassword();
  const { password: next, reset: resetNewPassword } = newPassword;
  const [mnemonic, setMnemonic] = useState("");
  const [currentError, setCurrentError] = useState<string | null>(null);
  const [phraseError, setPhraseError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const currentRef = useRef<HTMLInputElement>(null);

  // A wrong current password keeps what was typed, selected, so it can be
  // typed straight over.
  useEffect(() => {
    if (!currentError || submitting) return;
    currentRef.current?.focus();
    currentRef.current?.select();
  }, [currentError, submitting]);

  const reset = () => {
    setMode("rotate");
    setCurrent("");
    resetNewPassword();
    setMnemonic("");
    setCurrentError(null);
    setPhraseError(null);
  };

  const handleClose = () => {
    reset();
    onOpenChange(false);
  };

  const reportAlign = (alignPending: boolean) => {
    if (alignPending) {
      toast.warning(
        "Password updated. It finishes applying to your synced folders the next time you open the app.",
      );
    } else {
      toast.success("Password updated.");
    }
    reset();
    onOpenChange(false);
  };

  const sameAsCurrent = isSameAsCurrent(current, next);
  const canSubmit = canSubmitPasswordChange({
    submitting,
    mode,
    current,
    next,
    mnemonic,
    newPasswordReady: newPassword.ready,
  });

  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setCurrentError(null);
    setPhraseError(null);
    try {
      if (mode === "rotate") {
        const { alignPending } = await changeRecoveryPassword(current, next);
        reportAlign(alignPending);
        return;
      }
      if (mode === "reset") {
        try {
          const { alignPending } = await resetUnlockPassword(next);
          reportAlign(alignPending);
        } catch (err) {
          if (classifyRotationError(err) === "mnemonic_missing") {
            setMode("phrase");
            return;
          }
          throw err;
        }
        return;
      }
      const { alignPending } = await restoreWithMnemonic(mnemonic.trim(), next);
      reportAlign(alignPending);
    } catch (err) {
      const msg = errorMessage(err);
      if (mode === "rotate" && classifyRotationError(err) === "wrong_password") {
        setCurrentError(msg);
      } else if (mode === "phrase") {
        setPhraseError(msg);
      } else {
        toast.error(`Could not change password: ${msg}`);
      }
    } finally {
      setSubmitting(false);
    }
  }, [mode, canSubmit, current, next, mnemonic, onOpenChange]);

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      layer="gate"
      title="Change unlock password"
      subtitle={
        mode === "rotate"
          ? "Enter your current unlock password, then choose a new one."
          : mode === "reset"
            ? "Choose a new unlock password. You don't need the current one on this computer."
            : `Enter your ${seedWords.name} and choose a new unlock password.`
      }
      onOpenAutoFocus={focusFirstControl}
      footer={
        <>
          <Button
            type="button"
            variant="plain"
            size="compact"
            onClick={handleClose}
            disabled={submitting}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="compact"
            onClick={handleSubmit}
            disabled={!canSubmit}
            loading={submitting}
          >
            {submitting ? "Changing..." : "Change password"}
          </Button>
        </>
      }
    >
      {mode === "rotate" && (
        <PasswordField
          label="Current password"
          value={current}
          onChange={(v) => {
            setCurrent(v);
            setCurrentError(null);
          }}
          errorMessage={currentError ?? undefined}
          placeholder="Enter your current password"
          autoComplete="current-password"
          inputRef={currentRef}
        />
      )}

      {mode === "phrase" && (
        <MnemonicField
          label={seedWords.title}
          value={mnemonic}
          onChange={(v) => {
            setMnemonic(v);
            setPhraseError(null);
          }}
          errorMessage={phraseError ?? undefined}
          placeholder={seedWords.placeholder}
          disabled={submitting}
        />
      )}

      <NewPasswordFields
        value={newPassword}
        label="New password"
        confirmLabel="Confirm new password"
        errorMessage={
          mode === "rotate" && sameAsCurrent
            ? "New password must differ from current."
            : undefined
        }
        placeholder="Enter a strong password"
        onSubmit={handleSubmit}
      />

      {mode === "rotate" && (
        <button
          type="button"
          className={RECOVERY_LINK_CLASS}
          onClick={() => setMode("reset")}
        >
          Forgot current password?
        </button>
      )}

      <RecoveryNote
        action={
          <button
            type="button"
            onClick={() => openUrl(UNLOCK_PASSWORD_DOCS_URL)}
            className={RECOVERY_LINK_CLASS}
          >
            Learn how this works
          </button>
        }
      >
        Your files stay as they are. Use the new password the next time you
        unlock on another computer or in Hippius Console.
      </RecoveryNote>
    </Dialog>
  );
};

export default ChangeRecoveryPasswordDialog;
