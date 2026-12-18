"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

export const DROP_FOLDER_NOT_FILE = "Only folders can be added here. Drop a folder, not a file.";
export const DROP_UNREADABLE_ITEM = "Could not read the dropped item. Try again.";
export const DROP_FIRST_FOLDER = "Only the first dropped folder will be used.";

/**
 * A folder dropped on the main window while a dialog that takes one is open:
 * exactly one directory. A file is refused and only the first of several
 * folders is used, each said in a toast.
 *
 * It hears the webview's own drag-drop event, which is this window's only: a
 * plain `listen("tauri://drag-drop")` also hears drops on the tray popover.
 * Registered only while `active`, so other surfaces keep their drops; the
 * dialog claims them from the page behind it itself (`useClaimOsDrops`).
 *
 * Returns whether something is being dragged over the window, for the drop
 * area's highlight.
 */
export function useDroppedFolder(active: boolean, onFolder: (path: string) => void): boolean {
  const [dragging, setDragging] = useState(false);
  const onFolderRef = useRef(onFolder);
  onFolderRef.current = onFolder;

  useEffect(() => {
    if (!active) {
      setDragging(false);
      return;
    }
    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const take = async (paths: string[]) => {
      if (paths.length === 0) return;
      const first = paths[0];
      try {
        const { stat } = await import("@tauri-apps/plugin-fs");
        const info = await stat(first);
        if (!info.isDirectory) {
          toast.error(DROP_FOLDER_NOT_FILE);
          return;
        }
      } catch (err) {
        console.error("[useDroppedFolder] stat failed:", err);
        toast.error(DROP_UNREADABLE_ITEM);
        return;
      }
      if (cancelled) return;
      if (paths.length > 1) toast.info(DROP_FIRST_FOLDER);
      onFolderRef.current(first);
    };

    void (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        if (cancelled) return;
        const un = await getCurrentWebview().onDragDropEvent((event) => {
          const payload = event.payload;
          if (payload.type === "enter") setDragging(true);
          else if (payload.type === "leave") setDragging(false);
          else if (payload.type === "drop") {
            setDragging(false);
            void take(payload.paths ?? []);
          }
        });
        if (cancelled) un();
        else unlisten = un;
      } catch (err) {
        console.error("[useDroppedFolder] could not listen for dropped folders:", err);
      }
    })();

    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, [active]);

  return dragging;
}
