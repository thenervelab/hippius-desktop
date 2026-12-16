import { useEffect, useState } from "react";

/** How many bars of one width fit in a row with about `gap` between them. */
export function barsThatFit(rowWidth: number, barWidth: number, gap: number): number {
  return Math.max(1, Math.floor((rowWidth + gap) / (barWidth + gap)));
}

/**
 * A row of bars of one fixed width: as many as the row has room for, with the
 * few pixels left over shared out between them. `fallback` is the count until
 * the row has been measured.
 */
export function useBarRow(barWidth: number, gap: number, fallback: number) {
  // State, not a ref object: the row can mount long after this hook did.
  const [row, ref] = useState<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!row) return;
    const measure = () => setWidth(row.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [row]);

  const count = width > 0 ? barsThatFit(width, barWidth, gap) : fallback;
  const spread = width > 0 && count > 1 ? (width - count * barWidth) / (count - 1) : gap;
  return { ref, count, gap: spread };
}
