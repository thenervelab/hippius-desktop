"use client";

import { useState } from "react";
import { useAtomValue } from "jotai";
import { HippiusFlatLogo } from "@/components/ui/icons";
import { shellSidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import cn from "@/app/lib/utils/cn";
import { TITLEBAR_BAND_H_54, titlebarClearanceClass } from "@/app/lib/utils/platformChrome";

// The title band at the top of the shell's sidebar slot (`SidebarSlot`): a
// window drag region holding the macOS traffic lights and the Hippius brand
// mark. The account menu (Update App / Settings / Sign out) lives on the
// bottom-left profile row (`ProfileCard`), so this is a static logo.
const TopBarLogoMenu = () => {
  const [isMac] = useState(() => {
    if (typeof navigator === "undefined") return false;
    const platform = (navigator.platform || "").toLowerCase();
    const ua = (navigator.userAgent || "").toLowerCase();
    return platform.includes("mac") || ua.includes("mac os");
  });
  const collapsed = useAtomValue(shellSidebarCollapsedAtom);
  // On macOS the window buttons fill the rail's top row, so the mark is left
  // out there; elsewhere the rail keeps it, centred.
  const showMark = !(isMac && collapsed);

  return (
    <div
      data-tauri-drag-region
      className={cn(
        "flex w-full shrink-0 select-none items-center",
        TITLEBAR_BAND_H_54,
        collapsed && !isMac ? "justify-center" : titlebarClearanceClass(isMac),
      )}
    >
      {showMark ? (
        <div
          data-tauri-drag-region
          className={cn("flex items-center py-[5px]", collapsed ? "gap-0" : "gap-[8px] px-[4px]")}
        >
          {/* A blue tile with the white mark, as in the design. */}
          <span className="flex size-6 shrink-0 items-center justify-center rounded-[6px] bg-drive-accent text-drive-on-accent">
            <HippiusFlatLogo aria-hidden className="h-[14px] w-4" />
          </span>
          <span
            className={cn(
              "flex items-baseline gap-1.5 overflow-hidden whitespace-nowrap transition-all duration-300 ease-in-out",
              collapsed
                ? "max-w-0 opacity-0"
                : "max-w-[160px] opacity-100",
            )}
          >
            <span className="text-[15.65px] font-medium leading-5 text-drive-text">
              Hippius
            </span>
            <span className="font-mono text-[12.17px] font-medium uppercase leading-4 text-drive-wordmark">
              Drive
            </span>
          </span>
        </div>
      ) : null}
    </div>
  );
};

export default TopBarLogoMenu;
