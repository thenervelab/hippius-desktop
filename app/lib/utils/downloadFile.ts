import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { toast } from "sonner";
import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { refuseUnclearDrive } from "@/app/lib/drive/unclearDrive";
import { downloadFolder } from "@/app/lib/utils/downloadFolder";
import { downloadedToastOptions } from "@/app/lib/utils/downloadToast";

interface FilePathInfo {
  sync_path: string;
  relative_name: string;
}

const getFileSavePath = async (name: string, directory?: string) => {
  const fileExtension = name.split(".").pop() || "";
  const defaultPath = directory ? `${directory}/${name}` : name;
  return await save({
    filters: [
      {
        name: fileExtension
          ? `${fileExtension.toUpperCase()} File`
          : "All Files",
        extensions: [fileExtension || "*"]
      }
    ],
    defaultPath,
  });
};

export const downloadFile = async (
  file: FormattedUserFile,
  polkadotAddress: string,
) => {
  if (refuseUnclearDrive(file)) return;
  if (file.isFolder) {
    return downloadFolder({
      folderName: file.name,
      polkadotAddress,
      file,
    });
  }
  return downloadFileExport(file, polkadotAddress);
};

const downloadFileExport = async (
  file: FormattedUserFile,
  polkadotAddress: string
) => {
  const { name } = file;
  // No toast until a path is chosen: a spinner behind the OS Save dialog
  // reads as stuck, and cancelling the dialog is not a failure.
  let toastId: string | number | undefined;

  try {
    // Only a server-only hit (no `source`) or a pending *search* hit (carries a
    // server `fileId` but isn't on disk) goes through the cloud download. A
    // still-uploading files-table row is "pending" too, but has a real on-disk
    // source and no `fileId`, so it stays on the local export path — local
    // downloads from the files table / recent files are unaffected.
    const pendingCloud = file.syncStatus === "pending" && !!file.fileId;
    const isCloudOnly = !file.source || pendingCloud;

    const { downloadDir } = await import("@tauri-apps/api/path");
    let saveDir: string | undefined;
    try {
      saveDir = await downloadDir();
    } catch {
      // Fall back to no directory hint
    }

    const filePath = await getFileSavePath(name, saveDir);
    if (!filePath) return;

    toastId = toast.loading(`Downloading ${name}`);

    if (isCloudOnly) {
      if (!file.fileId || !file.label) {
        throw new Error("This file can't be downloaded from this device.");
      }
      // Downloads + decrypts the file straight to the chosen path.
      await invoke("download_remote_file", {
        accountId: polkadotAddress,
        label: file.label,
        fileId: file.fileId,
        outputPath: filePath,
      });
    } else {
      const info = await invoke<FilePathInfo>("resolve_file_info", {
        accountId: polkadotAddress,
        label: file.label ?? null,
        source: file.source ?? null,
        fileName: file.actualFileName || file.name,
      });
      await invoke("export_file", {
        syncPath: info.sync_path,
        fileName: info.relative_name,
        outputPath: filePath,
      });
    }

    toast.success(`Downloaded ${name}`, downloadedToastOptions(filePath, toastId));
    return { success: true };
  } catch (err) {
    console.error("Download failed:", err);
    const message =
      err instanceof Error
        ? err.message
        : typeof err === "string"
          ? err
          : ((err as { message?: string })?.message ?? String(err));
    toast.error(`Download failed: ${message}`, { id: toastId });
    return { success: false, error: "DOWNLOAD_FAILED", message };
  }
};
