"use client";

import { useState } from "react";
import { X } from "lucide-react";
import { dismissCaptureCamera, setCaptureCameraSize, type CaptureCameraState } from "@/app/lib/tauri/capture";
import { sizeControls, type RoundSize } from "@/app/lib/capture/cameraSizes";
import { GLASS_FOCUS } from "@/app/lib/capture/glass";
import { CameraStrip } from "@/app/components/capture/CameraStrip";
import { SizeGlyph } from "@/app/components/capture/SizeGlyph";
import { cameraCloseLabel } from "./cameraDevices";

const TIP_ID = "camera-strip-tip";

/**
 * The bubble's own strip while choosing: its sizes, and a × that turns the
 * camera off. Always in the page, faded out until the pointer or keyboard
 * focus is on it, so Tab reaches it.
 */
export function BubbleStrip({
  camera,
  lastRound,
  hovered,
}: {
  camera: CaptureCameraState;
  /** The round size from before full size, for "Exit full size". */
  lastRound: RoundSize;
  hovered: boolean;
}) {
  /** The button under the pointer or focus, named above the strip. */
  const [tip, setTip] = useState<string | null>(null);
  const controls = sizeControls(camera.size, lastRound);
  // The Tab stop: the size shown now, or the full-size toggle while full.
  const focusIndex = Math.max(
    0,
    controls.findIndex((c) => c.pressed || c.icon === "exitFull"),
  );
  const named = (label: string) => ({
    "aria-label": label,
    onMouseEnter: () => setTip(label),
    onMouseLeave: () => setTip(null),
    onFocus: () => setTip(label),
    onBlur: () => setTip(null),
  });

  return (
    <div
      className={`absolute left-1/2 z-10 flex -translate-x-1/2 flex-col items-center gap-1 ${
        camera.size === "full" ? "bottom-3" : "bottom-[14%]"
      }`}
    >
      <CameraStrip
        label="Camera size"
        tip={tip}
        tipId={TIP_ID}
        className={`transition-opacity duration-150 motion-reduce:transition-none ${
          hovered ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0 focus-within:pointer-events-auto focus-within:opacity-100"
        }`}
      >
        {controls.map((c, i) => (
          <button
            key={c.key}
            type="button"
            aria-pressed={c.pressed}
            aria-describedby={tip === c.label ? TIP_ID : undefined}
            {...named(c.label)}
            // One Tab stop into the strip; the arrows move along it.
            tabIndex={i === focusIndex ? 0 : -1}
            onClick={() => void setCaptureCameraSize(c.target).catch(() => undefined)}
            className={`grid size-7 place-items-center rounded-full transition-colors ${GLASS_FOCUS} ${
              c.pressed ? "bg-white/25" : "hover:bg-white/15"
            }`}
          >
            <SizeGlyph icon={c.icon} />
          </button>
        ))}
        <span aria-hidden className="mx-0.5 h-4 w-px bg-white/25" />
        <button
          type="button"
          {...named(cameraCloseLabel(camera))}
          tabIndex={-1}
          onClick={() => void dismissCaptureCamera().catch(() => undefined)}
          className={`grid size-7 place-items-center rounded-full hover:bg-white/15 ${GLASS_FOCUS}`}
        >
          <X className="size-3.5" aria-hidden />
        </button>
      </CameraStrip>
    </div>
  );
}
