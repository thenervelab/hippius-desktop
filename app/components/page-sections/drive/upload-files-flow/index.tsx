// Unified file upload flow component — handles both root-level uploads and folder-targeted uploads.
import { FC, useState, useEffect, useCallback } from "react";
import { errorMessage } from "@/lib/utils/errorUtils";
import useFilesUpload, { uploadingMessage } from "@/lib/hooks/useFilesUpload";
import { Button, ProgressBar } from "@/components/ui";
import IconButton from "@/components/ui/IconButton";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import { X } from "lucide-react";
import FileDropzone from "./FileDropzone";
import { useSetAtom, useAtomValue } from "jotai";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import { queryClientAtom } from "jotai-tanstack-query";
import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/app/lib/hooks/api/useDriveStorageStats";
import { toast } from "sonner";
import { basename } from "@tauri-apps/api/path";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { formatDisplayName } from "@/lib/utils/fileTypeUtils";
import SyncFolderSelect from "@/components/ui/SyncFolderSelect";
import { uploadPathsToRemoteFolder } from "@/app/lib/hooks/useRemoteUploadActions";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { getPrivateSyncPath } from "@/lib/utils/syncPathUtils";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";
import { isNotReady } from "@/lib/utils/dispatchTauriError";
import { UPLOAD_PROCESSING_TOAST_ID } from "@/lib/hooks/useUploadProcessing";
import { rememberUploadDrive } from "@/app/lib/drive/lastUploadDrive";
import { resolveUploadClashes } from "@/app/lib/tauri/uploadClashes";

// ── Shared types ───────────────────────────────────────────────────────────────

interface FilePathInfo {
  path: string;
  name: string;
}

// ── Discriminated-union props ──────────────────────────────────────────────────

interface BaseProps {
  initialPaths?: string[] | null;
}

interface RootUploadProps extends BaseProps {
  /** Root-level upload mode — files go through `useFilesUpload` with a SyncFolderSelect. */
  mode?: "root";
  reset: () => void;
  defaultFolderLabel?: string | null;
}

interface FolderUploadProps extends BaseProps {
  /** Folder-targeted upload mode — files are added directly into a specific subfolder. */
  mode: "folder";
  folderName: string;
  /** Relative path from sync root to the current folder (e.g. "ProjectA/sub"). */
  subfolder?: string;
  /** Resolved sync root path (avoids incorrect getPrivateSyncPath in multi-drive). */
  syncBasePath?: string;
  /** The drive's label, so a shared drive is gated on its owner's room. */
  driveLabel?: string | null;
  onSuccess: () => void;
  onCancel: () => void;
}

export type UploadFilesFlowProps = RootUploadProps | FolderUploadProps;

// ── Component ──────────────────────────────────────────────────────────────────

const UploadFilesFlow: FC<UploadFilesFlowProps> = (props) => {
  const { initialPaths } = props;
  const isFolder = props.mode === "folder";

  const [files, setFiles] = useState<FilePathInfo[]>([]);
  const [isUploading, setIsUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);

  // Root-mode state
  const [selectedFolderLabel, setSelectedFolderLabel] = useState<string | null>(
    !isFolder ? (props.defaultFolderLabel ?? null) : null,
  );
  const [selectedSyncPath, setSelectedSyncPath] = useState<string | null>(null);
  // A drive that is not synced here has no local folder to drop into, so
  // the files are posted to the server instead.
  const [selectedIsRemote, setSelectedIsRemote] = useState(false);
  // The chosen drive's name as the lists show it, for the upload toast.
  const [selectedDriveName, setSelectedDriveName] = useState<string | null>(null);

  // Root-mode hooks
  const queryClient = useAtomValue(queryClientAtom);
  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const resetFn = !isFolder ? props.reset : undefined;
  const { upload } = useFilesUpload({
    onError(err) {
      // The Rust `require_eligible(...)?` gate inside `add_files` raises
      // `NotReady(InsufficientCredits)` when the user can't afford the
      // upload. `invoke()` failures arrive here as plain objects, not
      // `Error` instances, so match on the structured `subkind` discriminant
      // via `isNotReady` instead of brittle substring checks.
      if (isNotReady(err, "STORAGE_LIMIT_REACHED")) {
        setInsufficient(isFolder ? "folder-upload" : "file-upload");
        resetFn?.();
      }
      setIsUploading(false);
    },
    onSuccess() {
      resetFn?.();
      setIsUploading(false);
    },
  });

  // Folder-mode hooks
  const { polkadotAddress } = useWalletAuth();
  const syncBasePath = isFolder ? props.syncBasePath : undefined;
  const { checkEligibility } = useCreditCheck();

  // ── Shared: populate file list from initial values ─────────────────────────

  useEffect(() => {
    if (initialPaths && initialPaths.length > 0) {
      (async () => {
        try {
          const pathInfos = await Promise.all(
            initialPaths.map(async (p) => ({
              path: p,
              name: await basename(p),
            })),
          );
          setFiles(pathInfos);
        } catch (error) {
          console.error("Error processing dropped paths:", error);
          toast.error("Failed to process dropped files");
        }
      })();
    }
  }, [initialPaths]);

  // ── Shared: add files from dropzone / dialog ──────────────────────────────

  const handleFiles = useCallback(
    async (paths: string[]) => {
      try {
        const newPathInfos: FilePathInfo[] = await Promise.all(
          paths.map(async (path) => ({
            path,
            name: await basename(path),
          })),
        );

        if (newPathInfos.length === 0) return;

        setFiles((prev) => {
          if (!prev.length) return newPathInfos;

          const seen = new Set(prev.map((f) => f.path));
          const unique = newPathInfos.filter((f) => !seen.has(f.path));
          if (unique.length === 0) return prev;

          return [...prev, ...unique];
        });
      } catch (error) {
        console.error("Error processing files:", error);
        toast.error("Failed to process selected files");
      }
    },
    [],
  );

  const removeFile = useCallback(
    (idx: number) => {
      setFiles((prev) => prev.filter((_, i) => i !== idx));
    },
    [],
  );

  // ── Root-mode upload ───────────────────────────────────────────────────────

  const uploadFilesRoot = async () => {
    if (isFolder || files.length === 0) return;

    setIsUploading(true);

    const firstFileName =
      files.length === 1
        ? formatDisplayName(files[0].name)
        : `${files.length} files`;

    // Use the shared UPLOAD_PROCESSING_TOAST_ID so the toast survives
    // across the prepare → add → sync-start window and gets dismissed
    // by the `useUploadProcessing` hook when Rust signals the cycle
    // has begun. Without this, an auto-generated id makes the dismiss
    // in the hook a no-op and leaves the toast stacked when the next
    // upload starts.
    const toastId = UPLOAD_PROCESSING_TOAST_ID;
    const driveName = selectedDriveName ?? undefined;
    toast.loading(uploadingMessage(firstFileName, driveName), { id: toastId });

    try {
      const filePaths = files.map((file) => file.path);

      props.reset();
      // The next upload from outside a drive opens on this one.
      rememberUploadDrive(polkadotAddress, selectedFolderLabel);

      if (selectedIsRemote && selectedFolderLabel) {
        // Straight to the server: there is no sync root to copy into, and
        // the sync widget shows the rows the same way it does for a
        // remote upload started from inside the folder. The remote buttons'
        // own code, so a drive shared with this account (its label names
        // the owner) goes to its owner's namespace, and a full plan opens
        // the plans dialog.
        toast.dismiss(toastId);
        await uploadPathsToRemoteFolder({
          account: polkadotAddress as string,
          label: selectedFolderLabel,
          paths: filePaths,
          onStorageFull: () => setInsufficient("file-upload"),
        });
        setIsUploading(false);
        return;
      }

      upload(filePaths, { toastId, driveName }, selectedSyncPath ?? undefined);
    } catch (error) {
      console.error("Error preparing files:", error);
      toast.error(
        `Error preparing ${firstFileName} for upload: ${errorMessage(error)}`,
        { id: toastId },
      );
      setIsUploading(false);
    }
  };

  // ── Folder-mode upload ─────────────────────────────────────────────────────

  const uploadFilesFolder = async () => {
    if (!isFolder || !files.length) return;

    if (!polkadotAddress) {
      toast.error("Wallet not connected. Please connect your wallet.");
      return;
    }

    // Live Rust eligibility check (replaces legacy stale-cache gate).
    // The Rust `add_files` IPC also enforces this internally via
    // `require_eligible(...)?` so the gate is impossible to bypass.
    if (!(await checkEligibility("folder-upload", props.driveLabel))) {
      props.onCancel();
      return;
    }

    props.onCancel(); // Close dialog
    const into = props.subfolder?.split("/").filter(Boolean).pop() ?? props.folderName;

    // Ask about any name already used in this folder first (Keep both,
    // Replace or Skip), before anything is shown as uploading.
    let baseSyncPath: string;
    let resolved: Awaited<ReturnType<typeof resolveUploadClashes>>;
    try {
      baseSyncPath =
        syncBasePath ||
        ((await getPrivateSyncPath(polkadotAddress ?? undefined))?.path ?? "");
      resolved = await resolveUploadClashes(
        polkadotAddress,
        { kind: "local", syncPath: baseSyncPath, subfolder: props.subfolder ?? null },
        files.map((file) => file.path),
        into || "this folder",
      );
    } catch (error) {
      toast.error(`Failed to add ${files.length === 1 ? "file" : "files"}: ${errorMessage(error)}`, {
        closeButton: true,
      });
      return;
    }
    if (!resolved) return;
    const { paths: filePaths, onClash } = resolved;

    rememberUploadDrive(polkadotAddress, props.driveLabel);
    setIsUploading(true);
    setUploadProgress(0);

    const fileCount = filePaths.length;
    const firstName = files.find((file) => file.path === filePaths[0])?.name ?? "";
    // Use the shared UPLOAD_PROCESSING_TOAST_ID so this toast persists
    // until Rust's `hcfs_upload_processing { active: false }` event
    // (handled in `useUploadProcessing`). `duration: Infinity` keeps
    // it visible across the disk-copy + encryption + sync-prep window.
    const loadingToastId = UPLOAD_PROCESSING_TOAST_ID;
    toast.loading(
      uploadingMessage(fileCount === 1 ? formatDisplayName(firstName) : `${fileCount} files`, into),
      { id: loadingToastId, duration: Infinity, closeButton: true },
    );

    // Listen for per-file progress events from Rust
    const unlisten = await listen<{ completed: number; total: number }>(
      "add_files_progress",
      (event) => {
        setUploadProgress(
          Math.round((event.payload.completed / event.payload.total) * 100),
        );
      },
    );

    try {
      // Single batch call — Rust handles subfolder join, file copy, and sync trigger.
      // `forFolder: true` because this code path is reached only from the
      // folder-upload flow (`uploadFilesFolder` above bails for non-folder
      // mode), so the IPC enforces `FolderUpload` credit eligibility.
      const result = await invoke<{
        added: string[];
        failed: Array<{ name: string; error: string }>;
      }>("add_files", {
        syncPath: baseSyncPath,
        filePaths,
        subfolder: props.subfolder ?? null,
        forFolder: true,
        onClash,
      });

      if (result.failed.length > 0) {
        // Partial-failure overwrites the loading toast with a warning;
        // explicit dismiss not needed because we reuse the same id.
        const failedNames = result.failed
          .map((f) => `${f.name}: ${f.error}`)
          .join("; ");
        toast.warning(
          `${result.added.length} added, ${result.failed.length} failed: ${failedNames}`,
          {
            id: loadingToastId,
            duration: 6000,
            closeButton: true,
          },
        );
      }
      // Success path: do NOT dismiss the loading toast here. The
      // `useUploadProcessing` hook dismisses `UPLOAD_PROCESSING_TOAST_ID`
      // on the Rust `hcfs_upload_processing { active: false }` event,
      // which fires when the sync cycle actually starts.

      queryClient.invalidateQueries({
        queryKey: [DRIVE_STORAGE_STATS_QUERY_KEY],
      });
      props.onSuccess();
    } catch (error) {
      // Reuse the same toast id so the error overwrites the loading
      // toast instead of stacking — matches the partial-failure path.
      toast.error(
        `Failed to add ${fileCount === 1 ? "file" : "files"}: ${errorMessage(
          error,
        )}`,
        { id: loadingToastId, closeButton: true },
      );
    } finally {
      unlisten();
      setIsUploading(false);
      setUploadProgress(0);
    }
  };

  // ── Derived values for rendering ───────────────────────────────────────────

  const handleUpload = isFolder ? uploadFilesFolder : uploadFilesRoot;
  const handleCancel = isFolder ? props.onCancel : props.reset;
  const uploadLabel = isUploading
    ? "Uploading..."
    : files.length > 1
      ? `Upload ${files.length} files`
      : "Upload";

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <div className="flex w-full flex-col gap-4">
      <FileDropzone setFiles={handleFiles} />

      {files.length > 0 && (
        <ul
          aria-label="Files to upload"
          className="max-h-[200px] divide-y divide-drive-border overflow-y-auto rounded-lg border border-drive-border bg-drive-surface"
        >
          {files.map((file, i) => (
            <li key={file.path} className="flex items-center gap-2 py-1 pl-3 pr-1.5">
              {/* Cut in the middle, so the end of the name still says what it is. */}
              <MiddleTruncatedName name={file.name} className="text-body-03 text-drive-text" />
              <IconButton label={`Remove ${file.name}`} size="xs" onClick={() => removeFile(i)} disabled={isUploading}>
                <X />
              </IconButton>
            </li>
          ))}
        </ul>
      )}

      {/* Sync folder selector: root mode only, shown when 2+ folders */}
      {!isFolder && (
        <SyncFolderSelect
          value={selectedFolderLabel}
          defaultLabel={(props as RootUploadProps).defaultFolderLabel}
          // Files can go straight to a drive this computer does not sync,
          // so those drives are real destinations here.
          includeRemote
          onChange={(label, path, remote, name) => {
            setSelectedFolderLabel(label);
            setSelectedSyncPath(path);
            setSelectedIsRemote(remote);
            setSelectedDriveName(name ?? null);
          }}
        />
      )}

      {/* Progress: folder mode only */}
      {isFolder && isUploading && (
        <div className="flex items-center gap-3">
          <ProgressBar value={uploadProgress} aria-label="Files added" className="h-1.5 flex-1" />
          <span className="text-body-04 tabular-nums text-drive-text-muted">{uploadProgress}%</span>
        </div>
      )}

      {/* As far from the last field as a dialog's own footer is. */}
      <div className="mt-2 flex items-center justify-end gap-2.5">
        <Button variant="secondary" size="xs" onClick={handleCancel} disabled={isUploading}>
          Cancel
        </Button>
        <Button
          variant="primary"
          size="xs"
          onClick={handleUpload}
          disabled={files.length === 0 || isUploading}
          loading={isUploading}
        >
          {uploadLabel}
        </Button>
      </div>
    </div>
  );
};

export default UploadFilesFlow;
