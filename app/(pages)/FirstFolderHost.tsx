"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import { HcfsSetupDialog } from "@/app/components/page-sections/settings/HcfsSetupDialog";
import { syncAddedToast } from "@/app/components/page-sections/settings/useAddLocalFolder";
import { requestOpenDriveFolder } from "@/app/lib/drive/openDriveFolder";
import { activeRecoveryCheckAtom } from "@/app/lib/global-atoms/recoveryAtoms";
import { syncRequiresReauthAtom, triggerSyncPathRefreshAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { chooseFirstFolder, createFirstFolder } from "@/app/lib/tauri/firstFolder";
import { isValidationError } from "@/app/lib/utils/dispatchTauriError";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { notifyFilesMutated } from "@/app/lib/utils/fileMutationEvents";
import { saveHcfsConfig } from "@/app/lib/utils/hcfsConfigUtils";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";

/** How long to wait before asking again after a "later" (offline, say). */
export const FIRST_FOLDER_RETRY_MS = 30_000;
/** How many times to ask again in one session before leaving it to the next launch. */
export const FIRST_FOLDER_MAX_RETRIES = 5;

/**
 * Makes the Hippius Drive folder the tour kept and adds it as the account's
 * first drive, once the account can sync. Renders nothing but the drive
 * password dialog an access-key account may need.
 *
 * The tour runs before the unlock password, and a drive cannot upload
 * without it, so Rust only remembered the answer (`first_folder_choose`).
 * This asks `first_folder_create` when the main window opens, and again
 * whenever the account recovery dialog closes or the app is unlocked, which
 * is when a Google, Apple or GitHub account gets its password. An access-key
 * account has no such step, so it is asked for the drive password here, as
 * Sync a folder asks it. Rust answers "nothing" for everyone else, so an
 * account that already has a drive sees nothing.
 */
export default function FirstFolderHost() {
  const { polkadotAddress, authType } = useWalletAuth();
  const recoveryCheck = useAtomValue(activeRecoveryCheckAtom);
  const locked = useAtomValue(syncRequiresReauthAtom);
  const refreshDriveLists = useSetAtom(triggerSyncPathRefreshAtom);
  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const queryClient = useQueryClient();
  const [askPassword, setAskPassword] = useState(false);
  const [savingPassword, setSavingPassword] = useState(false);
  const running = useRef(false);
  const settled = useRef(false);
  const retries = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const run = useCallback(async () => {
    if (running.current || settled.current || !polkadotAddress) return;
    running.current = true;
    try {
      const result = await createFirstFolder();
      switch (result.kind) {
        case "added": {
          settled.current = true;
          const added = syncAddedToast(result.name, result.label);
          const openUrl = added.open;
          toast.success(
            added.message,
            openUrl
              ? { action: { label: "Open", onClick: () => requestOpenDriveFolder(openUrl) } }
              : undefined,
          );
          refreshDriveLists((n) => n + 1);
          void notifyFilesMutated(queryClient, polkadotAddress);
          break;
        }
        case "needsPassword":
          // A Google, Apple or GitHub account sets it in the recovery
          // dialog, which asks again when it closes.
          if (authType === "mnemonic") setAskPassword(true);
          break;
        case "storageFull":
          settled.current = true;
          setInsufficient("folder-sync");
          break;
        case "later":
          if (retries.current < FIRST_FOLDER_MAX_RETRIES) {
            retries.current += 1;
            retryTimer.current = setTimeout(() => void run(), FIRST_FOLDER_RETRY_MS);
          }
          break;
        case "nothing":
          settled.current = true;
          break;
      }
    } catch (e) {
      // A folder Rust refused (it overlaps a drive, it could not be made) is
      // said; Rust has dropped the answer, so the empty Overview offers
      // Sync a folder instead.
      if (isValidationError(e)) {
        settled.current = true;
        toast.error(errorMessage(e));
      } else {
        console.warn("[first folder] not made yet:", e);
      }
    } finally {
      running.current = false;
    }
  }, [polkadotAddress, authType, queryClient, refreshDriveLists, setInsufficient]);

  // A new account (sign out, then in as someone else) starts over. Declared
  // before the effect that asks, so it runs first when the account changes.
  useEffect(() => {
    settled.current = false;
    retries.current = 0;
    return () => {
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = null;
    };
  }, [polkadotAddress]);

  // On open, and each time the recovery dialog closes or the app unlocks.
  useEffect(() => {
    if (!polkadotAddress || recoveryCheck || locked) return;
    void run();
  }, [polkadotAddress, recoveryCheck, locked, run]);

  const onPasswordSet = async ({ serverUrl, password }: { serverUrl: string; password: string }) => {
    if (!polkadotAddress) return;
    setSavingPassword(true);
    try {
      await saveHcfsConfig(polkadotAddress, serverUrl, password);
      setAskPassword(false);
      await run();
    } catch (e) {
      console.error("[first folder] password not saved:", e);
      toast.error("Couldn't start syncing. Try again.");
    } finally {
      setSavingPassword(false);
    }
  };

  // Cancelling forgets the folder: the empty Overview offers Sync a folder,
  // which asks for the password again when it is used.
  const onPasswordCancel = () => {
    setAskPassword(false);
    settled.current = true;
    void chooseFirstFolder(null).catch((e) => console.warn("[first folder] not forgotten:", e));
  };

  return (
    <HcfsSetupDialog
      open={askPassword}
      onClose={onPasswordCancel}
      onComplete={(result) => void onPasswordSet(result)}
      loading={savingPassword}
    />
  );
}
