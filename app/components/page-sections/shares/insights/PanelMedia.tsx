"use client";

import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { Maximize2 } from "lucide-react";
import { toast } from "sonner";

import { cn } from "@/lib/utils";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useThumbnail } from "@/app/lib/hooks/useThumbnail";
import { getFileUrl } from "@/app/lib/utils/fileUrlResolver";
import { openInDefaultApp } from "@/components/page-sections/drive/file-preview/previewBytes";
import { useVideoPlayback } from "@/components/page-sections/drive/file-preview/videoPlayback";
import {
  OPEN_CAPTURE,
  captureMediaKind,
  planPanelMedia,
  type CaptureMediaKind,
  type DriveLocation,
  type MediaPlan,
} from "./panelLinkMedia";
import { FILL, FOCUS, RING, SKELETON } from "./panelStyles";

/** Big enough for the panel's preview on a Retina screen, small enough to stay a thumbnail. */
export const PREVIEW_THUMB_MAX_DIM = 640;

/**
 * A picture of the capture for the panel. `ready` carries the URL to draw
 * (for a recording, the one it plays from: Rust's loopback stream on Linux,
 * where the WebView cannot play `asset://` media) and the file on disk for
 * "Open", when there is one. While the app is locked only the file on disk
 * is offered (`planPanelMedia`).
 */
export type PanelMediaState =
  | { status: "none" }
  | { status: "loading"; kind: CaptureMediaKind }
  | { status: "ready"; kind: CaptureMediaKind; url: string; localPath: string | null };

/**
 * Finds the capture's picture through the paths the app already has (see
 * `planPanelMedia`): the file on disk, Rust's drive lookup, or the Files
 * grid's thumbnailer. No object URLs are made here; the thumbnailer owns the
 * ones it makes. `source` must be rendered: it runs the thumbnailer only
 * when a screenshot is on the server alone.
 */
export function usePanelMedia({
  file,
  fileName,
  location,
  unlocked,
}: {
  file?: FormattedUserFile;
  fileName: string;
  location: DriveLocation | null;
  unlocked: boolean;
}): { media: PanelMediaState; source: React.ReactNode } {
  const kind = captureMediaKind(fileName);
  const local = file ? getFileUrl(file) : null;
  const pendingCloud = file?.syncStatus === "pending" && !!file.fileId;
  const onDisk = Boolean(local?.isLocal && local.url && !pendingCloud);
  const plan: MediaPlan = planPanelMedia({ mediaKind: kind, file, onDisk, location, unlocked });

  const resolved = useQuery({
    queryKey: ["insights-panel-media", plan.kind === "resolve" ? plan.location : null],
    queryFn: () =>
      plan.kind === "resolve"
        ? invoke<string | null>("resolve_drive_file_source", {
            label: plan.location.label,
            relativePath: plan.location.relativePath,
          })
        : Promise.resolve(null),
    enabled: plan.kind === "resolve",
    retry: false,
    staleTime: 60_000,
  });

  // The thumbnailer's answer: undefined while it works, null when it can't.
  const [cloud, setCloud] = useState<string | null | undefined>(undefined);
  const cloudFile = plan.kind === "cloudThumb" ? file : undefined;

  let localPath: string | null = null;
  let url: string | null = null;
  let pending = false;
  if (plan.kind === "disk" && file?.source) {
    localPath = file.source.replace(/\\/g, "/");
    url = local!.url;
  } else if (plan.kind === "resolve") {
    pending = resolved.isPending;
    const path = resolved.data ? resolved.data.replace(/\\/g, "/") : null;
    if (path) {
      localPath = path;
      url = convertFileSrc(path);
    }
  } else if (plan.kind === "cloudThumb") {
    pending = cloud === undefined;
    url = cloud ?? null;
  }

  // A recording plays from where Rust says (`video_playback_source`); no
  // decoder, or no answer, and the panel shows no picture.
  const { playback, failed } = useVideoPlayback(kind === "video" && localPath ? localPath : "");
  if (kind === "video" && url) {
    if (failed) url = null;
    else if (!playback) pending = true;
    else if (playback.kind === "stream") url = playback.url;
    else if (playback.kind !== "webview") url = null;
  }

  let media: PanelMediaState = { status: "none" };
  if (kind && pending) media = { status: "loading", kind };
  else if (kind && url) media = { status: "ready", kind, url, localPath };

  return {
    media,
    source: cloudFile ? <CloudThumbnail key={cloudFile.fileId} file={cloudFile} onUrl={setCloud} /> : null,
  };
}

/** Runs the Files grid's thumbnailer for a screenshot that is only on the server. */
function CloudThumbnail({ file, onUrl }: { file: FormattedUserFile; onUrl: (url: string | null | undefined) => void }) {
  const thumb = useThumbnail(file, { maxDim: PREVIEW_THUMB_MAX_DIM });
  const settled = !thumb.isLoading && (thumb.url !== null || thumb.error !== null);
  useEffect(() => {
    onUrl(settled ? thumb.url : undefined);
  }, [settled, thumb.url, onUrl]);
  return null;
}

/** The preview's frame: 16:10, rounded, with the panel's hairline as a ring. */
const FRAME = "aspect-[16/10] w-full rounded-[10px]";

/**
 * The capture in the panel's header: the screenshot, or the recording muted
 * with its controls (which also gives the panel its length), and "Open" to
 * see it full size in the computer's own viewer. A skeleton of the same size
 * while it loads; a file with no picture, or one that can't be drawn, takes
 * no room at all.
 */
export function MediaPreview({
  media,
  fileName,
  onDuration,
}: {
  media: PanelMediaState;
  fileName: string;
  onDuration?: (ms: number) => void;
}) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  if (media.status === "none") return null;
  if (media.status === "loading") {
    return <div aria-hidden data-testid="insights-preview-loading" className={cn(SKELETON, FRAME)} />;
  }
  if (media.url === failedUrl) return null;
  const { localPath } = media;
  return (
    <figure data-testid="insights-preview" className={cn("relative m-0 overflow-hidden", FRAME, FILL)}>
      {media.kind === "video" ? (
        <video
          src={media.url}
          controls
          muted
          playsInline
          preload="metadata"
          aria-label={`Preview of ${fileName}`}
          className="size-full object-contain"
          onLoadedMetadata={(e) => {
            const seconds = e.currentTarget.duration;
            if (Number.isFinite(seconds) && seconds > 0) onDuration?.(Math.round(seconds * 1000));
          }}
          onError={() => setFailedUrl(media.url)}
        />
      ) : (
        <img
          src={media.url}
          alt={`Preview of ${fileName}`}
          className="size-full object-contain"
          onError={() => setFailedUrl(media.url)}
        />
      )}
      <span aria-hidden className={cn("pointer-events-none absolute inset-0 rounded-[10px]", RING)} />
      {localPath && (
        <button
          type="button"
          aria-label={OPEN_CAPTURE}
          title={OPEN_CAPTURE}
          onClick={() => void openInDefaultApp(localPath).catch(() => toast.error("Couldn't open the file."))}
          className={cn(
            "absolute right-2 top-2 flex size-[30px] items-center justify-center rounded-[8px] bg-[#000]/55 text-drive-on-accent transition-colors hover:bg-[#000]/75",
            FOCUS,
          )}
        >
          <Maximize2 className="size-3.5" aria-hidden />
        </button>
      )}
    </figure>
  );
}
