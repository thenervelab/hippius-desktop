"use client";

import { useState } from "react";
import { useAtomValue } from "jotai";
import { HippiusBrandMark } from "@/components/ui/HippiusBrandMark";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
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
  const collapsed = useAtomValue(sidebarCollapsedAtom);
  // The collapsed rail is narrower than the traffic lights, which fill it,
  // so on macOS the mark has no room there and is left out.
  const showMark = !(isMac && collapsed);

  return (
    <div
      data-tauri-drag-region
      className={cn(
        "flex w-full shrink-0 select-none items-center",
        TITLEBAR_BAND_H_54,
        titlebarClearanceClass(isMac),
      )}
    >
      {showMark ? (
        <div
          data-tauri-drag-region
          className="flex items-center gap-[8px] px-[4px] py-[5px]"
        >
          <HippiusBrandMark
            logoClassName="shrink-0"
            textClassName={cn(
              "overflow-hidden whitespace-nowrap transition-all duration-300 ease-in-out",
              collapsed
                ? "max-w-0 opacity-0 -ml-[8px]"
                : "max-w-[160px] opacity-100",
            )}
          />
        </div>
      ) : null}
    </div>
  );
};

export default TopBarLogoMenu;
