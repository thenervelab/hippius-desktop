"use client";

import React, { useEffect, useState } from "react";
import { errorMessage } from "@/lib/utils/errorUtils";
import { AlertCircle, Folder, X } from "lucide-react";
import { UPLOAD_FOLDER_LABEL } from "./uploadActions";
import { toast } from "sonner";
import { open as openSelection } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { useAtomValue, useSetAtom } from "jotai";
import { queryClientAtom } from "jotai-tanstack-query";
import { isNotReady } from "@/lib/utils/dispatchTauriError";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";

import { Button, Icons } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";
import PrivacyBadge from "@/components/ui/PrivacyBadge";
import { cn } from "@/lib/utils";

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
  const [folderError, setFolderError] = useState<string | null>(null);

  // When the dialog is opened (or reopened) with a different
  // `initialFolderPath`, replace whatever path was left from a previous
  // session. Closing alone doesn't trigger this — that's `handleClose`'s job.
  useEffect(() => {
    if (open && initialFolderPath) {
      setFolderPath(initialFolderPath);
      setFolderError(null);
    }
  }, [open, initialFolderPath]);
  const [selectedFolderLabel, setSelectedFolderLabel] = useState<string | null>(
    defaultFolderLabel ?? null,
  );
  const [selectedSyncPath, setSelectedSyncPath] = useState<string | null>(null);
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
        setFolderError(null);
        saveLastBrowseDirectory(selectedFolder.trim());
      }
    } catch (error) {
      console.error("Error selecting folder:", error);
      toast.error(`Failed to select folder: ${errorMessage(error)}`);
    }
  };

  const handleClearSelection = () => {
    setFolderPath("");
    setFolderError(null);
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
            setFolderError(null);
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

    if (!folderPath) {
      setFolderError("Please select a folder");
      return;
    }

    // The drive chosen, so a shared drive is judged on its owner's room.
    if (!(await checkEligibility("folder-upload", selectedFolderLabel))) {
      handleClose();
      return;
    }

    // A remote destination needs no local drive: the files never touch a
    // sync root. Only the local path requires one.
    if (!hasConfiguredDrives && !selectedIsRemote) {
      toast.warning(
        "Set up a sync folder in Settings → Synced folders before uploading.",
      );
      return;
    }

    setIsSubmitting(true);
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
    setFolderError(null);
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
      size="lg"
    >
      {/* Section label row — mirrors the AddFile dialog's "Upload File" + Private layout. */}
      <div className="flex items-center justify-between gap-2">
        <span className="text-body-03 text-drive-text-muted">
          Folder Location
        </span>
        <PrivacyBadge variant="folder" />
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        {/* Folder dropzone — same styling as AddLocalFolderDialog */}
        <div className="flex flex-col gap-2">
          <div
            className={cn(
              "rounded-lg border-[1.5px] border-dashed border-drive-border-strong bg-drive-surface transition-colors",
              isDragging && "border-drive-accent bg-drive-accent-soft",
              isSubmitting && "opacity-60",
            )}
          >
              {folderPath ? (
                <div className="flex w-full items-center gap-2 px-3 py-3">
                  <button
                    type="button"
                    onClick={handleSelectFolder}
                    disabled={isSubmitting}
                    title="Click to change folder"
                    className="flex flex-1 min-w-0 items-center gap-3 rounded-md px-2 py-1.5 -mx-2 -my-1.5 text-left transition-colors hover:bg-drive-row-active disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <Folder className="size-5 text-drive-accent flex-shrink-0" />
                    <p className="font-mono text-body-04 text-drive-text break-all">
                      {folderPath}
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    disabled={isSubmitting}
                    aria-label="Clear selected folder"
                    title="Clear selection"
                    className="flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-md text-drive-text-muted hover:text-drive-text hover:bg-drive-row-active transition-colors disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={handleSelectFolder}
                  disabled={isSubmitting}
                  className={cn(
                    "flex w-full flex-col items-center justify-center gap-4 rounded-[8px] px-4 py-[22px] transition-colors",
                    "hover:bg-drive-row-active",
                    isSubmitting && "cursor-not-allowed",
                  )}
                >
                  <Icons.FolderPlus className="size-6 text-drive-accent" />

                  <div className="flex flex-col items-center gap-0.5">
                    <p className="text-body-02 text-drive-text">
                      Select Folder
                    </p>
                    <p className="w-[262px] max-w-full text-center text-body-03 text-drive-text-muted">
                      Drag and drop or click to add folder here to upload
                    </p>
                  </div>
                </button>
              )}
          </div>

          {folderError && (
            <div className="flex items-center gap-2 text-sm font-medium text-error-70">
              <AlertCircle className="size-4 !relative" />
              <span>{folderError}</span>
            </div>
          )}
        </div>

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

        <div className="flex items-center justify-end gap-2.5">
          <Button
            type="button"
            variant="plain"
            size="compact"
            onClick={handleClose}
            disabled={isSubmitting}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            size="compact"
            disabled={isSubmitting}
            loading={isSubmitting}
          >
            Upload Folder
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
