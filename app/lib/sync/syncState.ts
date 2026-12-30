/**
 * The one sync state, as Rust works it out (`sync/projection/sync_state.rs`),
 * and the words every surface says it with: the tray popover's line, the tray
 * icon's tooltip, the Linux tray menu and the folder rows. Rust decides the
 * state; this file only words and colours it, so the surfaces cannot disagree.
 */

/** Mirrors Rust's `SyncState` (tagged by `kind`). */
export type SyncState =
  | { kind: "upToDate" }
  | { kind: "syncing"; files: number }
  | { kind: "paused" }
  | { kind: "offline" }
  | { kind: "needsSignIn" }
  | { kind: "storageFull" }
  | { kind: "failed"; files: number }
  | { kind: "noFolders" };

/** Mirrors Rust's `FolderSyncState`. */
export interface FolderSyncState {
  label: string;
  folderName: string;
  state: SyncState;
  /** Epoch ms of the folder's last finished sync, null before the first. */
  lastSyncedAt: number | null;
}

/** Mirrors Rust's `SyncStateReport`: what `get_sync_state` returns and `sync_state_changed` carries. */
export interface SyncStateReport {
  state: SyncState;
  lastSyncedAt: number | null;
  folders: FolderSyncState[];
}

export const SYNC_STATE_CHANGED = "sync_state_changed";

/**
 * How a state reads at a glance: `synced` nothing to do, `active` moving,
 * `attention` waiting on something outside the app (paused, offline),
 * `failed` the user has to act, `idle` nothing to sync.
 */
export type SyncStateTone = "synced" | "active" | "attention" | "failed" | "idle";

export function syncStateTone(state: SyncState): SyncStateTone {
  switch (state.kind) {
    case "upToDate":
      return "synced";
    case "syncing":
      return "active";
    case "paused":
    case "offline":
      return "attention";
    case "needsSignIn":
    case "storageFull":
    case "failed":
      return "failed";
    case "noFolders":
      return "idle";
  }
}

function files(n: number): string {
  return `${n.toLocaleString()} ${n === 1 ? "file" : "files"}`;
}

/** The state in a word or three: "Up to date", "Syncing 12 files", "3 can't sync". */
export function syncStateLabel(state: SyncState): string {
  switch (state.kind) {
    case "upToDate":
      return "Up to date";
    case "syncing":
      return state.files > 0 ? `Syncing ${files(state.files)}` : "Syncing";
    case "paused":
      return "Paused";
    case "offline":
      return "Offline";
    case "needsSignIn":
      return "Sign in to sync";
    case "storageFull":
      return "Storage full";
    case "failed":
      return state.files > 0 ? `${state.files.toLocaleString()} can't sync` : "Can't sync";
    case "noFolders":
      return "No folders";
  }
}

/**
 * The fuller sentence for a tooltip or a screen reader, overall: what is
 * happening and, where there is one, what to do.
 */
export function syncStateSentence(state: SyncState): string {
  switch (state.kind) {
    case "upToDate":
      return "Everything is up to date";
    case "syncing":
      return state.files > 0 ? `Syncing ${files(state.files)}` : "Working out what to sync";
    case "paused":
      return "Syncing is paused";
    case "offline":
      return "Offline. Syncing picks up again when you are back online";
    case "needsSignIn":
      return "Sign in again to keep syncing";
    case "storageFull":
      return "Your storage is full. Upgrade your plan or free up space";
    case "failed":
      return state.files > 0 ? `${files(state.files)} can't sync` : "A folder can't sync";
    case "noFolders":
      return "No folders sync on this computer";
  }
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * When a folder last synced, as people say it: "Synced just now",
 * "Synced 2 min ago", "Synced 3 hr ago", "Synced yesterday",
 * "Synced 4 days ago", then the date.
 */
export function syncedAgo(at: number, now: number, formatDay: (at: number) => string): string {
  const ago = Math.max(0, now - at);
  if (ago < MINUTE) return "Synced just now";
  if (ago < HOUR) return `Synced ${Math.floor(ago / MINUTE)} min ago`;
  if (ago < DAY) return `Synced ${Math.floor(ago / HOUR)} hr ago`;
  const days = Math.floor(ago / DAY);
  if (days === 1) return "Synced yesterday";
  if (days < 7) return `Synced ${days} days ago`;
  return `Synced ${formatDay(at)}`;
}

/** One folder's state by its label, or undefined when the report has not named it. */
export function folderSyncState(
  report: SyncStateReport | null,
  label: string,
): FolderSyncState | undefined {
  return report?.folders.find((folder) => folder.label === label);
}
