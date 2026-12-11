"use client";

import { usePathname } from "next/navigation";
import cn from "@/app/lib/utils/cn";
import NavItem from "./NavItem";
import { navSections, filterNavSections } from "./NavData";
import { useAtom, useAtomValue } from "jotai";
import { sidebarCollapsedAtom } from "@/app/components/sidebar/sideBarAtoms";
import { driveTrashEnabledAtom, shareFeatureEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { chatEnabledAtom } from "@/app/lib/global-atoms/chatAtoms";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";
import { InView } from "react-intersection-observer";
import { useEffect, useMemo, useRef } from "react";
import SidebarSearch from "./SidebarSearch";
import SidebarFooter from "./SidebarFooter";
import { BELOW_TITLEBAR_TOP_54 } from "@/app/lib/utils/platformChrome";
import { GoldenHippoSidebarCard } from "@/components/golden-hippo/GoldenHippoBanner";
import { useGoldenHippo } from "@/components/golden-hippo/GoldenHippoProvider";
import { sidebarShowsGiftCard } from "@/components/golden-hippo/giftPlacement";

const AUTO_COLLAPSE_WIDTH = 1100;

/**
 * Effective viewport width for the auto-collapse decision.
 *
 * Zoom uses the native webview page zoom, which reflows the layout viewport, so
 * `window.innerWidth` ALREADY reports the zoomed-in (narrower) / zoomed-out
 * (wider) width — no manual division by the zoom factor. Dividing here (the old
 * root-font-size behaviour) double-counted the zoom and collapsed the rail far
 * too early when zoomed in.
 */
function getEffectiveWidth(): number {
  return window.innerWidth;
}

const Sidebar: React.FC = () => {
  const pathname = usePathname();
  const [collapsed, setCollapsed] = useAtom(sidebarCollapsedAtom);
  const autoCollapsedRef = useRef(false);
  const collapsedRef = useRef(collapsed);
  collapsedRef.current = collapsed;

  useEffect(() => {
    let wasNarrow = getEffectiveWidth() < AUTO_COLLAPSE_WIDTH;

    const handleChange = () => {
      const isNarrow = getEffectiveWidth() < AUTO_COLLAPSE_WIDTH;
      if (isNarrow && !wasNarrow && !collapsedRef.current) {
        setCollapsed(true);
        autoCollapsedRef.current = true;
      } else if (!isNarrow && wasNarrow && autoCollapsedRef.current) {
        setCollapsed(false);
        autoCollapsedRef.current = false;
      }
      wasNarrow = isNarrow;
    };

    if (wasNarrow && !collapsedRef.current) {
      setCollapsed(true);
      autoCollapsedRef.current = true;
    }

    window.addEventListener("resize", handleChange);
    window.addEventListener("zoom-changed", handleChange);
    return () => {
      window.removeEventListener("resize", handleChange);
      window.removeEventListener("zoom-changed", handleChange);
    };
  }, [setCollapsed]);

  const giftCardShown = !!useGoldenHippo()?.entry && sidebarShowsGiftCard(collapsed, pathname);

  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const chatEnabled = useAtomValue(chatEnabledAtom);
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  // The capture flag AND Rust's answer for this computer: production builds
  // carry capture everywhere but turn it on for macOS only. Hidden until
  // Rust answers, like the Settings sidebar's entry.
  const captureEnabled = useCaptureAvailability() === "available";

  const visibleSections = useMemo(
    () => filterNavSections(navSections, { shareEnabled, chatEnabled, captureEnabled, trashEnabled }),
    [shareEnabled, chatEnabled, captureEnabled, trashEnabled],
  );

  if (pathname.startsWith("/settings")) return null;

  return (
    <InView triggerOnce>
      {({ ref, inView }) => (
        <div
          ref={ref}
          className={cn(
            // Animate ONLY width (not `transition-all`, which also tracks
            // colour/transform/etc.). `transform-gpu` promotes this fixed,
            // transparent overlay onto its own compositor layer so the page
            // content behind it is not repainted on every frame of the width
            // slide — the main source of the collapse/expand jank.
            "fixed left-0 bottom-0 bg-transparent  flex flex-col overflow-hidden transition-[width] duration-300 ease-in-out z-50 transform-gpu",
            // Tracks the top bar's zoom-compensated band height so the rail
            // never rises into the macOS traffic lights when zoomed out.
            BELOW_TITLEBAR_TOP_54,
            collapsed ? "w-[3.8125rem]" : "w-[16.4375rem]",
          )}
        >
            <div className="flex flex-col flex-1 min-h-0 overflow-y-auto px-3 pt-0.5 pb-2 overflow-x-hidden">
              <SidebarSearch collapsed={collapsed} />

              {visibleSections.map((section) => (
                <div
                  key={section.key}
                  className="flex flex-col gap-y-1.5 w-full pt-[10px]"
                >
                  {!collapsed && section.label && (
                    <div className="flex items-center justify-start px-2.5 py-1.5">
                      <span className="text-[10px] font-medium tracking-[-0.2px] text-[rgba(0,0,0,0.4)] dark:text-white/40 uppercase whitespace-nowrap overflow-hidden text-ellipsis">
                        {section.label}
                      </span>
                    </div>
                  )}

                  <div className="flex flex-col w-full gap-y-0.5">
                    {section.items.map((item) => {
                      // Only the most-specific entry should look active. If
                      // any sub-item matches the current route, suppress the
                      // parent's active visual — child-active still drives
                      // submenu auto-expand inside NavItem.
                      const hasActiveChild =
                        item.subMenuItems?.some(
                          (sub) =>
                            pathname === sub.path ||
                            pathname.startsWith(sub.path + "/"),
                        ) ?? false;

                      const isActive =
                        !hasActiveChild &&
                        (item.path === "/"
                          ? pathname === item.path
                          : pathname === item.path ||
                            pathname.startsWith(item.path + "/"));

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
                <div className="mt-auto pt-4">
                  <GoldenHippoSidebarCard />
                </div>
              ) : null}
            </div>

          <SidebarFooter collapsed={collapsed} />
        </div>
      )}
    </InView>
  );
};

export default Sidebar;
