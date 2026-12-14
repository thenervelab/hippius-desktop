/**
 * Golden Hippo opens its dialog by itself on the first dashboard page of
 * each sign-in, while this round's gift is still waiting, so it cannot be
 * missed: for a gift that can be unwrapped now, and for an account that
 * needs an email first (the locked present with its Add an email action).
 * Signing out and in again brings it back until the gift is opened. Never
 * for an account that has nothing in Drive yet (it opens as unlocked after
 * the first upload instead), a gift already opened, or a campaign between
 * rounds, over or off. Remembered per account, round and sign-in in this
 * browser (so other tabs of the same sign-in do not open it again); one
 * dialog per visit is decided in `@/lib/auto-dialogs`.
 */

import type { GoldenHippoState } from "./contract";

export interface AutoOpenPlan {
  round: number;
  /** A gift to unwrap now, or a locked one that asks for an email. */
  kind: "ready" | "needs-email";
}

/** What would open by itself this round, or null. */
export function autoOpenPlan(state: GoldenHippoState | null | undefined): AutoOpenPlan | null {
  if (!state || !state.enabled || state.status !== "active" || !state.current_round) return null;
  if (state.has_unwrapped || state.unwrap) return null;
  const round = state.current_round.number;
  if (state.eligible && state.ineligible_reason === null) return { round, kind: "ready" };
  if (state.ineligible_reason === "needs_email") return { round, kind: "needs-email" };
  return null;
}

/** The round whose gift is ready to unwrap now, or null. */
export function autoOpenRound(state: GoldenHippoState | null | undefined): number | null {
  const plan = autoOpenPlan(state);
  return plan?.kind === "ready" ? plan.round : null;
}

const key = (account: string, round: number) => `golden-hippo:auto-opened:${account}:${round}`;

/**
 * One sign-in, as a short stamp: the session's expiry, which each sign-in
 * sets anew and a token refresh keeps; else a digest of the token. Never
 * the token itself.
 */
export function signInStamp(session: { expiresAt?: string | null; token?: string | null } | null | undefined): string {
  if (session?.expiresAt) return `e${session.expiresAt}`;
  const token = session?.token ?? "";
  // FNV-1a: enough to tell two sign-ins apart, and nothing to read back.
  let hash = 0x811c9dc5;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `t${(hash >>> 0).toString(36)}`;
}

/** Whether the dialog was shown this round in this sign-in; null when this browser keeps nothing. */
export function wasAutoOpened(account: string, round: number, signIn: string): boolean | null {
  try {
    return window.localStorage.getItem(key(account, round)) === signIn;
  } catch {
    return null;
  }
}

/** Whether the dialog was shown this round in an earlier sign-in (the gift is still waiting). */
export function shownInEarlierSignIn(account: string, round: number, signIn: string): boolean {
  try {
    const kept = window.localStorage.getItem(key(account, round));
    return kept !== null && kept !== signIn;
  } catch {
    return false;
  }
}

/** Remembers that the dialog was shown this round, in this sign-in. */
export function markAutoOpened(account: string, round: number, signIn: string): void {
  try {
    window.localStorage.setItem(key(account, round), signIn);
  } catch {
    // Storage refused: the provider still opens at most once per page load.
  }
}

/** The Golden Hippo dialog's own frame, so it never counts as "another" dialog. */
export const GOLDEN_HIPPO_DIALOG_FRAME = "golden-hippo-dialog-frame";

/** Another dialog, sheet or modal is open on the page (an upload, onboarding, ...). */
export function anotherDialogOpen(doc: Document = document): boolean {
  const open = doc.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"], [aria-modal="true"]');
  for (const el of open) {
    if (el.dataset.testid === GOLDEN_HIPPO_DIALOG_FRAME || el.closest(`[data-testid="${GOLDEN_HIPPO_DIALOG_FRAME}"]`)) {
      continue;
    }
    if (el.getAttribute("data-state") === "closed" || el.hidden || el.getAttribute("aria-hidden") === "true") continue;
    return true;
  }
  return false;
}
