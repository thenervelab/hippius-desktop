"use client";

import { useEffect, type RefObject } from "react";
import { useAtom } from "jotai";

import { settingSpotlightAtom } from "./settingsSearchState";

/** How long a row stays lit after a search opened it; it then fades. */
export const SPOTLIGHT_MS = 1600;
/** How long to wait for a row that loads (the rows read from Rust) before giving up. */
export const SPOTLIGHT_WAIT_MS = 4000;

const FOCUSABLE =
  'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

/**
 * Brings a row into view, lights it up for a moment and puts the focus on
 * its control (or the row itself), so a keyboard or screen reader user lands
 * where the eye does. Returns what puts the light out early (for tests).
 */
export function spotlightSetting(row: HTMLElement): () => void {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  row.scrollIntoView?.({ block: "center", behavior: reduce ? "auto" : "smooth" });
  row.setAttribute("data-search-hit", "");
  // A set of choices takes the focus on the one that is chosen.
  const target =
    row.querySelector<HTMLElement>('[aria-pressed="true"]:not([disabled]), [aria-selected="true"]:not([disabled])') ??
    row.querySelector<HTMLElement>(FOCUSABLE);
  if (target) {
    target.focus({ preventScroll: true });
  } else {
    if (!row.hasAttribute("tabindex")) row.setAttribute("tabindex", "-1");
    row.focus({ preventScroll: true });
  }
  const timer = window.setTimeout(() => row.removeAttribute("data-search-hit"), SPOTLIGHT_MS);
  return () => {
    window.clearTimeout(timer);
    row.removeAttribute("data-search-hit");
  };
}

/**
 * The page's half of opening a search result: once the row a result named
 * is drawn under `root`, spotlight it. Rows that come from Rust appear a
 * moment after their section, so it looks for a while, then lets go.
 */
export function useSettingSpotlight(root: RefObject<HTMLElement | null>, ready: boolean) {
  const [spotlight, setSpotlight] = useAtom(settingSpotlightAtom);

  useEffect(() => {
    if (!spotlight || !ready) return;
    let frame = 0;
    const started = performance.now();
    const look = () => {
      const row = root.current?.querySelector<HTMLElement>(`[data-setting-id="${spotlight.id.replace(/["\\]/g, "\\$&")}"]`);
      if (row) {
        // Its light is not put out when the atom clears below: it fades on
        // its own timer.
        spotlightSetting(row);
        setSpotlight(null);
        return;
      }
      if (performance.now() - started > SPOTLIGHT_WAIT_MS) {
        setSpotlight(null);
        return;
      }
      frame = requestAnimationFrame(look);
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [spotlight, ready, root, setSpotlight]);
}
