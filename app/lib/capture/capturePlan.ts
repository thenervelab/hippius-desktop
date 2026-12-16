import { useCallback } from "react";
import {
  CAPTURE_PLAN_CHANGED_EVENT,
  getCapturePlanStatus,
  retryCapturePlan,
  type CapturePlanStatus,
} from "@/app/lib/tauri/capture";
import { useRustState } from "./useRustState";

/**
 * The capture session's plan read, as Rust reports it
 * (`capture_plan_status`, then `capture_plan_changed`). Rust decides what
 * the plan allows and words every line; this only follows it.
 */

/** What the bar shows before Rust has answered: nothing can start yet. */
export const PLAN_UNKNOWN: CapturePlanStatus = { state: "checking", message: null, action: null };

/** Whether the bar's Capture / Record may be pressed. */
export function planAllowsCapture(status: CapturePlanStatus): boolean {
  return status.state === "ready";
}

/** Follow the plan read for as long as the bar is up; `retry` asks Rust to read it again. */
export function useCapturePlan(): { status: CapturePlanStatus; retry: () => void } {
  const { value, set, answer } = useRustState(getCapturePlanStatus, CAPTURE_PLAN_CHANGED_EVENT);
  const retry = useCallback(() => {
    set(PLAN_UNKNOWN);
    void answer(retryCapturePlan()).catch(() => undefined);
  }, [set, answer]);
  return { status: value ?? PLAN_UNKNOWN, retry };
}
