// Pure helpers for the Trash page's rows.

import type { TrashRow } from "@/app/lib/tauri/trash";

/** One row's identity: an item id is unique within its drive only. */
export function rowKey(row: Pick<TrashRow, "label" | "itemId">): string {
  return `${row.label}::${row.itemId}`;
}

/** The size column: the bytes a row holds, or "Empty" for a folder with no files. */
export function sizeLabel(row: Pick<TrashRow, "isFolder" | "fileCount" | "totalBytes">, formatBytes: (n: number) => string): string {
  if (row.isFolder && row.fileCount === 0) return "Empty";
  return formatBytes(row.totalBytes);
}

/**
 * Where the name clash dialog says an item is going back to: the folder
 * (or the drive, at its top) when every clash shares it, else "its folder".
 */
export function clashDestinationName(rows: Pick<TrashRow, "driveName" | "parentPath" | "label">[]): string {
  const places = new Set(rows.map((r) => `${r.label}/${r.parentPath}`));
  if (places.size !== 1) return "its folder";
  const [first] = rows;
  const folders = first.parentPath.split("/").filter(Boolean);
  return `“${folders.length > 0 ? folders[folders.length - 1] : first.driveName}”`;
}

/**
 * What a row in the middle of something says instead of its date: a
 * folder still being moved in (its trash stopped part way; Restore puts it
 * back), or a restore that stopped part way (Restore finishes it, the way
 * it started).
 */
export function rowStatus(row: Pick<TrashRow, "state">): string | null {
  if (row.state === "trashing") return "Still moving to Trash";
  if (row.state === "restoring") return "Restore not finished";
  return null;
}

/** The Restore action's words for a row. */
export function restoreLabel(row: Pick<TrashRow, "state">): string {
  return row.state === "restoring" ? "Finish restoring" : "Restore";
}

/**
 * Pure: whether a row matches the Trash search: its name holds the text,
 * any case. An empty search matches every row.
 */
export function matchesTrashSearch(row: Pick<TrashRow, "name">, search: string): boolean {
  const term = search.trim().toLowerCase();
  return term === "" || row.name.toLowerCase().includes(term);
}

/**
 * Pure: the rows Trash shows: from one drive (or all), matching the
 * search, without the ones an action on this page has just taken away.
 */
export function visibleTrashRows<T extends Pick<TrashRow, "label" | "itemId" | "name">>(
  items: readonly T[],
  { drive, allDrives, search, leaving }: { drive: string; allDrives: string; search: string; leaving: ReadonlySet<string> },
): T[] {
  return items.filter(
    (r) => (drive === allDrives || r.label === drive) && !leaving.has(rowKey(r)) && matchesTrashSearch(r, search),
  );
}

/**
 * Pure: what the page shows in place of the table, or `table`. Never the
 * empty state from a list read before the page opened: until a fresh list
 * has loaded, it is the loading rows.
 */
export function trashViewState({
  fresh,
  isError,
  total,
  shown,
}: {
  /** A list was read since the page opened. */
  fresh: boolean;
  isError: boolean;
  /** Rows Trash holds (in the chosen drive), before the search. */
  total: number;
  /** Rows left after the search. */
  shown: number;
}): "loading" | "error" | "empty" | "no-matches" | "table" {
  if (isError) return "error";
  if (!fresh) return "loading";
  if (total === 0) return "empty";
  if (shown === 0) return "no-matches";
  return "table";
}

/** On the name's cells: the checkbox before it is not a column of its own. */
export const NO_LINE_CLASS = "border-l-0";
