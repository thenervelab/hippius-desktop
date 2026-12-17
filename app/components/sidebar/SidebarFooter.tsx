"use client";

import cn from "@/app/lib/utils/cn";
import AppVersion from "@/components/ui/AppVersion";
import ProfileCard from "@/components/dashboard-title-wrapper/ProfileCard";

interface SidebarFooterProps {
  collapsed: boolean;
}

/**
 * The sidebar's last lines: who is signed in, and under it the app's version,
 * small and grey (Settings' Updates page has it too). On the rail only the
 * number is left, centred under the avatar.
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
        // px-3 in both widths: on the rail it leaves 37px, room for the avatar
        // button's 36px circular hover halo without overflow-hidden clipping it.
        "flex w-full shrink-0 flex-col overflow-hidden px-3 pb-2 pt-[9px]",
        collapsed && "items-center",
      )}
    >
      <ProfileCard collapsed={collapsed} />
      {/* A fixed line height, so the footer does not grow when the number
          arrives a moment after the first paint. */}
      <p
        className={cn(
          "h-4 truncate text-[11px] font-medium leading-4 tabular-nums text-drive-text-subtle",
          collapsed ? "w-full text-center text-[10px]" : "pl-px",
        )}
      >
        {!collapsed && <span>Version </span>}
        <AppVersion />
      </p>
    </div>
  );
};

export default SidebarFooter;
