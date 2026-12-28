/**
 * Folders on top, keeping the order each group already has. A sort by Name or
 * Size orders the files and the folders among themselves, as Finder does, so
 * a folder never lands between two files.
 */
export function foldersFirst<T extends { original: { isFolder?: boolean } }>(rows: readonly T[]): T[] {
  const folders: T[] = [];
  const files: T[] = [];
  for (const row of rows) (row.original.isFolder ? folders : files).push(row);
  return [...folders, ...files];
}
