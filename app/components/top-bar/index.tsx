"use client";

import { useState } from "react";
import { useAtomValue } from "jotai";
import TopBarTitle from "./TopBarTitle";
import TopBarActions from "./TopBarActions";
import cn from "@/app/lib/utils/cn";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import {
  TITLEBAR_BAND_H_54,
  TOPBAR_CLEARANCE_MAC_COLLAPSED,
} from "@/app/lib/utils/platformChrome";

/**
 * The top bar of the shell's main column, beside the sidebar slot: the
 * sidebar toggle and the page title on the left, the page-wide actions on
 * the right. The whole band is a window drag region, level with the
 * sidebar slot's title band so the two read as one strip.
 */
const TopBar = () => {
  const [isMac] = useState(isMacPlatform);
  const collapsed = useAtomValue(sidebarCollapsedAtom);

  return (
    <header
      data-tauri-drag-region
      className={cn(
        "relative z-40 flex w-full shrink-0 select-none items-center justify-between gap-3 bg-transparent pr-3",
        TITLEBAR_BAND_H_54,
        isMac && collapsed ? TOPBAR_CLEARANCE_MAC_COLLAPSED : "pl-3",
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
