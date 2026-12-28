import { useCallback, useEffect, useState } from "react";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { getFileUrl } from "@/app/lib/utils/fileUrlResolver";

/** A video that neither loads nor fails within this long shows its icon. */
export const VIDEO_THUMBNAIL_TIMEOUT_MS = 15_000;

interface Result {
  /** Which file this answer is for, so a card given another file starts over. */
  key: string;
  url: string | null;
  failed: boolean;
}

/**
 * A frame of a local video for its card, read by the WebView from the file on
 * disk. A cloud-only video has no frame (a whole video is not downloaded for
 * a picture) and reads as failed, so the card shows the file's icon.
 *
 * One attempt per file. The attempt's own variables, not React state, say
 * when it is over, so the timeout is never cleared by a re-render, and the
 * video element is let go of on every outcome and when the card goes.
 */
export function useVideoThumbnail(file: FormattedUserFile, enabled: boolean) {
  const key = `${file.arionHash}-${file.name}`;
  const [result, setResult] = useState<Result | null>(null);
  const current = result?.key === key ? result : null;
  const settled = current !== null;
  const source = file.source;

  useEffect(() => {
    if (!enabled || settled) return;
    const finish = (url: string | null) => setResult({ key, url, failed: url === null });

    const { url: localUrl, isLocal } = getFileUrl({ source });
    if (!isLocal || !localUrl) {
      finish(null);
      return;
    }

    let over = false;
    const video = document.createElement("video");
    const release = () => {
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
      video.removeAttribute("src");
      video.load();
    };
    const end = (url: string | null) => {
      if (over) return;
      over = true;
      window.clearTimeout(timer);
      release();
      finish(url);
    };
    const timer = window.setTimeout(() => end(null), VIDEO_THUMBNAIL_TIMEOUT_MS);

    video.preload = "metadata";
    video.onloadedmetadata = () => {
      try {
        video.currentTime = Math.min(1, video.duration * 0.25);
      } catch {
        end(null);
      }
    };
    video.onseeked = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 300;
        canvas.height = video.videoHeight || 200;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          end(null);
          return;
        }
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        end(canvas.toDataURL("image/jpeg"));
      } catch {
        end(null);
      }
    };
    video.onerror = () => end(null);
    video.src = localUrl;

    return () => {
      if (over) return;
      over = true;
      window.clearTimeout(timer);
      release();
    };
  }, [key, source, enabled, settled]);

  /** The frame was made but the `<img>` could not show it. */
  const markFailed = useCallback(() => setResult({ key, url: null, failed: true }), [key]);

  return {
    url: current?.url ?? null,
    failed: current?.failed ?? false,
    loading: enabled && !settled,
    markFailed,
  };
}
