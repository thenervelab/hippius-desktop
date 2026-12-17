// The look of the files table, shared by Drive, Shared drives and Trash so a
// fix to one lands on all three.
//
// The numbers are the design's: a 30px heading over a 1px line, 5px of air,
// then 26px rows. The rows' stripes stop short of the panel's edges (7px on
// the left, 14px on the right, where the scroll rail is) and are rounded by
// 8px, while the lines between the columns run the whole height.

/**
 * The lines between the columns. The first column starts without one, and
 * so does the last, the menu at the end of a row: it is not a column of its own.
 */
const COLUMN_LINES =
  "border-0 border-l border-solid border-drive-border first:border-l-0 last:border-l-0";

/**
 * The type of the columns after the name: Figma's #7d7d7d in light. In dark a
 * step brighter than the page's subtle grey, so a long list stays readable
 * under the #e3e3e3 names (Drive web's dark body text).
 */
export const FILE_TABLE_META_COLOR = "text-grey-dark-800 dark:text-drive-text-muted";

/**
 * Heading cell: stays at the top of the panel while the rows scroll, with the
 * line under it and the air before the first row as part of its own height.
 */
export const FILE_TABLE_HEADER_CELL_CLASS = `sticky top-0 z-10 h-9 bg-drive-surface px-2 pb-0 pt-1.5 align-top ${COLUMN_LINES} text-body-04 font-medium text-drive-text-faint dark:text-drive-text-subtle after:pointer-events-none after:absolute after:inset-x-0 after:top-[30px] after:h-px after:bg-drive-border`;

/**
 * Where a name starts in its cell: past the 17px rail of a folder's chevron and
 * its 8px gap. The heading's label lines
 * up with the icons under it.
 */
export const FILE_TABLE_NAME_START_PX = 25;

/** One level of an expanded folder: a child's icon sits under its parent's name. */
export const FILE_TABLE_LEVEL_INDENT_PX = 24;

/**
 * A row's fill, set once on the row and painted by its cells, which is what
 * lets the ends be rounded. Every state of a row (picked, refused, taking a
 * drop) sets `--row-fill` instead of a background of its own.
 */
const ROW_FILL =
  "[&>td]:bg-[var(--row-fill)] [&>td:first-child]:rounded-l-lg [&>td:last-child]:rounded-r-lg";

/** The two bands rows alternate between, on through the rows of an open folder. */
export const FILE_TABLE_STRIPE_CLASS = `odd:[--row-fill:var(--drive-overlay)] even:[--row-fill:var(--drive-canvas)] ${ROW_FILL}`;

/**
 * Body row: striped, with the hover fill. `group/row` shows the menu's dots,
 * the row the arrow keys are on has a ring (`[data-row-keys]` in globals.css),
 * and a row scrolled to stops below the headings.
 */
export const FILE_TABLE_ROW_CLASS = `group/row scroll-mt-9 rounded-lg border-b-0 outline-none ${FILE_TABLE_STRIPE_CLASS} hover:[--row-fill:var(--drive-row-hover)]`;

/** A picked row. Important because the stripes and the hover outrank it. */
export const FILE_TABLE_ROW_SELECTED_CLASS = "![--row-fill:var(--drive-row-selected)]";

/** A row whose upload was refused. */
export const FILE_TABLE_ROW_ERROR_CLASS = "![--row-fill:var(--drive-danger-soft)]";

/** Body cell: 26px rows with column dividers. */
export const FILE_TABLE_CELL_CLASS = `h-[26px] px-2 py-0 ${COLUMN_LINES} text-body-04 ${FILE_TABLE_META_COLOR}`;

/** The muted 12px text of every column after the name. */
export const FILE_TABLE_META_TEXT_CLASS = `truncate text-body-04 ${FILE_TABLE_META_COLOR}`;

/**
 * The three dots at the end of a row: there for a pointer on the row, the
 * keyboard on anything in it, or while their menu is open. They only fade, so
 * a row never changes size. Always there on a touch screen, which has no hover.
 */
export const FILE_TABLE_ROW_MENU_CLASS =
  "action-menu-area size-6 rounded-md p-0 text-drive-icon opacity-0 transition-opacity hover:text-drive-text focus-visible:opacity-100 group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100";

/** The fixed width of Trash's checkbox column. */
export const SELECTION_COLUMN_WIDTH_PX = 40;
