"use client";

import { useLayoutEffect, useRef, useState } from "react";

/** Between the card and the bottom of the window, as `useFitToWindow` leaves. */
const GAP_PX = 12;
/** Card view: the grid's gap, until two lines of cards can be measured. */
const CARD_GAP_PX = 11;

/** What the measure needs of one drawn row or card. */
export interface EntryBox {
  top: number;
  bottom: number;
}

/**
 * Pure: how many entries the list should draw so the last one ends above
 * `limit` (a y in the same frame as the boxes), from the ones drawn now.
 *
 * Rows fit by their own bottoms. Room left under the last one is filled at
 * the measured pitch (one line of `columns` cards in card view), so a window
 * made taller grows the list in one pass. `last` is the pitch seen before,
 * for when only one line is drawn. Never fewer than `least`.
 */
export function entriesThatFit(
  boxes: readonly EntryBox[],
  limit: number,
  least: number,
  last: { pitch: number; columns: number } | null,
): { count: number; pitch: number; columns: number } | null {
  if (boxes.length === 0) return null;
  const firstTop = boxes[0].top;
  const columns = Math.max(1, boxes.filter((b) => Math.abs(b.top - firstTop) < 1).length);
  const nextLine = boxes.find((b) => b.top - firstTop >= 1);
  const pitch = nextLine
    ? nextLine.top - firstTop
    : (last?.pitch ?? boxes[0].bottom - boxes[0].top + (columns > 1 ? CARD_GAP_PX : 0));
  if (pitch <= 0) return null;

  let fit = 0;
  while (fit < boxes.length && boxes[fit].bottom <= limit + 0.5) fit++;
  if (fit === boxes.length) {
    // Every drawn entry fits: add the lines there is room for under them.
    const lastBottom = boxes[boxes.length - 1].bottom;
    const lines = Math.floor((limit - lastBottom + 0.5) / pitch);
    // An unfinished line of cards fills up first.
    const open = (columns - (boxes.length % columns)) % columns;
    fit = boxes.length + (lines > 0 ? open + lines * columns : 0);
  }
  return { count: Math.max(least, fit), pitch, columns };
}

/**
 * The Overview's Recent files draw only as many rows (or cards) as the
 * window has room for, with no scrolling inside the card or the page, and
 * count again whenever the window, the card or anything above it changes
 * size. `bodyRef` is the files card's body; the rows are found in it by
 * `data-drive-entry`, which every row and card carries.
 *
 * Returns how many to draw: `initial` until the first measure.
 */
export function useRowsThatFit(initial: number, least = 3) {
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const [count, setCount] = useState(initial);
  const lastRef = useRef<{ pitch: number; columns: number } | null>(null);
  const countRef = useRef(count);
  countRef.current = count;

  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body) return;
    let frame = 0;

    const measure = () => {
      frame = 0;
      const box = body.getBoundingClientRect();
      // The body's greatest height (`useFitToWindow`) ends the list; with
      // none (a window too short for it), the window's bottom does.
      const max = parseFloat(body.style.maxHeight);
      const limit = Number.isFinite(max) ? box.top + max : window.innerHeight - GAP_PX;
      const boxes = Array.from(body.querySelectorAll<HTMLElement>("[data-drive-entry]"), (el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom };
      });
      const next = entriesThatFit(boxes, limit, least, lastRef.current);
      if (!next) return;
      lastRef.current = { pitch: next.pitch, columns: next.columns };
      if (next.count !== countRef.current) setCount(next.count);
    };
    const later = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    // The body changes size when the window does (its greatest height) and
    // when the rows change; the style change is what `useFitToWindow` writes.
    const resize = new ResizeObserver(later);
    resize.observe(body);
    const mutate = new MutationObserver(later);
    mutate.observe(body, { attributes: true, attributeFilter: ["style"] });
    const rows = new MutationObserver(later);
    rows.observe(body, { childList: true, subtree: true });
    window.addEventListener("resize", later);
    return () => {
      resize.disconnect();
      mutate.disconnect();
      rows.disconnect();
      window.removeEventListener("resize", later);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [least]);

  return { bodyRef, count };
}
