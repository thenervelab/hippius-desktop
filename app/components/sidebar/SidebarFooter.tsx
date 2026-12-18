"use client";

import { Lock } from "lucide-react";

import cn from "@/app/lib/utils/cn";
import AppVersion from "@/components/ui/AppVersion";
import ProfileCard from "@/components/dashboard-title-wrapper/ProfileCard";
import CustomTooltip2 from "@/components/ui/CustomTooltip2";

interface SidebarFooterProps {
  collapsed: boolean;
}

/** The quiet line above the version. */
export const E2E_LINE = "End-to-end encrypted";

/**
 * The sidebar's last lines: who is signed in, and under it that the files
 * are end-to-end encrypted and the app's version, small and grey (Settings'
 * Updates page has the version too). On the rail only the lock is left,
 * centred under the avatar, with the words as its tooltip; the version is
 * in Settings, Updates.
 */
const SidebarFooter: React.FC<SidebarFooterProps> = ({ collapsed }) => {
  return (
    <div
      className={cn(
        // shrink-0 so the footer keeps its natural height when the viewport is
        // short (high zoom = small effective height): the nav area above is the
        // flex-1 min-h-0 scroller and absorbs the shrink, so the avatar is
        // never compressed or clipped.
        //
        // px-3 in both widths: on the rail it leaves 60px, room for the avatar
        // button's 36px circular hover halo without overflow-hidden clipping it.
        "flex w-full shrink-0 flex-col overflow-hidden px-3 pb-2 pt-[9px]",
        collapsed && "items-center",
      )}
    >
      <ProfileCard collapsed={collapsed} />
      {collapsed ? (
        // The lock alone, its words read out and shown beside it on hover.
        <CustomTooltip2 tooltipContent={E2E_LINE} side="right">
          <p className="flex h-4 items-center text-drive-text-subtle">
            <Lock aria-hidden className="size-3 shrink-0" strokeWidth={2} />
            <span className="sr-only">{E2E_LINE}</span>
          </p>
        </CustomTooltip2>
      ) : (
        <>
          {/* Styled like the version under it: one muted line, no link. */}
          <p className="flex h-4 items-center gap-1 truncate pl-px text-[11px] font-medium leading-4 text-drive-text-subtle">
            <Lock aria-hidden className="size-3 shrink-0" strokeWidth={2} />
            <span className="truncate">{E2E_LINE}</span>
          </p>
          {/* A fixed line height, so the footer does not grow when the number
              arrives a moment after the first paint. */}
          <p className="h-4 truncate pl-px text-[11px] font-medium leading-4 tabular-nums text-drive-text-subtle">
            <span>Version </span>
            <AppVersion />
          </p>
        </>
      )}
    </div>
  );
};

export default SidebarFooter;
