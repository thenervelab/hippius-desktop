import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

/**
 * Identity key for a selected row. `label` + `actualFileName` is globally
 * unique for files (whose actualFileName is the full sync-root-relative path),
 * but folder rows carry only their basename in `actualFileName`, so
 * `parentRelativePath` is the disambiguator that makes the same folder name in
 * two different locations distinct.
 */
export const selectionKey = (file: FormattedUserFile): string => {
  const name = file.actualFileName ?? file.name;
  if (file.isFolder) {
    const parent = file.parentRelativePath ?? "";
    return `folder:${file.label ?? ""}::${parent ? `${parent}/` : ""}${name}`;
  }
  return `file:${file.label ?? ""}::${name}`;
};

/**
 * The drive-relative path of a row. A file's `actualFileName` is that path; a
 * folder carries its own name there and where it lies in `parentRelativePath`.
 */
export function selectionPath(file: FormattedUserFile): string {
  const name = file.actualFileName ?? file.name;
  const parent = file.isFolder ? (file.parentRelativePath ?? "") : "";
  return parent ? `${parent}/${name}` : name;
}

/** Whether `row` lies somewhere inside `folder`. A folder is not inside itself. */
export function folderContains(folder: FormattedUserFile, row: FormattedUserFile): boolean {
  return (
    Boolean(folder.isFolder) &&
    (folder.label ?? "") === (row.label ?? "") &&
    selectionPath(row).startsWith(`${selectionPath(folder)}/`)
  );
}

/** The selected folder a row is covered by: the outermost, when folders are nested. */
export function coveringFolder(
  row: FormattedUserFile,
  selected: readonly FormattedUserFile[],
): FormattedUserFile | null {
  return selected
    .filter((other) => folderContains(other, row))
    .reduce<FormattedUserFile | null>(
      (outermost, other) =>
        outermost && selectionPath(outermost).length <= selectionPath(other).length ? outermost : other,
      null,
    );
}

/**
 * What stays selected in place of `folder` when `row`, somewhere inside it, is
 * unticked: every row on screen inside the folder, except the row itself and
 * the folders it lies in. `onScreen` holds every open level between the two.
 * What lies in a folder that is not open stays covered by that folder's row.
 */
export function selectionWithoutRow(
  row: FormattedUserFile,
  folder: FormattedUserFile,
  onScreen: readonly FormattedUserFile[],
): FormattedUserFile[] {
  const rowKey = selectionKey(row);
  const kept = onScreen.filter(
    (other) =>
      folderContains(folder, other) && selectionKey(other) !== rowKey && !folderContains(other, row),
  );
  // Where a folder and something inside it are both on screen, the folder
  // stands for both.
  return kept.filter((other) => !kept.some((outer) => folderContains(outer, other)));
}

/**
 * Drop every STRICT descendant of `folder` from `selected` — same label, path
 * under `${folderFullPath}/`. The folder row itself is preserved.
 *
 * The `/` suffix on the prefix is what prevents the sibling false-positive: a
 * folder "a" must not subsume "ab/file" (which is a different folder's child).
 * The label guard keeps two same-named folders on different drives independent.
 *
 * Shared by both selection paths: `removeDescendantsOf` (keep the folder,
 * drop its children) and `toggleFolderSelection` (which calls this in its
 * toggle-ON branch, where the folder is provably absent from `selected`, then
 * appends it — so preserving-the-folder-itself here is a no-op there).
 */
export function removeDescendantsFromSelection(
  selected: FormattedUserFile[],
  folder: FormattedUserFile
): FormattedUserFile[] {
  return selected.filter((f) => !folderContains(folder, f));
}
