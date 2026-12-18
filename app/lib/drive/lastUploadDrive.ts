// The drive the last upload went to, so an upload started outside a drive
// (the New menus, the empty states, the tray) opens on it. One per computer,
// tied to the account it was used with: another account's drive label means
// nothing here.

const KEY = "hippius:last-upload-drive";

/** The label of the drive this account last uploaded to, if any. */
export function lastUploadDrive(account: string | null | undefined): string | null {
  if (!account || typeof window === "undefined") return null;
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? "null") as {
      account?: unknown;
      label?: unknown;
    } | null;
    return saved?.account === account && typeof saved.label === "string" && saved.label
      ? saved.label
      : null;
  } catch {
    return null;
  }
}

/** Remembers the drive an upload was just sent to. */
export function rememberUploadDrive(
  account: string | null | undefined,
  label: string | null | undefined,
): void {
  if (!account || !label || typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify({ account, label }));
  } catch {
    // Not remembering it only means the next upload opens on the first drive.
  }
}

/**
 * Pure: the drive an upload from a New menu opens on. The one this account
 * last uploaded to while it can still take files, else none, which leaves the
 * dialog's own choice: the first drive synced here, else the first online.
 */
export function menuUploadDrive(
  last: string | null,
  synced: readonly string[],
  online: readonly string[],
): string | null {
  return last && (synced.includes(last) || online.includes(last)) ? last : null;
}
