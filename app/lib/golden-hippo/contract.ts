/**
 * Golden Hippo: the December gift campaign. The player API the app reads,
 * through the `golden_hippo_state` and `golden_hippo_unwrap` commands
 * (`src-tauri/src/golden_hippo.rs`). The same contract is used by the
 * Hippius Drive web app and the console; change them together.
 *
 * Parsing is defensive. Fields that only add detail fall back to a safe value
 * when missing; a value that changes what the card shows (the status, why an
 * account cannot play, the result, the prize status) must be one this file
 * knows, or the whole answer parses to `null` and the card hides.
 *
 * No game logic lives here or anywhere in the browser. The server decides
 * eligibility, rounds, prize times and results; the page only shows them.
 */

const BASE = "/api/drive/golden-hippo";

export const GOLDEN_HIPPO_PATHS = {
  /** GET: this account's campaign state. */
  state: `${BASE}/state/`,
  /** POST: opens this round's gift. Idempotent per round and account; answers the state. */
  unwrap: `${BASE}/unwrap/`,
} as const;

export const HIPPO_KINDS = ["standard", "silver", "golden"] as const;
export type HippoKind = (typeof HIPPO_KINDS)[number];

/**
 * `off`: the switch is off. `upcoming`: before the first round. `active`: a
 * round is open. `between_rounds`: after one round, before the next.
 * `ended`: after the last round.
 */
export const CAMPAIGN_STATUSES = ["off", "upcoming", "active", "between_rounds", "ended"] as const;
export type CampaignStatus = (typeof CAMPAIGN_STATUSES)[number];

/**
 * Why an account cannot play. `needs_email`: no verified email yet (access key
 * and wallet accounts). `needs_upload`: nothing in Drive yet. `excluded`: team
 * and test accounts, which never see the card.
 */
export const INELIGIBLE_REASONS = ["needs_email", "needs_upload", "excluded"] as const;
export type IneligibleReason = (typeof INELIGIBLE_REASONS)[number];

export const PRIZE_STATUSES = ["none", "pending_approval", "approved", "rejected"] as const;
export type PrizeStatus = (typeof PRIZE_STATUSES)[number];

/** The `code` of a refused unwrap: 403 for the first four, 400 for `no_active_round`. */
export const UNWRAP_ERROR_CODES = [
  "campaign_off",
  "needs_email",
  "needs_upload",
  "excluded",
  "no_active_round",
] as const;
export type UnwrapErrorCode = (typeof UNWRAP_ERROR_CODES)[number];

export interface GoldenHippoRound {
  number: number;
  starts_at: string;
  ends_at: string;
}

export interface GoldenHippoUnwrap {
  round_number: number;
  result: HippoKind;
  prize_status: PrizeStatus;
  unwrapped_at: string | null;
}

export interface GoldenHippoState {
  /** The campaign switch. False: the card is hidden everywhere. */
  enabled: boolean;
  status: CampaignStatus;
  /** The round open now; null outside a round. */
  current_round: GoldenHippoRound | null;
  /** When the next round opens; null in or after the last round. */
  next_round_starts_at: string | null;
  /** How many rounds the campaign has, when the API says (optional). */
  total_rounds: number | null;
  eligible: boolean;
  ineligible_reason: IneligibleReason | null;
  has_unwrapped: boolean;
  /** This account's gift, once opened. */
  unwrap: GoldenHippoUnwrap | null;
  /** The account's email is a private Apple relay address. */
  is_apple_relay: boolean;
  /** A winner whose only email is a relay address: ask where to send the prize. */
  needs_prize_email: boolean;
  /** Where the prize email goes. */
  prize_delivery_email: string | null;
  /**
   * Not from the API: true when the staging schedule preview drew the
   * rounds (`schedule-preview.ts`). Its wins are not real prizes.
   */
  preview: boolean;
}

// Parsing.

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);
const isDate = (v: unknown): v is string => typeof v === "string" && !Number.isNaN(Date.parse(v));
const isRoundNumber = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1;
const oneOf = <T extends string>(values: readonly T[], v: unknown): v is T =>
  typeof v === "string" && (values as readonly string[]).includes(v);
const isMissing = (v: unknown) => v === null || v === undefined;
const bool = (v: unknown, fallback: boolean) => (typeof v === "boolean" ? v : fallback);
const dateOrNull = (v: unknown) => (isDate(v) ? v : null);

/** A round, or null when it is not one. */
export function parseRound(raw: unknown): GoldenHippoRound | null {
  if (!isObject(raw) || !isRoundNumber(raw.number)) return null;
  if (!isDate(raw.starts_at) || !isDate(raw.ends_at)) return null;
  return { number: raw.number, starts_at: raw.starts_at, ends_at: raw.ends_at };
}

/** An opened gift, or null when its result or prize status is not one this file knows. */
export function parseUnwrap(raw: unknown): GoldenHippoUnwrap | null {
  if (!isObject(raw) || !oneOf(HIPPO_KINDS, raw.result)) return null;
  // A standard hippo has no prize: a missing status is "none" there.
  const prizeStatus = isMissing(raw.prize_status) && raw.result === "standard" ? "none" : raw.prize_status;
  if (!oneOf(PRIZE_STATUSES, prizeStatus)) return null;
  return {
    round_number: isRoundNumber(raw.round_number) ? raw.round_number : 1,
    result: raw.result,
    prize_status: prizeStatus,
    unwrapped_at: dateOrNull(raw.unwrapped_at),
  };
}

/**
 * The state, or null for an answer the card cannot show safely. The card
 * hides on null.
 */
export function parseGoldenHippoState(raw: unknown): GoldenHippoState | null {
  if (!isObject(raw) || typeof raw.enabled !== "boolean") return null;
  if (!oneOf(CAMPAIGN_STATUSES, raw.status)) return null;

  let ineligible: IneligibleReason | null = null;
  if (!isMissing(raw.ineligible_reason)) {
    if (!oneOf(INELIGIBLE_REASONS, raw.ineligible_reason)) return null;
    ineligible = raw.ineligible_reason;
  }

  let round: GoldenHippoRound | null = null;
  if (!isMissing(raw.current_round)) {
    round = parseRound(raw.current_round);
    if (!round) return null;
  }

  let unwrap: GoldenHippoUnwrap | null = null;
  if (!isMissing(raw.unwrap)) {
    unwrap = parseUnwrap(raw.unwrap);
    if (!unwrap) return null;
  }

  return {
    enabled: raw.enabled,
    status: raw.status,
    current_round: round,
    next_round_starts_at: dateOrNull(raw.next_round_starts_at),
    total_rounds: isRoundNumber(raw.total_rounds) ? raw.total_rounds : null,
    eligible: bool(raw.eligible, ineligible === null),
    ineligible_reason: ineligible,
    has_unwrapped: bool(raw.has_unwrapped, unwrap !== null),
    unwrap,
    is_apple_relay: bool(raw.is_apple_relay, false),
    needs_prize_email: bool(raw.needs_prize_email, false),
    prize_delivery_email: typeof raw.prize_delivery_email === "string" ? raw.prize_delivery_email : null,
    preview: false,
  };
}

/** The `code` of an unwrap refusal, when it is one of the contract's. */
export function parseUnwrapErrorCode(body: unknown): UnwrapErrorCode | null {
  return isObject(body) && oneOf(UNWRAP_ERROR_CODES, body.code) ? body.code : null;
}
