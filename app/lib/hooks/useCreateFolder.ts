import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";

import { sharedDriveTargetArgs } from "@/app/lib/shared-drives/sharedDriveLabel";
import type { NewFolderTarget } from "@/app/lib/global-atoms/contextMenuAtoms";

export interface CreateFolderArgs {
  accountId: string;
  destination: NewFolderTarget;
  name: string;
}

/**
 * Creates a folder: a synced drive gets a real directory
 * (`create_sync_folder`), a browsed one a registered folder entity
 * (`create_remote_folder`). Rust validates the name and owns the error
 * sentence, so a rejection is passed on as it is.
 */
export function useCreateFolder() {
  return useCallback(
    ({ accountId, destination, name }: CreateFolderArgs) =>
      invoke(
        destination.kind === "remote" ? "create_remote_folder" : "create_sync_folder",
        {
          accountId,
          label: destination.label ?? null,
          parentPath: destination.parentPath ?? null,
          name,
          ...sharedDriveTargetArgs(destination.label),
        },
      ),
    [],
  );
}
