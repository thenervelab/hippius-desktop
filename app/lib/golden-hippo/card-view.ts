/**
 * What the Golden Hippo entry point (banner, sidebar card) and its dialog
 * show, from the server's state and what happened in this page (a card
 * scratched, an email being linked, a prize confirmed, a failed call). Pure,
 * so every state is tested without rendering.
 */

import type { GoldenHippoState, GoldenHippoUnwrap, HippoKind, PrizeStatus } from "./contract";

/** The gift illustration (from the Hippius Drive design), in the panel and the entry points. Replace the file to change it. */
export const GOLDEN_HIPPO_GIFT_ART = "/golden-hippo/gift.webp";

export const GOLDEN_HIPPO_COPY = {
  eyebrow: "December gift",
  // The small panel
  introTitle: "Gift",
  /** The intro when it opens again in a later sign-in, the gift still unopened. */
  waitingTitle: "Your gift is waiting",
  introLine: "A gift is ready for you. Let's unwrap it together.",
  lockEmail: "Add an email to play",
  lockUpload: "Upload a file to play",
  /** An upload this account made this round, which the server has not counted yet. */
  unlockingTitle: "Your gift is unlocking",
  unlockingLine: "We're counting your upload. This can take a few minutes.",
  /** Still not counted well past those few minutes: no longer said to be counting. */
  stuckTitle: "Your gift is still locked",
  stuckLine: "Your upload hasn't been counted yet. Check again later.",
  // The card dialog
  readyTitle: "You've got a gift!",
  unlockedTitle: "Your gift is unlocked!",
  needsEmailLine: (until: string) =>
    `Prizes are sent by email, so your account needs one first. Your gift waits here until ${until}.`,
  needsUploadLine: (until: string) =>
    `Golden Hippo is for people who use Drive. Upload any file, then come back to unwrap. Your gift waits here until ${until}.`,
  /** The server asks for an upload from an account whose Drive already has files. */
  needsNewUploadLine: (until: string) =>
    `Upload a new file, then come back to unwrap. Your gift waits here until ${until}.`,
  // The card
  coverEyebrow: "DECEMBER GIFT",
  coverTitle: "Scratch to unwrap",
  coverLine: "One gift per player, every week.",
  coverFoot: "HIPPIUS DRIVE",
  scratchHint: "Scratch the card to unwrap this week's gift.",
  unwrappingHint: "Unwrapping your gift",
  clickToFlip: "Click the card to flip it.",
  tapToFlip: "Tap the card to flip it.",
  reveal: "Reveal",
  flip: "Flip",
  cardFront: "Gift card, front. Press to see the details on the back.",
  cardBack: "Gift card, back with the details. Press to see the front.",
  backPlayer: "PLAYER",
  backRound: "ROUND",
  backPrize: "PRIZE",
  backStatus: "STATUS",
  backUnwrapped: "UNWRAPPED",
  prizeGolden: "Drive Max \u00b7 12 months",
  prizeSilver: "$10 account balance",
  prizeStandard: "A thank-you from the team",
  statusOpened: "Opened",
  prizeFoot: "One prize per person. Confirmed by email within one working day.",
  // The result
  goldenHeadline: "You found a golden hippo!",
  goldenLine: "A free year of Drive Max is yours.",
  silverHeadline: "You found a silver hippo!",
  silverLine: "$10 is on its way to your account balance.",
  standardHeadline: "You got the standard hippo!",
  /** "Thursday": the weekday the next round starts. */
  standardLine: (day: string) => `Come back ${day} for another shot at gold.`,
  standardLineSoon: "Come back next week for another shot at gold.",
  standardLast: "Thanks for playing this December.",
  nextGiftOn: (date: string) => `Next gift on ${date}`,
  thanks: "Thanks for playing, and happy holidays from Hippius.",
  previewPrize: "Prizes start when the campaign goes live.",
  // The prize step and status
  prizeEmailAsk: "Where should we send your prize?",
  prizeEmailWhy: "Private Apple addresses don't always get our email. Add one that does.",
  approved: "Added to your account. Enjoy!",
  pendingLine: "We'll email you within one working day.",
  prizeSaved: "Your prize is saved. You can add an email later from the gift card.",
  shareOnX: "Share on X",
  rejected: "This prize couldn't be confirmed.",
  openedTitle: "You opened this week's gift",
  betweenTitle: (next: string) => `Your next gift arrives ${next}`,
  endedTitle: "That's a wrap. Thanks for playing!",
  errorTitle: "This gift is being stubborn. Try again.",
  // Pills
  pillConfirming: "Confirming",
  pillAdded: "Added",
  pillRejected: "Not confirmed",
  // Dialog actions
  addEmail: "Add an email",
  uploadFile: "Upload a file",
  tryAgain: "Try again",
  checkAgain: "Check again",
  done: "Done",
  close: "Close",
  // Entry points
  entryReady: "Your gift is ready",
  entryReadyLine: "Open it to see which hippo is inside.",
  entryWaiting: "A gift is waiting",
  entryNeedsEmail: "Add an email to your account to play.",
  entryNeedsUpload: "Upload a file to unlock your gift",
  entryNeedsNewUpload: "Upload a new file to unlock your gift",
  entryNext: (date: string) => `Next gift on ${date}`,
  entryEnds: (date: string) => `The campaign ends on ${date}`,
  entryLastGift: "That was the last gift",
  entryOpened: "You opened this week's gift.",
  sidebarReadyTitle: "Gift",
  sidebarReadyLine: "A gift is ready for you. Let's unwrap it together.",
  unwrap: "Unwrap",
  closePanel: "Close",
  open: "Open",
  upload: "Upload",
  viewGift: "View card",
  hide: "Hide",
  // The email form
  emailLabel: "Email address",
  sendCode: "Send code",
  confirmTitle: "Confirm your email",
  codeLine: (email: string) => `Enter the code we sent to ${email}.`,
  codeLabel: "6-digit code",
  confirm: "Confirm",
  cancel: "Cancel",
  demo: "Demo",
} as const;

// Dates, in UTC like the rounds.

const SHORT_DAY = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});

const validDate = (iso: string | null | undefined): iso is string => !!iso && !Number.isNaN(Date.parse(iso));

/** "Wed 16 Dec", or null. The weekday comes from the date, never assumed. */
export function dayDate(iso: string | null | undefined): string | null {
  if (!validDate(iso)) return null;
  return SHORT_DAY.format(new Date(iso)).replace(",", "");
}

const MONTH_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const FULL_DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

/** "Dec 3 to 9", or "Nov 30 to Dec 6" across a month; null without dates. */
export function roundSpan(startIso: string | null | undefined, endIso: string | null | undefined): string | null {
  if (!validDate(startIso) || !validDate(endIso)) return null;
  const start = new Date(startIso);
  // A round ends at midnight after its last day: name the last day.
  const end = new Date(Date.parse(endIso) - 1);
  const from = MONTH_DAY.format(start);
  const sameMonth = start.getUTCMonth() === end.getUTCMonth();
  return `${from} to ${sameMonth ? end.getUTCDate() : MONTH_DAY.format(end)}`;
}

/** "Dec 3, 2026", or null. */
export function fullDate(iso: string | null | undefined): string | null {
  return validDate(iso) ? FULL_DAY.format(new Date(iso)) : null;
}

/** "2026", or "" without a date. */
export function yearOf(iso: string | null | undefined): string {
  return validDate(iso) ? String(new Date(iso).getUTCFullYear()) : "";
}

/** Whole days from `now` until `iso` (at least 1), or null. */
export function daysUntil(iso: string | null | undefined, now: number): number | null {
  if (!validDate(iso)) return null;
  return Math.max(1, Math.ceil((Date.parse(iso) - now) / 86_400_000));
}

/** "on Wed 16 Dec" for a sentence, or "next week" when the date is unknown. */
export function nextGiftPhrase(iso: string | null | undefined): string {
  const date = dayDate(iso);
  return date ? `on ${date}` : "next week";
}

const LONG_DAY = new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" });

/** "Thursday", or null. */
export function weekdayName(iso: string | null | undefined): string | null {
  return validDate(iso) ? LONG_DAY.format(new Date(iso)) : null;
}

/** The round is the last one: no next round is coming. */
export function isLastRound(state: GoldenHippoState): boolean {
  return state.next_round_starts_at === null;
}

// The dialog.

export const DIALOG_SCREENS = [
  "needs-email",
  "needs-upload",
  "unlocking",
  "ready",
  "unwrapping",
  "result",
  "prize-email",
  "confirming",
  "opened",
  "between-rounds",
  "ended",
  "error",
] as const;
export type DialogScreen = (typeof DIALOG_SCREENS)[number];

/**
 * What the dialog shows. `cover`: the card under its foil, to scratch.
 * `locked`: a gift that cannot be opened yet, and why. `closed`: nothing to
 * open. `revealed`: the card with the hippo the server named.
 */
export type StageFace = "cover" | "locked" | "closed" | "revealed";

/**
 * `panel`: the small dialog with the gift art (an invitation, a lock, a
 * note). `card`: the large dialog with the scratch card.
 */
export type DialogLayout = "panel" | "card";

export type DialogAction =
  | "unwrap"
  | "add-email"
  | "upload"
  | "prize-email"
  | "retry-unwrap"
  | "retry-load"
  | "recheck"
  | "done";

export type PillTone = "pending" | "good" | "bad";

/** Linking an email for a prize from the dialog. */
export interface EmailFlow {
  stage: "address" | "code";
  email: string;
  challengeId: number | null;
}

export interface LocalCardState {
  /** An unwrap is under way: the call is in flight or the card is still revealing. */
  unwrapping: boolean;
  /** The last unwrap failed. */
  unwrapFailed: boolean;
  /** The state could not be read (a retry can fix it). */
  loadFailed: boolean;
  /** The gift was opened in this dialog, so the reveal and the prize step show. */
  revealed: boolean;
  /** The player closed the result: from then on the dialog shows the opened gift. */
  settled: boolean;
  /** It opened by itself right after the first upload made the account eligible. */
  unlocked: boolean;
  /** It opened by itself: the small panel invites first, its Unwrap brings the card. */
  intro: boolean;
  /** It opened by itself again in a later sign-in: the gift is still waiting. */
  waiting: boolean;
  /**
   * This account finished an upload in this round while the server said
   * `needs_upload`, and the server still says so: it is counting it. Never
   * unlocks by itself; only the server's answer does.
   */
  counting: boolean;
  /**
   * That upload is well past the few minutes counting takes
   * (`UPLOAD_COUNT_WINDOW_MS`): the gift says it is still locked rather than
   * that it is being counted.
   */
  slow: boolean;
  /**
   * The Drive's own figures show files. With no upload this round, the server
   * still asks for one: the gift asks for a new file, not for a first one.
   */
  hasFiles: boolean;
  emailFlow: EmailFlow | null;
}

export const INITIAL_LOCAL_STATE: LocalCardState = {
  unwrapping: false,
  unwrapFailed: false,
  loadFailed: false,
  revealed: false,
  settled: false,
  unlocked: false,
  intro: false,
  waiting: false,
  counting: false,
  slow: false,
  hasFiles: false,
  emailFlow: null,
};

/** The words on the revealed card. */
export interface HippoWords {
  headline: string;
  line: string;
}

/** The card's figure and back, for an opened gift. */
export interface CardDetails {
  /** "GOLDEN HIPPO". */
  tierName: string;
  /** 365 DAYS, $10 USD, or the days to the next gift; null when there is none. */
  figure: { value: number; pad: number; prefix: string; unit: string; label: string } | null;
  prize: string;
  status: string;
  /** "Dec 3 to 9", when the round's dates are known. */
  round: string | null;
  /** "Dec 3, 2026". */
  unwrapped: string | null;
  /** "2026", for the back's corner. */
  year: string;
  foot: string;
}

export interface DialogView {
  screen: DialogScreen;
  face: StageFace;
  layout: DialogLayout;
  /** The hippo on the card (known once the server answers). */
  result: HippoKind | null;
  /** The card can be scratched (or revealed) to unwrap it. */
  canUnwrap: boolean;
  /** "December gift". */
  eyebrow: string;
  title: string;
  /** On the revealed card. */
  hippo: HippoWords | null;
  /** The revealed card's figure and back. */
  details: CardDetails | null;
  /** In the dialog's body. */
  lines: string[];
  pill: { label: string; tone: PillTone } | null;
  primary: DialogAction | null;
  /** Share the hippo on X: the post composer's address (a revealed card, not a staging preview). */
  share: string | null;
}

/** The status pill for a prize, or null for a standard hippo. */
export function prizePill(unwrap: GoldenHippoUnwrap): DialogView["pill"] {
  if (unwrap.result === "standard") return null;
  const pills: Record<PrizeStatus, DialogView["pill"]> = {
    none: null,
    pending_approval: { label: GOLDEN_HIPPO_COPY.pillConfirming, tone: "pending" },
    approved: { label: GOLDEN_HIPPO_COPY.pillAdded, tone: "good" },
    rejected: { label: GOLDEN_HIPPO_COPY.pillRejected, tone: "bad" },
  };
  return pills[unwrap.prize_status];
}

/** "Tue 15 Dec", the end of the open round, or "the end of this week". */
function roundEnd(state: GoldenHippoState): string {
  return dayDate(state.current_round?.ends_at) ?? "the end of this week";
}

/** "Next gift on Thu 10 Dec", or nothing in the last round (or without a date). */
function nextGiftLines(state: GoldenHippoState): string[] {
  const next = dayDate(state.next_round_starts_at);
  return next ? [GOLDEN_HIPPO_COPY.nextGiftOn(next)] : [];
}

/** A standard hippo's line: come back for the next round, or thanks in the last one. */
function standardLine(state: GoldenHippoState): string {
  if (isLastRound(state)) return GOLDEN_HIPPO_COPY.standardLast;
  const day = weekdayName(state.next_round_starts_at);
  return day ? GOLDEN_HIPPO_COPY.standardLine(day) : GOLDEN_HIPPO_COPY.standardLineSoon;
}

/** The words on the revealed card. A preview win (staging) is never a prize. */
export function hippoWords(state: GoldenHippoState, unwrap: GoldenHippoUnwrap): HippoWords {
  if (unwrap.result === "standard") {
    return { headline: GOLDEN_HIPPO_COPY.standardHeadline, line: standardLine(state) };
  }
  const golden = unwrap.result === "golden";
  return {
    headline: golden ? GOLDEN_HIPPO_COPY.goldenHeadline : GOLDEN_HIPPO_COPY.silverHeadline,
    line: state.preview
      ? GOLDEN_HIPPO_COPY.previewPrize
      : golden
        ? GOLDEN_HIPPO_COPY.goldenLine
        : GOLDEN_HIPPO_COPY.silverLine,
  };
}

const TIER_NAMES: Record<HippoKind, string> = {
  golden: "GOLDEN HIPPO",
  silver: "SILVER HIPPO",
  standard: "STANDARD HIPPO",
};

/** The card's figure and back for an opened gift. */
export function cardDetails(state: GoldenHippoState, unwrap: GoldenHippoUnwrap, now: number = Date.now()): CardDetails {
  const C = GOLDEN_HIPPO_COPY;
  const result = unwrap.result;
  const days = result === "standard" ? daysUntil(state.next_round_starts_at, now) : null;
  const figure =
    result === "golden"
      ? { value: 365, pad: 3, prefix: "", unit: "DAYS", label: "DRIVE MAX" }
      : result === "silver"
        ? { value: 10, pad: 2, prefix: "$", unit: "USD", label: "BALANCE" }
        : days
          ? { value: days, pad: 2, prefix: "", unit: days === 1 ? "DAY" : "DAYS", label: "NEXT GIFT" }
          : null;
  const statuses: Record<PrizeStatus, string> = {
    none: C.statusOpened,
    pending_approval: C.pillConfirming,
    approved: C.pillAdded,
    rejected: C.pillRejected,
  };
  const prize = result === "golden" ? C.prizeGolden : result === "silver" ? C.prizeSilver : C.prizeStandard;
  const winner = result !== "standard" && !state.preview;
  return {
    tierName: TIER_NAMES[result],
    figure,
    prize,
    status: result === "standard" ? C.statusOpened : statuses[unwrap.prize_status],
    round: roundSpan(state.current_round?.starts_at, state.current_round?.ends_at),
    unwrapped: fullDate(unwrap.unwrapped_at),
    year: yearOf(unwrap.unwrapped_at ?? state.current_round?.starts_at ?? null),
    foot: winner ? C.prizeFoot : C.thanks,
  };
}

/**
 * The lines under the card: a standard hippo's come back line; for a prize,
 * its status, then when the next gift comes.
 */
function statusLines(state: GoldenHippoState, unwrap: GoldenHippoUnwrap): string[] {
  if (unwrap.result === "standard") return [standardLine(state)];
  const next = nextGiftLines(state);
  if (state.preview) return next;
  if (unwrap.prize_status === "approved") return [GOLDEN_HIPPO_COPY.approved, ...next];
  if (unwrap.prize_status === "rejected") return [GOLDEN_HIPPO_COPY.rejected, ...next];
  if (unwrap.prize_status === "pending_approval") return [GOLDEN_HIPPO_COPY.pendingLine, ...next];
  return next;
}

/**
 * A winner the prize cannot reach yet: the only email is a private Apple
 * relay, or there is none. Asked when the gift opens and every time it is
 * seen again, until an email is added.
 */
function asksForPrizeEmail(state: GoldenHippoState, unwrap: GoldenHippoUnwrap): boolean {
  if (state.preview || unwrap.result === "standard") return false;
  if (state.needs_prize_email) return unwrap.prize_status !== "rejected";
  return !state.prize_delivery_email && unwrap.prize_status === "pending_approval";
}

/** A win could ask this player for an email: the board keeps room for the form. */
export function mayAskForEmail(state: GoldenHippoState | null | undefined): boolean {
  return !!state && (state.is_apple_relay || !state.prize_delivery_email);
}

/** The prize email step's lines: where to send it, why, and that it can wait. */
function prizeEmailLines(state: GoldenHippoState): string[] {
  return [
    GOLDEN_HIPPO_COPY.prizeEmailAsk,
    GOLDEN_HIPPO_COPY.prizeEmailWhy,
    GOLDEN_HIPPO_COPY.prizeSaved,
    ...nextGiftLines(state),
  ];
}

/** The site a shared post links to. */
export const GOLDEN_HIPPO_SHARE_LINK = "https://drive.hippius.com";

/** What a player posts about their hippo. No "back Thursday" in the last round. */
export function shareText(state: GoldenHippoState, result: HippoKind): string {
  if (result === "golden") return "I found a golden hippo in the Hippius Drive December gift: a free year of Drive Max.";
  if (result === "silver") return "I found a silver hippo in the Hippius Drive December gift: $10 for my account.";
  const got = "I got a hippo in the Hippius Drive December gift.";
  if (isLastRound(state)) return got;
  const day = weekdayName(state.next_round_starts_at) ?? "next week";
  return `${got} Back ${day} for another shot at gold.`;
}

/** The X post composer, with the text and the link filled in. */
export function shareOnXUrl(state: GoldenHippoState, result: HippoKind): string {
  const text = encodeURIComponent(shareText(state, result));
  return `https://x.com/intent/post?text=${text}&url=${encodeURIComponent(GOLDEN_HIPPO_SHARE_LINK)}`;
}

function withEmailFlow(view: DialogView, local: LocalCardState): DialogView {
  if (local.emailFlow?.stage !== "code") return view;
  return { ...view, title: GOLDEN_HIPPO_COPY.confirmTitle, lines: [GOLDEN_HIPPO_COPY.codeLine(local.emailFlow.email)] };
}

const BASE = {
  layout: "panel",
  result: null,
  canUnwrap: false,
  hippo: null,
  details: null,
  lines: [],
  pill: null,
  primary: null,
  share: null,
} satisfies Partial<DialogView>;

/**
 * The dialog for a state, or null when there is nothing to show: no answer,
 * the campaign off or not started, or a team or test account.
 */
export function dialogView(
  state: GoldenHippoState | null | undefined,
  local: LocalCardState,
  now: number = Date.now(),
): DialogView | null {
  const eyebrow = GOLDEN_HIPPO_COPY.eyebrow;
  if (!state) {
    return local.loadFailed
      ? { ...BASE, screen: "error", face: "closed", eyebrow, title: GOLDEN_HIPPO_COPY.errorTitle, primary: "retry-load" }
      : null;
  }
  if (!state.enabled || state.status === "off" || state.status === "upcoming") return null;
  if (state.ineligible_reason === "excluded") return null;

  const unwrap = state.unwrap;

  /** The revealed card, with what goes with it in the body. */
  const reveal = (u: GoldenHippoUnwrap, screen: DialogScreen, extra: Partial<DialogView> = {}): DialogView => {
    const words = hippoWords(state, u);
    return {
      ...BASE,
      screen,
      face: "revealed",
      layout: "card",
      result: u.result,
      eyebrow,
      title: words.headline,
      hippo: words,
      details: cardDetails(state, u, now),
      primary: "done",
      share: state.preview ? null : shareOnXUrl(state, u.result),
      ...extra,
    };
  };

  /** A gift opened before, seen again. */
  const opened = (u: GoldenHippoUnwrap, screen: DialogScreen, lines = statusLines(state, u)): DialogView => {
    if (asksForPrizeEmail(state, u)) {
      return withEmailFlow(
        reveal(u, "prize-email", { lines: prizeEmailLines(state), primary: "prize-email" }),
        local,
      );
    }
    return reveal(u, screen, { lines, pill: prizePill(u) });
  };

  if (state.status === "ended") {
    if (unwrap) return opened(unwrap, "ended", [GOLDEN_HIPPO_COPY.endedTitle]);
    return { ...BASE, screen: "ended", face: "closed", eyebrow, title: GOLDEN_HIPPO_COPY.endedTitle, primary: "done" };
  }

  if (state.status === "between_rounds") {
    if (unwrap) return opened(unwrap, "opened");
    return {
      ...BASE,
      screen: "between-rounds",
      face: "closed",
      eyebrow,
      title: GOLDEN_HIPPO_COPY.betweenTitle(nextGiftPhrase(state.next_round_starts_at)),
      primary: "done",
    };
  }

  // A round is open.
  if (state.ineligible_reason === "needs_email") {
    return {
      ...BASE,
      screen: "needs-email",
      face: "locked",
      eyebrow,
      title: GOLDEN_HIPPO_COPY.lockEmail,
      lines: [GOLDEN_HIPPO_COPY.needsEmailLine(roundEnd(state))],
      primary: "add-email",
    };
  }
  if (state.ineligible_reason === "needs_upload" && local.counting) {
    return {
      ...BASE,
      screen: "unlocking",
      face: "locked",
      eyebrow,
      title: local.slow ? GOLDEN_HIPPO_COPY.stuckTitle : GOLDEN_HIPPO_COPY.unlockingTitle,
      lines: [local.slow ? GOLDEN_HIPPO_COPY.stuckLine : GOLDEN_HIPPO_COPY.unlockingLine],
      primary: "recheck",
    };
  }
  if (state.ineligible_reason === "needs_upload") {
    return {
      ...BASE,
      screen: "needs-upload",
      face: "locked",
      eyebrow,
      title: GOLDEN_HIPPO_COPY.lockUpload,
      lines: [
        local.hasFiles
          ? GOLDEN_HIPPO_COPY.needsNewUploadLine(roundEnd(state))
          : GOLDEN_HIPPO_COPY.needsUploadLine(roundEnd(state)),
      ],
      primary: "upload",
    };
  }
  if (!state.eligible) return null;

  if (unwrap && local.revealed && !local.settled) {
    // Opened in this dialog just now.
    if (unwrap.result === "standard" || state.preview) return reveal(unwrap, "result", { lines: statusLines(state, unwrap) });
    if (unwrap.prize_status !== "pending_approval" || asksForPrizeEmail(state, unwrap)) return opened(unwrap, "opened");
    // The account's own verified email gets the prize: nothing to confirm.
    return reveal(unwrap, "confirming", { lines: statusLines(state, unwrap), pill: prizePill(unwrap) });
  }

  if (unwrap && !local.unwrapping) return opened(unwrap, "opened");

  const card = {
    ...BASE,
    layout: "card",
    eyebrow,
    title: local.unlocked ? GOLDEN_HIPPO_COPY.unlockedTitle : GOLDEN_HIPPO_COPY.readyTitle,
  } satisfies Partial<DialogView>;
  if (local.unwrapping) {
    // The scratches glow while the server answers, then the foil burns off to the hippo it returned.
    return {
      ...card,
      screen: "unwrapping",
      face: "cover",
      result: unwrap?.result ?? null,
      hippo: unwrap ? hippoWords(state, unwrap) : null,
      details: unwrap ? cardDetails(state, unwrap, now) : null,
    };
  }
  if (local.unwrapFailed) {
    return {
      ...card,
      screen: "error",
      face: "cover",
      canUnwrap: true,
      title: GOLDEN_HIPPO_COPY.errorTitle,
      primary: "retry-unwrap",
    };
  }
  if (state.has_unwrapped) {
    // Opened, but the answer carries no gift: say so without a hippo.
    return { ...BASE, screen: "opened", face: "closed", eyebrow, title: GOLDEN_HIPPO_COPY.openedTitle, primary: "done" };
  }
  if (local.intro) {
    // Opened by itself: a small invitation first.
    return {
      ...BASE,
      screen: "ready",
      face: "cover",
      eyebrow,
      title: local.unlocked
        ? GOLDEN_HIPPO_COPY.unlockedTitle
        : local.waiting
          ? GOLDEN_HIPPO_COPY.waitingTitle
          : GOLDEN_HIPPO_COPY.introTitle,
      lines: [GOLDEN_HIPPO_COPY.introLine],
      primary: "unwrap",
    };
  }
  return { ...card, screen: "ready", face: "cover", canUnwrap: true };
}

// The entry point: the banner, and the sidebar card.

export type EntryKind = "ready" | "needs-email" | "needs-upload" | "unlocking" | "opened";

export interface EntryView {
  kind: EntryKind;
  title: string;
  line: string | null;
  cta: string;
  /** The opened gift's quiet style. */
  quiet: boolean;
  /**
   * How long its X hides it: this visit (session) or this round. A gift that
   * still waits for this account (ready, or locked until an email or an
   * upload) hides for the visit only, so it comes back on the next launch;
   * an opened gift hides for the round.
   */
  hideFor: "session" | "round";
  /** The sidebar card's own words. */
  sidebarTitle: string;
  sidebarLine: string | null;
  /** The button starts an upload instead of opening the dialog. */
  action?: "upload";
}

/**
 * The entry point for a state, or null when nothing shows: no answer, the
 * campaign off, not started or over, a team or test account, or between
 * rounds with nothing opened.
 */
export function entryView(
  state: GoldenHippoState | null | undefined,
  {
    counting = false,
    slow = false,
    hasFiles = false,
  }: { counting?: boolean; slow?: boolean; hasFiles?: boolean } = {},
): EntryView | null {
  if (!state || !state.enabled) return null;
  if (state.status !== "active" && state.status !== "between_rounds") return null;
  if (state.ineligible_reason === "excluded") return null;

  const waiting = (kind: EntryKind, line: string): EntryView => ({
    kind,
    title: GOLDEN_HIPPO_COPY.entryWaiting,
    line,
    cta: GOLDEN_HIPPO_COPY.open,
    quiet: false,
    hideFor: "session",
    sidebarTitle: GOLDEN_HIPPO_COPY.entryWaiting,
    sidebarLine: line,
  });

  if (state.status === "active" && state.ineligible_reason === "needs_email") {
    return waiting("needs-email", GOLDEN_HIPPO_COPY.entryNeedsEmail);
  }
  if (state.status === "active" && state.ineligible_reason === "needs_upload" && counting) {
    // Uploaded, not counted yet: no second upload asked for; a click checks again.
    const title = slow ? GOLDEN_HIPPO_COPY.stuckTitle : GOLDEN_HIPPO_COPY.unlockingTitle;
    const line = slow ? GOLDEN_HIPPO_COPY.stuckLine : GOLDEN_HIPPO_COPY.unlockingLine;
    return {
      kind: "unlocking",
      title,
      line,
      cta: GOLDEN_HIPPO_COPY.open,
      quiet: false,
      hideFor: "session",
      sidebarTitle: title,
      sidebarLine: line,
    };
  }
  if (state.status === "active" && state.ineligible_reason === "needs_upload") {
    // One line with its own button: the upload is what unlocks the gift. An
    // account that has files is asked for a new one, not told it has none.
    const title = hasFiles ? GOLDEN_HIPPO_COPY.entryNeedsNewUpload : GOLDEN_HIPPO_COPY.entryNeedsUpload;
    return {
      kind: "needs-upload",
      title,
      line: null,
      cta: GOLDEN_HIPPO_COPY.upload,
      quiet: false,
      hideFor: "session",
      sidebarTitle: title,
      sidebarLine: null,
      action: "upload",
    };
  }

  if (state.has_unwrapped || state.unwrap) {
    const next = dayDate(state.next_round_starts_at);
    const ends = dayDate(state.current_round?.ends_at);
    const title = next
      ? GOLDEN_HIPPO_COPY.entryNext(next)
      : ends
        ? GOLDEN_HIPPO_COPY.entryEnds(ends)
        : GOLDEN_HIPPO_COPY.entryLastGift;
    return {
      kind: "opened",
      title,
      line: GOLDEN_HIPPO_COPY.entryOpened,
      cta: GOLDEN_HIPPO_COPY.viewGift,
      quiet: true,
      hideFor: "round",
      sidebarTitle: title,
      sidebarLine: GOLDEN_HIPPO_COPY.entryOpened,
    };
  }
  if (state.status !== "active" || !state.eligible) return null;

  return {
    kind: "ready",
    title: GOLDEN_HIPPO_COPY.entryReady,
    line: GOLDEN_HIPPO_COPY.entryReadyLine,
    cta: GOLDEN_HIPPO_COPY.unwrap,
    quiet: false,
    hideFor: "session",
    sidebarTitle: GOLDEN_HIPPO_COPY.sidebarReadyTitle,
    sidebarLine: GOLDEN_HIPPO_COPY.sidebarReadyLine,
  };
}

// Hiding the entry point: for this visit (a ready gift) or this round.

/** What a hide lasts for, per kind: this round, or this gap between rounds. */
export function hideScope(state: GoldenHippoState, kind: EntryKind): string | null {
  if (state.status === "between_rounds") return `between-${state.next_round_starts_at ?? "last"}-${kind}`;
  return state.current_round ? `round-${state.current_round.number}-${kind}` : null;
}

const hideKey = (account: string, scope: string) => `golden-hippo:hidden:${account}:${scope}`;

function store(hideFor: "session" | "round"): Storage | null {
  try {
    return hideFor === "session" ? window.sessionStorage : window.localStorage;
  } catch {
    return null;
  }
}

export function isHidden(account: string, scope: string, hideFor: "session" | "round"): boolean {
  try {
    return store(hideFor)?.getItem(hideKey(account, scope)) === "1";
  } catch {
    return false;
  }
}

export function hide(account: string, scope: string, hideFor: "session" | "round"): void {
  try {
    store(hideFor)?.setItem(hideKey(account, scope), "1");
  } catch {
    // Storage refused: the entry still hides until the page reloads.
  }
}

/** Shows every entry again (the demo menu, when it starts a new preset). */
export function unhideAll(account: string): void {
  const prefix = `golden-hippo:hidden:${account}:`;
  for (const hideFor of ["session", "round"] as const) {
    try {
      const s = store(hideFor);
      if (!s) continue;
      for (let i = s.length - 1; i >= 0; i--) {
        const key = s.key(i);
        if (key?.startsWith(prefix)) s.removeItem(key);
      }
    } catch {
      // Nothing stored, nothing to clear.
    }
  }
}
