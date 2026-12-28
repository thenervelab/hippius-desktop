import { invoke } from "@tauri-apps/api/core";
import { useUserFiles } from "@/app/lib/hooks/use-user-files";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { useAtomValue } from "jotai";
import { queryClientAtom } from "jotai-tanstack-query";
import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/app/lib/hooks/api/useDriveStorageStats";
import { toast } from "sonner";
import { formatDisplayName } from "@/lib/utils/fileTypeUtils";
import { basename } from "@tauri-apps/api/path";
import { getPrivateSyncPath } from "@/lib/utils/syncPathUtils";
import { UPLOAD_PROCESSING_TOAST_ID } from "@/lib/hooks/useUploadProcessing";
import {
  isValidationError,
  tauriErrorDetail,
} from "@/app/lib/utils/dispatchTauriError";
import { resolveUploadClashes } from "@/app/lib/tauri/uploadClashes";

export type UploadFilesHandlers = {
  onSuccess?: () => void;
  onError?: (err: Error | unknown) => void;
};

export type UploadOptions = {
  /** A toast already on screen for this upload, to go on with. */
  toastId?: string | number;
  /** The drive's name as the lists show it, for the toast. */
  driveName?: string;
};

/** "Uploading 2 files to Work…", or without a drive when none is named. */
export function uploadingMessage(what: string, driveName?: string | null): string {
  return driveName ? `Uploading ${what} to ${driveName}\u2026` : `Uploading ${what}\u2026`;
}

export function useFilesUpload(handlers: UploadFilesHandlers) {
  const { onSuccess, onError } = handlers;
  const { refetch: refetchUserFiles } = useUserFiles();
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useAtomValue(queryClientAtom);

  async function upload(
    picked: string[],
    options?: UploadOptions,
    syncPathOverride?: string,
  ) {
    if (!polkadotAddress) {
      throw new Error("Wallet not connected. Please log in first.");
    }

    // The drive is found before anything is shown, so a name already used
    // there can be asked about first (Keep both, Replace or Skip). A
    // failure to find it is reported below, as it always was.
    let syncPath = syncPathOverride ?? "";
    let syncPathError: unknown = null;
    if (!syncPath) {
      try {
        syncPath = (await getPrivateSyncPath(polkadotAddress))?.path ?? "";
      } catch (err) {
        syncPathError = err;
      }
    }
    let filePaths = picked;
    let onClash = {};
    if (syncPath) {
      const resolved = await resolveUploadClashes(
        polkadotAddress,
        { kind: "local", syncPath, subfolder: null },
        picked,
        options?.driveName ?? "this drive",
      );
      // Closed, or every file skipped: nothing to upload, nothing to say,
      // and a "preparing" toast the caller put up goes too.
      if (!resolved) {
        if (options?.toastId !== undefined) toast.dismiss(options.toastId);
        return;
      }
      filePaths = resolved.paths;
      onClash = resolved.onClash;
    }

    const what =
      filePaths.length === 1
        ? formatDisplayName(await basename(filePaths[0]))
        : `${filePaths.length} files`;

    // Use the shared UPLOAD_PROCESSING_TOAST_ID so the toast persists
    // until Rust's `hcfs_upload_processing { active: false }` event
    // (handled in `useUploadProcessing`). `duration: Infinity` keeps
    // it visible across the disk-copy + encryption + sync-prep window
    // — much longer than Sonner's default ~4s. A caller's own toast wins.
    const localToastId = options?.toastId ?? UPLOAD_PROCESSING_TOAST_ID;
    if (options?.toastId !== undefined && options.toastId !== UPLOAD_PROCESSING_TOAST_ID) {
      // A caller passed a non-shared toastId. The
      // `useUploadProcessing` hook only dismisses
      // `UPLOAD_PROCESSING_TOAST_ID`, so a custom id will leak —
      // the toast will stay stuck after sync starts and stack
      // with subsequent uploads. Surface the misuse here.
      console.warn(
        "[useFilesUpload] caller passed a non-shared toastId; toast will not auto-dismiss when sync starts. Use UPLOAD_PROCESSING_TOAST_ID instead.",
        { toastId: options.toastId },
      );
    }
    toast.loading(uploadingMessage(what, options?.driveName), {
      id: localToastId,
      closeButton: true,
      duration: Infinity,
    });

    try {
      if (syncPathError) throw syncPathError;
      if (!syncPath) {
        throw new Error("Sync path not configured. Please set a sync folder first.");
      }

      // Single Rust call: adds all files + triggers sync.
      // `forFolder: false` because this hook is used for loose
      // multi-file uploads (drag/drop, file picker) — never for the
      // folder-upload flow which goes through `UploadFilesFlow`. The
      // IPC enforces `FileUpload` credit eligibility accordingly.
      const result = await invoke<{ added: string[]; failed: Array<{ name: string; error: string }> }>("add_files", {
        syncPath,
        filePaths,
        forFolder: false,
        onClash,
      });

      if (result.failed.length > 0) {
        // Partial-failure overwrites the loading toast with a warning;
        // explicit dismiss not needed because we reuse the same id.
        const failedNames = result.failed.map((f) => `${f.name}: ${f.error}`).join("; ");
        toast.warning(`${result.added.length} files added, ${result.failed.length} failed: ${failedNames}`, {
          id: localToastId,
          duration: 6000,
          closeButton: true,
        });
      }
      // Success path: do NOT dismiss the loading toast here. The
      // `useUploadProcessing` hook dismisses `UPLOAD_PROCESSING_TOAST_ID`
      // on the Rust `hcfs_upload_processing { active: false }` event,
      // which fires when the sync cycle actually starts.

      refetchUserFiles();
      queryClient.invalidateQueries({ queryKey: [DRIVE_STORAGE_STATS_QUERY_KEY] });

      onSuccess?.();
    } catch (err) {
      onError?.(err);

      // Reuse the same toast id so the error overwrites the loading
      // toast instead of stacking — matches the partial-failure path.
      // A refusal Rust worded (a shared drive that is full or frozen) says
      // why underneath; any other error's text is not for the user.
      const reason = isValidationError(err) ? tauriErrorDetail(err) : "";
      toast.error(`Failed to add ${what}`, {
        id: localToastId,
        closeButton: true,
        ...(reason ? { description: reason } : {}),
      });
    }
  }

  return { upload };
}

export default useFilesUpload;
