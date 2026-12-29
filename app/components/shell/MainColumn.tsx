"use client";

import { useEffect, useLayoutEffect, useRef } from "react";
import { useAtomValue } from "jotai";
import cn from "@/app/lib/utils/cn";
import { shellSidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { RAIL_ML, RAIL_WIDTH_CSS, SIDEBAR_ML, SIDEBAR_WIDTH_CSS } from "./sidebarWidth";

/**
 * Distance the column's left margin changes between the expanded sidebar and
 * the rail, as a CSS length. The rail's width depends on the zoom on macOS
 * (`sidebarWidth.ts`), so the distance is left to CSS to resolve rather than
 * measured, and the collapse/expand motion is still one GPU `transform`.
 */
export const COLLAPSE_SHIFT_CSS = `calc(${SIDEBAR_WIDTH_CSS} - ${RAIL_WIDTH_CSS})`;

/** CSS variable on <html> holding the content column's left edge. */
export const CONTENT_LEFT_VAR = "--app-content-left";

/**
 * `useLayoutEffect` on the server is a no-op that React warns about. The app is a
 * static export (client components are still prerendered in Node at build time),
 * so guard it. The FLIP below MUST run before paint, hence layout-effect not
 * effect.
 */
const useIsomorphicLayoutEffect =
  typeof window !== "undefined" ? useLayoutEffect : useEffect;

/**
 * The app shell's right-hand column: the top bar over the page and its side
 * panels, beside the fixed sidebar slot (`SidebarSlot`). It owns the margin
 * that clears the slot, so the top bar and the page move together when the
 * sidebar collapses.
 */
export default function MainColumn({ children }: { children: React.ReactNode }) {
  const collapsed = useAtomValue(shellSidebarCollapsedAtom);
  const columnRef = useRef<HTMLDivElement>(null);
  const prevCollapsed = useRef(collapsed);

  // Collapse/expand animation — FLIP, not a `margin-left` transition.
  //
  // The column's usable width changes with the sidebar, so animating
  // `margin-left` reflows this entire subtree (and re-runs every `@container`
  // query inside it) on EVERY frame of the 300ms. Instead the new margin (the
  // final layout) is applied synchronously this render; we then INVERT it with
  // a composited `translateX` so it visually starts where it was, and PLAY to
  // identity. The whole motion is a single GPU transform: zero per-frame
  // reflow, and the container width changes exactly once (at rest) instead of
  // every frame.
  //
  // The sidebar slot keeps animating its width (a small, layer-promoted
  // subtree), and shares this curve/duration, so the slot's right edge and the
  // column's left edge stay locked together throughout.
  useIsomorphicLayoutEffect(() => {
    if (prevCollapsed.current === collapsed) return;
    prevCollapsed.current = collapsed;

    const el = columnRef.current;
    if (!el) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    // collapsed → margin shrank, content moves left → start shifted right (+).
    // expanded  → margin grew,  content moves right → start shifted left  (−).
    const invert = collapsed ? COLLAPSE_SHIFT_CSS : `calc(-1 * ${COLLAPSE_SHIFT_CSS})`;

    el.style.transition = "none";
    el.style.transform = `translateX(${invert})`;
    el.style.willChange = "transform";
    // Force the inverted start position to commit before re-enabling the
    // transition, otherwise the browser coalesces both writes and nothing moves.
    void el.offsetWidth;
    el.style.transition = "";
    el.style.transform = "";

    const clear = () => {
      el.style.willChange = "";
      el.removeEventListener("transitionend", clear);
    };
    el.addEventListener("transitionend", clear);
    return () => {
      el.removeEventListener("transitionend", clear);
      el.style.willChange = "";
    };
  }, [collapsed]);

  // Where the content column starts, for what centres on it outside this
  // subtree: the toasts (`globals.css`), which portal onto <body>.
  useIsomorphicLayoutEffect(() => {
    const root = document.documentElement;
    root.style.setProperty(CONTENT_LEFT_VAR, collapsed ? RAIL_WIDTH_CSS : SIDEBAR_WIDTH_CSS);
  }, [collapsed]);
  useEffect(
    () => () => {
      document.documentElement.style.removeProperty(CONTENT_LEFT_VAR);
    },
    [],
  );

  return (
    <div
      ref={columnRef}
      className={cn(
        // The margin SNAPS to its final value each toggle (no transition on
        // it); the visible motion is the FLIP transform above, which is all
        // this element transitions.
        // One flat panel, flush to the window edge, with the top bar on it
        // (the design); the page below has no card of its own.
        "flex min-h-0 min-w-0 flex-1 flex-col bg-grey-light-200 transition-transform duration-300 ease-in-out dark:bg-black-900",
        // While the sidebar opens the column starts too far left, which bared
        // the wallpaper at the window's right edge. Its colour carries on past
        // that edge by at least as much as it moves (16.4375rem less the
        // 84px rail, 179px; less when the rail grows zoomed out).
        "shadow-[12.625rem_0_0_0_rgb(var(--grey-light-200))] dark:shadow-[12.625rem_0_0_0_rgb(var(--black-900))]",
        collapsed ? RAIL_ML : SIDEBAR_ML,
      )}
    >
      {children}
    </div>
  );
}
