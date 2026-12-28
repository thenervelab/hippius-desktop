/** The folder part of a drive-relative path: "Captures/a.mp4" → "Captures". */
export function parentOf(path: string): string {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  const i = trimmed.lastIndexOf("/");
  return i === -1 ? "" : trimmed.slice(0, i);
}

/** The last segment of a drive-relative path: the file's own name. */
export function baseNameOf(path: string): string {
  const trimmed = path.replace(/^\/+|\/+$/g, "");
  return trimmed.slice(trimmed.lastIndexOf("/") + 1);
}
