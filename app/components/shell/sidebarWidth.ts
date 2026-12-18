/**
 * The two widths of the sidebar slot, and the matching left margin of the
 * main column beside it (`SidebarSlot`, `MainColumn`).
 *
 * Collapsed, the sidebar is a rail of icons with a one-word name under each.
 * It is wide enough for the macOS window buttons to sit inside it on their
 * own row: they start 12px in and take about 60px, so 84px leaves the same
 * 12px on their right. Windows and Linux get the same width, so the layout
 * is the same everywhere.
 *
 * The window buttons keep their physical size at every zoom level (see
 * `platformChrome.ts`), so zoomed out the rail grows in CSS px by the same
 * factor and never becomes narrower than they are. `--zoom-inverse` is 1 on
 * other platforms and at 100%, where this is plain 84px.
 */
export const RAIL_WIDTH_PX = 84;

/** The rail's width as a CSS length, for the FLIP in `MainColumn`. */
export const RAIL_WIDTH_CSS = "max(84px,calc(84px*var(--zoom-inverse,1)))";
/** The expanded sidebar's width as a CSS length. */
export const SIDEBAR_WIDTH_CSS = "16.4375rem";

// Written out in full so Tailwind finds each class in the source.
export const RAIL_W = "w-[max(84px,calc(84px*var(--zoom-inverse,1)))]";
export const RAIL_ML = "ml-[max(84px,calc(84px*var(--zoom-inverse,1)))]";
export const SIDEBAR_W = "w-[16.4375rem]";
export const SIDEBAR_ML = "ml-[16.4375rem]";
