import { useCallback, useEffect, useState } from "react";
import { useSetAtom } from "jotai";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import type { HostedBy } from "@/app/lib/types/sync-folder";
import { isNotReady } from "@/app/lib/utils/dispatchTauriError";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { getHcfsConfig, saveHcfsConfig } from "@/app/lib/utils/hcfsConfigUtils";
import { resolveHostedBy } from "@/app/lib/utils/syncPathUtils";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";

/**
 * Choosing a folder on this computer, by picker or by dropping it on the
 * dialog, and adding it to sync: the allowance check, the drive password if
 * there is none yet, then `add_local_sync_folder`.
 */
export function useAddLocalFolder({
  open,
  onClose,
  onSuccess,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (newLabel?: string) => void;
}) {
  const { polkadotAddress, getMnemonic } = useWalletAuth();
  const { checkEligibility } = useCreditCheck();
  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [folderName, setFolderName] = useState<string>("");
  // The provider whose folder the picked path sits inside, from Rust. Shown
  // under the path so the user learns BEFORE adding that Finder badges and
  // "Share with Hippius" will not appear there.
  const [hostedBy, setHostedBy] = useState<HostedBy | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showHcfsSetup, setShowHcfsSetup] = useState(false);

  const handleClearSelection = useCallback(() => {
    setSelectedPath("");
    setFolderName("");
    setHostedBy(null);
  }, []);

  // Classify a freshly picked folder. Keyed on the path so a slow answer for
  // a folder the user has since replaced cannot label the new one.
  useEffect(() => {
    if (!selectedPath) {
      setHostedBy(null);
      return;
    }
    let cancelled = false;
    void resolveHostedBy(selectedPath).then((provider) => {
      if (!cancelled) setHostedBy(provider);
    });
    return () => {
      cancelled = true;
    };
  }, [selectedPath]);

  const handleSelectFolder = useCallback(async () => {
    try {
      let defaultPath: string | undefined;
      try {
        const { homeDir } = await import("@tauri-apps/api/path");
        defaultPath = await homeDir();
      } catch {
        // Fall back to OS default if homeDir is unavailable
      }
      const path = await openDialog({
        directory: true,
        multiple: false,
        title: "Select Folder to Sync",
        defaultPath,
      });

      if (typeof path === "string") {
        setSelectedPath(path);
        const name = path.split(/[\\/]/).pop() || "";
        setFolderName(name);
      }
    } catch (error) {
      console.error("Failed to select folder:", error);
      toast.error("Failed to select folder");
    }
  }, []);

  // Tauri native drag-drop: accept exactly one dropped directory.
  // Listeners are only registered while the dialog is open so we don't
  // hijack drops in other surfaces.
  useEffect(() => {
    if (!open) return;
    const unlisteners: Array<() => void> = [];

    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        const { stat } = await import("@tauri-apps/plugin-fs");

        const unDragEnter = await listen("tauri://drag-enter", () => {
          setIsDragging(true);
        });
        unlisteners.push(unDragEnter);

        const unDragLeave = await listen("tauri://drag-leave", () => {
          setIsDragging(false);
        });
        unlisteners.push(unDragLeave);

        const unDragDrop = await listen<{ paths: string[] }>(
          "tauri://drag-drop",
          async (event) => {
            setIsDragging(false);
            const paths = event.payload.paths;
            if (!paths || paths.length === 0) return;

            // Only accept a single directory drop.
            const first = paths[0];
            try {
              const info = await stat(first);
              if (!info.isDirectory) {
                toast.error(
                  "Only folders can be added here. Drop a folder, not a file."
                );
                return;
              }
            } catch (err) {
              console.error("[useAddLocalFolder] stat failed:", err);
              toast.error("Could not read the dropped item. Try again.");
              return;
            }

            if (paths.length > 1) {
              toast.info("Only the first dropped folder will be used.");
            }

            setSelectedPath(first);
            setFolderName(first.split(/[\\/]/).pop() || "");
          }
        );
        unlisteners.push(unDragDrop);
      } catch (err) {
        console.error(
          "[useAddLocalFolder] Failed to register drag listeners:",
          err
        );
      }
    })();

    return () => {
      unlisteners.forEach((fn) => fn());
    };
  }, [open]);

  const doAdd = async () => {
    if (!polkadotAddress || !selectedPath) return;

    setIsAdding(true);
    try {
      const mnemonic = (await getMnemonic()) ?? undefined;

      const newLabel = await invoke<string>("add_local_sync_folder", {
        accountId: polkadotAddress,
        path: selectedPath,
        folderName,
        mnemonic: mnemonic ?? null,
      });

      toast.success("Folder added to sync");
      setSelectedPath("");
      setFolderName("");
      onSuccess(newLabel);
      onClose();
    } catch (error) {
      console.error("Failed to add folder:", error);
      // The folder is sized and gated again inside `add_local_sync_folder`,
      // so a folder that grew since the proactive check is refused here.
      // Send that to the plan dialog like every other storage refusal.
      if (isNotReady(error, "STORAGE_LIMIT_REACHED")) {
        onClose();
        setInsufficient("folder-sync");
      } else {
        // Rust says which folder it clashes with, or why it cannot be read.
        toast.error(errorMessage(error) || "Failed to add folder");
      }
    } finally {
      setIsAdding(false);
    }
  };

  const handleAddFolder = async () => {
    if (!polkadotAddress) {
      toast.error("Wallet authentication is required");
      return;
    }
    if (!selectedPath) {
      toast.error("Please select a folder first");
      return;
    }

    if (!(await checkEligibility("folder-sync"))) {
      handleClose();
      return;
    }

    try {
      const config = await getHcfsConfig(polkadotAddress);
      if (!config.has_password) {
        onClose();
        setShowHcfsSetup(true);
        return;
      }
    } catch (err) {
      // A failed config read is NOT the same as "no password configured" —
      // routing a transient IPC/DB error to the password setup screen would
      // prompt the user to re-enter a password they already have. Surface the
      // error and abort instead (audit FE-low).
      console.error("Failed to read sync config:", err);
      toast.error("Couldn't check your sync configuration. Please try again.");
      return;
    }

    await doAdd();
  };

  const handleHcfsSetupComplete = async (result: {
    serverUrl: string;
    password: string;
  }) => {
    if (!polkadotAddress) return;

    try {
      await saveHcfsConfig(polkadotAddress, result.serverUrl, result.password);
      setShowHcfsSetup(false);
      await doAdd();
    } catch (err) {
      console.error("Failed to save HCFS config:", err);
      toast.error("Sync setup failed. Please try again.");
    }
  };

  const handleClose = () => {
    if (isAdding) return;
    setSelectedPath("");
    setFolderName("");
    setIsDragging(false);
    onClose();
  };

  return {
    selectedPath,
    hostedBy,
    isAdding,
    isDragging,
    showHcfsSetup,
    setShowHcfsSetup,
    handleClearSelection,
    handleSelectFolder,
    handleAddFolder,
    handleHcfsSetupComplete,
    handleClose,
  };
}
