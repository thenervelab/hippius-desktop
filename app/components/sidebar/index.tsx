"use client";

import { usePathname } from "next/navigation";
import NavItem from "./NavItem";
import { navSections, filterNavSections, isNavItemActive } from "./NavData";
import { useAtomValue } from "jotai";
import { sidebarCollapsedAtom } from "@/app/components/sidebar/sideBarAtoms";
import { driveTrashEnabledAtom, shareFeatureEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { chatEnabledAtom, chatUnreadCountAtom } from "@/app/lib/global-atoms/chatAtoms";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";
import { InView } from "react-intersection-observer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import cn from "@/app/lib/utils/cn";
import SidebarNewButton from "./SidebarNewButton";
import { GoldenHippoSidebarCard } from "@/components/golden-hippo/GoldenHippoBanner";
import { useGoldenHippo } from "@/components/golden-hippo/GoldenHippoProvider";
import { sidebarShowsGiftCard } from "@/components/golden-hippo/giftPlacement";
import SidebarStorageCard from "./SidebarStorageCard";
import { RailDivider } from "./RailTile";

/**
 * Whether the nav list has more below the fold, so the sidebar can say so
 * with a line under it (the list scrolls on a short window and there is no
 * scrollbar to show it).
 */
function useMoreBelow() {
  const ref = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);
  const update = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    setMoreBelow(el.scrollHeight - el.scrollTop - el.clientHeight > 4);
  }, []);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [update]);
  return { ref, moreBelow, onScroll: update };
}

/** The room left between the current page's row and the edge of the list. */
const ROW_CLEARANCE = 8;

/**
 * Keeps the page you are on in view in the nav list: when the page or the
 * rows change (Chat appears once its server has answered), and when the list
 * gets a new height (the window, or the storage card opening under it). A
 * scroll of one's own is left alone until then.
 */
function useCurrentPageInView(
  list: React.RefObject<HTMLDivElement | null>,
  pathname: string,
  rows: unknown,
) {
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    let height = el.clientHeight;
    const show = () => {
      const row = el.querySelector('[aria-current="page"]')?.getBoundingClientRect();
      if (!row) return;
      const box = el.getBoundingClientRect();
      if (row.bottom > box.bottom - ROW_CLEARANCE) el.scrollTop += row.bottom - box.bottom + ROW_CLEARANCE;
      else if (row.top < box.top + ROW_CLEARANCE) el.scrollTop -= box.top + ROW_CLEARANCE - row.top;
    };
    show();
    const observer = new ResizeObserver(() => {
      if (el.clientHeight === height) return;
      height = el.clientHeight;
      show();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [list, pathname, rows]);
}

/**
 * The main sidebar: "+ New", the nav sections, the gift card and the storage
 * card. Search is in the top bar; the account and the version under it belong
 * to the slot, so they stay put while Settings swaps its sidebar in.
 *
 * It fills the shell's sidebar slot (`components/shell/SidebarSlot`), which
 * owns the column's position, width, the title band above it and the
 * auto-collapse on narrow windows, and swaps this for the Settings sidebar
 * while a Settings page is open.
 */
const Sidebar: React.FC = () => {
  const navScroll = useMoreBelow();
  const pathname = usePathname();
  const collapsed = useAtomValue(sidebarCollapsedAtom);

  const giftCardShown = !!useGoldenHippo()?.entry && sidebarShowsGiftCard(collapsed, pathname);

  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const chatEnabled = useAtomValue(chatEnabledAtom);
  // The Dock badge's number, on the Chat item too.
  const chatUnread = useAtomValue(chatUnreadCountAtom);
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  // The capture flag AND Rust's answer for this computer: production builds
  // carry capture everywhere but turn it on for macOS only. Hidden until
  // Rust answers, like the Settings sidebar's entry.
  const captureEnabled = useCaptureAvailability() === "available";

  const visibleSections = useMemo(
    () => filterNavSections(navSections, { shareEnabled, chatEnabled, captureEnabled, trashEnabled }),
    [shareEnabled, chatEnabled, captureEnabled, trashEnabled],
  );
  useCurrentPageInView(navScroll.ref, pathname, visibleSections);

  return (
    <InView triggerOnce>
      {({ ref, inView }) => (
        <div
          ref={ref}
          className="flex min-h-0 flex-1 flex-col overflow-hidden bg-transparent"
        >
            <div className={cn("shrink-0 pb-1", collapsed ? "px-2" : "px-3")}>
              <SidebarNewButton collapsed={collapsed} />
            </div>

            <div
              ref={navScroll.ref}
              onScroll={navScroll.onScroll}
              data-more-below={navScroll.moreBelow || undefined}
              className={cn(
                "flex flex-col flex-1 min-h-0 overflow-y-auto pb-3 overflow-x-hidden border-b border-transparent transition-colors",
                collapsed
                  ? // The rail: the sections one under the other, a line
                    // where each heading is, the tiles 2px apart.
                    "px-2 pt-0"
                  : // The design's 44px from row to row, and less of it on a
                    // short window, so the whole list stays on screen.
                    "px-3 pt-[13px] gap-y-4 [--nav-gap:12px] [@media(max-height:900px)]:gap-y-2.5 [@media(max-height:900px)]:[--nav-gap:4px]",
                navScroll.moreBelow && "border-drive-border",
              )}
            >
              {visibleSections.map((section) => (
                <div
                  key={section.key}
                  className={cn(
                    "flex w-full flex-col",
                    !collapsed &&
                      "gap-y-1.5 first:gap-y-[17px] first:[--nav-gap:10px] [@media(max-height:900px)]:first:gap-y-2.5 [@media(max-height:900px)]:first:[--nav-gap:4px]",
                  )}
                >
                  {collapsed ? (
                    <RailDivider />
                  ) : (
                    section.label && (
                      <div className="flex items-center justify-start px-2">
                        <span className="font-mono text-[10px] font-medium leading-3 tracking-[-0.2px] text-drive-text/40 dark:text-drive-text-label uppercase whitespace-nowrap overflow-hidden text-ellipsis">
                          {section.label}
                        </span>
                      </div>
                    )
                  )}

                  <div className={cn("flex w-full flex-col", collapsed ? "gap-y-0.5" : "gap-y-[var(--nav-gap)]")}>
                    {section.items.map((item) => {
                      // Only the most specific entry looks active; see
                      // `isNavItemActive` (sub-items, home, alsoActiveOn).
                      const isActive = isNavItemActive(item, pathname);

                      return (
                        <NavItem
                          key={`${section.key}-${item.path}-${item.label}`}
                          icon={
                            isActive && item.activeIcon
                              ? item.activeIcon
                              : item.icon
                          }
                          label={item.label}
                          href={item.path}
                          inView={inView}
                          active={isActive}
                          comingSoon={item?.comingSoon}
                          collapsed={collapsed}
                          subMenuItems={item?.subMenuItems}
                          external={item?.external}
                          badge={item.featureFlag === "chat" ? chatUnread : 0}
                        />
                      );
                    })}
                  </div>
                </div>
              ))}

              {/* The December gift (Golden Hippo); nothing when the campaign
                  is off. It scrolls with the pages rather than sitting in
                  the pinned footer, so on a short window it never hides the
                  footer; with room it rests at the bottom, above it. */}
              {giftCardShown ? (
                <div className="mt-auto pt-2">
                  <GoldenHippoSidebarCard />
                </div>
              ) : null}
            </div>

          <SidebarStorageCard collapsed={collapsed} />
        </div>
      )}
    </InView>
  );
};

export default Sidebar;
