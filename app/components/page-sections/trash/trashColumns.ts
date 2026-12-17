// Trash's columns, shared by its table, its loading rows and a folder's rows.

export type TrashColumnId = "name" | "location" | "size" | "deleted" | "purge" | "row_actions";

/**
 * Drive web's Trash columns: Name, Location, Size, Deleted, Deleted in, then
 * the row's Delete forever and Restore buttons. Each has its width and the
 * panel width it appears from (container queries on the table's frame), so a
 * narrow window gives up Deleted, then Location, and the two buttons fold
 * into the row's menu. Name takes what is left. `col` hides with its cells,
 * or a fixed table would hand a hidden column's width to the next one.
 */
export const TRASH_COLUMNS: Record<TrashColumnId, { col: string; cell: string }> = {
  name: { col: "", cell: "" },
  location: { col: "hidden w-[160px] @[52rem]:table-column", cell: "hidden @[52rem]:table-cell" },
  size: { col: "w-[84px]", cell: "" },
  deleted: { col: "hidden w-[158px] @[64rem]:table-column", cell: "hidden @[64rem]:table-cell" },
  purge: { col: "w-[84px]", cell: "" },
  // The buttons from a 44rem panel, the three dots below it.
  row_actions: { col: "w-8 @[44rem]:w-[184px]", cell: "" },
};
export const TRASH_COLUMN_ORDER: readonly TrashColumnId[] = ["name", "location", "size", "deleted", "purge", "row_actions"];
