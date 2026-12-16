"use client";

import type { LogicalRect } from "@/app/lib/tauri/capture";
import { handlePoint, HANDLES, sizeLabel } from "@/app/lib/capture/areaSelection";

/** The eight handles round a drawn area. The page's own pointer handlers hit-test them, so they take no clicks. */
export function AreaHandles({ rect }: { rect: LogicalRect }) {
  return HANDLES.map((h) => {
    const p = handlePoint(rect, h);
    return (
      <span
        key={h}
        className="pointer-events-none absolute size-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.35)]"
        style={{ left: p.x, top: p.y }}
      />
    );
  });
}

/** An area's size, in the middle of the frame it is drawn inside. */
export function SizeBadge({ rect }: { rect: LogicalRect }) {
  return (
    <span className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-md bg-black/60 px-2 py-0.5 text-xs font-medium tabular-nums text-white">
      {sizeLabel(rect)}
    </span>
  );
}
