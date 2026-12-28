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

/** Trash's filters, as Drive web's: file type, size and the day it was deleted. */
export interface TrashFilters {
  /** One extension, as the File type pill gives it ("pdf"). */
  fileExtension?: string;
  /** The Size pill's buckets (`EnhancedFileSizeSelector`); several are one or the other. */
  fileSizes?: number[];
  /** When it went to Trash, as whole local days, `YYYY-MM-DD`. */
  deletedBetween?: { from: string; to: string };
}

const DAY_MS = 86_400_000;

/** Midnight at the start of a `YYYY-MM-DD` day, local time. */
function dayStart(day: string): number {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(year, (month || 1) - 1, date || 1).getTime();
}

/**
 * Whether a size falls in one of the Size pill's buckets, by the same rule
 * Rust applies to the drive's files (`filter_file_entries`), so the pill
 * means the same thing on every page.
 */
function inSizeBucket(size: number, bucket: number): boolean {
  switch (bucket) {
    case 1:
      return size < 1_000_000;
    case 1_000_000:
      return size >= 1_000_000 && size <= 100_000_000;
    case 100_000_000:
      return size > 100_000_000 && size <= 1_000_000_000;
    case 1_000_000_000:
      return size > 1_000_000_000;
    default:
      return size >= bucket;
  }
}

/**
 * Pure: whether a row passes Trash's filters. A folder has no extension, so a
 * file type leaves folders out; the size is the row's total and the day is
 * the one it went to Trash. No filter set passes every row.
 */
export function matchesTrashFilters(
  row: Pick<TrashRow, "name" | "isFolder" | "totalBytes" | "trashedAt">,
  filters: TrashFilters,
): boolean {
  if (filters.fileExtension) {
    if (row.isFolder) return false;
    const dot = row.name.lastIndexOf(".");
    const ext = dot > 0 ? row.name.slice(dot + 1).toLowerCase() : "";
    if (ext !== filters.fileExtension.toLowerCase()) return false;
  }
  if (filters.fileSizes && filters.fileSizes.length > 0) {
    if (!filters.fileSizes.some((bucket) => inSizeBucket(row.totalBytes, bucket))) return false;
  }
  if (filters.deletedBetween?.from) {
    const from = dayStart(filters.deletedBetween.from);
    const to = dayStart(filters.deletedBetween.to || filters.deletedBetween.from) + DAY_MS;
    const at = row.trashedAt * 1000;
    if (at < from || at >= to) return false;
  }
  return true;
}

/** Pure: how many of Trash's filters are set, for "Clear filters". */
export function activeTrashFilterCount(filters: TrashFilters): number {
  return (
    (filters.fileExtension ? 1 : 0) +
    (filters.fileSizes && filters.fileSizes.length > 0 ? 1 : 0) +
    (filters.deletedBetween?.from ? 1 : 0)
  );
}
