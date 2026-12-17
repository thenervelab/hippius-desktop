"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAtomValue } from "jotai";
import { ChevronLeft } from "lucide-react";
import { sidebarCollapsedAtom } from "./sideBarAtoms";
import cn from "@/app/lib/utils/cn";
import { ACTIVE_PILL, FOCUS_ROW, IDLE_PILL } from "./NavItem";
import ProfileCard from "@/components/dashboard-title-wrapper/ProfileCard";
import CustomTooltip2 from "@/components/ui/CustomTooltip2";
import {
  VPN_FEATURE_ENABLED,
  API_TOKEN_FEATURE_ENABLED,
  SCREEN_CAPTURE_ENABLED,
} from "@/app/lib/featureFlags";
import { captureSupportedAtom } from "@/app/lib/capture/captureFlow";
import { pageBeforeSettings } from "@/app/lib/settings/settingsReturn";
import { lastInputWasKeyboard } from "@/app/lib/utils/input-modality";
import { filterSettingsNavItems } from "./settingsNavGating";
import { SETTINGS_NAV_GROUPS, settingsNavItems } from "./settingsNavItems";
import { useSettingsSection } from "./useSettingsSection";
import SettingsSearchField from "@/components/page-sections/settings/search/SettingsSearchField";
import { useSettingsSearch } from "@/components/page-sections/settings/search/settingsSearchState";
import { settingsCount } from "@/app/lib/settings/settingsSearch";

// Kept here too: the nav-shape tests and older callers import them from the sidebar.
export { SETTINGS_NAV_GROUPS, settingsNavItems, type SettingsNavItem } from "./settingsNavItems";

/**
 * The sidebar while Settings is open: Back, the account, then the sections.
 *
 * It fills the shell's sidebar slot, which owns the column's position, width
 * and the title band above it, and fades this in over the main sidebar
 * (`components/shell/SidebarSlot`). Back sits where "+ New" does there.
 */
const SettingsSidebar: React.FC = () => {
  const router = useRouter();
  const activeSection = useSettingsSection();
  const collapsed = useAtomValue(sidebarCollapsedAtom);
  // Rust's answer, set by CaptureHost: the entry shows where the capture
  // cards would, never on a computer that cannot capture.
  const captureSupported = useAtomValue(captureSupportedAtom);
  const backRef = useRef<HTMLButtonElement>(null);

  // What opened Settings (a sidebar link, the page under Cmd+,) is gone or
  // going, so someone on the keyboard would start again from the top of the
  // window. A mouse user's focus is left alone, and so is an app that opens on
  // Settings, where Back would show a ring nobody asked for.
  useEffect(() => {
    if (!lastInputWasKeyboard()) return;
    const focused = document.activeElement;
    const lost = !focused || focused === document.body || focused.closest("[inert]") !== null;
    if (lost) backRef.current?.focus({ preventScroll: true });
  }, []);

  // While searching, each section says how many settings it has that match,
  // and one with none steps back.
  const { searching, groups, clear } = useSettingsSearch();
  const matches = new Map(groups.map((g) => [g.section, g.hits.length]));

  // VPN and API Token are hidden behind feature flags (entries kept in the
  // array); Screenshots & Recording behind the capture flag and Rust's
  // support for this computer.
  const visibleItems = filterSettingsNavItems(settingsNavItems, {
    vpnEnabled: VPN_FEATURE_ENABLED,
    apiTokenEnabled: API_TOKEN_FEATURE_ENABLED,
    captureEnabled: SCREEN_CAPTURE_ENABLED && captureSupported,
  });

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent">
      <div className="shrink-0 px-3 pb-1">
        <CustomTooltip2 className="w-full" tooltipContent="Back" side="right" disabled={!collapsed}>
          <button
            ref={backRef}
            type="button"
            aria-label={collapsed ? "Back" : undefined}
            // Replaces the Settings entry in the history, so going back from
            // that page does not open Settings again.
            onClick={() => router.replace(pageBeforeSettings())}
            className={cn(
              // Glass in every state, not only on hover: it is the way out. The
              // size and place of "+ New", so the swap only changes the words.
              "flex h-10 w-full items-center gap-1.5 rounded-xl border border-white/60 bg-white/60 px-[9px] text-left text-[16px] font-medium leading-5 tracking-[-0.32px] text-drive-text shadow-bevel backdrop-blur-drive transition-colors",
              "hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent",
              "dark:border-white/10 dark:bg-white/10 dark:hover:bg-white/15",
              collapsed && "justify-center",
            )}
          >
            <ChevronLeft aria-hidden className="size-[18px] shrink-0 opacity-70" strokeWidth={2} />
            {!collapsed && <span className="opacity-70">Back</span>}
          </button>
        </CustomTooltip2>
      </div>

      {/* Whose settings these are. */}
      <div className={cn("flex shrink-0 flex-col px-3 pb-1 pt-1", collapsed && "items-center")}>
        <ProfileCard collapsed={collapsed} />
      </div>

      {/* Search across every section, over the sections it searches. */}
      <div className="shrink-0 px-3 pt-2">
        <SettingsSearchField />
      </div>

      <nav
        aria-label="Settings"
        // The main sidebar's spacing, tighter on a short window.
        className="flex min-h-0 flex-1 flex-col gap-y-4 overflow-y-auto overflow-x-hidden px-3 pb-3 pt-3 [--nav-gap:12px] [@media(max-height:900px)]:gap-y-2.5 [@media(max-height:900px)]:[--nav-gap:4px]"
      >
        {SETTINGS_NAV_GROUPS.map((group) => {
          const items = visibleItems.filter((item) => item.group === group.key);
          if (items.length === 0) return null;
          return (
            <div key={group.key} className="flex w-full flex-col gap-y-1.5">
              {!collapsed && (
                <span className="truncate px-2 font-mono text-mono-group uppercase text-drive-text/40 dark:text-drive-text-label">
                  {group.label}
                </span>
              )}
              <div className="flex w-full flex-col gap-y-[var(--nav-gap)]">
                {items.map((item) => {
                  // No section is the one on screen while results are.
                  const active = !searching && activeSection === item.section;
                  const count = searching ? (matches.get(item.section) ?? 0) : null;
                  return (
                    <CustomTooltip2
                      key={item.section}
                      className="w-full"
                      tooltipContent={item.label}
                      side="right"
                      disabled={!collapsed}
                    >
                      <button
                        type="button"
                        aria-current={active ? "page" : undefined}
                        aria-label={
                          collapsed || count !== null
                            ? count
                              ? `${item.label}, ${settingsCount(count)} found`
                              : item.label
                            : undefined
                        }
                        onClick={() => {
                          clear();
                          router.replace(`/settings?section=${item.section}`);
                        }}
                        // The main sidebar's rows (`NavItem`).
                        className={cn(
                          FOCUS_ROW,
                          "flex h-8 items-center",
                          active ? cn(ACTIVE_PILL, "gap-2 px-2.5") : cn(IDLE_PILL, "gap-2.5 px-2"),
                          collapsed && "justify-center",
                          count === 0 && "opacity-50",
                        )}
                      >
                        <span
                          aria-hidden
                          className={cn(
                            "flex size-[18px] flex-shrink-0 items-center justify-center",
                            active ? "text-drive-accent-link" : "text-drive-icon",
                          )}
                        >
                          {item.icon}
                        </span>
                        {!collapsed && (
                          <span
                            className={cn(
                              "truncate text-body-03",
                              active ? "text-drive-text" : "text-drive-text-nav",
                            )}
                          >
                            {item.label}
                          </span>
                        )}
                        {!collapsed && count ? (
                          <span
                            aria-hidden
                            className="ml-auto inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-drive-accent-soft px-1.5 text-[11px] font-semibold tabular-nums text-drive-accent-link"
                          >
                            {count}
                          </span>
                        ) : null}
                      </button>
                    </CustomTooltip2>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>
    </div>
  );
};

export default SettingsSidebar;
