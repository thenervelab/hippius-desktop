import { useMemo } from "react";
import { useAtomValue } from "jotai";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { actionableSyncFilesAtom } from "@/lib/hooks/useSyncSnapshot";
import { normalizeRelPath } from "@/app/lib/utils/relPath";

const fileKey = (label: string, path: string) => `${label}\0${normalizeRelPath(path)}`;

/**
 * The listing with each row's live upload or download status on it.
 *
 * A row is matched by its drive and its path in it (`actualFileName`), never
 * by name alone: an upload of `src/index.ts` says nothing about `index.ts`.
 *
 * Reads the deep-equal `actionableSyncFilesAtom`, not the raw snapshot, so a
 * long table renders again only when a file's status changes and not on every
 * 250 ms progress tick.
 */
export function useEnrichedFiles(allFiles: FormattedUserFile[]): FormattedUserFile[] {
  const actionableFiles = useAtomValue(actionableSyncFilesAtom);

  return useMemo(() => {
    if (actionableFiles.length === 0) return allFiles;
    const live = new Map(actionableFiles.map((f) => [fileKey(f.label, f.path), f]));

    return allFiles.map((file) => {
      if (file.isFolder || !file.label) return file;
      const match = live.get(fileKey(file.label, file.actualFileName || file.name));
      if (!match) return file;
      if (match.phase === "inFlight") {
        return {
          ...file,
          syncStatus: match.action === "download" ? ("downloading" as const) : ("uploading" as const),
        };
      }
      // Just downloaded: Rust says "pending" until it has read the synced
      // files again.
      return file.syncStatus === "pending" ? { ...file, syncStatus: "synced" as const } : file;
    });
  }, [allFiles, actionableFiles]);
}
