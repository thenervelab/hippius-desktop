import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { isKnownEmptyFolder } from "@/lib/utils/emptyFolder";
import { formatBytesFromBigInt } from "@/lib/utils/formatBytes";

/**
 * What an open folder holds, from the rows of its level, for the toolbar.
 *
 * Only what those rows can say. The size adds up when every one of them knows
 * its own (a folder's covers what is in it). The number of files is theirs to
 * give only where the level has no folders: how many files a folder holds is
 * not in its row, and counting the folder as a file would be a wrong number.
 * `complete` is false when the server sent one page of a longer level.
 */
export function folderTotals(
  rows: readonly FormattedUserFile[],
  complete: boolean,
): { size?: string; files?: number } {
  if (!complete || rows.length === 0) return {};
  let bytes = 0;
  let sized = true;
  for (const row of rows) {
    if (row.size || isKnownEmptyFolder(row) || (!row.isFolder && row.size === 0)) bytes += row.size ?? 0;
    else sized = false;
  }
  return {
    ...(sized ? { size: formatBytesFromBigInt(BigInt(bytes)) } : {}),
    ...(rows.some((row) => row.isFolder) ? {} : { files: rows.length }),
  };
}
