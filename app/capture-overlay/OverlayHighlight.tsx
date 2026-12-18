"use client";

import { Camera, Video } from "lucide-react";
import type { CaptureKind, CaptureWindowTarget, LogicalRect } from "@/app/lib/tauri/capture";
import { isRealDrag } from "@/app/lib/capture/areaSelection";
import { CAPTURE_ACCENT, GLASS_FOCUS } from "@/app/lib/capture/glass";
import { SizeBadge } from "@/app/components/capture/AreaSelection";

/** How far the overlay darkens what is not chosen. */
export const DIM = "rgba(0, 0, 0, 0.38)";

const LABEL =
  "absolute left-1/2 top-1/2 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-full text-sm font-medium text-white shadow-lg";

function KindIcon({ kind }: { kind: CaptureKind }) {
  const Icon = kind === "recording" ? Video : Camera;
  return <Icon className="size-4 shrink-0" />;
}

/**
 * The frame round `rect`: the drawn area with its size, or the window under
 * the pointer with its app's name. The words go while the capture is counted
 * down (`quiet`).
 */
export function SelectionFrame({
  rect,
  target,
  kind,
  quiet,
}: {
  rect: LogicalRect;
  /** The window `rect` frames; null for a drawn area. */
  target: CaptureWindowTarget | null;
  kind: CaptureKind;
  quiet: boolean;
}) {
  return (
    <div
      className="pointer-events-none absolute"
      style={{
        left: rect.x,
        top: rect.y,
        width: rect.width,
        height: rect.height,
        // The dim is a shadow spread from the selection, so everything
        // outside it darkens and the selection itself stays clear.
        boxShadow: `0 0 0 100vmax ${DIM}`,
        outline: target ? `2px solid ${CAPTURE_ACCENT}` : "1px dashed rgba(255,255,255,0.95)",
        background: target ? "rgba(49,103,221,0.16)" : "transparent",
      }}
    >
      {!quiet && !target && isRealDrag(rect) && <SizeBadge rect={rect} />}
      {!quiet && target && (
        <span className={`${LABEL} max-w-[80%] bg-black/75 px-3.5 py-2`}>
          <KindIcon kind={kind} />
          <span className="truncate">{target.appName || target.title || "Window"}</span>
        </span>
      )}
    </div>
  );
}

/** The display under the pointer, lit as the one a click (or Return) takes: a light tint as well as the frame. */
export function ScreenFrame({ kind, quiet }: { kind: CaptureKind; quiet: boolean }) {
  return (
    <div
      className="pointer-events-none absolute inset-0"
      style={{ outline: `3px solid ${CAPTURE_ACCENT}`, outlineOffset: -3, background: "rgba(49,103,221,0.08)" }}
    >
      {!quiet && (
        <span className={`${LABEL} bg-black/70 px-4 py-2`}>
          <KindIcon kind={kind} />
          {kind === "recording" ? "Click to record this screen" : "Click to capture this screen"}
        </span>
      )}
    </div>
  );
}

/** The count, centred on `at`. Clicking it goes at once, as Return does. */
export function CountdownButton({
  count,
  kind,
  enterKey,
  at,
  onSkip,
}: {
  count: number;
  kind: CaptureKind;
  enterKey: string;
  at: { left: number | string; top: number | string };
  onSkip: () => void;
}) {
  const now = `${kind === "recording" ? "Record" : "Capture"} now`;
  return (
    <button
      type="button"
      aria-label={now}
      title={`${now} (${enterKey})`}
      onClick={onSkip}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      className={`absolute grid size-24 -translate-x-1/2 -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-black/60 text-5xl font-semibold tabular-nums text-white hover:bg-black/75 ${GLASS_FOCUS}`}
      style={at}
    >
      <span aria-hidden>{count}</span>
    </button>
  );
}
