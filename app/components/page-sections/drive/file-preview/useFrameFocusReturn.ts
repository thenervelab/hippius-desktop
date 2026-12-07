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
 * How long focus stays lent to a frame after Cmd or Ctrl goes down, so the
 * shortcut's second key (C to copy, A to select all) can follow. The parent
 * sees no key events while the frame has focus, so it cannot tell when the
 * shortcut is finished; this bound is what gives Escape and the arrow keys
 * back afterwards.
 */
const DEFAULT_SHORTCUT_LEND_MS = 2000;

function isShortcutModifier(event: KeyboardEvent): boolean {
  return event.key === "Meta" || event.key === "Control";
}

/**
 * Keeps the viewer's keyboard shortcuts (Escape, arrow keys) working after a
 * click inside a sandboxed preview frame, without breaking copy.
 *
 * Keys typed while a `sandbox=""` frame has focus go to the frame's document
 * and never reach the viewer's window listener, so focus is handed back to
 * `hostRef` shortly after the frame takes it. `window` `blur` is the only
 * signal the parent gets for a press inside the frame: the frame's pointer
 * events go to the frame's own document. Moving focus to the host does not
 * clear a text selection made in the frame; it stays, drawn as inactive.
 *
 * Copy is the catch. The frame is an opaque origin, so the parent cannot read
 * its selection, and the engines copy only from the focused frame: refocusing
 * the frame inside the `c` keydown is too late (checked in Chromium). So when
 * Cmd or Ctrl goes down while the host has focus, focus is lent back to the
 * frame that was last clicked. Focusing a frame makes its kept selection the
 * active one again, the shortcut's next key lands in the frame and the
 * engine's own copy runs there (on macOS the Edit menu's Copy acts on the
 * focused frame too). The host takes focus back after `lendMs`.
 *
 * The sandbox stays fully strict: nothing here needs the frame to run script
 * or share the app's origin.
 *
 * Keyboard scrolling inside the frame is not available after the return, so
 * the host should own scrolling (`DocumentPreview`) or the frame scrolls by
 * wheel and scrollbar only (`HtmlPreview`).
 */
export function useFrameFocusReturn(
  hostRef: RefObject<HTMLElement | null>,
  {
    delayMs = DEFAULT_FOCUS_RETURN_DELAY_MS,
    lendMs = DEFAULT_SHORTCUT_LEND_MS,
  }: { delayMs?: number; lendMs?: number } = {},
): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    /** The frame focus was last taken back from, which a shortcut lends it to. */
    let lastFrame: HTMLIFrameElement | null = null;
    /** Set while focus is lent, so the lend's own `blur` is not a click. */
    let lending = false;

    const returnFocusLater = (wait: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        lending = false;
        const host = hostRef.current;
        const active = document.activeElement;
        if (host && active instanceof HTMLIFrameElement && host.contains(active)) {
          lastFrame = active;
          host.focus({ preventScroll: true });
        }
      }, wait);
    };

    const onBlur = () => {
      returnFocusLater(lending ? lendMs : delayMs);
    };

    // Focus came back to the window some other way (e.g. a click on the host
    // chrome); nothing left to return.
    const onFocus = () => {
      clearTimeout(timer);
      timer = undefined;
      lending = false;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (!isShortcutModifier(event) || event.repeat) return;
      const host = hostRef.current;
      const frame = lastFrame;
      if (!host || !frame || !frame.isConnected || !host.contains(frame)) return;
      const active = document.activeElement;
      // Only from the host itself: a field elsewhere keeps its own shortcuts.
      if (active !== host) return;
      lending = true;
      frame.focus({ preventScroll: true });
      // Some engines move focus without a window `blur`; start the bound here
      // too so the host always gets focus back.
      returnFocusLater(lendMs);
    };

    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [hostRef, delayMs, lendMs]);
}
