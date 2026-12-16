"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAtomValue } from "jotai";
import {
  Bell,
  Camera,
  ChevronLeft,
  CloudDownload,
  FolderSync,
  KeyRound,
  MonitorSmartphone,
  Network,
  Settings2,
  Shield,
  ShieldCheck,
} from "lucide-react";
import { sidebarCollapsedAtom } from "./sideBarAtoms";
import cn from "@/app/lib/utils/cn";
import SidebarFooter from "./SidebarFooter";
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
import {
  CAPTURE_SETTINGS_SECTION,
  filterSettingsNavItems,
  type SettingsSection,
} from "./settingsNavGating";
import { useSettingsSection } from "./useSettingsSection";

const ICON_CLASS = "size-[18px]";

/** The sidebar's groups, in order, labelled like the main sidebar's. */
export const SETTINGS_NAV_GROUPS = [
  { key: "general", label: "GENERAL" },
  { key: "account", label: "ACCOUNT" },
  { key: "app", label: "APP" },
] as const;

export interface SettingsNavItem {
  label: string;
  section: SettingsSection;
  group: (typeof SETTINGS_NAV_GROUPS)[number]["key"];
  icon: React.ReactNode;
}

// Exported so the nav-shape tests can assert the order. What people change
// most comes first, then the account's keys and devices, then the app
// itself. Billing is not here: it is Storage & Plan in the main sidebar.
export const settingsNavItems: SettingsNavItem[] = [
  {
    label: "General",
    section: "general",
    group: "general",
    icon: <Settings2 className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "Notifications",
    section: "notifications",
    group: "general",
    icon: <Bell className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "Synced folders",
    section: "sync",
    group: "general",
    icon: <FolderSync className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "Screenshots & Recording",
    section: CAPTURE_SETTINGS_SECTION,
    group: "general",
    icon: <Camera className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "Security",
    section: "security",
    group: "account",
    icon: <ShieldCheck className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "Devices",
    section: "devices",
    group: "account",
    icon: <MonitorSmartphone className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "Updates",
    section: "updates",
    group: "app",
    icon: <CloudDownload className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "Network",
    section: "network",
    group: "app",
    icon: <Network className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "API Token",
    section: "api-key",
    group: "app",
    icon: <KeyRound className={ICON_CLASS} strokeWidth={1.5} />,
  },
  {
    label: "VPN",
    section: "vpn",
    group: "app",
    icon: <Shield className={ICON_CLASS} strokeWidth={1.5} />,
  },
];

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
      <div className="shrink-0 px-3 pb-2 pt-0.5">
        <CustomTooltip2 className="w-full" tooltipContent="Back" side="right" disabled={!collapsed}>
          <button
            ref={backRef}
            type="button"
            aria-label={collapsed ? "Back" : undefined}
            // Replaces the Settings entry in the history, so going back from
            // that page does not open Settings again.
            onClick={() => router.replace(pageBeforeSettings())}
            className={cn(
              // Glass in every state, not only on hover: it is the way out.
              "flex h-10 w-full items-center gap-1.5 rounded-xl border border-white/60 bg-white/60 px-[9px] text-left text-[16px] font-medium leading-[22px] tracking-[-0.32px] text-drive-text shadow-bevel backdrop-blur-drive transition-colors",
              "hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
              "dark:border-white/10 dark:bg-white/10 dark:hover:bg-white/15",
              collapsed && "justify-center",
            )}
          >
            <ChevronLeft aria-hidden className="size-[18px] shrink-0 opacity-70" strokeWidth={1.5} />
            {!collapsed && <span className="opacity-70">Back</span>}
          </button>
        </CustomTooltip2>
      </div>

      {/* Whose settings these are. */}
      <div className={cn("shrink-0 pb-1", collapsed ? "px-3" : "px-6")}>
        <ProfileCard collapsed={collapsed} />
      </div>

      <nav
        aria-label="Settings"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden px-3 pb-2 pt-0.5"
      >
        {SETTINGS_NAV_GROUPS.map((group) => {
          const items = visibleItems.filter((item) => item.group === group.key);
          if (items.length === 0) return null;
          return (
            <div key={group.key} className="flex w-full flex-col pt-2.5">
              {!collapsed && (
                <div className="flex items-center justify-start px-2.5 pb-1">
                  <span className="overflow-hidden text-ellipsis whitespace-nowrap font-mono text-mono-group uppercase text-drive-text-label">
                    {group.label}
                  </span>
                </div>
              )}
              <div className="flex w-full flex-col gap-y-1">
                {items.map((item) => {
                  const active = activeSection === item.section;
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
                        aria-label={collapsed ? item.label : undefined}
                        onClick={() => router.replace(`/settings?section=${item.section}`)}
                        className={cn(
                          // The main sidebar's rows (`NavItem`), every one the
                          // height of the open one's pill, so none moves.
                          "flex h-10 w-full items-center overflow-hidden rounded-xl text-left transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-drive-accent/40",
                          active
                            ? "gap-2 bg-white/60 px-2.5 dark:bg-white/20"
                            : "gap-2.5 px-2 hover:bg-white/30 dark:hover:bg-white/10",
                          collapsed && "justify-center",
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
                      </button>
                    </CustomTooltip2>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <SidebarFooter collapsed={collapsed} account={false} />
    </div>
  );
};

export default SettingsSidebar;
