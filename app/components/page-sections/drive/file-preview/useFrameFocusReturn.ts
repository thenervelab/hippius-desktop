"use client";

import { useEffect, type RefObject } from "react";

/**
 * How long after the frame takes focus the host takes it back. The engine
 * updates `document.activeElement` only after dispatching `blur`, and the
 * delay lets the click's own default actions in the frame (caret placement,
 * double-click word selection) run first.
 */
const DEFAULT_FOCUS_RETURN_DELAY_MS = 120;

/**
 * Keeps the viewer's keyboard shortcuts (Escape, arrow keys) working after a
 * click inside a sandboxed preview frame. Keys typed while a `sandbox=""`
 * frame has focus go to the frame's document and never reach the viewer's
 * window listener, so focus is handed back to `hostRef` shortly after the
 * frame takes it.
 *
 * `window` `blur` is the only signal the parent gets for a press inside the
 * frame: the frame's `pointerdown` / `mouseup` go to the frame's own document,
 * and while a drag is in progress the frame holds the pointer, so the parent
 * sees no pointer event until after release. Waiting for a release is
 * therefore impossible, and it is also unnecessary: moving focus to the host
 * mid-drag does not end a text selection that started in the frame (checked
 * in Chromium and WebKit; the selection keeps following the pointer and is
 * drawn as inactive). The cost is that the selection is no longer the focused
 * one, so the system copy shortcut does not apply to it.
 *
 * Keyboard scrolling inside the frame is not available after the return, so
 * the host should own scrolling (`DocumentPreview`) or the frame scrolls by
 * wheel and scrollbar only (`HtmlPreview`).
 */
export function useFrameFocusReturn(
  hostRef: RefObject<HTMLElement | null>,
  { delayMs = DEFAULT_FOCUS_RETURN_DELAY_MS }: { delayMs?: number } = {},
): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onBlur = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        const host = hostRef.current;
        const active = document.activeElement;
        if (host && active instanceof HTMLIFrameElement && host.contains(active)) {
          host.focus({ preventScroll: true });
        }
      }, delayMs);
    };

    // Focus came back to the window some other way (e.g. a click on the host
    // chrome); nothing left to return.
    const onFocus = () => {
      clearTimeout(timer);
      timer = undefined;
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [hostRef, delayMs]);
}
