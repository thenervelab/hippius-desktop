/**
 * Sentinel `source` value carried by REMOTE folder rows (and remote nested
 * URLs' `folderSource` param): `remote://<label>`. Folder rows need *some*
 * source for the folder-URL builders to thread through, and this one lets
 * `DriveContainer` recognize a nested navigation as remote and recover the
 * drive label without a local path existing.
 */
export const REMOTE_SOURCE_PREFIX = "remote://";

/** The drive label out of a `remote://<label>` source, or null. */
export function remoteLabelFromSource(source: string | null | undefined): string | null {
  if (!source || !source.startsWith(REMOTE_SOURCE_PREFIX)) return null;
  const label = source.slice(REMOTE_SOURCE_PREFIX.length);
  return label.length > 0 ? label : null;
}
