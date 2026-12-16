"use client";

import React, { useState } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";

import { FramedDialog } from "@/components/ui/FramedDialog";
import { Button } from "@/components/ui";
import { cn } from "@/lib/utils";
import { errorMessage } from "@/lib/utils/errorUtils";
import { removeAccountShareKeysAndSignOut } from "@/lib/tauri/accountShareKeys";

interface RemoveShareKeysDialogProps {
  open: boolean;
  accountId: string | null;
  onClose: () => void;
  /** Rust has signed out (keys removed or not): clear the webview's session. */
  onSignedOut: () => void;
}

/**
 * Confirms "Log out and remove share keys". Signing out alone keeps every
 * account's share keys here (locked until it signs back in); this is the one
 * place they are removed, and only this account's. The copy says exactly
 * what goes: nothing about drives or files, which this never touches.
 */
export function RemoveShareKeysDialog({
  open,
  accountId,
  onClose,
  onSignedOut,
}: RemoveShareKeysDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleClose = () => {
    if (busy) return;
    setError(null);
    onClose();
  };

  const handleConfirm = async () => {
    if (!accountId) return;
    setBusy(true);
    setError(null);
    let keysRemoved: boolean;
    let olderKeysMayRemain: boolean;
    try {
      ({ keysRemoved, olderKeysMayRemain } = await removeAccountShareKeysAndSignOut(accountId));
    } catch (e) {
      // Rust signed out first and deletes only after: a rejection with
      // nothing signed out keeps the session and every key. Its message is
      // Rust's own sentence.
      setBusy(false);
      setError(errorMessage(e) || "Couldn't log out. Nothing was removed.");
      return;
    }
    setBusy(false);
    // A resolved call means Rust has signed out, whether or not the keys
    // could be deleted afterwards, so the webview always finishes too.
    if (!keysRemoved) {
      toast.error(
        "You're logged out, but this account's share keys couldn't be removed. Sign in and try again."
      );
    } else if (olderKeysMayRemain) {
      toast.warning(
        "You're logged out and this account's share keys are removed. Some keys saved by an older version of Hippius couldn't be checked with the server and may still be here. Sign in while online and remove them again."
      );
    }
    onSignedOut();
  };

  return (
    <FramedDialog
      open={open}
      onClose={handleClose}
      title="Log out and remove share keys"
      icon={<KeyRound className="size-5 text-white" />}
      maxWidth="max-w-[560px]"
      iconBgClassName="bg-[#fc7d73]"
      preventClose={busy}
    >
      <div className="mb-5 space-y-3 text-center text-sm text-[#7D7D7D] dark:text-grey-dark-600">
        <p>
          This logs you out and removes this account&apos;s saved share link
          keys from this computer.
        </p>
        <p>
          The links keep working for people who have them. This computer
          won&apos;t be able to show those links&apos; full addresses again
          unless the server can rebuild them.
        </p>
        <p>
          Keys saved by an older version of Hippius are checked with the
          server first, so you need to be online to remove all of them.
        </p>
        <p>Your drives, files and everything else stay as they are.</p>
      </div>

      {error && (
        <p role="alert" className="mb-4 text-center text-sm text-[#fc7d73]">
          {error}
        </p>
      )}

      <div className="flex gap-3">
        <Button
          variant="defaultStable"
          size="auto"
          onClick={handleClose}
          disabled={busy}
          className="h-[42px] w-full rounded-[6px] text-sm font-medium"
        >
          Cancel
        </Button>
        <Button
          variant="destructive"
          size="auto"
          onClick={() => void handleConfirm()}
          disabled={busy || !accountId}
          loading={busy}
          className={cn(
            "h-[42px] w-full rounded-[6px] border text-sm font-medium",
            "border-[#fc7d73] bg-[#fc7d73] text-white",
            "hover:bg-[#fb695e] hover:border-[#fb695e]"
          )}
        >
          {busy ? "Logging out..." : "Log out and remove"}
        </Button>
      </div>
    </FramedDialog>
  );
}

export default RemoveShareKeysDialog;
