"use client";

import React from "react";
import { usePathname } from "next/navigation";

import { cn } from "@/lib/utils";
import SyncStatusHandler from "./SyncStatusHandler";

/**
 * Where the sync status panel sits: the bottom right of the page, over its
 * content.
 *
 * It is the last child of the page's `<main>`, not a portal on the window, so
 * a side panel (File details, Insights) pushes it along instead of being
 * covered by it. The anchor has no height: it marks the page's bottom edge and
 * the panel grows up from there.
 *
 * `z-chrome` is below every dialog, menu and toast. Those are portalled to
 * the body after it, so even a dialog's backdrop on the same layer covers it.
 */
const SyncFilesHandler: React.FC = () => {
  const pathname = usePathname();
  // Chat's message box runs along the bottom, with Send at the right.
  const aboveComposer = (pathname ?? "").startsWith("/chat");

  return (
    <div className="pointer-events-none relative z-chrome h-0 shrink-0">
      <div
        className={cn(
          "absolute inset-x-5 flex justify-end",
          aboveComposer ? "bottom-28" : "bottom-[13px]",
        )}
      >
        <SyncStatusHandler />
      </div>
    </div>
  );
};

export default SyncFilesHandler;
