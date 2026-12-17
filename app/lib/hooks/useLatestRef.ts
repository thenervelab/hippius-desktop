import { useRef, type RefObject } from "react";

/**
 * A ref holding what this render was given.
 *
 * Made for a table's columns. TanStack draws a column's `cell` as a component,
 * so new columns take every cell down and build it again, and the checkbox or
 * menu button in use loses the keyboard focus. Cells that read what changes
 * often (the ticked rows, the handlers) from here let the columns stay the
 * same. They still show the newest value: the table draws its cells each time
 * it renders.
 */
export function useLatestRef<T>(value: T): Readonly<RefObject<T>> {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}
