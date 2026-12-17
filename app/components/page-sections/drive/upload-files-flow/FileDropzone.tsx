"use client";

import {
  useState,
  useCallback,
  useEffect,
  FC,
} from "react";
import { FilePlus2 } from "lucide-react";
import { toast } from "sonner";
import { open } from "@tauri-apps/plugin-dialog";

import PickArea from "@/components/ui/PickArea";
import { getLastBrowseDirectory, saveLastBrowseDirectory } from "@/lib/utils/userPreferencesDb";
import { DROP_UNREADABLE } from "@/app/lib/drive/osDrop";
import { useClaimOsDrops } from "@/app/lib/drive/useOsDropTarget";

const FileDropzone: FC<{
  setFiles: (paths: string[]) => void;
}> = ({ setFiles }) => {
  const [isDragging, setIsDragging] = useState(false);
  // This dropzone takes the drop itself while its dialog is open; the
  // page's drop handler (`OsDropHost`) stands down.
  useClaimOsDrops(true);

  const handleSelectFiles = useCallback(async () => {
    try {
      const defaultPath = await getLastBrowseDirectory();
      const selected = await open({
        multiple: true,
        directory: false,
        defaultPath,
      });

      if (selected === null) {
        return; // User canceled the selection
      }

      // Handle both array of paths and single path
      const paths = Array.isArray(selected) ? selected : [selected];
      setFiles(paths);

      // Remember this directory for next time
      saveLastBrowseDirectory(paths[0], true);
    } catch (error) {
      console.error("File selection error:", error);
      toast.error("Failed to select files");
    }
  }, [setFiles]);

  // Listen to Tauri native drag-drop events for the dropzone.
  // `cancelled` guards against the async-await + effect-cleanup race
  // where an `await listen(...)` resolves after cleanup ran, leaking a
  // stale listener bound to a previous `setFiles` reference.
  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    const safePush = (un: () => void) => {
      if (cancelled) {
        un();
        return;
      }
      unlisteners.push(un);
    };

    (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        if (cancelled) return;

        const unDragEnter = await listen<{ paths: string[] }>(
          "tauri://drag-enter",
          () => {
            setIsDragging(true);
          }
        );
        safePush(unDragEnter);
        if (cancelled) return;

        const unDragOver = await listen(
          "tauri://drag-over",
          () => {
            // Keep showing drag state
          }
        );
        safePush(unDragOver);
        if (cancelled) return;

        const unDragDrop = await listen<{ paths: string[] }>(
          "tauri://drag-drop",
          async (event) => {
            setIsDragging(false);
            const paths = event.payload.paths;
            if (!paths || paths.length === 0) return;

            try {
              const { filterDroppedPaths } = await import("@/lib/utils/filterDroppedPaths");
              const { files, folders } = await filterDroppedPaths(paths);
              if (files.length === 0 && folders.length === 0) {
                toast.error(DROP_UNREADABLE);
                return;
              }
              if (folders.length > 0 && files.length === 0) {
                // Files-only zone — surface the mismatch.
                toast.error(
                  "Folders cannot be uploaded here. Use \"Upload folder\" instead.",
                  { duration: 5000 },
                );
                return;
              }
              if (folders.length > 0) {
                toast.info(
                  "Folders were skipped. Use \"Upload folder\" to upload a folder.",
                );
              }
              if (files.length > 0) {
                setFiles(files);
              }
            } catch (err) {
              console.error("[FileDropzone] Error checking paths:", err);
              // Fallback: pass all paths through — uploader will surface
              // per-path errors itself.
              setFiles(paths);
            }
          }
        );
        safePush(unDragDrop);
        if (cancelled) return;

        const unDragLeave = await listen(
          "tauri://drag-leave",
          () => {
            setIsDragging(false);
          }
        );
        safePush(unDragLeave);
      } catch (err) {
        console.error("[FileDropzone] Failed to register drag listeners:", err);
      }
    })();

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, [setFiles]);

  return (
    <PickArea
      icon={FilePlus2}
      label="Choose files, or drop them here"
      onPick={handleSelectFiles}
      dragging={isDragging}
    />
  );
};

export default FileDropzone;
