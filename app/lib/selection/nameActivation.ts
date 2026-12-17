import type { MouseEvent as ReactMouseEvent } from "react";

/**
 * How long after a name opens its item the rest of that gesture is swallowed.
 * Comfortably above the OS double-click interval, which rarely exceeds 500ms.
 */
const FOLLOW_UP_WINDOW_MS = 600;

/**
 * Swallows the second half of a double click that started on a name.
 *
 * The first click already opened the item: a folder navigated, or the viewer
 * came up. The second press lands on whatever is under the pointer by then,
 * often the first row of the folder just entered, and would open that too.
 * Only presses with `detail >= 2` are eaten, so a new click still goes through.
 */
function swallowDoubleClickTail() {
  const swallow = (event: MouseEvent) => {
    if (event.type !== "dblclick" && event.detail < 2) return;
    event.preventDefault();
    event.stopPropagation();
  };
  const types = ["mousedown", "mouseup", "click", "dblclick"] as const;
  types.forEach((type) => window.addEventListener(type, swallow, true));
  window.setTimeout(() => {
    types.forEach((type) => window.removeEventListener(type, swallow, true));
  }, FOLLOW_UP_WINDOW_MS);
}

/**
 * The handlers of a file's or folder's name: one click opens it, and stops
 * there so the row is not picked as well. A Shift, Cmd or Ctrl click is left
 * to the row, which picks with it. The Drive web app's rule, so both act the
 * same. Enter and Space (`detail` 0) open like a click.
 */
export function nameActivation(open: () => void) {
  return {
    onClick: (event: ReactMouseEvent) => {
      // A link must not open a window of its own for them either.
      event.preventDefault();
      if (event.shiftKey || event.metaKey || event.ctrlKey) return;
      event.stopPropagation();
      if (event.detail > 1) return;
      if (event.detail === 1) swallowDoubleClickTail();
      open();
    },
    onDoubleClick: (event: ReactMouseEvent) => {
      event.preventDefault();
      event.stopPropagation();
    },
  };
}
