/**
 * Golden Hippo in the notifications bell: one item, "This week's gift is
 * ready", while this round's gift waits for the account (ready to open, or
 * locked until an email or a first upload). It counts as unread until it is
 * clicked or the gift is opened, once per round: a new round brings it back
 * unread. It is not a row in the app's notifications table (Rust keeps
 * those); like the banner it follows the campaign state, so it leaves the
 * bell by itself when the gift is opened or the round ends.
 */

import { entryView, type EntryKind } from "./card-view";
import type { GoldenHippoState } from "./contract";

export const GIFT_BELL_COPY = {
  title: "This week's gift is ready",
} as const;

export interface GiftBellItem {
  round: number;
  title: string;
  /** What the gift waits for, under the title. */
  line: string;
  kind: EntryKind;
  unread: boolean;
}

const WAITING: readonly EntryKind[] = ["ready", "needs-email", "needs-upload", "unlocking"];

/**
 * The bell's gift item for a state, or null when there is none: no answer,
 * the campaign off, not in a round, a team or test account, or the gift
 * already opened. `read` says whether this round's item was clicked.
 */
export function giftBellItem(
  state: GoldenHippoState | null | undefined,
  {
    counting = false,
    slow = false,
    hasFiles = false,
    read = false,
  }: { counting?: boolean; slow?: boolean; hasFiles?: boolean; read?: boolean } = {},
): GiftBellItem | null {
  if (!state || state.status !== "active" || !state.current_round) return null;
  if (state.has_unwrapped || state.unwrap) return null;
  const entry = entryView(state, { counting, slow, hasFiles });
  if (!entry || !WAITING.includes(entry.kind)) return null;
  return {
    round: state.current_round.number,
    title: GIFT_BELL_COPY.title,
    line: entry.line ?? entry.title,
    kind: entry.kind,
    unread: !read,
  };
}

const readKey = (account: string, round: number) => `golden-hippo:bell-read:${account}:${round}`;

/** Whether this round's bell item was clicked, on this computer. */
export function isBellItemRead(account: string, round: number): boolean {
  try {
    return window.localStorage.getItem(readKey(account, round)) === "1";
  } catch {
    return false;
  }
}

export function markBellItemRead(account: string, round: number): void {
  try {
    window.localStorage.setItem(readKey(account, round), "1");
  } catch {
    // Storage refused: the item reads as read until the app reloads.
  }
}
