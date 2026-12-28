"use client";

import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import type { SyncFolder } from "@/app/lib/types/sync-folder";

/**
 * Pause and resume one synced folder, for every list that offers them (My
 * Drive and Settings, Synced folders).
 *
 * Pausing asks nothing first: nothing is lost, and the toast it raises
 * carries Resume, so undoing it is one click. The folder's status comes back
 * from Rust (`hcfs_drive_status_changed` into `driveStatusesAtom`); nothing
 * here changes it by hand.
 */
export function useFolderPause() {
  const { polkadotAddress, getMnemonic } = useWalletAuth();

  const resume = useCallback(
    async (folder: SyncFolder) => {
      if (!polkadotAddress) return;
      try {
        const mnemonic = (await getMnemonic()) ?? undefined;
        // `resume_drive`, not `initialize_sync`: resume must clear the
        // persisted `is_paused` flag (and emit the right Error status on
        // failure). Plain `initialize_sync` started the drive but left the
        // DB row paused, so the next auto_init pass re-paused the folder.
        await invoke("resume_drive", { label: folder.id, mnemonic });
        toast.success(`Sync resumed for "${folder.folderName}"`);
      } catch (error) {
        console.error("Failed to resume sync:", error);
        toast.error("Failed to resume sync");
      }
    },
    [polkadotAddress, getMnemonic],
  );

  const pause = useCallback(
    async (folder: SyncFolder) => {
      if (!polkadotAddress) return;
      try {
        await invoke("pause_drive", { label: folder.id });
        toast.success(`Sync paused for "${folder.folderName}"`, {
          action: { label: "Resume", onClick: () => void resume(folder) },
        });
      } catch (error) {
        console.error("Failed to pause sync:", error);
        toast.error("Failed to pause sync");
      }
    },
    [polkadotAddress, resume],
  );

  return { pause, resume };
}
