import type { SyncStateReport } from "@/app/lib/sync/syncState";
import type { SyncSnapshot } from "@/app/lib/types/syncSnapshot";
import { getTraySyncLine } from "@/app/lib/tray/traySyncSummary";

/**
 * Which tray icon artwork to show. Each is the hippo with a coloured dot,
 * except `default`, which has none:
 *
 * - `default`: up to date, or no folders (nothing to say).
 * - `syncing`: blue dot, files are moving.
 * - `paused`: amber dot, paused or offline (it will carry on by itself).
 * - `attention`: red dot, something needs the user (sign in, storage full,
 *   files that cannot sync).
 *
 * A stopgap until designed monochrome marks replace the dots.
 */
export type TrayIconKind = "default" | "syncing" | "paused" | "attention";

/**
 * The icon for Rust's sync state (`report`), the same state the popover's
 * line, the tooltip and the Linux menu say. Before the first report has
 * arrived (the first moment after launch) the snapshot alone decides, as
 * the popover's line does then: moving files are `syncing`, failures are
 * `attention`, anything else shows no dot.
 *
 * Failure never reads as healthy: the old artwork showed the "completed"
 * mark after a cycle with failures, and nothing at all for a paused or
 * offline folder.
 */
export function trayIconFor(
  report: SyncStateReport | null | undefined,
  snapshot: SyncSnapshot,
): TrayIconKind {
  if (report) {
    switch (report.state.kind) {
      case "syncing":
        return "syncing";
      case "paused":
      case "offline":
        return "paused";
      case "needsSignIn":
      case "storageFull":
      case "failed":
        return "attention";
      case "upToDate":
      case "noFolders":
        return "default";
    }
  }
  switch (getTraySyncLine(snapshot).tone) {
    case "active":
      return "syncing";
    case "failed":
      return "attention";
    default:
      return "default";
  }
}
