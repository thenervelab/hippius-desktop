"use client";
import React from "react";
import DecryptingAnimation from "@/app/components/DecryptingAnimation";
import { APP_GROUND_CLASS } from "@/app/components/shell/appGround";
import { TITLEBAR_BAND_H_44 } from "@/app/lib/utils/platformChrome";
import cn from "@/app/lib/utils/cn";

export default function PageLoader({
  ringFill = "loop",
}: {
  // `"once"` makes the progress ring fill a single quick revolution and hold
  // full — used by the splash outro so it reads as "complete" instead of
  // looping. Defaults to the continuous loop used for ordinary page loads.
  ringFill?: "loop" | "once";
} = {}) {
  return (
    <div
      className={cn(
        "relative flex h-screen min-h-screen w-screen items-center justify-center",
        APP_GROUND_CLASS,
      )}
    >
      {/* It covers the whole window, so it brings its own strip to drag by. */}
      <div
        data-tauri-drag-region
        className={cn("absolute inset-x-0 top-0", TITLEBAR_BAND_H_44)}
      />
      <div role="status" aria-live="polite" className="flex flex-col items-center">
        <DecryptingAnimation ringFill={ringFill} />
      </div>
    </div>
  );
}
