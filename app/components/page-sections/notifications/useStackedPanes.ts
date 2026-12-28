import { RefObject, useLayoutEffect, useState } from "react";

/**
 * Whether the element is narrower than `below` px, followed as it resizes
 * (the window, or the sidebar opening and closing beside it). Measured on
 * the panel itself rather than the window, because the sidebar takes a
 * different share of the same window open and closed.
 */
export function useStackedPanes(ref: RefObject<HTMLElement | null>, below: number): boolean {
  const [stacked, setStacked] = useState(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const width = el.getBoundingClientRect().width;
      // Zero is "not laid out yet" (or hidden), not a narrow panel.
      if (width > 0) setStacked(width < below);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, below]);

  return stacked;
}
