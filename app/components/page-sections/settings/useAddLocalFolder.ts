import { useCallback, useEffect, useRef, useState } from "react";
import { useStore, useSetAtom } from "jotai";
import { invoke } from "@tauri-apps/api/core";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { toast } from "sonner";

import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import type { HostedBy } from "@/app/lib/types/sync-folder";
import { fetchSyncFoldersWithStats } from "@/app/lib/tauri/syncFolders";
import { isNotReady } from "@/app/lib/utils/dispatchTauriError";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { getHcfsConfig, saveHcfsConfig } from "@/app/lib/utils/hcfsConfigUtils";
import { resolveHostedBy } from "@/app/lib/utils/syncPathUtils";
import { requestOpenDriveFolder } from "@/app/lib/drive/openDriveFolder";
import { driveFolderRoute } from "@/app/lib/routes";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";

/** Error kinds whose Rust message is written for the person (which folder it clashes with). */
const SAID_BY_RUST = new Set(["Validation", "NotFound"]);

/**
 * Pure: what the dialog says when a folder could not be added. Rust's own
 * sentence where it wrote one for the person (the folder is synced already,
 * or sits inside one that is); otherwise what to do, never a transport error.
 */
export function syncFolderErrorText(error: unknown): string {
  const kind = error && typeof error === "object" ? (error as { kind?: unknown }).kind : undefined;
  const message = errorMessage(error).trim();
  if (typeof kind === "string" && SAID_BY_RUST.has(kind) && message) return message;
  if (kind === "Http" || kind === "Network") {
    return "Couldn't reach Hippius. Check your connection and try again.";
  }
  if (kind === "Io") {
    return "Hippius couldn't read this folder. Check that it is still there and that Hippius may open it.";
  }
  return "Couldn't sync this folder. Try again.";
}

/** The system picker's title. */
export const SYNC_PICKER_TITLE = "Choose a folder to sync";

/**
 * Pure: the toast once a folder is added. Every Sync a folder leaves the
 * person where they are (the new drive's row shows it syncing); the toast's
 * Open goes into the new drive, from any page.
 */
export function syncAddedToast(
  folderName: string,
  newLabel: string | null | undefined,
): { message: string; open: string | null } {
  return {
    message: `${folderName || "Folder"} added to sync`,
    open: newLabel ? driveFolderRoute(newLabel, false) : null,
  };
}

/** Pure: the same folder, whatever its trailing slash. */
export function samePath(a: string, b: string): boolean {
  const trim = (p: string) => p.replace(/[\\/]+$/, "");
  return trim(a) === trim(b);
}

/**
 * Choosing a folder on this computer, by picker or by dropping it on the
 * dialog, and adding it to sync: the allowance check, the drive password if
 * there is none yet, then `add_local_sync_folder`.
 */
export function useAddLocalFolder({
  open,
  onClose,
  onSuccess,
  initialPath,
}: {
  open: boolean;
  onClose: () => void;
  onSuccess: (newLabel?: string) => void;
  /** Chosen as the dialog opens (a folder dropped on the window). */
  initialPath?: string;
}) {
  const { polkadotAddress, getMnemonic } = useWalletAuth();
  const { checkEligibility } = useCreditCheck();
  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const store = useStore();
  const [selectedPath, setSelectedPath] = useState<string>("");
  const [folderName, setFolderName] = useState<string>("");
  // The provider whose folder the picked path sits inside, from Rust. Shown
  // under the path so the user learns BEFORE adding that Finder badges and
  // "Share with Hippius" will not appear there.
  const [hostedBy, setHostedBy] = useState<HostedBy | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [showHcfsSetup, setShowHcfsSetup] = useState(false);
  // Why the last try failed, said in the dialog under the folder. Cleared
  // when another folder is chosen.
  const [error, setError] = useState<string | null>(null);
  // Whether the dialog is on screen to say it: after the password setup it
  // is not, and a toast says it instead.
  const openRef = useRef(open);
  openRef.current = open;

  const choose = useCallback((path: string) => {
    setSelectedPath(path);
    setFolderName(path.split(/[\\/]/).pop() || "");
    setError(null);
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelectedPath("");
    setFolderName("");
    setHostedBy(null);
    setError(null);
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
        title: SYNC_PICKER_TITLE,
        defaultPath,
      });

      if (typeof path === "string") choose(path);
    } catch (error) {
      console.error("Failed to select folder:", error);
      toast.error("Failed to select folder");
    }
  }, [choose]);

  // A folder dropped on the main window: exactly one directory. Through
  // the webview's own drag-drop event, which hears this window only; a plain
  // `listen("tauri://drag-drop")` also heard drops on the tray popover.
  // Registered only while the dialog is open, so other surfaces keep theirs.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const take = async (paths: string[]) => {
      if (paths.length === 0) return;
      const first = paths[0];
      try {
        const { stat } = await import("@tauri-apps/plugin-fs");
        const info = await stat(first);
        if (!info.isDirectory) {
          toast.error("Only folders can be added here. Drop a folder, not a file.");
          return;
        }
      } catch (err) {
        console.error("[useAddLocalFolder] stat failed:", err);
        toast.error("Could not read the dropped item. Try again.");
        return;
      }
      if (cancelled) return;
      if (paths.length > 1) {
        toast.info("Only the first dropped folder will be used.");
      }
      choose(first);
    };

    (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        if (cancelled) return;
        const un = await getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "enter") setIsDragging(true);
          else if (payload.type === "leave") setIsDragging(false);
          else if (payload.type === "drop") {
            setIsDragging(false);
            void take(payload.paths ?? []);
          }
        });
        if (cancelled) un();
        else unlisten = un;
      } catch (err) {
        console.error("[useAddLocalFolder] Failed to register drag listeners:", err);
      }
    })();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [open, choose]);

  // A choice left from an earlier time (the drive password setup closed
  // the dialog and was cancelled, or a failure was said in a toast) is not
  // shown the next time the dialog opens: it opens empty.
  // A folder handed in (one dropped on the window) is the choice it opens
  // with, including when it was open from the first render.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (open && !wasOpen.current) {
      setHostedBy(null);
      if (initialPath) {
        choose(initialPath);
      } else {
        setSelectedPath("");
        setFolderName("");
        setError(null);
      }
    }
    wasOpen.current = open;
  }, [open, initialPath, choose]);

  const doAdd = async () => {
    if (!polkadotAddress || !selectedPath) return;
    // A folder synced already is refused as such; only one that was not can
    // be left listed by a failed start.
    const syncedBefore = Array.from(store.get(driveStatusesAtom).values()).some(
      (drive) => Boolean(drive.path) && samePath(drive.path, selectedPath),
    );

    setIsAdding(true);
    try {
      const mnemonic = (await getMnemonic()) ?? undefined;

      const newLabel = await invoke<string>("add_local_sync_folder", {
        accountId: polkadotAddress,
        path: selectedPath,
        folderName,
        mnemonic: mnemonic ?? null,
      });

      const added = syncAddedToast(folderName, newLabel);
      const openUrl = added.open;
      toast.success(
        added.message,
        openUrl
          ? { action: { label: "Open", onClick: () => requestOpenDriveFolder(openUrl) } }
          : undefined,
      );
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
        return;
      }
      const reason = syncFolderErrorText(error);
      // Rust keeps a folder it listed but could not start syncing, marked
      // with an error. Trying again here would only hear that it is synced
      // already, so the dialog closes and the lists show it.
      const listed =
        !syncedBefore &&
        (await fetchSyncFoldersWithStats(polkadotAddress)
          .then(({ local }) => local.some((f) => samePath(f.localPath, selectedPath)))
          .catch(() => false));
      if (listed) {
        toast.error(`${folderName || "The folder"} was added, but syncing couldn't start. ${reason}`);
        setSelectedPath("");
        setFolderName("");
        onSuccess();
        onClose();
      } else if (openRef.current) {
        setError(reason);
      } else {
        toast.error(reason);
      }
    } finally {
      setIsAdding(false);
    }
  };

  const handleAddFolder = async () => {
    if (!polkadotAddress) {
      toast.error("Sign in to sync a folder.");
      return;
    }
    if (!selectedPath) {
      toast.error("Choose a folder first.");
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
      toast.error("Couldn't check your synced folders. Try again.");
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
      toast.error("Couldn't start syncing. Try again.");
    }
  };

  // Cancelling the drive password setup drops the folder picked for it.
  const handleHcfsSetupCancel = () => {
    setShowHcfsSetup(false);
    handleClearSelection();
  };

  const handleClose = () => {
    if (isAdding) return;
    setSelectedPath("");
    setFolderName("");
    setIsDragging(false);
    setError(null);
    onClose();
  };

  return {
    selectedPath,
    hostedBy,
    error,
    isAdding,
    isDragging,
    showHcfsSetup,
    handleHcfsSetupCancel,
    handleClearSelection,
    handleSelectFolder,
    handleAddFolder,
    handleHcfsSetupComplete,
    handleClose,
  };
}
