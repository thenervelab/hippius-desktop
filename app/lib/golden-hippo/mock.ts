/**
 * An in-memory Golden Hippo API that follows the contract in `contract.ts`,
 * for unit tests and the visual check. Ported from the Hippius Drive web
 * app's mock (its demo build is not part of the desktop app). Nothing here
 * runs against the real API, and nothing here decides a real result.
 *
 * Each preset is a starting point a person can pick ("Ready, golden hippo
 * inside", "Needs an email", ...); from there the mock behaves like the
 * server would: one gift per round (a repeat unwrap answers the same gift),
 * the same refusals, a linked email or a first upload makes the account
 * eligible. Like the server, it can take a while to count a first upload
 * (`unlockDelayMs`) or a linked email (`emailDelayMs`), so a test can show
 * the gift "unlocking", then unlocked, on the page without a reload.
 */

import { GoldenHippoRefusal, type GoldenHippoClient } from "./client";
import type {
  CampaignStatus,
  GoldenHippoState,
  GoldenHippoUnwrap,
  HippoKind,
  IneligibleReason,
  PrizeStatus,
} from "./contract";

export const MOCK_PRESETS = [
  { id: "ready", label: "Ready, standard hippo inside" },
  { id: "ready-silver", label: "Ready, silver hippo inside" },
  { id: "ready-golden", label: "Ready, golden hippo inside" },
  { id: "last-round", label: "Last round, ready" },
  { id: "three-rounds", label: "Round 3 of 3, ready" },
  { id: "no-total", label: "Ready, no round count from the API" },
  { id: "needs-email", label: "No email yet" },
  { id: "needs-upload", label: "No upload yet" },
  { id: "standard", label: "Opened, standard hippo" },
  { id: "pending", label: "Won silver, confirming" },
  { id: "approved", label: "Won golden, added" },
  { id: "rejected", label: "Won silver, not confirmed" },
  { id: "relay-winner", label: "Won golden, private Apple email" },
  { id: "between-rounds", label: "Between rounds, opened" },
  { id: "between-rounds-missed", label: "Between rounds, not opened" },
  { id: "ended", label: "Campaign over" },
  { id: "error", label: "Unwrap fails once" },
  { id: "off", label: "Campaign off" },
] as const;

export type MockPresetId = (typeof MOCK_PRESETS)[number]["id"];

export function isMockPreset(value: unknown): value is MockPresetId {
  return typeof value === "string" && MOCK_PRESETS.some((p) => p.id === value);
}

/** Fixed dates, so screenshots and tests do not move with the calendar. */
export const MOCK_ROUNDS = [
  { number: 1, starts_at: "2026-12-09T00:00:00Z", ends_at: "2026-12-15T23:59:59Z" },
  { number: 2, starts_at: "2026-12-16T00:00:00Z", ends_at: "2026-12-22T23:59:59Z" },
  { number: 3, starts_at: "2026-12-23T00:00:00Z", ends_at: "2026-12-29T23:59:59Z" },
] as const;

const UNWRAPPED_AT = "2026-12-10T14:05:00Z";

export interface MockWorld {
  preset: MockPresetId;
  enabled: boolean;
  status: CampaignStatus;
  round: 1 | 2 | 3;
  /** What the API says about the number of rounds; null leaves it out. Rounds run while there is one more. */
  totalRounds: number | null;
  ineligible: IneligibleReason | null;
  unwrap: GoldenHippoUnwrap | null;
  /** What the next unwrap finds. */
  nextResult: HippoKind;
  /** The account's only email is a private Apple relay address. */
  relayEmail: boolean;
  failNextUnwrap: boolean;
  /** When a first upload or a linked email will have been counted (ms since epoch); null when none is pending. */
  unlockAt?: number | null;
}

function opened(result: HippoKind, prize: PrizeStatus = result === "standard" ? "none" : "pending_approval", round = 1) {
  return { round_number: round, result, prize_status: prize, unwrapped_at: UNWRAPPED_AT };
}

export function worldFor(preset: MockPresetId): MockWorld {
  const base: MockWorld = {
    preset,
    enabled: true,
    status: "active",
    round: 1,
    totalRounds: 2,
    ineligible: null,
    unwrap: null,
    nextResult: "standard",
    relayEmail: false,
    failNextUnwrap: false,
  };
  switch (preset) {
    case "ready":
      return base;
    case "ready-silver":
      return { ...base, nextResult: "silver" };
    case "ready-golden":
      return { ...base, nextResult: "golden" };
    case "last-round":
      return { ...base, round: 2 };
    case "three-rounds":
      return { ...base, round: 3, totalRounds: 3, nextResult: "golden" };
    case "no-total":
      return { ...base, totalRounds: null };
    case "needs-email":
      return { ...base, ineligible: "needs_email", nextResult: "silver" };
    case "needs-upload":
      return { ...base, ineligible: "needs_upload", nextResult: "silver" };
    case "standard":
      return { ...base, unwrap: opened("standard") };
    case "pending":
      return { ...base, unwrap: opened("silver") };
    case "approved":
      return { ...base, unwrap: opened("golden", "approved") };
    case "rejected":
      return { ...base, unwrap: opened("silver", "rejected") };
    case "relay-winner":
      return { ...base, relayEmail: true, unwrap: opened("golden") };
    case "between-rounds":
      return { ...base, status: "between_rounds", unwrap: opened("standard") };
    case "between-rounds-missed":
      return { ...base, status: "between_rounds" };
    case "ended":
      return { ...base, status: "ended", round: 2, unwrap: opened("silver", "approved", 2) };
    case "error":
      return { ...base, failNextUnwrap: true, nextResult: "silver" };
    case "off":
      return { ...base, enabled: false, status: "off" };
  }
}

/** The API's answer for a world. */
export function stateOf(world: MockWorld): GoldenHippoState {
  const round = world.status === "active" ? MOCK_ROUNDS[world.round - 1] : null;
  // Without a count from the API the mock campaign has two rounds.
  const lastRound = world.totalRounds ?? 2;
  const following: { starts_at: string } | undefined = (MOCK_ROUNDS as readonly { starts_at: string }[])[world.round];
  const next =
    (world.status === "active" || world.status === "between_rounds") && world.round < lastRound && following
      ? following.starts_at
      : null;
  const unwrap = world.unwrap ? { ...world.unwrap } : null;
  const wonPrize = !!unwrap && unwrap.result !== "standard" && unwrap.prize_status !== "rejected";
  return {
    enabled: world.enabled,
    status: world.status,
    current_round: round ? { ...round } : null,
    next_round_starts_at: next,
    total_rounds: world.totalRounds,
    eligible: world.ineligible === null,
    ineligible_reason: world.ineligible,
    has_unwrapped: unwrap !== null,
    unwrap,
    is_apple_relay: world.relayEmail,
    needs_prize_email: world.relayEmail && wonPrize,
    prize_delivery_email: world.relayEmail ? null : "you@example.com",
    preview: false,
  };
}

/** A preset's state, for fixtures that draw one screen. */
export function mockState(preset: MockPresetId): GoldenHippoState {
  return stateOf(worldFor(preset));
}

/** A refusal as Rust hands it on: the status and the contract's code. */
function refused(status: number, code: string): GoldenHippoRefusal {
  return new GoldenHippoRefusal(status, code);
}

export interface MockClientOptions {
  /** Delay before every answer, so it feels like a network call. */
  latencyMs?: number;
  /** Called after every change, with the world to keep (a caller may keep it). */
  onChange?: (world: MockWorld) => void;
  /** A world saved earlier, to carry on from. */
  world?: MockWorld;
  /** How long a first upload takes to count. 0: at once. */
  unlockDelayMs?: number;
  /** How long an email linked in the browser takes to count. Defaults to `unlockDelayMs`. */
  emailDelayMs?: number;
  /** The clock, for tests. */
  now?: () => number;
}

export interface MockGoldenHippoClient extends GoldenHippoClient {
  readonly preset: MockPresetId;
  applyPreset(preset: MockPresetId): void;
  /** The account's first upload, for the "No upload yet" preset. Counted after `unlockDelayMs`. */
  recordUpload(): void;
  /** An email linked in the browser, for the "No email yet" preset. Counted after `emailDelayMs`. */
  recordEmailVerified(): void;
  /** How many unwrap calls were made, for tests. */
  readonly unwrapCalls: number;
}

export function createMockClient(
  preset: MockPresetId = "ready",
  { latencyMs = 0, onChange, world: saved, unlockDelayMs = 0, emailDelayMs = unlockDelayMs, now = Date.now }: MockClientOptions = {},
): MockGoldenHippoClient {
  let world: MockWorld = saved ?? worldFor(preset);
  let unwrapCalls = 0;

  const wait = () => (latencyMs > 0 ? new Promise((r) => setTimeout(r, latencyMs)) : Promise.resolve());
  const changed = () => onChange?.(world);
  /** Starts counting what unlocks `reason`: at once, or after the delay. */
  const unlockLater = (reason: IneligibleReason, delayMs: number) => {
    if (world.ineligible !== reason) return;
    if (delayMs <= 0) world.ineligible = null;
    else if (world.unlockAt == null) world.unlockAt = now() + delayMs;
    changed();
  };
  /** The server has counted it by now. */
  const settle = () => {
    if (world.unlockAt == null || now() < world.unlockAt) return;
    world.unlockAt = null;
    if (world.ineligible === "needs_upload" || world.ineligible === "needs_email") world.ineligible = null;
    changed();
  };

  return {
    isDemo: true,
    get preset() {
      return world.preset;
    },
    get unwrapCalls() {
      return unwrapCalls;
    },
    applyPreset(next) {
      world = worldFor(next);
      changed();
    },
    recordUpload() {
      unlockLater("needs_upload", unlockDelayMs);
    },
    recordEmailVerified() {
      unlockLater("needs_email", emailDelayMs);
    },
    async getState() {
      await wait();
      settle();
      return stateOf(world);
    },
    async unwrap() {
      unwrapCalls += 1;
      await wait();
      settle();
      if (!world.enabled || world.status === "off") throw refused(403, "campaign_off");
      if (world.ineligible) throw refused(403, world.ineligible);
      if (world.status !== "active") throw refused(400, "no_active_round");
      if (world.failNextUnwrap) {
        world.failNextUnwrap = false;
        changed();
        throw refused(503, "unavailable");
      }
      // One gift per round: a repeat answers the gift already opened.
      if (!world.unwrap) {
        world.unwrap = { ...opened(world.nextResult, undefined, world.round), unwrapped_at: new Date().toISOString() };
        changed();
      }
      return stateOf(world);
    },
  };
}
