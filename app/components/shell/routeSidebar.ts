import { useEffect } from "react";
import { atom, useSetAtom } from "jotai";

/**
 * Which sidebar the app shell's sidebar slot shows.
 *
 * A route that brings its own sidebar declares it with `useRouteSidebar`
 * instead of drawing one itself, so the shell can fade the old sidebar out
 * and the new one in, in the same column. Every other route gets "main".
 * The components for each name live in `SidebarSlot`, which keeps this
 * module free of the sidebars' imports (a route layout imports it).
 */
export type RouteSidebar = "main" | "settings";

export const routeSidebarAtom = atom<RouteSidebar>("main");

/**
 * Shows `sidebar` in the shell while the calling route is mounted and
 * `active` is true; the main sidebar comes back when it unmounts.
 *
 * `active` lets a layout that only redirects (an old Settings section
 * link) leave the main sidebar alone, so it never paints the route's
 * sidebar on its way somewhere else.
 */
export function useRouteSidebar(sidebar: RouteSidebar, active = true): void {
  const setSidebar = useSetAtom(routeSidebarAtom);
  useEffect(() => {
    if (!active) return;
    setSidebar(sidebar);
    return () => setSidebar("main");
  }, [active, sidebar, setSidebar]);
}
