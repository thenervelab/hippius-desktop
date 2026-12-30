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
import {
  formatSavedOn,
  getRecoverySeedBackup,
  markRecoverySeedSaved,
} from "@/app/lib/utils/recoverySeedBackup";

/**
 * Security: the recovery seed (Back up opens the dialog that shows it) and
 * the unlock password, set or changed in a dialog of its own. Nothing secret
 * is ever drawn on this page.
 *
 * A Google, Apple or GitHub account was never shown its seed when it was
 * made, so its row also says whether it has been saved ("Saved on Dec 3,
 * 2026" or "Not saved yet"), as Rust keeps it. An access-key account typed
 * its seed to sign in, so its row stays as it was.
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
  const tracksSeedBackup = authType !== "mnemonic";
  // `undefined` until Rust answers (or when it cannot), so the row claims
  // neither "saved" nor "not saved" before then.
  const [seedSavedAt, setSeedSavedAt] = useState<number | null | undefined>(undefined);

  useEffect(() => {
    if (!tracksSeedBackup || !polkadotAddress) {
      setSeedSavedAt(undefined);
      return;
    }
    let cancelled = false;
    getRecoverySeedBackup(polkadotAddress)
      .then((state) => {
        if (!cancelled) setSeedSavedAt(state.savedAt);
      })
      .catch(() => {
        if (!cancelled) setSeedSavedAt(undefined);
      });
    return () => {
      cancelled = true;
    };
  }, [tracksSeedBackup, polkadotAddress]);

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

  const handleClose = () => {
    setShowDialog(false);
    setMnemonic(null);
  };

  // "I have written it down": the only answer that counts as saved. Closing
  // the dialog any other way leaves the state as it was.
  const handleConfirm = () => {
    handleClose();
    if (!tracksSeedBackup || !polkadotAddress) return;
    markRecoverySeedSaved(polkadotAddress)
      .then((state) => setSeedSavedAt(state.savedAt))
      .catch((err) => {
        console.warn("[RecoveryPhraseSettings] could not record that the seed was saved:", err);
      });
  };

  const seedNotSaved = tracksSeedBackup && seedSavedAt === null;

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
            !tracksSeedBackup
              ? "It is also your access key. If you lose it, nobody can recover your files."
              : seedSavedAt === undefined
                ? "Opens your files if you forget your unlock password."
                : seedSavedAt === null
                  ? "Not saved yet. It opens your files if you forget your unlock password."
                  : `Saved on ${formatSavedOn(seedSavedAt)}. It opens your files if you forget your unlock password.`
          }
          control={
            <Button
              type="button"
              variant={seedNotSaved ? "primary" : "secondary"}
              size="xs"
              aria-label="Back up recovery seed"
              onClick={() => void handleBackup()}
            >
              {seedNotSaved ? "Back up now" : "Back up"}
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
          onClose={handleClose}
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
