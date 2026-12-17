import { useLayoutEffect } from "react";

/**
 * How long the rest of a double click is waited for. Comfortably above the OS
 * double-click interval, which rarely exceeds 500ms.
 */
const FOLLOW_UP_WINDOW_MS = 600;

/**
 * Swallows the second half of a double click whose first click already changed
 * what is under the pointer: a folder navigated, a dialog opened or closed.
 *
 * The second press lands on whatever is there by then (the first row of the
 * folder just entered, the new dialog's backdrop or its Delete button) and
 * would act on that too. Only presses with `detail >= 2` are eaten, so a new
 * click still goes through.
 */
export function swallowDoubleClickTail() {
  until = performance.now() + FOLLOW_UP_WINDOW_MS;
  if (listening) return;
  listening = true;
  for (const type of ["mousedown", "mouseup", "click", "dblclick"] as const) {
    window.addEventListener(type, swallow, true);
  }
}

// One set of listeners and the time they are for, so nothing is left to undo.
let until = 0;
let listening = false;

function swallow(event: MouseEvent) {
  if (performance.now() > until) return;
  if (event.type !== "dblclick" && event.detail < 2) return;
  event.preventDefault();
  event.stopPropagation();
}

/**
 * For a dialog: the double click that opens it counts once. Not in the
 * dialog's auto focus handler, which a button with `autoFocus` skips.
 */
export function useOpensOnOneClick(open: boolean) {
  useLayoutEffect(() => {
    if (open) swallowDoubleClickTail();
  }, [open]);
}
