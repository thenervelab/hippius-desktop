"use client";

import { useEffect, useState } from "react";
import { BrandTile } from "@/components/auth/AuthCard";
import { cn } from "@/app/lib/utils";
import {
  TITLEBAR_BAND_H_44,
  titlebarClearanceClass,
} from "@/app/lib/utils/platformChrome";

/**
 * The title band of the sign-in and first-run screens: a window drag region
 * holding the macOS traffic lights and the brand, like the app's own
 * (`TopBarLogoMenu`).
 */
const AuthTitleBar = () => {
  const [isMac, setIsMac] = useState(false);

  useEffect(() => {
    if (typeof navigator === "undefined") return;
    const platform = (navigator.platform || "").toLowerCase();
    const ua = (navigator.userAgent || "").toLowerCase();
    setIsMac(platform.includes("mac") || ua.includes("mac os"));
  }, []);

  return (
    <div
      data-tauri-drag-region
      className={cn(
        "relative z-10 flex items-center w-full select-none shrink-0",
        TITLEBAR_BAND_H_44,
        titlebarClearanceClass(isMac),
      )}
    >
      <div className="pointer-events-none flex items-center gap-2 px-1 py-[5px]">
        <BrandTile />
        <span className="flex items-baseline gap-1.5 whitespace-nowrap">
          <span className="text-[15.65px] font-medium leading-5 text-drive-text">
            Hippius
          </span>
          <span className="font-mono text-[12.17px] font-medium uppercase leading-4 text-drive-wordmark">
            Drive
          </span>
        </span>
      </div>
    </div>
  );
};

export default AuthTitleBar;
