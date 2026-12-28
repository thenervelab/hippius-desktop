/**
 * A folder known to hold no files: its file count is 0, as the server (or the
 * walk of a synced folder) reports for an empty folder. Its size shows as
 * "0 B", as on the web. A size of 0 anywhere else, or on a folder whose count
 * is not known, means the size is not known and shows a dash.
 */
export function isKnownEmptyFolder(file: {
  isFolder?: boolean;
  fileCount?: number | null;
}): boolean {
  return file.isFolder === true && file.fileCount === 0;
}
