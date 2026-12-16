import { useCallback, useState } from "react";

import type { RemoteFolder } from "@/app/lib/types/sync-folder";

interface SyncDestination {
  open: boolean;
  /** The online drive being synced to this computer. */
  folder: RemoteFolder | null;
  /** Where on this computer it goes; empty until chosen. */
  localPath: string;
  /** Files left out of THIS drive, by path (chosen in "Choose what syncs"). */
  exclude: readonly string[];
}

const NOTHING: SyncDestination = { open: false, folder: null, localPath: "", exclude: [] };

/**
 * The "where should it go" question for syncing an online drive. The files to
 * leave out are part of it, so they go when it is closed, or asked about
 * another drive.
 */
export function useSyncDestination() {
  const [destination, setDestination] = useState(NOTHING);

  return {
    destination,
    ask: useCallback((folder: RemoteFolder, exclude: readonly string[] = []) => {
      setDestination({ open: true, folder, localPath: "", exclude });
    }, []),
    choosePath: useCallback((localPath: string) => setDestination((d) => ({ ...d, localPath })), []),
    /** Out of sight while the drive password is set up; the answers stay. */
    hide: useCallback(() => setDestination((d) => ({ ...d, open: false })), []),
    close: useCallback(() => setDestination(NOTHING), []),
  };
}
