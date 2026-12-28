"use client";

import { useLayoutEffect, useRef } from "react";

/** Between the card and the bottom of the window, as on its other sides. */
const GAP_PX = 12;
/** Less room than this is no place to scroll in: the page scrolls instead. */
const LEAST_BODY_PX = 240;

const scrollerOf = (start: HTMLElement): HTMLElement | null => {
  for (let el = start.parentElement; el; el = el.parentElement) {
    const { overflowY } = window.getComputedStyle(el);
    if (overflowY === "auto" || overflowY === "scroll") return el;
  }
  return null;
};

/**
 * How tall the card's body may be so the card ends inside the window, or null
 * to leave it as tall as its rows. `top` is where the card starts in the page,
 * `chrome` everything in it that is not the body.
 */
export function bodyLimit(view: { height: number; top: number; chrome: number }): number | null {
  const room = Math.floor(view.height - view.top - view.chrome - GAP_PX);
  return view.height > 0 && room >= LEAST_BODY_PX ? room : null;
}

/**
 * Keeps the files card inside the window: its body gets a greatest height,
 * measured from what is above it on the page (a banner coming or going, a
 * toolbar that wrapped), and scrolls past that.
 */
export function useFitToWindow() {
  const panelRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const body = bodyRef.current;
    const scroller = panel ? scrollerOf(panel) : null;
    if (!panel || !body || !scroller) return;

    const measure = () => {
      const top =
        panel.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      const limit = bodyLimit({
        height: scroller.clientHeight,
        top,
        chrome: panel.offsetHeight - body.offsetHeight,
      });
      const next = limit === null ? "" : `${limit}px`;
      if (body.style.maxHeight !== next) body.style.maxHeight = next;
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;
    // The window, and everything stacked above the card on the way up.
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    for (let el: HTMLElement | null = panel; el && el !== scroller; el = el.parentElement) {
      observer.observe(el);
      for (let before = el.previousElementSibling; before; before = before.previousElementSibling) {
        observer.observe(before);
      }
    }
    return () => observer.disconnect();
  }, []);

  return { panelRef, bodyRef };
}
