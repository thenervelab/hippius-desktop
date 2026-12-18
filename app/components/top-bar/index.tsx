"use client";

import TopBarTitle from "./TopBarTitle";
import TopBarActions from "./TopBarActions";
import cn from "@/app/lib/utils/cn";
import { TITLEBAR_BAND_H_54 } from "@/app/lib/utils/platformChrome";

/**
 * The top bar of the shell's main column, beside the sidebar slot: the
 * sidebar toggle and the page title on the left, the page-wide actions on
 * the right. The whole band is a window drag region, level with the
 * sidebar slot's title band so the two read as one strip. The macOS window
 * buttons sit inside the sidebar in both its widths (the rail is wide enough
 * for them, `shell/sidebarWidth.ts`), so the bar never makes room for them.
 */
const TopBar = () => {
  return (
    <header
      data-tauri-drag-region
      className={cn(
        "relative z-40 flex w-full shrink-0 select-none items-center justify-between gap-3 bg-transparent px-3",
        TITLEBAR_BAND_H_54,
      )}
    >
      <div className="flex min-w-0 items-center" data-tauri-drag-region>
        <TopBarTitle />
      </div>
      <div className="flex shrink-0 items-center">
        <TopBarActions />
      </div>
    </header>
  );
};

export default TopBar;
