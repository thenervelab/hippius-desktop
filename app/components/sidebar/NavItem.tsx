import Link from "next/link";
import { openUrl } from "@tauri-apps/plugin-opener";
import cn from "@/app/lib/utils/cn";
import { RevealTextLine } from "@/components/ui";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { SubMenuItemData } from "./NavData";
import { sidebarCollapsedAtom, navReclickAtom } from "./sideBarAtoms";
import { nextReclick } from "./navReclick";
import { RailTileBody, railTileClass } from "./RailTile";
import { usePathname } from "next/navigation";

import { useState, useEffect, useMemo } from "react";
import { useSetAtom } from "jotai";

// Every row takes 32px of the list. The page you are on is drawn as the
// design's 40px pill, reaching 4px past its row on both sides, so going from
// page to page never moves the rows.
export const ACTIVE_PILL =
  "isolate before:absolute before:inset-x-0 before:-inset-y-1 before:-z-[1] before:rounded-xl before:border before:border-white/50 before:bg-white/60 before:content-[''] dark:before:border-white/10 dark:before:bg-white/15";
export const IDLE_PILL = "hover:bg-white/30 dark:hover:bg-white/10";

/** The link or button around a row, with its keyboard focus on the row itself. */
export const FOCUS_ROW =
  "group relative w-full rounded-lg text-left outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-drive-accent focus-visible:ring-offset-2 focus-visible:ring-offset-transparent";

interface NavItemProps {
  icon: React.ReactNode;
  label: string;
  href: string;
  active?: boolean;
  collapsed?: boolean;
  className?: string;
  inView: boolean;
  comingSoon?: boolean;
  onClick?: () => void;
  subMenuItems?: SubMenuItemData[];
  // When true, `href` is a full external URL opened in the system browser.
  external?: boolean;
  /** An unread count (Chat): a pill at the row's end, a dot on the rail's icon. Nothing at 0. */
  badge?: number;
}

/** "99+" past two digits, so the pill never outgrows the row. */
export function badgeText(count: number): string {
  return count > 99 ? "99+" : String(count);
}

/** What a screen reader hears for the count, after the item's name. */
export function badgeLabel(count: number): string {
  return count === 1 ? "1 unread" : `${count} unread`;
}

const NavItem: React.FC<NavItemProps> = ({
  icon,
  label,
  href,
  active,
  collapsed,
  className,
  inView,
  comingSoon,
  onClick,
  subMenuItems = [],
  external,
  badge = 0,
}) => {
  const hasSubMenu = subMenuItems.length > 0;
  const setSidebarCollapsed = useSetAtom(sidebarCollapsedAtom);
  const setNavReclick = useSetAtom(navReclickAtom);
  const pathname = usePathname();

  // A child being active should auto-expand the submenu, but must NOT cause
  // the parent row itself to render as active.
  const hasActiveChild = useMemo(
    () =>
      subMenuItems.some(
        (sub) => pathname === sub.path || pathname.startsWith(sub.path + "/"),
      ),
    [pathname, subMenuItems],
  );

  const [submenuOpen, setSubmenuOpen] = useState(
    (active ?? false) || hasActiveChild,
  );

  useEffect(() => {
    if (active || hasActiveChild) setSubmenuOpen(true);
  }, [active, hasActiveChild]);

  useEffect(() => {
    if (collapsed) setSubmenuOpen(false);
  }, [collapsed]);

  // On the collapsed rail: the icon with the item's name under it, as in the
  // expanded sidebar. The name is shown, so there is no tooltip.
  if (collapsed) {
    const body = (
      <>
        <RailTileBody icon={icon} label={label} active={active} />
        {badge > 0 && (
          <>
            {/* On the icon's top right corner; the count is read out. */}
            <span
              aria-hidden
              data-testid="nav-badge"
              className="absolute left-1/2 top-[5px] ml-[5px] flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-drive-accent px-1 text-[9px] font-semibold leading-none tabular-nums text-drive-on-accent"
            >
              {badgeText(badge)}
            </span>
            <span className="sr-only">, {badgeLabel(badge)}</span>
          </>
        )}
      </>
    );
    let tile: React.ReactNode;
    if (comingSoon) {
      tile = (
        <div className={cn(railTileClass(false), "cursor-not-allowed opacity-50", className)}>
          {body}
        </div>
      );
    } else if (hasSubMenu || external || onClick) {
      tile = (
        <button
          type="button"
          onClick={() => {
            if (hasSubMenu) {
              // A submenu has no room on the rail: open the sidebar on it.
              setSidebarCollapsed(false);
              setSubmenuOpen(true);
            } else if (external) {
              void openUrl(href);
            } else {
              onClick?.();
            }
          }}
          className={railTileClass(active, className)}
        >
          {body}
        </button>
      );
    } else {
      tile = (
        <Link
          href={href}
          aria-current={active ? "page" : undefined}
          className={railTileClass(active, className)}
          onClick={() => {
            if (pathname !== href) return;
            setNavReclick((prev) => nextReclick(prev, href));
          }}
        >
          {body}
        </Link>
      );
    }
    return tile;
  }

  const itemContent = (
    <RevealTextLine
      reveal={inView}
      parentClassName="block"
      className={cn(
        "flex items-center w-full transition-colors duration-200",
        // The icon sits 2px further in on the pill; the label never moves.
        "h-8",
        active ? "gap-2 px-2.5" : "gap-2.5 px-2",
      )}
    >
      <span
        className={cn(
          "size-[18px] flex-shrink-0 flex items-center justify-center",
          active ? "text-drive-accent" : "text-drive-icon",
          comingSoon && "opacity-40",
        )}
      >
        {icon}
      </span>
      <div className="flex items-center w-full min-w-0">
        <span
          className={cn(
            "text-[14px] font-medium leading-5 tracking-[-0.28px] whitespace-nowrap overflow-hidden text-ellipsis transition-opacity duration-300",
            active ? "text-drive-text" : "text-drive-text-nav",
            comingSoon && "text-drive-text-muted",
          )}
        >
          {label}
        </span>

        {badge > 0 && (
          <>
            <span
              aria-hidden
              data-testid="nav-badge"
              className="ml-auto flex h-[18px] min-w-[18px] flex-shrink-0 items-center justify-center rounded-full bg-drive-accent px-1.5 text-[11px] font-semibold leading-none tabular-nums text-drive-on-accent"
            >
              {badgeText(badge)}
            </span>
            <span className="sr-only">, {badgeLabel(badge)}</span>
          </>
        )}

        {/* Leaves the app for the system browser. */}
        {external && (
          <ArrowUpRight
            aria-hidden
            className="ml-1 size-3.5 flex-shrink-0 text-drive-text-nav opacity-60"
            strokeWidth={2}
          />
        )}

        {comingSoon && (
          <span className="text-[0.5625rem] text-amber-700 px-1.5 py-0.5 rounded-sm whitespace-nowrap absolute right-0 -top-1">
            Coming Soon
          </span>
        )}

        {hasSubMenu && (
          <span className="ml-auto size-5 flex-shrink-0 flex items-center justify-center rounded-md bg-drive-text/[0.04]">
            <ChevronDown
              className={cn(
                "size-3 text-drive-text transition-transform duration-200",
                !submenuOpen && "-rotate-90",
              )}
              strokeWidth={2}
            />
          </span>
        )}
      </div>
    </RevealTextLine>
  );

  if (comingSoon) {
    return (
      <div
        className={cn(
          "transition-all duration-300 relative group cursor-not-allowed opacity-70",
          className,
        )}
      >
        {itemContent}
      </div>
    );
  }

  if (hasSubMenu) {
    return (
      <div className={cn("flex flex-col w-full", className)}>
        <button
          type="button"
          aria-expanded={submenuOpen}
          onClick={() => setSubmenuOpen((prev) => !prev)}
          className={cn(FOCUS_ROW, "block", IDLE_PILL)}
        >
          {itemContent}
        </button>

        <div
          aria-hidden={!submenuOpen}
          className={cn(
            "grid overflow-hidden transition-[grid-template-rows] duration-200 ease-out",
            submenuOpen ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
          )}
        >
          <div className="overflow-hidden">
            <div className="flex flex-col pl-4 pt-1 gap-y-0.5">
              {subMenuItems.map((sub) => {
                const subActive =
                  pathname === sub.path || pathname.startsWith(sub.path + "/");

                // Gated sub-item: not a link. Greyed text + orange
                // "Coming Soon" tag, mirroring the web console's sidebar
                // treatment of unreleased features.
                if (sub.comingSoon) {
                  return (
                    <span
                      key={sub.path + sub.label}
                      className="relative flex items-center gap-2.5 px-2 py-1.5 pt-4 rounded-lg cursor-default text-drive-text-label"
                    >
                      {sub.icon && (
                        <span className="size-[18px] flex-shrink-0 flex items-center justify-center text-current">
                          {sub.icon}
                        </span>
                      )}
                      <span className="text-[14px] font-medium leading-5 tracking-[-0.28px] truncate">
                        {sub.label}
                      </span>
                      <span className="absolute right-2 top-1 whitespace-nowrap text-[10px] font-medium text-amber-600 dark:text-amber-500">
                        Coming Soon
                      </span>
                    </span>
                  );
                }

                return (
                  <Link
                    key={sub.path + sub.label}
                    href={sub.path}
                    aria-current={subActive ? "page" : undefined}
                    className={cn(
                      "flex h-8 items-center",
                      FOCUS_ROW,
                      subActive
                        ? cn(ACTIVE_PILL, "gap-2 px-2.5 text-drive-text")
                        : cn(IDLE_PILL, "gap-2.5 px-2 text-drive-text-nav"),
                    )}
                  >
                    {sub.icon && (
                      <span
                        className={cn(
                          "size-[18px] flex-shrink-0 flex items-center justify-center",
                          subActive ? "text-drive-accent" : "text-drive-icon",
                        )}
                      >
                        {sub.icon}
                      </span>
                    )}
                    <span className="text-[14px] font-medium leading-5 tracking-[-0.28px] truncate">
                      {sub.label}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (external) {
    return (
      <button
        type="button"
        onClick={() => void openUrl(href)}
        className={cn(
          FOCUS_ROW,
          "block",
          active ? ACTIVE_PILL : IDLE_PILL,
          className,
        )}
      >
        {itemContent}
      </button>
    );
  }

  if (onClick) {
    return (
      <button
        type="button"
        onClick={onClick}
        className={cn(
          FOCUS_ROW,
          "block",
          active ? ACTIVE_PILL : IDLE_PILL,
          className,
        )}
      >
        {itemContent}
      </button>
    );
  }

  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(FOCUS_ROW, "block", active ? ACTIVE_PILL : IDLE_PILL, className)}
      onClick={() => {
        if (pathname !== href) return;
        // Already here. The Link will not remount the page, so announce
        // the click for any page that holds its own view state.
        setNavReclick((prev) => nextReclick(prev, href));
      }}
    >
      {itemContent}
    </Link>
  );
};

export default NavItem;
