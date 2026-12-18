import { useEffect, useState } from "react";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";
import type { RemoteUploadProgress } from "@/app/lib/remote-upload/remoteUploadFeed";
import type { FileProgress, SyncSnapshot } from "@/app/lib/types/syncSnapshot";

/**
 * The upload rows a card finds its own percent in: the last direct upload
 * Rust reported, and the sync engine's files. Listens only while `following`:
 * the card's window is prewarmed hidden at every capture start, and the sync
 * engine emits up to four snapshots a second, hundreds of rows each.
 */
export function useUploadProgress(following: boolean) {
  const [row, setRow] = useState<RemoteUploadProgress | null>(null);
  const [syncFiles, setSyncFiles] = useState<FileProgress[]>([]);
  useEffect(() => {
    if (!following) return;
    const unlisteners = [
      onTauriEvent<RemoteUploadProgress>("remote_upload_progress", (e) => setRow(e.payload)),
      onTauriEvent<SyncSnapshot>("sync_progress_snapshot", (e) => setSyncFiles(e.payload.files)),
    ];
    return () => {
      for (const stop of unlisteners) stop();
    };
  }, [following]);
  return { row, syncFiles };
}
