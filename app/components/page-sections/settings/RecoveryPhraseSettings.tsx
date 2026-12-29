"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { KeyRound } from "lucide-react";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { MnemonicBackupDialog } from "./MnemonicBackupDialog";
import { SettingGroup, SettingRow } from "./SettingRow";
import ChangeRecoveryPasswordDialog from "@/components/recovery/ChangeRecoveryPasswordDialog";
import SetRecoveryPasswordDialog from "@/components/recovery/SetRecoveryPasswordDialog";
import { seedWordsFor } from "@/components/recovery/_shared";
import { checkRecoveryState } from "@/app/lib/utils/recovery";
import type { RecoveryCheck } from "@/app/lib/global-atoms/recoveryAtoms";

/**
 * Security: the recovery seed (Back up opens the dialog that shows it) and
 * the unlock password, set or changed in a dialog of its own. Nothing secret
 * is ever drawn on this page.
 */
const RecoveryPhraseSettings: React.FC = () => {
  const { getMnemonic, polkadotAddress, authType } = useWalletAuth();
  const [mnemonic, setMnemonic] = useState<string | null>(null);
  const [showDialog, setShowDialog] = useState(false);
  const [showChangePassword, setShowChangePassword] = useState(false);
  const [showSetPassword, setShowSetPassword] = useState(false);
  const [hasServerBlob, setHasServerBlob] = useState(false);
  // Whether Rust has ever known the answer, so the row claims neither "set"
  // nor "not set" before it, or offline.
  const [passwordKnown, setPasswordKnown] = useState(false);
  // Mirror of `hasServerBlob` readable from async handlers without a stale
  // closure, so a click that lands mid-probe still falls back correctly.
  const hasServerBlobRef = useRef(false);

  // Rust answers a failed server probe with `recommendedFlow: "unknown"`
  // and `hasServerBlob: false` rather than throwing, so an offline check
  // must not be read as "no blob" — that would flip a correctly labelled
  // "Change" row to "Set". Adopt the answer only when Rust actually knows;
  // return the value now in force so callers route on it directly.
  const adoptRecoveryState = useCallback((check: RecoveryCheck): boolean => {
    if (check.recommendedFlow === "unknown") return hasServerBlobRef.current;
    hasServerBlobRef.current = check.hasServerBlob;
    setHasServerBlob(check.hasServerBlob);
    setPasswordKnown(true);
    return check.hasServerBlob;
  }, []);

  const refreshRecoveryState = useCallback(async () => {
    try {
      adoptRecoveryState(await checkRecoveryState());
    } catch {
      // Network hiccup — leave previous state intact.
    }
  }, [adoptRecoveryState]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const check = await checkRecoveryState().catch(() => null);
      if (!cancelled && check) adoptRecoveryState(check);
    })();
    return () => {
      cancelled = true;
    };
  }, [adoptRecoveryState]);

  const handleBackup = async () => {
    let result: string | null = null;
    if (polkadotAddress) {
      try {
        result = await invoke<string>("get_drive_mnemonic", {
          accountId: polkadotAddress,
        });
      } catch {
        // Drive not initialized — fall back to session store.
      }
    }
    if (!result) {
      result = await getMnemonic();
    }
    if (result) {
      setMnemonic(result);
      setShowDialog(true);
    } else {
      toast.error("Your recovery seed isn't available yet. Set up sync first.");
    }
  };

  const handleConfirm = () => {
    setShowDialog(false);
    setMnemonic(null);
  };

  // Re-probe at click time: the mount-time answer can be stale because an
  // unlock password may have been set on Hippius Console (or another device)
  // while this page was open, and "Set" would then offer to replace it. If
  // the probe fails (thrown, or answered "unknown"), fall back to the
  // last-known state rather than block the user — Rust refuses an unsafe
  // seal on its own.
  const handleUnlockPasswordAction = async () => {
    let serverBlob = hasServerBlobRef.current;
    try {
      serverBlob = adoptRecoveryState(await checkRecoveryState());
    } catch {
      // Network hiccup — keep the last-known state.
    }
    if (serverBlob) {
      setShowChangePassword(true);
    } else {
      setShowSetPassword(true);
    }
  };

  return (
    <>
      <SettingGroup label="Encryption" icon={<KeyRound />}>
        <SettingRow
          settingId="recovery-seed"
          title="Recovery seed"
          // An access-key account signs in with these words, so losing them
          // loses the account. Any other account also has its unlock
          // password, and the seed is what opens the files if that is lost.
          description={
            authType === "mnemonic"
              ? "It is also your access key. If you lose it, nobody can recover your files."
              : "Opens your files if you forget your unlock password."
          }
          control={
            <Button
              type="button"
              variant="secondary"
              size="xs"
              aria-label="Back up recovery seed"
              onClick={() => void handleBackup()}
            >
              Back up
            </Button>
          }
        />
        <SettingRow
          settingId="unlock-password"
          title="Unlock password"
          description={
            !passwordKnown
              ? "Opens your files on the web and on other computers."
              : hasServerBlob
                ? "Your password is set. It opens your files on the web and on other computers."
                : "Not set yet. Without it you can't open your files on the web."
          }
          control={
            // Named in full for a screen reader, and as the messages that
            // send people here call it ("Use Change Unlock Password in
            // Settings").
            <Button
              type="button"
              variant={passwordKnown && !hasServerBlob ? "primary" : "secondary"}
              size="xs"
              aria-label={hasServerBlob ? "Change Unlock Password" : "Set Unlock Password"}
              onClick={() => void handleUnlockPasswordAction()}
            >
              {hasServerBlob ? "Change" : "Set"}
            </Button>
          }
        />
      </SettingGroup>

      {mnemonic && (
        <MnemonicBackupDialog
          open={showDialog}
          mnemonic={mnemonic}
          onConfirm={handleConfirm}
          onClose={handleConfirm}
        />
      )}
      <ChangeRecoveryPasswordDialog
        open={showChangePassword}
        onOpenChange={setShowChangePassword}
        seedWords={seedWordsFor(authType)}
      />
      <SetRecoveryPasswordDialog
        open={showSetPassword}
        onOpenChange={setShowSetPassword}
        onSuccess={refreshRecoveryState}
        onError={refreshRecoveryState}
      />
    </>
  );
};

export default RecoveryPhraseSettings;
