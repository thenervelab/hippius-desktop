"use client";

import { Video, VideoOff } from "lucide-react";
import { GLASS_PLACEHOLDER } from "@/app/lib/capture/glass";
import { problemText, type CameraProblem } from "./cameraProblem";

/**
 * What the camera's frame shows in place of the picture. Every part is a
 * drag region, or lets the press through to one, so the camera can be moved
 * whatever it shows.
 */

/** Until the first frame, and while muted: a soft placeholder, never a black disc. The bubble is filmed, so it says nothing in words. */
export function StartingFace() {
  return (
    <div
      data-tauri-drag-region
      data-testid="camera-starting"
      aria-label="Starting camera"
      role="img"
      className={`absolute inset-0 grid place-items-center ${GLASS_PLACEHOLDER} animate-pulse motion-reduce:animate-none`}
    >
      <Video className="pointer-events-none size-6 text-white/60" aria-hidden />
    </div>
  );
}

/** Why there is no picture, and with `hint` what to do about it. */
export function ProblemFace({ problem, place, hint }: { problem: CameraProblem; place: string | undefined; hint: boolean }) {
  const asking = problem === "asking";
  const words = problemText(problem, place);
  const Icon = asking ? Video : VideoOff;
  return (
    <div
      data-tauri-drag-region
      data-testid="camera-problem"
      data-problem={problem}
      role="status"
      className={`flex h-full w-full flex-col items-center justify-center gap-1.5 ${GLASS_PLACEHOLDER} px-5 text-center leading-snug text-white/85 ${
        asking ? "animate-pulse motion-reduce:animate-none" : ""
      }`}
    >
      <Icon className="pointer-events-none size-6 text-white/75" aria-hidden />
      <span className="pointer-events-none text-[13px] font-medium">{words.title}</span>
      {hint && <span className="pointer-events-none text-[11px] text-white/70">{words.hint}</span>}
    </div>
  );
}

/** The recorder has the camera. This window is not filmed then, so it may say so in words. */
export function HandedOverFace({ frame }: { frame: string }) {
  return (
    <div
      data-tauri-drag-region
      data-testid="camera-handed-over"
      role="status"
      className={`flex flex-col items-center justify-center gap-2 overflow-hidden ${GLASS_PLACEHOLDER} px-4 text-center ring-2 ring-white/85 ${frame}`}
    >
      <span aria-hidden className="pointer-events-none flex items-center gap-2">
        <span className="size-2.5 rounded-full bg-drive-danger-solid" />
        <Video className="size-6 text-white/75" />
      </span>
      <span className="pointer-events-none text-[13px] font-medium leading-snug text-white/85">Recording your camera</span>
    </div>
  );
}
