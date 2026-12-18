"use client";

import { useAtom, useAtomValue } from "jotai";
import { routeSidebarAtom } from "@/components/shell/routeSidebar";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";
import { cn } from "@/app/lib/utils";

import SidebarToggleMark from "./SidebarToggleMark";

const TopBarTitle = () => {
  const [collapsed, setCollapsed] = useAtom(sidebarCollapsedAtom);
  const header = useAtomValue(dashboardPageHeaderAtom);

  const onSettings = useAtomValue(routeSidebarAtom) === "settings";

  const toggle = () => setCollapsed((prev) => !prev);

  // Settings never collapses, so it has no toggle: the title stands alone.
  if (onSettings) {
    return (
      <span className="flex min-w-0 animate-fade-in-from-b-0.3 items-center py-1 pl-[7px] pr-3 opacity-0">
        <span className="truncate text-[18px] font-medium leading-normal text-drive-text">{header.mainText}</span>
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={toggle}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          toggle();
        }
      }}
      aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
      className={cn(
        "group flex min-w-0 animate-fade-in-from-b-0.3 items-center gap-[7px] rounded-[9px] py-1 pl-[3px] pr-3 opacity-0 outline-none transition-colors hover:bg-drive-text/[0.04] focus-visible:ring-2 focus-visible:ring-drive-accent",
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
  );
};

export default TopBarTitle;
