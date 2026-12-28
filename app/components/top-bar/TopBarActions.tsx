"use client";

import VPNMenu from "@/components/dashboard-title-wrapper/vpn-menu";
import NotificationMenu from "@/components/dashboard-title-wrapper/notifications-menu";
import SidebarSearch from "@/components/sidebar/SidebarSearch";
import { VPN_FEATURE_ENABLED } from "@/app/lib/featureFlags";
import TopBarPlanChip from "./TopBarPlanChip";
import HelpMenu from "./HelpMenu";

/**
 * The top bar's page-wide actions, left to right: search, the plan,
 * the "?" help menu, the bell (and the VPN menu while its flag is on). The plan chip steps
 * aside on narrow windows; the sidebar's storage card still carries the plan.
 */
const TopBarActions = () => {
  return (
    <div className="flex items-center gap-3" data-tauri-drag-region>
      <SidebarSearch />
      {/* A written-out media query: the theme's `screens` has raw and max
          entries, and with those Tailwind generates no `min-[...]` variants. */}
      <div className="hidden [@media(min-width:1180px)]:block">
        <TopBarPlanChip />
      </div>
      {/* VPN is hidden behind a feature flag (code kept). See featureFlags.ts. */}
      {VPN_FEATURE_ENABLED && <VPNMenu className="" />}
      {/* Help and the docs, left of the bell, as in the Drive web app. */}
      <HelpMenu />
      <NotificationMenu className="" />
    </div>
  );
};

export default TopBarActions;
