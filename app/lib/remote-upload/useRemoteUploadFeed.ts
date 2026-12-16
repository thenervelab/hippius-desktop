"use client";

import { useEffect } from "react";
import { useSetAtom } from "jotai";

import { onTauriEvent } from "@/app/lib/utils/tauriListeners";
import {
  applyRemoteUpload,
  remoteUploadsAtom,
  type RemoteUploadProgress,
} from "./remoteUploadFeed";

/**
 * Keep {@link remoteUploadsAtom} in step with Rust.
 *
 * Mounted once at the app root, beside the sync snapshot listener — a
 * per-surface listener would mean the rows appear or vanish depending on
 * which page is open, and the widget is global.
 */
export function useRemoteUploadFeedListener() {
  const setUploads = useSetAtom(remoteUploadsAtom);

  useEffect(
    () =>
      onTauriEvent<RemoteUploadProgress>("remote_upload_progress", (event) => {
        setUploads((current) => applyRemoteUpload(current, event.payload));
      }),
    [setUploads],
  );
}
