import {
  getCaptureCameraContext,
  getCaptureState,
  type CaptureCameraState,
  type CapturePhase,
} from "@/app/lib/tauri/capture";
import { hasNewerSeq, useRustState } from "./useRustState";

const IDLE: CapturePhase = { phase: "idle" };

/** The capture session's phase, as Rust numbers and sends it; idle until it has answered. */
export function useCapturePhase(): CapturePhase {
  return useRustState(getCaptureState, "capture_state_changed", hasNewerSeq).value ?? IDLE;
}

/** Whether a recording is under way, paused included. */
export function isLive(phase: CapturePhase): phase is Extract<CapturePhase, { phase: "recording" | "paused" }> {
  return phase.phase === "recording" || phase.phase === "paused";
}

/** The camera window as Rust has it (shape, size, device); null until it has answered. */
export function useCaptureCamera(): CaptureCameraState | null {
  return useRustState(getCaptureCameraContext, "capture_camera_state").value;
}
