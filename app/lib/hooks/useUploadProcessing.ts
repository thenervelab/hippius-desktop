"use client";

import { useEffect } from "react";
import { toast } from "sonner";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";

/**
 * The id of the "Adding ..." toast. The upload code shows it, with the file
 * names it knows; this hook takes it away. One id, so there is one toast.
 */
export const UPLOAD_PROCESSING_TOAST_ID = "hcfs-upload-processing";

interface UploadProcessingPayload {
  active: boolean;
  pendingFiles: number;
}

/**
 * Takes the "Adding ..." toast away once Rust says the sync cycle for the
 * upload has started, when the sync widget has the files to show.
 */
export function useUploadProcessing() {
  useEffect(() => {
    const stop = onTauriEvent<UploadProcessingPayload>("hcfs_upload_processing", (e) => {
      if (!e.payload.active) toast.dismiss(UPLOAD_PROCESSING_TOAST_ID);
    });
    return () => {
      stop();
      // Nobody would be left to take it away.
      toast.dismiss(UPLOAD_PROCESSING_TOAST_ID);
    };
  }, []);
}
