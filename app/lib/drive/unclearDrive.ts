import { refuseSharedName } from "@/app/components/page-sections/drive/folder-list/refuseSharedName";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

/** No drive has a label like it, as with `shared:` and `grant:`. */
const UNCLEAR_PREFIX = "unclear:";

/**
 * The names that do not say which drive a file listed by the server is in.
 *
 * A file of a drive that is not synced here comes with that drive's name for a
 * label, and every call about the file uses it. When a drive synced here has
 * that label, or two online drives have that name, the call can reach another
 * drive, and a file of the same path in it.
 */
export function unclearDriveLabels(
  synced: Iterable<string>,
  online: readonly { folderName: string }[],
): Set<string> {
  const unclear = new Set(synced);
  const seen = new Set<string>();
  for (const { folderName } of online) {
    if (seen.has(folderName)) unclear.add(folderName);
    seen.add(folderName);
  }
  return unclear;
}

/**
 * The files, with those whose drive is unclear under a label of their own and
 * without their ids: whatever asks for one finds nothing, never the other
 * drive's file. A file of a drive synced here has its place on disk
 * (`source`), and its label is that drive's own.
 *
 * Every other file with no place here is in a drive that is not synced here
 * (`unclear` holds every synced label) and the only one by its name, so it is
 * marked as that drive's (`remoteDriveLabel`): Rename and the other server
 * calls act on it there, as on a row of a drive browsed from the server.
 */
export function withClearDrives<T extends FormattedUserFile>(files: readonly T[], unclear: ReadonlySet<string>): T[] {
  return files.map((file) => {
    if (file.source || !file.label) return file;
    if (unclear.has(file.label)) {
      return { ...file, label: `${UNCLEAR_PREFIX}${file.label}`, fileId: undefined, arionHash: "", arionCid: "" };
    }
    return file.fileId && !file.isFolder && !file.remoteDriveLabel ? { ...file, remoteDriveLabel: file.label } : file;
  });
}

/** The name two drives share, for a file that could be in either. */
export function unclearDriveName(file: Pick<FormattedUserFile, "label">): string | null {
  return file.label?.startsWith(UNCLEAR_PREFIX) ? file.label.slice(UNCLEAR_PREFIX.length) : null;
}

/** Says why nothing is done with such a file, and whether it is one. */
export function refuseUnclearDrive(file: Pick<FormattedUserFile, "label">): boolean {
  const folderName = unclearDriveName(file);
  return folderName !== null && refuseSharedName({ folderName, sharesItsName: true });
}

// The tray popover may not ask for the drives, so the main window leaves the
// names where it can read them.
const STORED_LABELS_KEY = "hippius_unclear_drives";

export function storeUnclearDrives(labels: ReadonlySet<string>): void {
  if (labels.size > 0) localStorage.setItem(STORED_LABELS_KEY, JSON.stringify([...labels]));
  else localStorage.removeItem(STORED_LABELS_KEY);
}

export function storedUnclearDrives(): Set<string> {
  try {
    const labels: unknown = JSON.parse(localStorage.getItem(STORED_LABELS_KEY) ?? "[]");
    return new Set(Array.isArray(labels) ? labels.filter((label) => typeof label === "string") : []);
  } catch {
    return new Set();
  }
}
