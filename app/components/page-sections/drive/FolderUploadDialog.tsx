"use client";

import React, { useEffect, useState } from "react";
import { errorMessage } from "@/lib/utils/errorUtils";
import { Folder, FolderPlus } from "lucide-react";
import { UPLOAD_FOLDER_LABEL, uploadDescription } from "./uploadActions";
import { toast } from "sonner";
import { open as openSelection } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { useAtomValue, useSetAtom } from "jotai";
import { queryClientAtom } from "jotai-tanstack-query";
import { isNotReady } from "@/lib/utils/dispatchTauriError";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";

import { Button } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";
import PickArea from "@/components/ui/PickArea";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { getPrivateSyncPath } from "@/lib/utils/syncPathUtils";
import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/app/lib/hooks/api/useDriveStorageStats";
import { GET_USER_IPFS_FILES_QUERY_KEY } from "@/app/lib/hooks/use-user-files";
import SyncFolderSelect from "@/components/ui/SyncFolderSelect";
import { uploadFolderToRemoteFolder } from "@/app/lib/tauri/remoteUpload";
import {
  reportRemoteFolderUploadStarted,
  reportRemoteUploadOutcomeForFolder,
} from "@/app/lib/remote-upload/reportOutcome";
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
  getLastBrowseDirectory,
  saveLastBrowseDirectory,
} from "@/lib/utils/userPreferencesDb";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";
import { useClaimOsDrops } from "@/app/lib/drive/useOsDropTarget";
import { rememberUploadDrive } from "@/app/lib/drive/lastUploadDrive";

type Props = {
  open: boolean;
  onClose: () => void;
  onSuccess?: (folderCid: string) => void;
  onRefresh?: () => void;
  defaultFolderLabel?: string | null;
  /** Path to seed when the dialog opens (e.g. from a drag-drop onto
   *  the files table). Re-applied each time `open` flips to true. */
  initialFolderPath?: string;
};

export default function FolderUploadDialog({
  open,
  onClose,
  onSuccess,
  onRefresh,
  defaultFolderLabel,
  initialFolderPath,
}: Props) {
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useAtomValue(queryClientAtom);
  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const hasConfiguredDrives = useAtomValue(hasConfiguredDrivesAtom);
  const { checkEligibility } = useCreditCheck();

  const [folderPath, setFolderPath] = useState<string>(initialFolderPath ?? "");

  // When the dialog is opened (or reopened) with a different
  // `initialFolderPath`, replace whatever path was left from a previous
  // session. Closing alone doesn't trigger this — that's `handleClose`'s job.
  useEffect(() => {
    if (open && initialFolderPath) {
      setFolderPath(initialFolderPath);
    }
  }, [open, initialFolderPath]);
  const [selectedFolderLabel, setSelectedFolderLabel] = useState<string | null>(
    defaultFolderLabel ?? null,
  );
  const [selectedSyncPath, setSelectedSyncPath] = useState<string | null>(null);
  // This dialog stays mounted between uploads (OsDropHost keeps one), so the
  // drive it opens on is set again each time it opens: the state above only
  // read the first `defaultFolderLabel` it was given.
  useEffect(() => {
    if (open) setSelectedFolderLabel(defaultFolderLabel ?? null);
  }, [open, defaultFolderLabel]);
  // A drive that is not synced here has no sync root to copy into, so the
  // folder is walked and posted to the server instead.
  const [selectedIsRemote, setSelectedIsRemote] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // While open, a drop lands in this dialog's own field, not as a new upload.
  useClaimOsDrops(open);

  const handleSelectFolder = async () => {
    try {
      const defaultPath = await getLastBrowseDirectory();
      const selectedFolder = (await openSelection({
        directory: true,
        multiple: false,
        defaultPath,
      })) as string | null;

      if (selectedFolder && typeof selectedFolder === "string") {
        setFolderPath(selectedFolder.trim());
        saveLastBrowseDirectory(selectedFolder.trim());
      }
    } catch (error) {
      console.error("Error selecting folder:", error);
      toast.error(`Failed to select folder: ${errorMessage(error)}`);
    }
  };

  const handleClearSelection = () => {
    setFolderPath("");
  };

  // Tauri native drag-drop: accept exactly one dropped directory.
  // Listeners are only registered while the dialog is open so we don't
  // hijack drops in other surfaces.
  //
  // `cancelled` closes the async-await + cleanup race: if `open` flips
  // back to false while an `await listen(...)` is in flight, the
  // synchronous cleanup runs against an empty `unlisteners` array and
  // the awaited listener leaks. The flag turns the late resolution into
  // an immediate unregister.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    const safePush = (un: () => void) => {
      if (cancelled) {
        un();
        return;
      }
      unlisteners.push(un);
    };

    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        if (cancelled) return;
        const { stat } = await import("@tauri-apps/plugin-fs");
        if (cancelled) return;

        const unDragEnter = await listen("tauri://drag-enter", () => {
          setIsDragging(true);
        });
        safePush(unDragEnter);
        if (cancelled) return;

        const unDragLeave = await listen("tauri://drag-leave", () => {
          setIsDragging(false);
        });
        safePush(unDragLeave);
        if (cancelled) return;

        const unDragDrop = await listen<{ paths: string[] }>(
          "tauri://drag-drop",
          async (event) => {
            setIsDragging(false);
            const paths = event.payload.paths;
            if (!paths || paths.length === 0) return;

            const first = paths[0];
            try {
              const info = await stat(first);
              if (!info.isDirectory) {
                toast.error(
                  "Only folders can be added here. Drop a folder, not a file.",
                );
                return;
              }
            } catch (err) {
              console.error("[FolderUploadDialog] stat failed:", err);
              toast.error("Could not read the dropped item. Try again.");
              return;
            }

            if (paths.length > 1) {
              toast.info("Only the first dropped folder will be used.");
            }

            setFolderPath(first);
            saveLastBrowseDirectory(first);
          },
        );
        safePush(unDragDrop);
      } catch (err) {
        console.error(
          "[FolderUploadDialog] Failed to register drag listeners:",
          err,
        );
      }
    })();

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, [open]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!folderPath) return;

    // The drive chosen, so a shared drive is judged on its owner's room.
    if (!(await checkEligibility("folder-upload", selectedFolderLabel))) {
      handleClose();
      return;
    }

    // A remote destination needs no local drive: the files never touch a
    // sync root. With neither, nothing was chosen yet.
    if (!hasConfiguredDrives && !selectedIsRemote) {
      toast.warning("Choose a drive to upload to.");
      return;
    }

    setIsSubmitting(true);
    rememberUploadDrive(polkadotAddress, selectedFolderLabel);
    handleClose();

    try {
      if (selectedIsRemote && selectedFolderLabel) {
        // Straight to the server. Rust owns the walk and the wire paths;
        // the widget shows the batch the same way an in-folder upload does.
        reportRemoteFolderUploadStarted();
        const failures = await uploadFolderToRemoteFolder(
          polkadotAddress || "",
          selectedFolderLabel,
          folderPath,
        );
        reportRemoteUploadOutcomeForFolder(failures);
        setIsSubmitting(false);
        return;
      }

      const syncPath =
        selectedSyncPath ??
        (await getPrivateSyncPath(polkadotAddress || ""))?.path ??
        "";

      const result = await invoke<{ name: string; skippedHidden: number }>(
        "add_folder",
        {
          syncPath,
          folderPath,
          subfolder: null,
        },
      );
      const name = result.name;

      // Success toast AFTER add_folder resolves — add_folder runs the
      // require_eligible gate first and can reject (audit M-15), so firing
      // "Folder added" before the await produced success-then-error.
      toast.success("Folder added. Your sync will start soon.", {
        duration: 4000,
        closeButton: true,
      });
      if (result.skippedHidden > 0) {
        // Rust counts one unit per skipped NAME and deliberately does not
        // descend a hidden directory to size it, so `.git` is 1 here, not
        // its 5,000 objects — "items", never "files".
        toast.warning(
          result.skippedHidden === 1
            ? "1 hidden item was not synced."
            : `${result.skippedHidden} hidden items were not synced.`,
        );
      }

      queryClient.invalidateQueries({
        queryKey: [DRIVE_STORAGE_STATS_QUERY_KEY],
      });
      queryClient.invalidateQueries({
        queryKey: [GET_USER_IPFS_FILES_QUERY_KEY],
      });
      if (onRefresh) {
        onRefresh();
      }

      if (onSuccess) {
        onSuccess(name);
      }
    } catch (error) {
      console.error("Error uploading folder:", error);
      // A credit shortfall from add_folder's require_eligible gate (TOCTOU vs
      // the proactive check) opens the shared dialog, not a raw error (M-15).
      if (isNotReady(error, "STORAGE_LIMIT_REACHED")) {
        setInsufficient("folder-upload");
      } else {
        toast.error(`Failed to upload folder: ${errorMessage(error)}`);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleClose = () => {
    setFolderPath("");
    setIsDragging(false);
    setSelectedFolderLabel(defaultFolderLabel ?? null);
    setSelectedSyncPath(null);
    onClose();
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      title={UPLOAD_FOLDER_LABEL}
      layer="gate"
      description={uploadDescription(null)}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <PickArea
          icon={folderPath ? Folder : FolderPlus}
          label="Choose a folder, or drop one here"
          path={folderPath}
          onPick={handleSelectFolder}
          onClear={handleClearSelection}
          dragging={isDragging}
          disabled={isSubmitting}
        />

        <SyncFolderSelect
          value={selectedFolderLabel}
          defaultLabel={defaultFolderLabel}
          // A folder can be uploaded into a drive this computer does not
          // sync: Rust walks the tree and posts each file with the wire
          // path that reproduces the structure on the server.
          includeRemote
          onChange={(label, path, remote) => {
            setSelectedFolderLabel(label);
            setSelectedSyncPath(path);
            setSelectedIsRemote(remote);
          }}
        />

        <div className="mt-2 flex items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={handleClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="xs"
            disabled={!folderPath || isSubmitting}
            loading={isSubmitting}
          >
            Upload
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
