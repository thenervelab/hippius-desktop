"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import { useAtom, useAtomValue } from "jotai";
import cn from "@/app/lib/utils/cn";
import Sidebar from "@/components/sidebar";
import SettingsSidebar from "@/components/sidebar/SettingsSidebar";
import SidebarFooter from "@/components/sidebar/SidebarFooter";
import TopBarLogoMenu from "@/components/top-bar/TopBarLogoMenu";
import { sidebarCollapsedAtom, shellSidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { routeSidebarAtom, type RouteSidebar } from "./routeSidebar";
import styles from "./SidebarSlot.module.css";
import { RAIL_W, SIDEBAR_W } from "./sidebarWidth";

/** How long the whole swap takes; matches SidebarSlot.module.css. */
export const SIDEBAR_SWAP_MS = 260;

/** Every sidebar a route can ask for, in the order their layers stack. */
const SIDEBARS: Record<RouteSidebar, React.ComponentType> = {
  main: Sidebar,
  settings: SettingsSidebar,
};
const SIDEBAR_ORDER: RouteSidebar[] = ["main", "settings"];

const AUTO_COLLAPSE_WIDTH = 1100;

/**
 * Effective viewport width for the auto-collapse decision.
 *
 * Zoom uses the native webview page zoom, which reflows the layout viewport, so
 * `window.innerWidth` ALREADY reports the zoomed-in (narrower) / zoomed-out
 * (wider) width — no manual division by the zoom factor. Dividing here (the old
 * root-font-size behaviour) double-counted the zoom and collapsed the rail far
 * too early when zoomed in.
 */
function getEffectiveWidth(): number {
  return window.innerWidth;
}

/**
 * Collapses the rail when the window narrows past `AUTO_COLLAPSE_WIDTH` and
 * expands it again on the way back, but only if it was this that collapsed
 * it. Lives in the slot, which is mounted for the whole session, so it works
 * whichever sidebar is showing (it used to sit in the main sidebar, which
 * stayed mounted under Settings only by rendering nothing there).
 */
function useAutoCollapse(paused: boolean): void {
  const [collapsed, setCollapsed] = useAtom(sidebarCollapsedAtom);
  const autoCollapsedRef = useRef(false);
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;

  useEffect(() => {
    // Settings never collapses, so the window narrowing there changes
    // nothing; on the way back the check below runs again for the new width.
    if (paused) return;
    let wasNarrow = getEffectiveWidth() < AUTO_COLLAPSE_WIDTH;

    const handleChange = () => {
      const isNarrow = getEffectiveWidth() < AUTO_COLLAPSE_WIDTH;
      if (isNarrow && !wasNarrow && !collapsedRef.current) {
        setCollapsed(true);
        autoCollapsedRef.current = true;
      } else if (!isNarrow && wasNarrow && autoCollapsedRef.current) {
        setCollapsed(false);
        autoCollapsedRef.current = false;
      }
      wasNarrow = isNarrow;
    };

    if (wasNarrow && !collapsedRef.current) {
      setCollapsed(true);
      autoCollapsedRef.current = true;
    }

    window.addEventListener("resize", handleChange);
    window.addEventListener("zoom-changed", handleChange);
    return () => {
      window.removeEventListener("resize", handleChange);
      window.removeEventListener("zoom-changed", handleChange);
    };
  }, [setCollapsed, paused]);
}

type SwapState = { shown: RouteSidebar; leaving: RouteSidebar | null };

/**
 * The left column of the app shell: the title band (traffic lights and the
 * brand) over whichever sidebar the route asked for (`useRouteSidebar`).
 *
 * The column is fixed, out of the page's flow, and animates only its width;
 * the main column moves with it by a transform (`MainColumn`), so a collapse
 * never reflows the page on every frame.
 *
 * The account and the version (`SidebarFooter`) sit at the foot of the
 * column, under whichever sidebar is shown, and are not part of the swap: they
 * stay exactly where they are when Settings opens or closes.
 *
 * A swap keeps the old sidebar mounted for `SIDEBAR_SWAP_MS` while it fades
 * out and the new one fades in after it. Each sidebar is keyed by its name, so the
 * main sidebar keeps its state (open submenus, scroll) across a trip to
 * Settings and back within the fade.
 */
export default function SidebarSlot() {
  const requested = useAtomValue(routeSidebarAtom);
  useAutoCollapse(requested === "settings");
  const collapsed = useAtomValue(shellSidebarCollapsedAtom);

  const [swap, setSwap] = useState<SwapState>({ shown: requested, leaving: null });
  // Adjusted during render, not in an effect: an effect would commit one
  // frame with the old sidebar already unmounted, so it could not fade out.
  if (swap.shown !== requested) {
    setSwap({ shown: requested, leaving: swap.shown });
  }

  useEffect(() => {
    if (!swap.leaving) return;
    const timer = window.setTimeout(
      () => setSwap((s) => ({ shown: s.shown, leaving: null })),
      SIDEBAR_SWAP_MS,
    );
    return () => window.clearTimeout(timer);
  }, [swap.leaving, swap.shown]);

  const layers = SIDEBAR_ORDER.filter((name) => name === swap.shown || name === swap.leaving);

  return (
    <div
      data-testid="sidebar-slot"
      data-collapsed={collapsed || undefined}
      className={cn(
        // Animate ONLY width. `transform-gpu` promotes this fixed,
        // transparent column onto its own compositor layer so the page
        // behind it is not repainted on every frame of the slide.
        // On the chrome layer: over the page, under every dialog's backdrop.
        "fixed inset-y-0 left-0 z-chrome flex flex-col overflow-hidden bg-transparent transition-[width] duration-300 ease-in-out transform-gpu motion-reduce:transition-none",
        collapsed ? RAIL_W : SIDEBAR_W,
      )}
    >
      {/* The content is laid out at the width it is going to, never at the
          width of a frame: the column only uncovers or clips it while it
          slides, so no label is squeezed, cut short or moved on the way.
          It fades in at its new width; the classes swap names so each
          toggle plays the fade again. */}
      <div
        data-testid="sidebar-slot-content"
        className={cn(
          "flex h-full shrink-0 flex-col",
          collapsed ? cn(RAIL_W, styles.toRail) : cn(SIDEBAR_W, styles.toFull),
        )}
      >
        <TopBarLogoMenu />
        <div className="relative min-h-0 flex-1">
          {layers.map((name) => {
            const SidebarComponent = SIDEBARS[name];
            const leaving = name !== swap.shown;
            return (
              <div
                key={name}
                aria-hidden={leaving || undefined}
                inert={leaving}
                className={cn(
                  "absolute inset-0 flex flex-col",
                  leaving && cn(styles.leave, "pointer-events-none z-[1]"),
                  !leaving && swap.leaving !== null && styles.enter,
                )}
              >
                {/* The Settings sidebar reads the URL's search params, which
                    needs a Suspense boundary in a static export. */}
                <Suspense>
                  <SidebarComponent />
                </Suspense>
              </div>
            );
          })}
        </div>
        <SidebarFooter collapsed={collapsed} />
      </div>
    </div>
  );
}
