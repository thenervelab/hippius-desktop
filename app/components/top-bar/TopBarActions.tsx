"use client";

import { forwardRef } from "react";

import VPNMenu from "@/components/dashboard-title-wrapper/vpn-menu";
import NotificationMenu from "@/components/dashboard-title-wrapper/notifications-menu";
import SidebarSearch from "@/components/sidebar/SidebarSearch";
import NewMenu from "@/components/new-menu/NewMenu";
import { VPN_FEATURE_ENABLED } from "@/app/lib/featureFlags";
import { cn } from "@/app/lib/utils";
import TopBarPlanChip from "./TopBarPlanChip";
import HelpMenu from "./HelpMenu";

// forwardRef and prop spreading so Radix's `Trigger asChild` can hand this
// button its ref, aria state and handlers.
const NewButton = forwardRef<
  HTMLButtonElement,
  React.ButtonHTMLAttributes<HTMLButtonElement>
>(({ className, ...props }, ref) => (
  <button
    ref={ref}
    type="button"
    className={cn(
      "flex h-9 w-[120px] shrink-0 items-center justify-center gap-[5px] rounded-lg border border-drive-accent bg-drive-accent text-[16px] font-normal leading-[22px] tracking-[-0.32px] text-drive-on-accent transition-opacity",
      "hover:opacity-90 data-[state=open]:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent focus-visible:ring-offset-2",
      className,
    )}
    {...props}
  >
    <span aria-hidden>+</span>
    New
  </button>
));
NewButton.displayName = "NewButton";

/**
 * The top bar's page-wide actions, left to right: search, "+ New", the plan,
 * the "?" help menu, the bell (and the VPN menu while its flag is on). The plan chip steps
 * aside on narrow windows; the sidebar's storage card still carries the plan.
 */
const TopBarActions = () => {
  return (
    <div className="flex items-center gap-3" data-tauri-drag-region>
      <SidebarSearch />
      <NewMenu align="end">
        <NewButton />
      </NewMenu>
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
