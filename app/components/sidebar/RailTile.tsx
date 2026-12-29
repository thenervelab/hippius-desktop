"use client";

import cn from "@/app/lib/utils/cn";
import CustomTooltip2 from "@/components/ui/CustomTooltip2";

/**
 * The collapsed sidebar's items: an icon with the item's name under it, in a
 * tile the width of the rail (Slack, Teams). The name is the one the expanded
 * sidebar shows, on up to two lines, so the rail has no tooltips. One look for
 * every item on the rail, the main sidebar's and the Settings sidebar's, so
 * the two read as one.
 *
 * The icon sits at the same height in every tile; a tile with a two line name
 * is just taller. Its highlight is the expanded sidebar's pill
 * (`ACTIVE_PILL`, `IDLE_PILL` in `NavItem`) drawn round the icon and the name
 * together.
 */

/** The rail's own items, which have no entry in either list of pages. */
export const RAIL_LABELS = {
  new: "New",
  back: "Back",
  search: "Search",
  storage: "Storage",
} as const;

/** Tiles on a window 761 to 900px tall. */
const RAIL_SHORT_WINDOW =
  "[@media(min-height:761px)_and_(max-height:900px)]:min-h-11 [@media(min-height:761px)_and_(max-height:900px)]:pb-1 [@media(min-height:761px)_and_(max-height:900px)]:pt-1.5";

/** Tiles on a window 760px tall or less: about 8px shorter each. */
const RAIL_SHORTER_WINDOW =
  "[@media(max-height:760px)]:min-h-[38px] [@media(max-height:760px)]:gap-0.5 [@media(max-height:760px)]:pb-0.5 [@media(max-height:760px)]:pt-1";

/** The tile itself: a full-width, rounded target with the icon over the word. */
export const RAIL_TILE = cn(
  "relative flex min-h-[46px] w-full flex-col items-center justify-start gap-[3px] rounded-xl border px-0.5 pb-1.5 pt-[7px] text-center outline-none transition-colors duration-200 focus-visible:ring-2 focus-visible:ring-drive-accent",
  // Shorter windows get shorter tiles, so every item, Chat included, stays
  // on screen down to the smallest window. Two ranges that never overlap,
  // so which rule wins never depends on the order Tailwind writes them in.
  RAIL_SHORT_WINDOW,
  RAIL_SHORTER_WINDOW,
);

/** The page you are on: the expanded sidebar's pill, behind icon and word. */
export const RAIL_ACTIVE = "border-white/50 bg-white/60 dark:border-white/10 dark:bg-white/15";
/** Every other item: nothing until hovered. */
export const RAIL_IDLE = "border-transparent hover:bg-white/30 dark:hover:bg-white/10";
/** "+ New" and Back: glass in every state, as their expanded buttons are. */
export const RAIL_GLASS =
  "border-white/60 bg-white/60 shadow-bevel backdrop-blur-drive hover:bg-white/80 data-[state=open]:bg-white/80 dark:border-white/10 dark:bg-white/10 dark:hover:bg-white/15 dark:data-[state=open]:bg-white/15";

/**
 * The name: up to two lines, wrapped between words and balanced so a two line
 * name reads even ("Storage &" over "Plan"). A word wider than the tile is
 * never broken; the text is small enough that none is.
 */
export const RAIL_LABEL =
  "line-clamp-2 block w-full text-balance break-normal text-center text-[10.5px] font-medium leading-[12px] tracking-[-0.1px]";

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
          active ? "text-drive-accent" : "text-drive-icon",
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

/** A tooltip for what is not a name, as the storage ring's details. */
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
      className="mx-auto my-2 h-px w-8 shrink-0 bg-drive-text/10 dark:bg-white/10 [@media(min-height:761px)_and_(max-height:900px)]:my-1.5 [@media(max-height:760px)]:my-1"
    />
  );
}
