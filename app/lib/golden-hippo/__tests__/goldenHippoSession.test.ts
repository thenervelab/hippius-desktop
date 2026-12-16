// Golden Hippo on a dead session, through the real invoke client, fed the
// payloads `src-tauri/tests/billing_error_journey.rs` proves the real
// `golden_hippo_state` command sends.
//
// The shared API client now reports a missing token as `SessionRejected`
// rather than a plain error. Golden Hippo reads an HTTP 401 as a refusal
// before that mapping, so the card's behaviour is unchanged: a 401 hides
// the card, and a request that never went out offers the retry, as before.

import { describe, it, expect, vi, beforeEach } from "vitest";

import ipc from "@/components/page-sections/billing/__tests__/fixtures/billingPaymentIpc.json";

const h = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return { tauri: makeTauriMock() };
});
vi.mock("@tauri-apps/api/core", () => h.tauri.core);
const { tauri } = h;

import { createInvokeClient, GoldenHippoRefusal, hidesOnFailure } from "../client";

beforeEach(() => tauri.reset());

describe("Golden Hippo on a dead session", () => {
  it("hides the card on a 401, read as a refusal", async () => {
    tauri.onInvoke("golden_hippo_state", () => ipc.goldenHippoUnauthorized);

    const failure = await createInvokeClient("5Account").getState().catch((e: unknown) => e);

    expect(failure).toBeInstanceOf(GoldenHippoRefusal);
    expect((failure as GoldenHippoRefusal).status).toBe(401);
    expect(hidesOnFailure(failure)).toBe(true);
  });

  it("offers the retry when no token was there to send", async () => {
    tauri.onInvoke("golden_hippo_state", () => {
      throw ipc.sessionRejected;
    });

    const failure = await createInvokeClient("5Account").getState().catch((e: unknown) => e);

    expect(failure).toEqual(ipc.sessionRejected);
    expect(hidesOnFailure(failure)).toBe(false);
  });
});
