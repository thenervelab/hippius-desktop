/**
 * Golden Hippo: noticing that a locked gift has unlocked, without a reload.
 *
 * A gift is locked until the account has a file in Drive (`needs_upload`)
 * or a verified email (`needs_email`). Both are fixed on this page (an
 * upload, a linked email), but the server can take minutes to count a new
 * file, so a read right after the upload can still say "locked". After such
 * an action (or on a page that loads with a file the server has not counted
 * yet) the state is read at once, then every 5 seconds for 2 minutes, every
 * 15 seconds up to 10 minutes and every 30 seconds up to 30 minutes, until
 * it unlocks. One read at a time, and only while the tab is visible: a
 * hidden tab pauses the clock, and coming back reads at once and carries
 * on. Nothing polls while the gift is not locked, and nothing polls without
 * an action that can unlock it.
 *
 * The same logic runs in the Hippius Drive web app and the console.
 */

import type { GoldenHippoState } from "./contract";

/** One stretch of the re-reads: a read every `everyMs` until `untilMs` after the start. */
export interface RecheckPhase {
  everyMs: number;
  untilMs: number;
}

/** After an action: every 5 s for 2 min, every 15 s to 10 min, every 30 s to 30 min. */
export const UNLOCK_RECHECK_CADENCE: readonly RecheckPhase[] = [
  { everyMs: 5_000, untilMs: 2 * 60_000 },
  { everyMs: 15_000, untilMs: 10 * 60_000 },
  { everyMs: 30_000, untilMs: 30 * 60_000 },
];

/** How long a click on a locked entry waits for a fresh state before it carries on. */
export const ENTRY_RECHECK_TIMEOUT_MS = 1_500;

/**
 * A gift this account cannot open yet, for a reason it can fix here: an
 * upload or an email. Only then is the state read again after an action.
 */
export function isLocked(state: GoldenHippoState | null | undefined): boolean {
  if (!state || !state.enabled || state.status !== "active") return false;
  if (state.unwrap || state.has_unwrapped) return false;
  return state.ineligible_reason === "needs_upload" || state.ineligible_reason === "needs_email";
}

/** The wait before the next read, `elapsedMs` (visible time) after the start, or null when the cadence is over. */
export function nextRecheckIn(cadence: readonly RecheckPhase[], elapsedMs: number): number | null {
  for (const phase of cadence) {
    if (elapsedMs + phase.everyMs <= phase.untilMs) return phase.everyMs;
  }
  return null;
}

export interface UnlockWatchOptions {
  /** Reads the state once; resolves to the fresh state (undefined when the read failed). */
  check: () => Promise<GoldenHippoState | null | undefined>;
  cadence?: readonly RecheckPhase[];
  /** The cadence ran out with the gift still locked. */
  onExpire?: () => void;
  /** Whether the tab is visible now. */
  isVisible?: () => boolean;
  /** Calls back once the tab is visible again; returns the unsubscribe. */
  onVisible?: (callback: () => void) => () => void;
  now?: () => number;
  schedule?: (run: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancel?: (timer: ReturnType<typeof setTimeout>) => void;
}

export interface UnlockWatch {
  /** Reads now, then on the cadence, until the gift is no longer locked. A second start begins again. */
  start(): void;
  stop(): void;
  readonly running: boolean;
}

const tabVisible = () => typeof document === "undefined" || document.visibilityState !== "hidden";

const whenTabVisible = (callback: () => void) => {
  if (typeof document === "undefined") return () => {};
  const listener = () => {
    if (document.visibilityState !== "hidden") callback();
  };
  document.addEventListener("visibilitychange", listener);
  return () => document.removeEventListener("visibilitychange", listener);
};

export function createUnlockWatch({
  check,
  cadence = UNLOCK_RECHECK_CADENCE,
  onExpire,
  isVisible = tabVisible,
  onVisible = whenTabVisible,
  now = Date.now,
  schedule = (run, ms) => setTimeout(run, ms),
  cancel = (timer) => clearTimeout(timer),
}: UnlockWatchOptions): UnlockWatch {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let unlisten: (() => void) | null = null;
  // Each start gets its own run, so an answer from an earlier one is ignored.
  let run = 0;
  let running = false;
  // Visible time counts; a hidden stretch moves the start on by its length.
  let startedAt = 0;

  const clear = () => {
    if (timer !== null) cancel(timer);
    timer = null;
    unlisten?.();
    unlisten = null;
  };

  const stop = () => {
    run += 1;
    running = false;
    clear();
  };

  const read = (mine: number) => {
    if (mine !== run) return;
    if (!isVisible()) {
      // Paused: back on the tab, read at once and carry on.
      const pausedAt = now();
      unlisten = onVisible(() => {
        unlisten?.();
        unlisten = null;
        startedAt += now() - pausedAt;
        read(mine);
      });
      return;
    }
    check().then(
      (state) => {
        if (mine !== run) return;
        // A read that failed keeps trying; an answer that is not locked ends the watch.
        if (state && !isLocked(state)) {
          running = false;
          return;
        }
        next(mine);
      },
      () => next(mine),
    );
  };

  const next = (mine: number) => {
    if (mine !== run) return;
    const wait = nextRecheckIn(cadence, now() - startedAt);
    if (wait === null) {
      running = false;
      onExpire?.();
      return;
    }
    timer = schedule(() => {
      timer = null;
      read(mine);
    }, wait);
  };

  return {
    start() {
      stop();
      running = true;
      startedAt = now();
      read(run);
    },
    stop,
    get running() {
      return running;
    },
  };
}

// Asking the page's provider to read again, from anywhere: the upload queue,
// Settings once an email is linked, the unwrap refused as locked.

/** What happened: a file finished uploading, or something else that can unlock it. */
export type RecheckReason = "upload" | "other";
type Listener = (reason: RecheckReason) => void;
const listeners = new Set<Listener>();

/**
 * Asks the mounted provider to read the state again after an action that
 * can unlock the gift. False when no provider listens (the campaign is not
 * built in, or the page has none).
 */
export function requestUnlockRecheck(reason: RecheckReason = "other"): boolean {
  if (listeners.size === 0) return false;
  for (const listener of [...listeners]) listener(reason);
  return true;
}

// This account's upload in this round, kept on this computer (localStorage,
// per account and round) with the time it finished: a reload or a restart
// keeps saying "unlocking" (not "Upload a file") while the server counts it,
// and the time lets the gift stop saying so once it is well past the few
// minutes counting takes. Only the first upload of the round is kept, so a
// drive that syncs all day does not start the count again with every file.

/** How long after an upload the gift says it is being counted ("a few minutes"). */
export const UPLOAD_COUNT_WINDOW_MS = 10 * 60_000;

/**
 * Where an upload stands for a gift that still asks for one. `none`: no
 * upload this round. `counting`: one finished within the window. `stuck`:
 * one finished longer ago and the server has still not counted it.
 */
export type UploadPhase = "none" | "counting" | "stuck";

export function uploadPhase(at: number | null, now: number, windowMs: number = UPLOAD_COUNT_WINDOW_MS): UploadPhase {
  if (at === null) return "none";
  return now - at < windowMs ? "counting" : "stuck";
}

const uploadedKey = (account: string, round: number) => `golden-hippo:uploaded:${account}:${round}`;

/** When this account first finished an upload in this round, or null. */
export function uploadedAt(account: string, round: number): number | null {
  try {
    const at = Number(window.localStorage.getItem(uploadedKey(account, round)));
    return Number.isFinite(at) && at > 0 ? at : null;
  } catch {
    return null;
  }
}

/** Keeps the round's first upload: a later one does not move the time. */
export function markUploaded(account: string, round: number, at: number = Date.now()): void {
  try {
    if (uploadedAt(account, round) !== null) return;
    window.localStorage.setItem(uploadedKey(account, round), String(at));
  } catch {
    // Storage refused: the gift goes on asking for an upload.
  }
}

/** The server has counted it (or the gift moved on): nothing left to remember. */
export function forgetUploaded(account: string, round: number): void {
  try {
    window.localStorage.removeItem(uploadedKey(account, round));
  } catch {
    // Nothing kept.
  }
}

/** The provider's side of `requestUnlockRecheck`. Returns the unsubscribe. */
export function onUnlockRecheck(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Resolves to `promise`'s value, or to undefined after `ms`. Never rejects. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}
