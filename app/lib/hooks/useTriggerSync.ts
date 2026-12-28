"use client";

import { useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";

/** Ask the engine for a sync cycle now. A refusal is only logged. */
export function useTriggerSync(): () => void {
  return useCallback(() => {
    invoke("trigger_sync_now").catch((err: unknown) =>
      console.warn("[useTriggerSync] trigger_sync_now failed:", err),
    );
  }, []);
}
