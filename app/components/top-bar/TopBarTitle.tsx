"use client";

import { useEffect, useState } from "react";
import { useAtom, useAtomValue } from "jotai";
import { routeSidebarAtom } from "@/components/shell/routeSidebar";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";
import InfoTooltip from "@/components/ui/info-tooltip";
import { cn } from "@/app/lib/utils";
import { isMacPlatform } from "@/app/lib/utils/isMacPlatform";
import { modKeyAria, modKeyHint } from "@/app/lib/utils/shortcutHint";
import { isOtherModalOpen } from "@/components/sidebar/isOtherModalOpen";

import SidebarToggleMark from "./SidebarToggleMark";

/**
 * Whether a key press folds or opens the sidebar: Cmd and \ on a Mac, Ctrl
 * and \ on Windows and Linux, as in Linear and VS Code.
 */
export function isSidebarToggleShortcut(
  event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey">,
  mac: boolean,
): boolean {
  if (event.key !== "\\" || event.altKey || event.shiftKey) return false;
  return mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

const TopBarTitle = () => {
  const [collapsed, setCollapsed] = useAtom(sidebarCollapsedAtom);
  const header = useAtomValue(dashboardPageHeaderAtom);

  const onSettings = useAtomValue(routeSidebarAtom) === "settings";

  const toggle = () => setCollapsed((prev) => !prev);
  const [mac] = useState(isMacPlatform);

  // Cmd or Ctrl and \ from anywhere but Settings (which never collapses),
  // and never over a dialog or a menu.
  useEffect(() => {
    if (onSettings) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSidebarToggleShortcut(event, mac)) return;
      if (isOtherModalOpen(document)) return;
      event.preventDefault();
      if (!event.repeat) setCollapsed((prev) => !prev);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onSettings, mac, setCollapsed]);

  // Beside the name on every page, as on Drive web. Never inside the toggle:
  // a button in a button, and asking about the page would fold the sidebar.
  const info = header.info && (
    <InfoTooltip
      ariaLabel={`About ${header.mainText}`}
      align="start"
      contentClassName="max-w-[280px]"
      learnMoreUrl={header.info.learnMoreUrl}
    >
      {header.info.text}
    </InfoTooltip>
  );

  // Settings never collapses, so it has no toggle: the title stands alone.
  if (onSettings) {
    return (
      <>
        <span className="flex min-w-0 animate-fade-in-from-b-0.3 items-center py-1 pl-[7px] pr-2 opacity-0">
          <span className="truncate text-[18px] font-medium leading-normal text-drive-text">{header.mainText}</span>
        </span>
        {info}
      </>
    );
  }

  return (
    <>
      {/* A native button: Enter and Space already press it. */}
      <button
        type="button"
        onClick={toggle}
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        aria-expanded={!collapsed}
        aria-keyshortcuts={modKeyAria("\\", mac)}
        title={`${collapsed ? "Show" : "Hide"} sidebar (${modKeyHint("\\", mac)})`}
        className={cn(
          "group flex min-w-0 animate-fade-in-from-b-0.3 items-center gap-[7px] rounded-[9px] py-1 pl-[3px] pr-2 opacity-0 outline-none transition-colors hover:bg-drive-text/[0.04] focus-visible:ring-2 focus-visible:ring-drive-accent",
        )}
      >
        <span className="text-[#b0b0b0] transition-colors group-hover:text-drive-icon dark:text-drive-text-muted">
          <SidebarToggleMark />
        </span>
        <span
          className={cn(
            "text-[18px] font-medium leading-normal",
            "text-drive-text truncate",
          )}
        >
          {header.mainText}
        </span>
      </button>
      {info}
    </>
  );
};

export default TopBarTitle;
