/**
 * `AppError::Io` — typically `canonicalize` of a missing path. Match the
 * `kind` discriminant, never a substring of `message` (`xdg-open was not
 * found` would otherwise look like a missing file).
 */
export function isIoError(error: unknown): boolean {
  return (error as { kind?: unknown } | null)?.kind === "Io";
}
