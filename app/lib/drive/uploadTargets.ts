"use client";

import { useAtomValue } from "jotai";

import { driveStatusesAtom, driveStatusesLoadedAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { useSharedDriveRoles } from "@/app/lib/hooks/useSharedDriveRoles";
import {
  takesFiles,
  useRemoteUploadTargets,
  useSharedUploadTargets,
} from "@/components/ui/SyncFolderSelect";

/**
 * Whether the account has anywhere to upload to: `some` drive (synced here,
 * online, or shared with it as Editor), `none` at all, or `unknown` while
 * the lists load or when the account's own could not be read.
 *
 * Files always go into a drive, and on the desktop a drive comes from Sync a
 * folder, so an account with `none` is offered that instead of an Upload
 * button that could only say there is nowhere to put the files.
 */
export type UploadTargetState = "some" | "none" | "unknown";

/** A list as a query has it: its rows once read, whether reading it failed. */
interface ListRead {
  count: number | undefined;
  failed: boolean;
}

/**
 * Pure: the same answer `OsDropHost` gives an upload with no drive on
 * screen. A drive synced here that takes files settles it at once; with none,
 * the account's drives online and the drives shared with it decide. Only a
 * definite empty on both is `none`: a failed read of the account's own is
 * `unknown`, so a slow or offline server never hides Upload.
 */
export function uploadTargetState({
  statusesLoaded,
  syncedHere,
  own,
  shared,
}: {
  statusesLoaded: boolean;
  syncedHere: number;
  own: ListRead;
  shared: ListRead;
}): UploadTargetState {
  if (syncedHere > 0) return "some";
  if ((own.count ?? 0) > 0 || (shared.count ?? 0) > 0) return "some";
  if (!statusesLoaded) return "unknown";
  if (own.failed || own.count === undefined) return "unknown";
  // A failed read of the shared drives alone does not hide anything the
  // account owns; it has none, and most accounts have no shared drive.
  if (shared.count === undefined && !shared.failed) return "unknown";
  return "none";
}

/**
 * The account's upload targets, read through the same cached queries the
 * upload dialogs' "Upload to" select reads, so asking here costs nothing
 * more and the two never disagree.
 */
export function useUploadTargetState(): UploadTargetState {
  const drives = useAtomValue(driveStatusesAtom);
  const statusesLoaded = useAtomValue(driveStatusesLoadedAtom);
  const roles = useSharedDriveRoles();
  let syncedHere = 0;
  for (const [label, drive] of drives) if (drive?.path && takesFiles(label, roles)) syncedHere += 1;
  // Only asked when nothing synced here already answers it.
  const ask = syncedHere === 0;
  const own = useRemoteUploadTargets(ask);
  const shared = useSharedUploadTargets(ask);
  return uploadTargetState({
    statusesLoaded,
    syncedHere,
    own: { count: own.data?.filter((f) => Boolean(f.label)).length, failed: own.isError },
    shared: { count: shared.data?.length, failed: shared.isError },
  });
}
