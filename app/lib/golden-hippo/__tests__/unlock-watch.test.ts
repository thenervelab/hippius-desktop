// Ported from the Hippius Drive web app's tests for the same logic.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GoldenHippoState } from "../contract";
import { createMockClient, mockState } from "../mock";
import {
  UNLOCK_RECHECK_CADENCE,
  UPLOAD_COUNT_WINDOW_MS,
  createUnlockWatch,
  forgetUploaded,
  isLocked,
  markUploaded,
  nextRecheckIn,
  onUnlockRecheck,
  requestUnlockRecheck,
  uploadPhase,
  uploadedAt,
  within,
} from "../unlock-watch";

describe("isLocked", () => {
  it("is a gift waiting for an upload or an email", () => {
    expect(isLocked(mockState("needs-upload"))).toBe(true);
    expect(isLocked(mockState("needs-email"))).toBe(true);
  });

  it.each(["ready", "standard", "pending", "between-rounds", "ended", "off"] as const)("is not %s", (preset) => {
    expect(isLocked(mockState(preset))).toBe(false);
  });

  it("is not an excluded account, or no state", () => {
    expect(isLocked({ ...mockState("ready"), eligible: false, ineligible_reason: "excluded" })).toBe(false);
    expect(isLocked(null)).toBe(false);
    expect(isLocked(undefined)).toBe(false);
  });
});

describe("the re-read cadence", () => {
  it("is every 5 s for 2 minutes, every 15 s to 10 minutes, every 30 s to 30 minutes", () => {
    expect(nextRecheckIn(UNLOCK_RECHECK_CADENCE, 0)).toBe(5_000);
    expect(nextRecheckIn(UNLOCK_RECHECK_CADENCE, 115_000)).toBe(5_000);
    expect(nextRecheckIn(UNLOCK_RECHECK_CADENCE, 116_000)).toBe(15_000);
    expect(nextRecheckIn(UNLOCK_RECHECK_CADENCE, 585_000)).toBe(15_000);
    expect(nextRecheckIn(UNLOCK_RECHECK_CADENCE, 590_000)).toBe(30_000);
    expect(nextRecheckIn(UNLOCK_RECHECK_CADENCE, 1_770_000)).toBe(30_000);
    expect(nextRecheckIn(UNLOCK_RECHECK_CADENCE, 1_771_000)).toBeNull();
  });
});

describe("createUnlockWatch", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  /** Lets the timers run `ms` and the answers they started settle. */
  const pass = async (ms: number) => {
    await vi.advanceTimersByTimeAsync(ms);
  };
  const CADENCE = [
    { everyMs: 1_000, untilMs: 3_000 },
    { everyMs: 2_000, untilMs: 7_000 },
  ];

  it("reads at once, then on the cadence, and stops once the upload is counted", async () => {
    const answers: GoldenHippoState[] = [mockState("needs-upload"), mockState("needs-upload"), mockState("ready")];
    const check = vi.fn(async () => answers.shift() ?? mockState("ready"));
    const watch = createUnlockWatch({ check, cadence: CADENCE, now: Date.now });
    watch.start();
    expect(watch.running).toBe(true);
    await pass(0);
    expect(check).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(check).toHaveBeenCalledTimes(2);
    await pass(1_000);
    expect(check).toHaveBeenCalledTimes(3);
    expect(watch.running).toBe(false);
    await pass(60_000);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("follows the phases, then gives up and says so", async () => {
    const check = vi.fn(async () => mockState("needs-upload"));
    const onExpire = vi.fn();
    const watch = createUnlockWatch({ check, cadence: CADENCE, onExpire, now: Date.now });
    watch.start();
    // At 0, 1, 2 and 3 s (every second to 3 s), then 5 and 7 s (every 2 s to 7 s).
    await pass(2_000);
    expect(check).toHaveBeenCalledTimes(3);
    await pass(1_000);
    expect(check).toHaveBeenCalledTimes(4);
    await pass(2_000);
    expect(check).toHaveBeenCalledTimes(5);
    expect(onExpire).not.toHaveBeenCalled();
    await pass(2_000);
    expect(check).toHaveBeenCalledTimes(6);
    await pass(10_000);
    expect(check).toHaveBeenCalledTimes(6);
    expect(watch.running).toBe(false);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it("keeps one read at a time: the next waits for the answer", async () => {
    let release: (state: GoldenHippoState) => void = () => {};
    const check = vi.fn<() => Promise<GoldenHippoState>>(() => new Promise((r) => (release = r)));
    const watch = createUnlockWatch({ check, cadence: CADENCE, now: Date.now });
    watch.start();
    await pass(5_000);
    expect(check).toHaveBeenCalledTimes(1);
    release(mockState("needs-upload"));
    // Five seconds in, the next read is 2 s after the answer.
    await pass(2_000);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("pauses while the tab is hidden, and reads at once when it is back", async () => {
    let visible = true;
    let backOnTab: (() => void) | null = null;
    const check = vi.fn(async () => mockState("needs-upload"));
    const watch = createUnlockWatch({
      check,
      cadence: CADENCE,
      now: Date.now,
      isVisible: () => visible,
      onVisible: (callback) => {
        backOnTab = callback;
        return () => (backOnTab = null);
      },
    });
    watch.start();
    await pass(0);
    expect(check).toHaveBeenCalledTimes(1);
    visible = false;
    await pass(60_000);
    expect(check).toHaveBeenCalledTimes(1);
    expect(watch.running).toBe(true);
    visible = true;
    backOnTab!();
    await pass(0);
    expect(check).toHaveBeenCalledTimes(2);
    // The hidden minute did not count: the cadence carries on where it was.
    await pass(1_000);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("keeps going through a failed read", async () => {
    const check = vi
      .fn<() => Promise<GoldenHippoState | undefined>>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue(mockState("ready"));
    const watch = createUnlockWatch({ check, cadence: CADENCE, now: Date.now });
    watch.start();
    await pass(3_000);
    expect(check).toHaveBeenCalledTimes(3);
    expect(watch.running).toBe(false);
  });

  it("starts over on a second start, and ignores what the first was waiting for", async () => {
    let release: (state: GoldenHippoState) => void = () => {};
    const check = vi
      .fn<() => Promise<GoldenHippoState>>()
      .mockImplementationOnce(() => new Promise((r) => (release = r)))
      .mockResolvedValue(mockState("needs-upload"));
    const watch = createUnlockWatch({ check, cadence: [{ everyMs: 1_000, untilMs: 1_000 }], now: Date.now });
    watch.start();
    await pass(0);
    watch.start();
    await pass(0);
    expect(check).toHaveBeenCalledTimes(2);
    // The first run's answer arrives late: it schedules nothing more.
    release(mockState("needs-upload"));
    await pass(1_000);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("stops", async () => {
    const check = vi.fn(async () => mockState("needs-upload"));
    const watch = createUnlockWatch({ check, cadence: CADENCE, now: Date.now });
    watch.start();
    watch.stop();
    await pass(5_000);
    expect(check).toHaveBeenCalledTimes(1);
    expect(watch.running).toBe(false);
  });
});

describe("the round's upload remembered on this computer", () => {
  it("is kept per account and round with its time, keeps the first, and is forgotten", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("window", {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
    expect(uploadedAt("7", 3)).toBeNull();
    markUploaded("7", 3, 1_000);
    markUploaded("7", 3, 9_000);
    expect(uploadedAt("7", 3)).toBe(1_000);
    expect(uploadedAt("8", 3)).toBeNull();
    expect(uploadedAt("7", 2)).toBeNull();
    forgetUploaded("7", 3);
    expect(uploadedAt("7", 3)).toBeNull();
    // What an older build kept for the session is no time at all.
    store.set("golden-hippo:uploaded:7:3", "garbage");
    expect(uploadedAt("7", 3)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("is counting for a few minutes after the upload, then stuck", () => {
    expect(UPLOAD_COUNT_WINDOW_MS).toBe(10 * 60_000);
    expect(uploadPhase(null, 5_000)).toBe("none");
    expect(uploadPhase(1_000, 1_000)).toBe("counting");
    expect(uploadPhase(1_000, 1_000 + UPLOAD_COUNT_WINDOW_MS - 1)).toBe("counting");
    expect(uploadPhase(1_000, 1_000 + UPLOAD_COUNT_WINDOW_MS)).toBe("stuck");
    expect(uploadPhase(0, 500, 400)).toBe("stuck");
  });
});

describe("requestUnlockRecheck", () => {
  it("reaches the listening provider, and says when none listens", () => {
    expect(requestUnlockRecheck()).toBe(false);
    const listener = vi.fn();
    const off = onUnlockRecheck(listener);
    expect(requestUnlockRecheck()).toBe(true);
    expect(listener).toHaveBeenLastCalledWith("other");
    expect(requestUnlockRecheck("upload")).toBe(true);
    expect(listener).toHaveBeenLastCalledWith("upload");
    off();
    expect(requestUnlockRecheck()).toBe(false);
  });
});

describe("within", () => {
  it("answers the value, or undefined on a timeout or a failure", async () => {
    await expect(within(Promise.resolve(1), 50)).resolves.toBe(1);
    await expect(within(Promise.reject(new Error("x")), 50)).resolves.toBeUndefined();
    await expect(within(new Promise(() => {}), 10)).resolves.toBeUndefined();
  });
});

describe("the mock server counts an unlock after a delay", () => {
  it("keeps a first upload locked until the delay has passed", async () => {
    let now = 0;
    const client = createMockClient("needs-upload", { unlockDelayMs: 5_000, now: () => now });
    client.recordUpload();
    expect((await client.getState()).ineligible_reason).toBe("needs_upload");
    await expect(client.unwrap()).rejects.toMatchObject({ status: 403 });
    now = 5_000;
    const state = await client.getState();
    expect(state.eligible).toBe(true);
    expect(state.ineligible_reason).toBeNull();
  });

  it("does the same for an email linked in Settings, on its own delay", async () => {
    let now = 0;
    const client = createMockClient("needs-email", { unlockDelayMs: 45_000, emailDelayMs: 5_000, now: () => now });
    client.recordEmailVerified();
    expect((await client.getState()).ineligible_reason).toBe("needs_email");
    now = 6_000;
    expect((await client.getState()).eligible).toBe(true);
  });

  it("unlocks at once without a delay, and never unlocks what the action does not fix", async () => {
    const client = createMockClient("needs-upload");
    client.recordEmailVerified();
    expect((await client.getState()).ineligible_reason).toBe("needs_upload");
    client.recordUpload();
    expect((await client.getState()).eligible).toBe(true);
  });
});
