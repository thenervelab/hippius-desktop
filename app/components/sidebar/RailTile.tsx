"use client";

import cn from "@/app/lib/utils/cn";
import CustomTooltip2 from "@/components/ui/CustomTooltip2";

/**
 * The collapsed sidebar's items: an icon with one short word under it, in a
 * tile the width of the rail (Slack, Teams). One look for every item on the
 * rail, the main sidebar's and the Settings sidebar's, so the two read as one.
 *
 * The tile is 50px tall (44px on a short window, still a full target), with
 * the expanded sidebar's 18px icons, and its highlight is the expanded
 * sidebar's pill (`ACTIVE_PILL`, `IDLE_PILL` in `NavItem`) drawn round the
 * icon and the word together.
 */

/**
 * The longest word the rail holds on one line: 9 characters of 11px medium
 * in the tile's 60px of text room (the widest, "Referrals", is about 50px).
 * Every short label is held to it by `railLabels.test.ts`.
 */
export const RAIL_LABEL_MAX_CHARS = 9;

/** The rail's own items, which have no entry in either list of pages. */
export const RAIL_LABELS = {
  new: "New",
  back: "Back",
  search: "Search",
  storage: "Storage",
} as const;

/** The tile itself: a full-width, rounded target with the icon over the word. */
export const RAIL_TILE =
  "relative flex h-[50px] w-full flex-col items-center justify-center gap-[3px] rounded-xl border px-1 text-center outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-drive-accent [@media(max-height:900px)]:h-11";

/** The page you are on: the expanded sidebar's pill, behind icon and word. */
export const RAIL_ACTIVE = "border-white/50 bg-white/60 dark:border-white/10 dark:bg-white/15";
/** Every other item: nothing until hovered. */
export const RAIL_IDLE = "border-transparent hover:bg-white/30 dark:hover:bg-white/10";
/** "+ New" and Back: glass in every state, as their expanded buttons are. */
export const RAIL_GLASS =
  "border-white/60 bg-white/60 shadow-bevel backdrop-blur-drive hover:bg-white/80 data-[state=open]:bg-white/80 dark:border-white/10 dark:bg-white/10 dark:hover:bg-white/15 dark:data-[state=open]:bg-white/15";

/** The word: one line, never wrapped; an ellipsis only past the bound above. */
export const RAIL_LABEL =
  "block max-w-full truncate text-[11px] font-medium leading-[13px] tracking-[-0.1px]";

/** The classes of a tile in its state. */
export function railTileClass(active: boolean | undefined, className?: string): string {
  return cn(RAIL_TILE, active ? RAIL_ACTIVE : RAIL_IDLE, className);
}

/** The icon over its word, coloured as the expanded rows colour theirs. */
export function RailTileBody({
  icon,
  label,
  active,
}: {
  icon: React.ReactNode;
  label: string;
  active?: boolean;
}) {
  return (
    <>
      <span
        aria-hidden
        className={cn(
          "flex size-[18px] shrink-0 items-center justify-center",
          active ? "text-drive-accent-link" : "text-drive-icon",
        )}
      >
        {icon}
      </span>
      <span className={cn(RAIL_LABEL, active ? "text-drive-text" : "text-drive-text-nav")}>
        {label}
      </span>
    </>
  );
}

/** The full name beside the tile on hover and keyboard focus. */
export function RailTooltip({ name, children }: { name: React.ReactNode; children: React.ReactNode }) {
  return (
    <CustomTooltip2 className="w-full" tooltipContent={name} side="right">
      {children}
    </CustomTooltip2>
  );
}

/** Where the expanded sidebar has a section's heading, the rail has a line. */
export function RailDivider() {
  return (
    <div
      aria-hidden
      data-testid="rail-divider"
      className="mx-auto my-2 h-px w-8 shrink-0 bg-drive-text/10 dark:bg-white/10 [@media(max-height:900px)]:my-1.5"
    />
  );
}
