// The look of the files table, shared by Drive, Shared drives and Trash so a
// fix to one lands on all three.

/**
 * The lines between the columns. None after the last named column: the menu
 * at the end of the row is not a column of its own.
 */
const COLUMN_LINES =
  "border-x-0 border-r last:border-r-0 [&:nth-last-child(2)]:border-r-0 border-drive-border";

/** Header cell: 32px, title case, column dividers. */
export const FILE_TABLE_HEADER_CELL_CLASS = `h-8 px-2 py-0 ${COLUMN_LINES} text-body-04 font-medium text-drive-text-subtle hover:bg-drive-row-active`;

/** The two bands rows alternate between. */
export const FILE_TABLE_STRIPE_CLASS = "odd:bg-drive-overlay even:bg-drive-canvas";

/** Body row: striped, with the hover fill. */
export const FILE_TABLE_ROW_CLASS = `border-b-0 ${FILE_TABLE_STRIPE_CLASS} hover:bg-drive-row-active`;

/**
 * A selected row's tint: `TABLE_ROW_SELECTED_CLASSNAME` of the table kit.
 * Important because the stripes are `:nth-child` rules, which outrank a plain
 * background, so the tint never showed.
 */
export const FILE_TABLE_ROW_SELECTED_CLASS =
  "!bg-drive-accent/10 hover:!bg-drive-accent/[0.14]";

/** Body cell: 26px rows with column dividers. */
export const FILE_TABLE_CELL_CLASS = `h-[26px] px-2 py-[3px] ${COLUMN_LINES} text-body-04 text-drive-text-subtle`;

/** The muted 12px text of every column after the name. */
export const FILE_TABLE_META_TEXT_CLASS = "truncate text-body-04 text-drive-text-subtle";

/** The fixed width of Trash's checkbox column. */
export const SELECTION_COLUMN_WIDTH_PX = 40;
