// The look of the files table, shared by Drive, Shared drives and Trash so a
// fix to one lands on all three.

/** Header cell: 32px, title case, column dividers. */
export const FILE_TABLE_HEADER_CELL_CLASS =
  "h-8 px-2 py-2 border-x-0 border-r last:border-r-0 border-grey-dark-100 text-grey-dark-600 dark:bg-black-600 dark:border-black-300 dark:hover:bg-black-400";

/** Body row: striped, with the grey hover. */
export const FILE_TABLE_ROW_CLASS =
  "border-b-0 odd:bg-grey-light-200 even:bg-grey-light-400 hover:bg-grey-light-300 dark:odd:bg-black-500 dark:even:bg-black-primary-bg dark:hover:bg-black-300";

/**
 * A selected row's tint. Important because the stripes are `:nth-child`
 * rules, which outrank a plain background, so the tint never showed.
 */
export const FILE_TABLE_ROW_SELECTED_CLASS = "!bg-primary-60/10";

/** Body cell: 30px rows with column dividers. */
export const FILE_TABLE_CELL_CLASS =
  "px-2 py-[5px] border-x-0 border-r last:border-r-0 border-grey-dark-100 text-grey-dark-800 text-sm dark:border-black-300";

/** The muted 12px text of every column after the name. */
export const FILE_TABLE_META_TEXT_CLASS =
  "text-grey-dark-800 text-xs font-medium truncate tracking-[-0.24px]";

/** The fixed width of the checkbox column. */
export const SELECTION_COLUMN_WIDTH_PX = 40;
