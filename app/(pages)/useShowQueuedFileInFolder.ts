import { useCallback } from "react";
import { useAtomValue } from "jotai";

import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";
import { requestOpenDriveFolder } from "@/app/lib/drive/openDriveFolder";
import { capturesDriveFromStatus, syncQueueFolderRoute, type CapturesDrive } from "@/app/lib/drive/syncQueueLocation";
import { driveStatusesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import { getCaptureDriveStatus } from "@/app/lib/tauri/capture";

import type { FileProgress } from "../lib/types/syncSnapshot";

/**
 * Opens the page and folder a file is in, with the file pointed out: a row of
 * the sync queue, or of the Overview's Recent files. `path` is drive-relative.
 */
export function useShowQueuedFileInFolder(): (file: Pick<FileProgress, "label" | "path">) => void {
  const driveStatuses = useAtomValue(driveStatusesAtom);
  const captureAvailability = useCaptureAvailability();
  // Which page and folder the row's file is in (`syncQueueFolderRoute`): the
  // Captures page for the captures drive, else the Drive page. The captures
  // drive is asked of Rust at the click, so a folder moved a moment ago is
  // the one used; without capture (or an answer) every file opens on Drive.
  return useCallback(
    (file: Pick<FileProgress, "label" | "path">) => {
      if (!file.label) return;
      const captures: Promise<CapturesDrive | null> =
        captureAvailability === "unavailable"
          ? Promise.resolve(null)
          : Promise.resolve()
              .then(getCaptureDriveStatus)
              .then(capturesDriveFromStatus)
              .catch(() => null);
      void captures.then((capturesDrive) => {
        const url = syncQueueFolderRoute(file, { drives: driveStatuses, captures: capturesDrive });
        if (url) requestOpenDriveFolder(url);
      });
    },
    [driveStatuses, captureAvailability],
  );
}
