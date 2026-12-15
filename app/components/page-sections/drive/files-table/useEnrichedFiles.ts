import { useMemo } from "react";
import { useAtomValue } from "jotai";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { actionableSyncFilesAtom } from "@/lib/hooks/useSyncSnapshot";

/** The listing with each row's live upload or download status on it. */
export function useEnrichedFiles(allFiles: FormattedUserFile[]): FormattedUserFile[] {
  // Enrich syncStatus with live snapshot data to distinguish uploads vs downloads.
  // Also suppress the "pending" upload arrow for files that just finished downloading
  // (they appear locally before the synced-set updates, so the backend marks them "pending").
  //
  // Matching uses snapshot `path` (full relative path) first, then falls back to
  // `fileName` (basename). The "Your Files" page lists all files as basenames
  // (actualFileName = "photo.jpg"), while subfolder views use relative paths
  // (actualFileName = "subfolder/photo.jpg"). The snapshot always has the full path.
  //
  // Subscribes to the deep-equal `actionableSyncFilesAtom` — NOT the raw
  // snapshot atom — so this (large) component only re-renders when a file's
  // status actually transitions, not on every ~250ms byte-progress tick.
  // The raw-atom subscription used to re-render every row 4×/second for the
  // whole duration of a sync, freezing scroll on long listings.
  const actionableFiles = useAtomValue(actionableSyncFilesAtom);

  return useMemo(() => {
    if (actionableFiles.length === 0) return allFiles;

    // Index by full path (preferred, no collisions) and basename (fallback)
    const actionByPath = new Map<string, "upload" | "download">();
    const actionByName = new Map<string, "upload" | "download">();
    const completedDownloadPaths = new Set<string>();
    const completedDownloadNames = new Set<string>();

    for (const f of actionableFiles) {
      if (f.phase === "inFlight") {
        actionByPath.set(f.path, f.action as "upload" | "download");
        actionByName.set(f.fileName, f.action as "upload" | "download");
      } else {
        completedDownloadPaths.add(f.path);
        completedDownloadNames.add(f.fileName);
      }
    }

    return allFiles.map((file) => {
      const key = file.actualFileName || file.name;
      const action = actionByPath.get(key) ?? actionByName.get(key);
      if (action) {
        const liveSyncStatus: FormattedUserFile["syncStatus"] =
          action === "download" ? "downloading" : "uploading";
        return { ...file, syncStatus: liveSyncStatus };
      }
      // File just finished downloading but backend still reports "pending"
      // because the synced-set hasn't refreshed yet — mark as synced.
      if (
        file.syncStatus === "pending" &&
        (completedDownloadPaths.has(key) || completedDownloadNames.has(key))
      ) {
        return { ...file, syncStatus: "synced" as const };
      }
      return file;
    });
  }, [allFiles, actionableFiles]);
}
