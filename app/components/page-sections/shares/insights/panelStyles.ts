import { cn } from "@/lib/utils";

// The Insights panel's shared classes, on the Drive tokens, so every line and
// text tone in it matches.
export const MUTED = "text-drive-text-muted";
export const STRONG = "text-drive-text";
export const HAIRLINE = "border-drive-border";
export const DIVIDE = "divide-drive-border";
export const SKELETON = "animate-pulse rounded bg-drive-skeleton motion-reduce:animate-none";
export const BAR_TRACK = "h-1 overflow-hidden rounded-full bg-drive-muted";
export const BAR_FILL = "h-full rounded-full bg-drive-accent";
// The quiet fill on the panel's background.
export const FILL = "bg-drive-muted";
// A quiet card on the panel's background.
export const CARD = cn("rounded-[12px]", FILL);
// The hairline drawn as a ring, for boxes that sit flush in a column (the
// preview, the link field, the numbers), so it adds no width to them.
export const RING = "ring-1 ring-inset ring-drive-border";
export const FOCUS = "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40";
export const TEXT_LINK = cn(
  "inline-flex items-center gap-1 rounded text-[12.5px] font-medium text-drive-accent-link hover:underline",
  FOCUS,
);
/** A square icon button in the panel's header. */
export const ICON_BUTTON = cn(
  "flex size-[30px] shrink-0 items-center justify-center rounded-lg text-drive-text-muted transition-colors",
  "hover:bg-drive-row-active hover:text-drive-text",
  FOCUS,
);
/** What floats over the panel: the comment menu and Link settings. */
export const FLOATING = cn("rounded-[12px] border bg-drive-overlay shadow-popover", HAIRLINE);

// Charts: one look for every chart in the panels (where people stopped, time
// per page, a viewer's pages, a folder's pages). One baseline, a faint top
// line, soft fills, one value label, and the exact numbers on hover or focus.
/** Axis and value labels: the panel's small text, not a mono face. */
export const CHART_LABEL = cn("text-[11px] leading-4 tabular-nums", MUTED);
/** The chart's one solid line, at zero. */
export const CHART_BASELINE = "border-drive-border";
/** The faint line at the top of the scale. */
export const CHART_TOPLINE = "border-drive-border/50";
/** The series colour, as `currentColor`. */
export const CHART_INK = "text-drive-accent-link";
/** A bar at rest, and the one under the pointer or keys. */
export const CHART_BAR = "bg-drive-accent/30";
export const CHART_BAR_ACTIVE = "bg-drive-accent";
/** A bar with nothing in it: a sliver on the baseline. */
export const CHART_BAR_EMPTY = "bg-drive-border";
/** The hover and focus readout. */
export const CHART_TOOLTIP = cn(
  "pointer-events-none absolute z-10 whitespace-nowrap rounded-[7px] px-2 py-1 text-[11.5px] font-medium tabular-nums shadow-sm",
  "bg-drive-chart-tooltip text-drive-on-accent",
);
/** Keyboard focus on a chart: a ring clear of its marks. */
export const CHART_FOCUS = cn(
  "rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 focus-visible:ring-offset-4",
  "focus-visible:ring-offset-drive-surface",
);
