"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { useAtomValue } from "jotai";
import { ChevronLeft } from "lucide-react";
import { sidebarCollapsedAtom } from "./sideBarAtoms";
import cn from "@/app/lib/utils/cn";
import { ACTIVE_PILL, FOCUS_ROW, IDLE_PILL } from "./NavItem";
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
import {
  RAIL_GLASS,
  RAIL_LABEL,
  RAIL_LABELS,
  RAIL_TILE,
  RailDivider,
  RailTileBody,
  RailTooltip,
  railTileClass,
} from "./RailTile";

// Kept here too: the nav-shape tests and older callers import them from the sidebar.
export { SETTINGS_NAV_GROUPS, settingsNavItems, type SettingsNavItem } from "./settingsNavItems";

/**
 * The sidebar while Settings is open: Back, search, then the sections. The
 * account and the version stay at the foot of the column, where the main
 * sidebar has them (the slot draws them under both).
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

  const goBack = () => router.replace(pageBeforeSettings());
  const openSection = (section: string) => {
    clear();
    router.replace(`/settings?section=${section}`);
  };

  // One tree for both widths, Back, the search field and the sections in the
  // same places, so the search field keeps its query and its focus when the
  // sidebar folds or unfolds around it. On the rail Back and Search are tiles
  // where "+ New" is on the main rail, each group sits behind a line, and
  // every section is its icon and one word.
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent">
      <div className={cn("shrink-0 pb-1", collapsed ? "px-2" : "px-3")}>
        {collapsed ? (
          <RailTooltip name={RAIL_LABELS.back}>
            <button
              ref={backRef}
              type="button"
              aria-label={RAIL_LABELS.back}
              onClick={goBack}
              className={cn(RAIL_TILE, RAIL_GLASS, "text-drive-text")}
            >
              <ChevronLeft aria-hidden className="size-[18px] shrink-0 opacity-70" strokeWidth={2} />
              <span className={cn(RAIL_LABEL, "opacity-70")}>{RAIL_LABELS.back}</span>
            </button>
          </RailTooltip>
        ) : (
          <button
            ref={backRef}
            type="button"
            // Replaces the Settings entry in the history, so going back from
            // that page does not open Settings again.
            onClick={goBack}
            className={cn(
              // Glass in every state, not only on hover: it is the way out. The
              // size and place of "+ New", so the swap only changes the words.
              "flex h-10 w-full items-center gap-1.5 rounded-xl border border-white/60 bg-white/60 px-[9px] text-left text-[16px] font-medium leading-5 tracking-[-0.32px] text-drive-text shadow-bevel backdrop-blur-drive transition-colors",
              "hover:bg-white/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent",
              "dark:border-white/10 dark:bg-white/10 dark:hover:bg-white/15",
            )}
          >
            <ChevronLeft aria-hidden className="size-[18px] shrink-0 opacity-70" strokeWidth={2} />
            <span className="opacity-70">Back</span>
          </button>
        )}
      </div>

      {/* Search across every section, over the sections it searches. */}
      <div className={cn("shrink-0", collapsed ? "px-2 pb-1" : "px-3 pt-2")}>
        <SettingsSearchField />
      </div>

      <nav
        aria-label="Settings"
        className={cn(
          "flex min-h-0 flex-1 flex-col overflow-y-auto overflow-x-hidden pb-3",
          collapsed
            ? "px-2"
            : // The main sidebar's spacing, tighter on a short window.
              "gap-y-4 px-3 pt-3 [--nav-gap:12px] [@media(max-height:900px)]:gap-y-2.5 [@media(max-height:900px)]:[--nav-gap:4px]",
        )}
      >
        {SETTINGS_NAV_GROUPS.map((group) => {
          const items = visibleItems.filter((item) => item.group === group.key);
          if (items.length === 0) return null;
          return (
            <div key={group.key} className={cn("flex w-full flex-col", !collapsed && "gap-y-1.5")}>
              {collapsed ? (
                <RailDivider />
              ) : (
                <span className="truncate px-2 font-mono text-mono-group uppercase text-drive-text/40 dark:text-drive-text-label">
                  {group.label}
                </span>
              )}
              <div className={cn("flex w-full flex-col", collapsed ? "gap-y-0.5" : "gap-y-[var(--nav-gap)]")}>
                {items.map((item) => {
                  // No section is the one on screen while results are.
                  const active = !searching && activeSection === item.section;
                  const count = searching ? (matches.get(item.section) ?? 0) : null;
                  const found = count ? `${item.label}, ${settingsCount(count)} found` : item.label;

                  if (collapsed) {
                    return (
                      <RailTooltip key={item.section} name={item.label}>
                        <button
                          type="button"
                          aria-current={active ? "page" : undefined}
                          aria-label={found}
                          onClick={() => openSection(item.section)}
                          className={railTileClass(active, count === 0 ? "opacity-50" : undefined)}
                        >
                          <RailTileBody icon={item.icon} label={item.railLabel} active={active} />
                          {count ? (
                            <span
                              aria-hidden
                              className="absolute right-1.5 top-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-drive-accent-soft px-1 text-[10px] font-semibold tabular-nums leading-none text-drive-accent-link"
                            >
                              {count}
                            </span>
                          ) : null}
                        </button>
                      </RailTooltip>
                    );
                  }

                  return (
                    <button
                      key={item.section}
                      type="button"
                      aria-current={active ? "page" : undefined}
                      aria-label={count !== null ? found : undefined}
                      onClick={() => openSection(item.section)}
                      // The main sidebar's rows (`NavItem`).
                      className={cn(
                        FOCUS_ROW,
                        "flex h-8 items-center",
                        active ? cn(ACTIVE_PILL, "gap-2 px-2.5") : cn(IDLE_PILL, "gap-2.5 px-2"),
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
                      <span
                        className={cn(
                          "truncate text-body-03",
                          active ? "text-drive-text" : "text-drive-text-nav",
                        )}
                      >
                        {item.label}
                      </span>
                      {count ? (
                        <span
                          aria-hidden
                          className="ml-auto inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-drive-accent-soft px-1.5 text-[11px] font-semibold tabular-nums text-drive-accent-link"
                        >
                          {count}
                        </span>
                      ) : null}
                    </button>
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
