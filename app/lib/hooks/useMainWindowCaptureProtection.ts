import { useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";

/**
 * Keeps the main window out of screenshots and screen sharing while a
 * recovery phrase or a revealed password is on screen (F-26). Rust owns the
 * state (`capture/main_window_protection.rs`): each mounted surface is one
 * holder, and the window stays protected while any holder wants it.
 */

interface CaptureProtectionStatus {
  protected: boolean;
  supported: boolean;
}

/**
 * One id per load of this page. A reload never runs the old page's cleanup,
 * so Rust drops the holders of any earlier page on the first call from a
 * new one.
 */
const PAGE_ID =
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;

let nextHolder = 0;

// Calls go out one after another: Tauri may run two async commands in either
// order, and an "off" overtaking its own "on" would leave the window
// protected with nothing on screen to turn it off.
let queue: Promise<unknown> = Promise.resolve();
let reportedUnsupported = false;

function send(holder: string, protect: boolean): Promise<void> {
  const call = queue.then(async () => {
    try {
      // A string literal, so the IPC contract test sees this call: a renamed
      // command would otherwise only show up as a warning at runtime.
      const status = await invoke<CaptureProtectionStatus>(
        "set_main_window_capture_protected",
        {
          page: PAGE_ID,
          holder,
          protected: protect,
        }
      );
      if (protect && status && !status.supported && !reportedUnsupported) {
        reportedUnsupported = true;
        console.info(
          "[capture-protection] this platform cannot hide the window from screen capture"
        );
      }
    } catch (err) {
      // Never blocks the reveal: the user still sees their phrase.
      console.warn(
        `[capture-protection] failed to turn ${protect ? "on" : "off"}:`,
        err
      );
    }
  });
  queue = call;
  return call;
}

/**
 * Drops every holder a previous load of the main window left behind and
 * turns protection off. Call once when the main window's app tree mounts.
 */
export function resetMainWindowCaptureProtection(): Promise<void> {
  return send("page-load", false);
}

/**
 * While `active` is true, the main window is excluded from screen capture.
 * Turned off again when `active` goes false and on unmount (including an
 * unmount caused by an error during render).
 */
export function useMainWindowCaptureProtection(active: boolean): void {
  const holder = useRef<string | null>(null);
  if (holder.current === null) holder.current = `holder-${++nextHolder}`;

  useEffect(() => {
    if (!active) return;
    const id = holder.current as string;
    void send(id, true);
    return () => {
      void send(id, false);
    };
  }, [active]);
}

/** Test hook: waits for every queued call to settle. */
export function captureProtectionSettled(): Promise<unknown> {
  return queue;
}
