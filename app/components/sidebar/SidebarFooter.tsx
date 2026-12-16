"use client";

import cn from "@/app/lib/utils/cn";
import ProfileCard from "@/components/dashboard-title-wrapper/ProfileCard";

import SyncStatusHandler from "@/app/(pages)/SyncStatusHandler";

interface SidebarFooterProps {
  collapsed: boolean;
}

/**
 * The sidebar's last line: who is signed in. The app's version is in the
 * account menu, beside Check for updates, and on Settings' Updates page.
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
        "flex w-full shrink-0 flex-col gap-2 overflow-hidden px-3 pb-2 pt-[9px]",
        collapsed && "items-center",
      )}
    >
      {/* The sync status, as a ring that brings the panel back, while the user
          has the panel closed. Nothing otherwise. */}
      <SyncStatusHandler host="sidebar" />

      <ProfileCard collapsed={collapsed} />
    </div>
  );
};

export default SidebarFooter;
