"use client";

import { useEffect, type RefObject } from "react";

/**
 * Keeps the viewer's keyboard shortcuts working after a click inside a
 * sandboxed preview frame.
 *
 * A click in a `sandbox=""` frame moves focus into a document with an opaque
 * origin, and key presses there never reach this window: Escape stopped
 * closing the viewer and the arrow keys stopped changing files once the user
 * had clicked or scrolled inside a Word or HTML preview. The frame runs no
 * script, so it cannot forward them either.
 *
 * The parent window gets `blur` when that happens; this hands focus straight
 * back to `hostRef` (which must be focusable, e.g. `tabIndex={-1}`) whenever
 * the newly focused element is a frame inside it. Mouse-wheel scrolling over
 * the frame is unaffected (it does not need focus). The cost is that keyboard
 * copy of text selected inside the frame does not apply, since the frame no
 * longer holds focus.
 */
export function useFrameFocusReturn(hostRef: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onBlur = () => {
      // Engines update `document.activeElement` after dispatching `blur`, so
      // the check runs on the next task.
      clearTimeout(timer);
      timer = setTimeout(() => {
        const host = hostRef.current;
        const active = document.activeElement;
        if (host && active instanceof HTMLIFrameElement && host.contains(active)) {
          host.focus({ preventScroll: true });
        }
      }, 0);
    };
    window.addEventListener("blur", onBlur);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", onBlur);
    };
  }, [hostRef]);
}
