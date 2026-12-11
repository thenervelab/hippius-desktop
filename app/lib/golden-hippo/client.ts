/**
 * The Golden Hippo API, as one interface with two implementations: the real
 * API through Rust (`createInvokeClient`, the `golden_hippo_*` commands in
 * `src-tauri/src/billing/golden_hippo.rs`, which carry the session's token)
 * and an in-memory mock (`./mock.ts`) for tests. The card only ever talks to
 * this interface.
 *
 * Unlike the web apps, the desktop links an email in the browser (Settings
 * in the Hippius Drive web app), so the client has no email-linking calls.
 */

import { invoke } from "@tauri-apps/api/core";

import { parseGoldenHippoState, parseUnwrapErrorCode, type GoldenHippoState, type UnwrapErrorCode } from "./contract";

export interface GoldenHippoClient {
  /** True for the in-memory mock. */
  readonly isDemo: boolean;
  getState(): Promise<GoldenHippoState>;
  /** Opens this round's gift. Safe to repeat: the server answers the same gift. */
  unwrap(): Promise<GoldenHippoState>;
}

/** An answer the contract does not describe. The card hides on it. */
export class InvalidResponseError extends Error {
  constructor(what: string) {
    super(`Unexpected ${what} response`);
    this.name = "InvalidResponseError";
  }
}

/**
 * The API refused with an HTTP status. `code` is the contract's reason when
 * the API sent one (Rust passes only that field on, never the body).
 */
export class GoldenHippoRefusal extends Error {
  readonly status: number;
  readonly code: string | null;
  constructor(status: number, code: string | null) {
    super(`Golden Hippo request refused (HTTP ${status})`);
    this.name = "GoldenHippoRefusal";
    this.status = status;
    this.code = code;
  }
}

/** What the `golden_hippo_*` commands answer. */
export type GoldenHippoReply =
  | { ok: true; body: unknown }
  | { ok: false; status: number; code: string | null };

function must<T>(value: T | null, what: string): T {
  if (value === null) throw new InvalidResponseError(what);
  return value;
}

/** The state from a command's reply; a refusal throws `GoldenHippoRefusal`. */
export function stateFromReply(reply: GoldenHippoReply | null | undefined, what: string): GoldenHippoState {
  if (!reply || typeof reply !== "object") throw new InvalidResponseError(what);
  if (reply.ok === false) {
    if (typeof reply.status !== "number") throw new InvalidResponseError(what);
    throw new GoldenHippoRefusal(reply.status, typeof reply.code === "string" ? reply.code : null);
  }
  if (reply.ok !== true) throw new InvalidResponseError(what);
  return must(parseGoldenHippoState(reply.body), what);
}

/** The contract's `code` for a refused unwrap, when the API sent one. */
export function unwrapErrorCode(error: unknown): UnwrapErrorCode | null {
  if (!(error instanceof GoldenHippoRefusal)) return null;
  return parseUnwrapErrorCode({ code: error.code });
}

/**
 * Whether a failed state read hides the card rather than offering to try
 * again: an answer the contract does not describe, or a refusal that a retry
 * cannot fix (signed out, not allowed, not deployed). Anything else (no
 * answer, a server error, too many requests) shows the retry.
 */
export function hidesOnFailure(error: unknown): boolean {
  if (error instanceof InvalidResponseError) return true;
  if (error instanceof GoldenHippoRefusal) return [400, 401, 403, 404, 405, 410].includes(error.status);
  return false;
}

/** The real API for the signed-in account (`accountId`: its SS58 address, as every IPC takes it). */
export function createInvokeClient(accountId: string): GoldenHippoClient {
  return {
    isDemo: false,
    getState: async () => stateFromReply(await invoke<GoldenHippoReply>("golden_hippo_state", { accountId }), "state"),
    unwrap: async () => stateFromReply(await invoke<GoldenHippoReply>("golden_hippo_unwrap", { accountId }), "unwrap"),
  };
}
