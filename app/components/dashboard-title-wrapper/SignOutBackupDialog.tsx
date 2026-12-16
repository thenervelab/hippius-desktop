"use client";

import React, { useCallback, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { AlertTriangle } from "lucide-react";

import FramedDialog from "@/components/ui/FramedDialog";
import { Button } from "@/components/ui/button";
import { MnemonicBackupDialog } from "@/components/page-sections/settings/MnemonicBackupDialog";
import { signOutCheck, type SignOutCheck } from "@/app/lib/utils/recovery";

export const BACKUP_BUTTON = "Back up recovery phrase";
export const LOG_OUT_ANYWAY_BUTTON = "Log out anyway";
export const PHRASE_UNAVAILABLE =
  "Your recovery phrase can't be shown right now. You can still log out.";

interface SignOutBackupDialogProps {
  check: SignOutCheck | null;
  onBackUp: () => void;
  onLogOutAnyway: () => void;
  onDismiss: () => void;
  busy?: boolean;
}

/**
 * The warning Rust asks for before a sign-out that could lock the account
 * out (`sign_out_check`). Title and body are Rust's. Never blocks: "Log out
 * anyway" signs out, closing the dialog keeps the session.
 */
export function SignOutBackupDialog({
  check,
  onBackUp,
  onLogOutAnyway,
  onDismiss,
  busy = false,
}: SignOutBackupDialogProps) {
  const open = Boolean(check?.backupRecommended);
  return (
    <FramedDialog
      open={open}
      onClose={onDismiss}
      title={check?.title ?? ""}
      icon={<AlertTriangle className="size-5 text-white" />}
      iconBgClassName="bg-warning-50"
      borderClassName="bg-warning-50"
      maxWidth="max-w-[560px]"
      cardClassName="bg-white dark:bg-[#161616]"
    >
      <div className="mb-6 text-center text-sm font-medium leading-relaxed text-grey-50 dark:text-grey-dark-700">
        {check?.message}
      </div>
      <div className="flex gap-3">
        <Button
          variant="defaultStable"
          className="h-[52px] flex-1 border border-[#e3e3e3] !bg-transparent text-grey-10 hover:!bg-grey-90 dark:border-[#494949] dark:!bg-transparent dark:text-white dark:hover:!bg-[#2c2c2c]"
          onClick={onLogOutAnyway}
          disabled={busy}
        >
          {LOG_OUT_ANYWAY_BUTTON}
        </Button>
        <Button
          variant="primary"
          className="h-[52px] flex-1"
          onClick={onBackUp}
          loading={busy}
          disabled={busy}
        >
          {BACKUP_BUTTON}
        </Button>
      </div>
    </FramedDialog>
  );
}

/**
 * Sign-out that first asks Rust whether to warn. When Rust says so, the
 * warning offers a phrase backup (the existing backup dialog) or signing out
 * anyway; a finished backup goes on to sign out, since that is what the user
 * asked for. If the check itself cannot run, sign-out goes ahead: it is never
 * blocked.
 */
export function useGuardedSignOut(
  accountId: string | null | undefined,
  logout: () => Promise<void> | void,
) {
  const [check, setCheck] = useState<SignOutCheck | null>(null);
  const [phrase, setPhrase] = useState<string | null>(null);
  const [loadingPhrase, setLoadingPhrase] = useState(false);

  const requestSignOut = useCallback(async () => {
    if (accountId) {
      try {
        const answer = await signOutCheck(accountId);
        if (answer.backupRecommended) {
          setCheck(answer);
          return;
        }
      } catch (err) {
        console.warn("[SignOut] check failed; signing out", err);
      }
    }
    await logout();
  }, [accountId, logout]);

  const backUp = useCallback(async () => {
    if (!accountId) return;
    setLoadingPhrase(true);
    try {
      const value = await invoke<string>("get_drive_mnemonic", { accountId });
      setCheck(null);
      setPhrase(value);
    } catch {
      toast.error(PHRASE_UNAVAILABLE);
    } finally {
      setLoadingPhrase(false);
    }
  }, [accountId]);

  const logOutAnyway = useCallback(async () => {
    setCheck(null);
    await logout();
  }, [logout]);

  const backupDone = useCallback(async () => {
    setPhrase(null);
    await logout();
  }, [logout]);

  const dialogs = (
    <>
      <SignOutBackupDialog
        check={check}
        onBackUp={() => void backUp()}
        onLogOutAnyway={() => void logOutAnyway()}
        onDismiss={() => setCheck(null)}
        busy={loadingPhrase}
      />
      {phrase && (
        <MnemonicBackupDialog
          open
          mnemonic={phrase}
          onConfirm={() => void backupDone()}
          onClose={() => setPhrase(null)}
        />
      )}
    </>
  );

  return { requestSignOut, dialogs };
}
