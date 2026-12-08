// Rows a delete or a move has taken out of the list they were in, before
// the listing says so. The row leaves the list the moment the person acts
// and comes back if the operation fails; once it succeeds it stays hidden
// while the listing catches up, then the entry lapses on its own.
//
// Presentation only: Rust still decides what is deleted or moved, and the
// listing is read again after every change (`notifyFilesMutated`).

import { atom, useSetAtom } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { normalizePath } from "@/app/lib/drive-move/moveLogic";

/** One row taken out of the list: its drive and its path in the drive. */
export interface PendingRemoval {
  label: string;
  path: string;
  /** When the entry lapses (ms since epoch). */
  until: number;
}

/**
 * How long a row stays hidden after its delete or move succeeded, while
 * the listing catches up. Long enough for a slow listing, short enough
 * that a new file of the same name is never hidden for long.
 */
export const SETTLED_HIDE_MS = 60_000;

/**
 * The longest a row stays hidden while its operation is still running: a
 * backstop, so a row whose answer never came cannot stay hidden for good.
 * Moving a large folder to Trash can take minutes.
 */
export const IN_FLIGHT_HIDE_MS = 15 * 60_000;

export const pendingRemovalsAtom = atom<PendingRemoval[]>([]);

/** A row's place, as a pending removal names it. */
export function removalOf(label: string | null | undefined, path: string): Omit<PendingRemoval, "until"> {
  return { label: label || "", path: normalizePath(path) };
}

function samePlace(a: Omit<PendingRemoval, "until">, b: Omit<PendingRemoval, "until">): boolean {
  return a.path === b.path && a.label === b.label;
}

/**
 * Pure: whether a row at `label`/`path` is hidden. A row under a hidden
 * folder is hidden too (an open folder's rows go with it). A row with no
 * label matches any drive, since some lists leave the label off.
 */
export function isPendingRemoval(
  entries: readonly PendingRemoval[],
  label: string | null | undefined,
  path: string,
  now: number,
): boolean {
  if (entries.length === 0) return false;
  const rowLabel = label || "";
  const rowPath = normalizePath(path);
  if (!rowPath) return false;
  return entries.some(
    (e) =>
      e.until > now &&
      (!rowLabel || !e.label || e.label === rowLabel) &&
      (rowPath === e.path || rowPath.startsWith(`${e.path}/`)),
  );
}

/** Pure: `rows` without the hidden ones. Returns `rows` itself when none is hidden. */
export function withoutPendingRemovals<T>(
  rows: readonly T[],
  entries: readonly PendingRemoval[],
  placeOf: (row: T) => { label: string | null | undefined; path: string },
  now: number,
): T[] {
  if (!entries.some((e) => e.until > now)) return rows as T[];
  const kept = rows.filter((row) => {
    const { label, path } = placeOf(row);
    return !isPendingRemoval(entries, label, path, now);
  });
  return kept.length === rows.length ? (rows as T[]) : kept;
}

/** Pure: `entries` with `places` hidden until `until` (replacing any entry for the same place). */
export function hidePlaces(
  entries: readonly PendingRemoval[],
  places: readonly Omit<PendingRemoval, "until">[],
  until: number,
  now: number,
): PendingRemoval[] {
  const live = entries.filter((e) => e.until > now && !places.some((p) => samePlace(p, e)));
  return [...live, ...places.map((p) => ({ ...p, until }))];
}

/** Pure: `entries` without `places`. */
export function showPlaces(
  entries: readonly PendingRemoval[],
  places: readonly Omit<PendingRemoval, "until">[],
): PendingRemoval[] {
  const next = entries.filter((e) => !places.some((p) => samePlace(p, e)));
  return next.length === entries.length ? (entries as PendingRemoval[]) : next;
}

/**
 * Hide rows for an operation: `hide` when it starts, then `settle` the
 * ones it did (they stay hidden while the listing catches up) and `restore`
 * the ones it did not.
 */
export function usePendingRemovals(): {
  hide: (places: Omit<PendingRemoval, "until">[]) => void;
  settle: (places: Omit<PendingRemoval, "until">[]) => void;
  restore: (places: Omit<PendingRemoval, "until">[]) => void;
} {
  const set = useSetAtom(pendingRemovalsAtom);
  const hide = useCallback(
    (places: Omit<PendingRemoval, "until">[]) => {
      if (places.length === 0) return;
      const now = Date.now();
      set((prev) => hidePlaces(prev, places, now + IN_FLIGHT_HIDE_MS, now));
    },
    [set],
  );
  const settle = useCallback(
    (places: Omit<PendingRemoval, "until">[]) => {
      if (places.length === 0) return;
      const now = Date.now();
      set((prev) => hidePlaces(prev, places, now + SETTLED_HIDE_MS, now));
      // Re-render the lists once the entries lapse.
      setTimeout(() => set((prev) => prev.filter((e) => e.until > Date.now())), SETTLED_HIDE_MS + 50);
    },
    [set],
  );
  const restore = useCallback(
    (places: Omit<PendingRemoval, "until">[]) => {
      if (places.length > 0) set((prev) => showPlaces(prev, places));
    },
    [set],
  );
  return { hide, settle, restore };
}

/** The current time, ticking only while some entry is due to lapse. */
export function useRemovalClock(entries: readonly PendingRemoval[]): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
  }, [entries]);
  return now;
}
