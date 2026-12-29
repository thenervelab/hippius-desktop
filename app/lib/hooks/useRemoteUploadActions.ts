"use client";

import { parseSharedDriveLabel } from "@/app/lib/shared-drives/sharedDriveLabel";
import { useCallback, useState } from "react";
import { open as openSelection } from "@tauri-apps/plugin-dialog";
import { useSetAtom } from "jotai";
import { toast } from "sonner";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";
import { isNotReady } from "@/app/lib/utils/dispatchTauriError";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import {
  uploadFilesToRemoteFolder,
  uploadFolderToRemoteFolder,
} from "@/app/lib/tauri/remoteUpload";
import {
  REMOTE_UPLOAD_TOAST_ID,
  reportRemoteFolderUploadStarted,
  reportRemoteUploadOutcome,
  reportRemoteUploadOutcomeForFolder,
  reportRemoteUploadStarted,
} from "@/app/lib/remote-upload/reportOutcome";
import { requestUnlockRecheck } from "@/app/lib/golden-hippo/unlock-watch";
import {
  folderDisplayName,
  resolveUploadClashes,
  type UploadDestination,
} from "@/app/lib/tauri/uploadClashes";

/** Where a browsed-drive upload goes, as the name check takes it. */
function remoteDestination(label: string, parentPath?: string): UploadDestination {
  const identity = parseSharedDriveLabel(label);
  return {
    kind: "remote",
    label,
    parentPath: parentPath ?? null,
    ownerSs58: identity?.ownerSs58 ?? null,
    folderHash: identity?.folderHash ?? null,
  };
}

/** The folder named in "is already in ...": the open folder, else the drive. */
function remoteDestinationName(label: string, parentPath?: string): string {
  const fallback = parseSharedDriveLabel(label) ? "this drive" : label;
  return folderDisplayName(parentPath, fallback);
}

/**
 * A file landed in a browsed drive: the Golden Hippo gift reads its state
 * again (an account's first file unlocks it). Into a drive shared with this
 * account the file is the owner's, so it only asks for a read.
 */
function giftAfterRemoteUpload(label: string): void {
  requestUnlockRecheck(parseSharedDriveLabel(label) ? "other" : "upload");
}

/**
 * Uploading into a folder that is not synced on this computer.
 *
 * The New menus and the right-click menu both run these, through what
 * `DriveContent` registers: the local upload handlers target a local sync
 * root, and a browsed drive has none.
 *
 * Kept as hooks rather than plain functions because both need the wallet
 * address, the insufficient-credits dialog and a busy flag, and a caller
 * that assembled those itself would be a third place for the plan-gate
 * handling to drift.
 */
interface RemoteUploadTarget {
  /** Drive label; `null` disables the action. */
  label: string | null;
  /** Folder-relative path inside the drive; absent for its root. */
  parentPath?: string;
  onUploaded?: () => void;
}

interface RemoteUploadAction {
  start: () => void;
  busy: boolean;
}

interface RemotePathsUpload {
  account: string;
  /** Drive label; a browsed shared drive carries its wire identity in it. */
  label: string;
  /** Folder-relative path inside the drive; absent for its root. */
  parentPath?: string;
  onUploaded?: () => void;
  /** The plan gate refused: open the same dialog as every storage refusal. */
  onStorageFull: () => void;
}

/**
 * Upload files already chosen (picked, or dropped on the window) straight
 * to the server. The picker button and a drop on a remote drive both run
 * this, so the two cannot differ in what they tell the user.
 */
export async function uploadPathsToRemoteFolder({
  account,
  label,
  parentPath,
  paths: picked,
  onUploaded,
  onStorageFull,
}: RemotePathsUpload & { paths: string[] }): Promise<void> {
  // Ask first about any name already used there: Keep both, Replace or
  // Skip. Nothing to upload (closed, or all skipped) ends here quietly.
  const resolved = await resolveUploadClashes(
    account,
    remoteDestination(label, parentPath),
    picked,
    remoteDestinationName(label, parentPath),
  );
  if (!resolved) return;
  const paths = resolved.paths;
  // A brief "it started" toast, then out of the way. The sync widget
  // shows each file moving, but it lives in the sidebar and is easy to
  // miss, so an upload could look like nothing had happened; a toast
  // that STAYS for the length of a large upload is the opposite
  // problem, covering the thing the user is trying to watch. Fixed id
  // so a second pick replaces the first rather than stacking.
  reportRemoteUploadStarted(paths.length);
  try {
    const failures = await uploadFilesToRemoteFolder(
      account,
      label,
      paths,
      parentPath,
      // A shared drive browsed without syncing it carries its wire
      // identity IN the label, so nothing has to thread it separately.
      parseSharedDriveLabel(label) ?? undefined,
      resolved.onClash,
    );
    reportRemoteUploadOutcome(paths.length, failures);
    if (paths.length - failures.length > 0) {
      onUploaded?.();
      giftAfterRemoteUpload(label);
    }
  } catch (err) {
    // The plan gate refuses before any encryption happens, and the way
    // out is a bigger plan: same dialog as every other storage refusal.
    if (isNotReady(err, "STORAGE_LIMIT_REACHED")) {
      onStorageFull();
    } else {
      // An IPC rejection is a plain `{ kind, message }`, not an Error, and
      // its message is Rust's sentence (a shared drive's refusal included).
      toast.error(errorMessage(err) || "Upload failed", {
        id: REMOTE_UPLOAD_TOAST_ID,
      });
    }
  }
}

/** Upload one folder already chosen (picked, or dropped) straight to the server. */
export async function uploadFolderPathToRemoteFolder({
  account,
  label,
  parentPath,
  folderPath,
  onUploaded,
  onStorageFull,
}: RemotePathsUpload & { folderPath: string }): Promise<void> {
  const resolved = await resolveUploadClashes(
    account,
    remoteDestination(label, parentPath),
    [folderPath],
    remoteDestinationName(label, parentPath),
  );
  if (!resolved) return;
  // The file count is not known until Rust has walked the tree, so the
  // start notice speaks of the folder rather than promising a number
  // that would be wrong.
  reportRemoteFolderUploadStarted();
  try {
    const failures = await uploadFolderToRemoteFolder(
      account,
      label,
      folderPath,
      parentPath,
      parseSharedDriveLabel(label) ?? undefined,
      resolved.onClash[folderPath],
    );
    reportRemoteUploadOutcomeForFolder(failures);
    onUploaded?.();
    giftAfterRemoteUpload(label);
  } catch (err) {
    // The plan gate refuses before anything is read, and the way out is
    // a bigger plan: same dialog as every other storage refusal.
    if (isNotReady(err, "STORAGE_LIMIT_REACHED")) {
      onStorageFull();
    } else {
      toast.error(errorMessage(err) || "Upload failed");
    }
  }
}

/** Pick files and upload them straight to the server. */
export function useRemoteFileUpload({
  label,
  parentPath,
  onUploaded,
}: RemoteUploadTarget): RemoteUploadAction {
  const { polkadotAddress } = useWalletAuth();
  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const { requireUploadRoom } = useCreditCheck();
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    if (!polkadotAddress || !label || busy) return;
    // Overview no-plan / full first — /can_upload fail-opens and must not
    // open the OS picker for an account that cannot upload.
    if (!(await requireUploadRoom("file-upload", false, label))) return;

    const picked = await openSelection({ multiple: true, directory: false });
    const paths = Array.isArray(picked) ? picked : picked ? [picked] : [];
    if (paths.length === 0) return;

    setBusy(true);
    try {
      await uploadPathsToRemoteFolder({
        account: polkadotAddress,
        label,
        parentPath,
        paths,
        onUploaded,
        onStorageFull: () => setInsufficient("file-upload"),
      });
    } finally {
      setBusy(false);
    }
  }, [
    polkadotAddress,
    label,
    parentPath,
    busy,
    onUploaded,
    setInsufficient,
    requireUploadRoom,
  ]);

  return { start: () => void run(), busy };
}

/** Pick one folder and upload its contents straight to the server. */
export function useRemoteFolderUpload({
  label,
  parentPath,
  onUploaded,
}: RemoteUploadTarget): RemoteUploadAction {
  const { polkadotAddress } = useWalletAuth();
  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  const { requireUploadRoom } = useCreditCheck();
  const [busy, setBusy] = useState(false);

  const run = useCallback(async () => {
    if (!polkadotAddress || !label || busy) return;
    if (!(await requireUploadRoom("folder-upload", false, label))) return;

    const picked = await openSelection({ multiple: false, directory: true });
    const folderPath = Array.isArray(picked) ? picked[0] : picked;
    if (!folderPath) return;

    setBusy(true);
    try {
      await uploadFolderPathToRemoteFolder({
        account: polkadotAddress,
        label,
        parentPath,
        folderPath,
        onUploaded,
        onStorageFull: () => setInsufficient("folder-upload"),
      });
    } finally {
      setBusy(false);
    }
  }, [
    polkadotAddress,
    label,
    parentPath,
    busy,
    onUploaded,
    setInsufficient,
    requireUploadRoom,
  ]);

  return { start: () => void run(), busy };
}
