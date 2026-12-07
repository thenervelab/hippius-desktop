"use client";

import { useEffect, type RefObject } from "react";

/**
 * Settle delay before handing focus back to the host after an embedded frame
 * takes focus on `window` `blur`. Deferring slightly avoids stealing focus on
 * the synchronous `mousedown` turn while clicks and pointer interactions settle.
 */
const DEFAULT_FOCUS_RETURN_DELAY_MS = 120;

/**
 * Keeps the viewer's keyboard shortcuts and host scrolling working after a
 * click inside a sandboxed preview frame (e.g. `DocumentPreview`, where the
 * host `scrollRef` owns scrolling and the page iframes do not need focus).
 *
 * Do NOT attach this to a preview whose `<iframe>` itself is the scroll
 * container (such as `HtmlPreview`), because returning focus out of the iframe
 * prevents keyboard scrolling (`ArrowDown` / `PageDown` / `Space`) inside it.
 *
 * Tracks pointer presses on both pointer and mouse event families (WebKitGTK
 * omits mouse-driven Pointer Events) so focus is never stolen mid-drag — if
 * `blur` fires while a button is held down, focus returns once the pointer is
 * released.
 */
export function useFrameFocusReturn(
  hostRef: RefObject<HTMLElement | null>,
  { delayMs = DEFAULT_FOCUS_RETURN_DELAY_MS }: { delayMs?: number } = {},
): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pointerDown = false;
    let pendingReturn = false;

    const returnFocusToHost = () => {
      pendingReturn = false;
      const host = hostRef.current;
      const active = document.activeElement;
      if (host && active instanceof HTMLIFrameElement && host.contains(active)) {
        host.focus({ preventScroll: true });
      }
    };

    const onPointerDown = () => {
      pointerDown = true;
    };

    const onPointerRelease = () => {
      pointerDown = false;
      if (pendingReturn) {
        clearTimeout(timer);
        timer = undefined;
        returnFocusToHost();
      }
    };

    const onBlur = () => {
      // Engines update `document.activeElement` after dispatching `blur`, and
      // `blur` fires on `mousedown` rather than `mouseup`. Deferring by a short
      // settle window (and waiting for release if a drag is active) avoids
      // fighting drags while still returning focus so Escape / arrows work.
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        if (pointerDown) {
          pendingReturn = true;
          return;
        }
        returnFocusToHost();
      }, delayMs);
    };

    const onFocus = () => {
      clearTimeout(timer);
      timer = undefined;
      pendingReturn = false;
    };

    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("mousedown", onPointerDown, true);
    window.addEventListener("pointerup", onPointerRelease, true);
    window.addEventListener("pointercancel", onPointerRelease, true);
    window.addEventListener("mouseup", onPointerRelease, true);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);

    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("mousedown", onPointerDown, true);
      window.removeEventListener("pointerup", onPointerRelease, true);
      window.removeEventListener("pointercancel", onPointerRelease, true);
      window.removeEventListener("mouseup", onPointerRelease, true);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
    };
  }, [hostRef, delayMs]);
}
