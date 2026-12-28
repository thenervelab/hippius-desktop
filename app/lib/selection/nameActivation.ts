import type { MouseEvent as ReactMouseEvent } from "react";

import { swallowDoubleClickTail } from "@/app/lib/utils/doubleClickTail";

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
