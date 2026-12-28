// Ported from the Hippius Drive web app's tests for the same logic; the
// HTTP client's tests became the IPC client's (`createInvokeClient`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: ipc.invoke }));

import {
  GOLDEN_HIPPO_COPY,
  INITIAL_LOCAL_STATE,
  hippoWords,
  cardDetails,
  daysUntil,
  fullDate,
  roundSpan,
  dayDate,
  dialogView,
  entryView,
  hideScope,
  mayAskForEmail,
  nextGiftPhrase,
  shareOnXUrl,
  shareText,
  type LocalCardState,
} from "../card-view";
import {
  GoldenHippoRefusal,
  InvalidResponseError,
  createInvokeClient,
  hidesOnFailure,
  stateFromReply,
  unwrapErrorCode,
} from "../client";
import {
  GOLDEN_HIPPO_PATHS,
  parseGoldenHippoState,
  parseUnwrapErrorCode,
  type GoldenHippoState,
} from "../contract";
import { MOCK_PRESETS, createMockClient, mockState, worldFor } from "../mock";

/** The backend author's example answer, as published with the API. */
const EXAMPLE = {
  enabled: true,
  status: "active",
  current_round: { number: 1, starts_at: "2026-12-09T00:00:00Z", ends_at: "2026-12-15T23:59:59Z" },
  next_round_starts_at: "2026-12-16T00:00:00Z",
  eligible: true,
  ineligible_reason: null,
  has_unwrapped: false,
  unwrap: null,
  is_apple_relay: false,
  needs_prize_email: false,
  prize_delivery_email: "user@example.org",
};

const local = (over: Partial<LocalCardState> = {}): LocalCardState => ({ ...INITIAL_LOCAL_STATE, ...over });
const view = (state: GoldenHippoState | null, over: Partial<LocalCardState> = {}) => dialogView(state, local(over));

describe("parseGoldenHippoState", () => {
  it("reads the published example", () => {
    expect(parseGoldenHippoState(EXAMPLE)).toEqual({ ...EXAMPLE, total_rounds: null, preview: false });
  });

  it("reads the round count when the API sends it, and drops one it cannot use", () => {
    expect(parseGoldenHippoState({ ...EXAMPLE, total_rounds: 3 })?.total_rounds).toBe(3);
    expect(parseGoldenHippoState({ ...EXAMPLE, total_rounds: null })?.total_rounds).toBeNull();
    expect(parseGoldenHippoState({ ...EXAMPLE, total_rounds: "3" })?.total_rounds).toBeNull();
    expect(parseGoldenHippoState({ ...EXAMPLE, total_rounds: 0 })?.total_rounds).toBeNull();
  });

  it("reads an opened gift", () => {
    const state = parseGoldenHippoState({
      ...EXAMPLE,
      has_unwrapped: true,
      unwrap: { round_number: 1, result: "golden", prize_status: "pending_approval", unwrapped_at: "2026-12-10T14:05:00Z" },
    });
    expect(state?.unwrap).toEqual({
      round_number: 1,
      result: "golden",
      prize_status: "pending_approval",
      unwrapped_at: "2026-12-10T14:05:00Z",
    });
  });

  it("fills in what a partial answer leaves out", () => {
    const state = parseGoldenHippoState({
      enabled: true,
      status: "active",
      ineligible_reason: "needs_upload",
      unwrap: { result: "standard" },
    });
    expect(state).toEqual({
      enabled: true,
      status: "active",
      current_round: null,
      next_round_starts_at: null,
      total_rounds: null,
      eligible: false,
      ineligible_reason: "needs_upload",
      has_unwrapped: true,
      unwrap: { round_number: 1, result: "standard", prize_status: "none", unwrapped_at: null },
      is_apple_relay: false,
      needs_prize_email: false,
      prize_delivery_email: null,
      preview: false,
    });
  });

  it("drops a detail it cannot read rather than the whole answer", () => {
    const state = parseGoldenHippoState({ ...EXAMPLE, next_round_starts_at: "soon", prize_delivery_email: 7 });
    expect(state?.next_round_starts_at).toBeNull();
    expect(state?.prize_delivery_email).toBeNull();
  });

  it.each([
    ["not an object", "nope"],
    ["an array", [EXAMPLE]],
    ["no switch", { ...EXAMPLE, enabled: "yes" }],
    ["an unknown status", { ...EXAMPLE, status: "paused" }],
    ["an unknown reason", { ...EXAMPLE, ineligible_reason: "needs_payment" }],
    ["a broken round", { ...EXAMPLE, current_round: { number: 0, starts_at: "x", ends_at: "y" } }],
    ["an unknown result", { ...EXAMPLE, unwrap: { round_number: 1, result: "bronze", prize_status: "none" } }],
    ["an unknown prize status", { ...EXAMPLE, unwrap: { round_number: 1, result: "silver", prize_status: "paid" } }],
    ["a prize with no status", { ...EXAMPLE, unwrap: { round_number: 1, result: "silver" } }],
  ])("returns null for %s, so the card hides", (_name, raw) => {
    expect(parseGoldenHippoState(raw)).toBeNull();
  });

  it("reads the refusal codes", () => {
    expect(parseUnwrapErrorCode({ code: "needs_upload", detail: "x" })).toBe("needs_upload");
    expect(parseUnwrapErrorCode({ code: "no_active_round" })).toBe("no_active_round");
    expect(parseUnwrapErrorCode({ code: "teapot" })).toBeNull();
    expect(parseUnwrapErrorCode("boom")).toBeNull();
  });
});

describe("dialogView", () => {
  it.each([
    ["the switch off", { ...mockState("ready"), enabled: false }],
    ["status off", mockState("off")],
    ["upcoming", { ...mockState("ready"), status: "upcoming" as const, current_round: null }],
    ["an excluded account", { ...mockState("ready"), eligible: false, ineligible_reason: "excluded" as const }],
    ["an ineligible account with no reason", { ...mockState("ready"), eligible: false }],
  ])("has nothing to show for %s", (_name, state) => {
    expect(view(state)).toBeNull();
  });

  it("has nothing with no state and no failure", () => {
    expect(view(null)).toBeNull();
  });

  it("offers a retry when the state could not be read", () => {
    expect(view(null, { loadFailed: true })).toMatchObject({
      screen: "error",
      face: "closed",
      title: GOLDEN_HIPPO_COPY.errorTitle,
      primary: "retry-load",
    });
  });

  it("locks the gift in the small panel until the account has an email, and sends the player to add one", () => {
    expect(view(mockState("needs-email"))).toMatchObject({
      screen: "needs-email",
      face: "locked",
      layout: "panel",
      canUnwrap: false,
      title: "Add an email to play",
      lines: [
        "Prizes are sent by email, so your account needs one first. Your gift waits here until Tue 15 Dec.",
      ],
      primary: "add-email",
    });
  });

  it("locks the gift in the small panel until the first upload", () => {
    expect(view(mockState("needs-upload"))).toMatchObject({
      screen: "needs-upload",
      face: "locked",
      layout: "panel",
      canUnwrap: false,
      title: "Upload a file to play",
      primary: "upload",
    });
  });

  it("asks an account whose Drive has files for a new upload, in its own words", () => {
    expect(view(mockState("needs-upload"), { hasFiles: true })).toMatchObject({
      screen: "needs-upload",
      title: "Upload a file to play",
      lines: ["Upload a new file, then come back to unwrap. Your gift waits here until Tue 15 Dec."],
      primary: "upload",
    });
  });

  it("shows the card to scratch, and nothing else to press", () => {
    expect(view(mockState("ready"))).toMatchObject({
      screen: "ready",
      face: "cover",
      layout: "card",
      canUnwrap: true,
      result: null,
      eyebrow: "December gift",
      title: "You've got a gift!",
      lines: [],
      primary: null,
    });
  });

  it("invites in the small panel when it opened by itself, and Unwrap brings the card", () => {
    expect(view(mockState("ready"), { intro: true })).toMatchObject({
      screen: "ready",
      layout: "panel",
      canUnwrap: false,
      title: "Gift",
      lines: ["A gift is ready for you. Let's unwrap it together."],
      primary: "unwrap",
    });
    expect(view(mockState("ready"), { intro: true, unlocked: true })).toMatchObject({
      layout: "panel",
      title: "Your gift is unlocked!",
      primary: "unwrap",
    });
    // A gift opened before goes straight to the card.
    expect(view(mockState("standard"), { intro: true })).toMatchObject({ layout: "card", face: "revealed" });
  });

  it("puts the closed notes in the small panel", () => {
    expect(view(mockState("between-rounds-missed"))?.layout).toBe("panel");
    expect(view(null, { loadFailed: true })?.layout).toBe("panel");
  });

  it("never names the week or the round count, whatever the API sends", () => {
    for (const preset of ["three-rounds", "no-total", "ready", "standard"] as const) {
      const v = view(mockState(preset));
      expect(v?.eyebrow, preset).toBe("December gift");
      expect(JSON.stringify(v), preset).not.toMatch(/week \d/i);
    }
  });

  it("keeps the foil on while the server answers, then names the hippo under it", () => {
    expect(view(mockState("ready"), { unwrapping: true })).toMatchObject({
      screen: "unwrapping",
      face: "cover",
      layout: "card",
      canUnwrap: false,
      result: null,
      hippo: null,
      details: null,
    });
    expect(view(mockState("pending"), { unwrapping: true })).toMatchObject({
      screen: "unwrapping",
      face: "cover",
      result: "silver",
      hippo: { headline: "You found a silver hippo!", line: "$10 is on its way to your account balance." },
      details: { tierName: "SILVER HIPPO", prize: "$10 account balance" },
    });
  });

  it("grows the foil back with a retry after a failed unwrap", () => {
    expect(view(mockState("ready"), { unwrapFailed: true })).toMatchObject({
      screen: "error",
      face: "cover",
      canUnwrap: true,
      title: "This gift is being stubborn. Try again.",
      primary: "retry-unwrap",
    });
  });

  it.each([
    [
      "golden" as const,
      mockState("approved"),
      { headline: "You found a golden hippo!", line: "A free year of Drive Max is yours." },
    ],
    [
      "silver" as const,
      mockState("pending"),
      { headline: "You found a silver hippo!", line: "$10 is on its way to your account balance." },
    ],
    [
      "standard" as const,
      mockState("standard"),
      { headline: "You got the standard hippo!", line: "Come back Wednesday for another shot at gold." },
    ],
  ])("puts the %s hippo's words under it", (tier, state, words) => {
    expect(hippoWords(state, state.unwrap!)).toEqual(words);
    expect(view(state)).toMatchObject({ face: "revealed", result: tier, hippo: words, title: words.headline });
  });

  it("gives the card its figure and back", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    const golden = mockState("approved");
    expect(cardDetails(golden, golden.unwrap!, now)).toMatchObject({
      tierName: "GOLDEN HIPPO",
      figure: { value: 365, unit: "DAYS", label: "DRIVE MAX" },
      prize: "Drive Max \u00b7 12 months",
      status: "Added",
      foot: "One prize per person. Confirmed by email within one working day.",
    });
    const silver = mockState("pending");
    expect(cardDetails(silver, silver.unwrap!, now)).toMatchObject({
      figure: { value: 10, prefix: "$", unit: "USD", label: "BALANCE" },
      prize: "$10 account balance",
      status: "Confirming",
    });
    const standard = mockState("standard");
    const d = cardDetails(standard, standard.unwrap!, now);
    expect(d).toMatchObject({ tierName: "STANDARD HIPPO", status: "Opened", figure: { label: "NEXT GIFT" } });
    expect(d.figure!.value).toBeGreaterThanOrEqual(1);
    expect(d.round).toMatch(/^[A-Z][a-z]{2} \d+ to /);
    // No next round: no figure, and never a fake one.
    const last = { ...standard, next_round_starts_at: null };
    expect(cardDetails(last, last.unwrap!, now).figure).toBeNull();
  });

  it("names the round's days and the unwrap's date", () => {
    expect(roundSpan("2026-12-03T00:00:00Z", "2026-12-10T00:00:00Z")).toBe("Dec 3 to 9");
    expect(roundSpan("2026-11-30T00:00:00Z", "2026-12-07T00:00:00Z")).toBe("Nov 30 to Dec 6");
    expect(roundSpan(null, "2026-12-10T00:00:00Z")).toBeNull();
    expect(fullDate("2026-12-03T15:00:00Z")).toBe("Dec 3, 2026");
    expect(daysUntil("2026-12-10T00:00:00Z", Date.parse("2026-12-09T12:00:00Z"))).toBe(1);
  });

  it("thanks a standard hippo in the last round instead of asking them back", () => {
    const last = { ...mockState("standard"), next_round_starts_at: null };
    expect(hippoWords(last, last.unwrap!).line).toBe("Thanks for playing this December.");
    expect(view(last, { revealed: true })?.lines).toEqual(["Thanks for playing this December."]);
  });

  it("takes the weekday from the next round's date, not a fixed day", () => {
    const thursday = { ...mockState("standard"), next_round_starts_at: "2026-12-17T00:00:00Z" };
    expect(hippoWords(thursday, thursday.unwrap!).line).toBe("Come back Thursday for another shot at gold.");
    const unknown = { ...mockState("standard"), next_round_starts_at: "soon" };
    expect(hippoWords(unknown, unknown.unwrap!).line).toBe("Come back next week for another shot at gold.");
    expect(nextGiftPhrase(null)).toBe("next week");
    expect(nextGiftPhrase("soon")).toBe("next week");
  });

  it("opens a standard hippo as a small win: come back for gold", () => {
    expect(view(mockState("standard"), { revealed: true })).toMatchObject({
      screen: "result",
      face: "revealed",
      result: "standard",
      lines: ["Come back Wednesday for another shot at gold."],
      pill: null,
      primary: "done",
    });
  });

  it("shows a verified winner's prize confirming straight away, then the next gift", () => {
    expect(view(mockState("pending"), { revealed: true })).toMatchObject({
      screen: "confirming",
      face: "revealed",
      lines: ["We'll email you within one working day.", "Next gift on Wed 16 Dec"],
      pill: { label: "Confirming", tone: "pending" },
      primary: "done",
    });
    // The last round has no next gift to name.
    const last = { ...mockState("pending"), next_round_starts_at: null };
    expect(view(last, { revealed: true })?.lines).toEqual(["We'll email you within one working day."]);
  });

  it("asks a winner with a private Apple email for a real one, then for the code", () => {
    expect(view(mockState("relay-winner"), { revealed: true })).toMatchObject({
      screen: "prize-email",
      face: "revealed",
      lines: [
        "Where should we send your prize?",
        "Private Apple addresses don't always get our email. Add one that does.",
        "Your prize is saved. You can add an email later from the gift card.",
        "Next gift on Wed 16 Dec",
      ],
      pill: null,
      primary: "prize-email",
    });
    const flow = { stage: "code" as const, email: "me@example.com", challengeId: 2 };
    expect(view(mockState("relay-winner"), { revealed: true, emailFlow: flow })).toMatchObject({
      screen: "prize-email",
      title: "Confirm your email",
      lines: ["Enter the code we sent to me@example.com."],
    });
    // Seen again later (closed, then opened from the banner or the sidebar), it still asks.
    expect(view(mockState("relay-winner"), { revealed: true, settled: true })).toMatchObject({
      screen: "prize-email",
      primary: "prize-email",
    });
    expect(view(mockState("relay-winner"))).toMatchObject({ screen: "prize-email", primary: "prize-email" });
  });

  it("asks a winner with no email at all, when the gift opens and when it is seen again", () => {
    const noEmail = { ...mockState("pending"), prize_delivery_email: null };
    expect(view(noEmail, { revealed: true })).toMatchObject({ screen: "prize-email", primary: "prize-email" });
    expect(view(noEmail)).toMatchObject({ screen: "prize-email", primary: "prize-email" });
    expect(mayAskForEmail(noEmail)).toBe(true);
    expect(mayAskForEmail(mockState("pending"))).toBe(false);
    expect(mayAskForEmail(mockState("relay-winner"))).toBe(true);
    // Once the prize is added there is nothing left to ask.
    expect(view({ ...mockState("approved"), prize_delivery_email: null })?.screen).toBe("opened");
  });

  it.each([
    ["golden" as const, "I found a golden hippo in the Hippius Drive December gift: a free year of Drive Max."],
    ["silver" as const, "I found a silver hippo in the Hippius Drive December gift: $10 for my account."],
    ["standard" as const, "I got a hippo in the Hippius Drive December gift. Back Wednesday for another shot at gold."],
  ])("shares a %s hippo on X", (result, text) => {
    const state = mockState("standard");
    expect(shareText(state, result)).toBe(text);
    const url = new URL(shareOnXUrl(state, result));
    expect(url.origin + url.pathname).toBe("https://x.com/intent/post");
    expect(url.searchParams.get("text")).toBe(text);
    expect(url.searchParams.get("url")).toBe("https://drive.hippius.com");
  });

  it("shares a standard hippo without a next round when there is none", () => {
    const last = { ...mockState("standard"), next_round_starts_at: null };
    expect(shareText(last, "standard")).toBe("I got a hippo in the Hippius Drive December gift.");
    expect(shareText(last, "golden")).toBe(
      "I found a golden hippo in the Hippius Drive December gift: a free year of Drive Max.",
    );
  });

  it("offers Share on X under every revealed hippo, never under a staging preview or a closed gift", () => {
    expect(view(mockState("standard"), { revealed: true })?.share).toBe(shareOnXUrl(mockState("standard"), "standard"));
    expect(view(mockState("pending"), { revealed: true })?.share).toContain("silver%20hippo");
    expect(view(mockState("approved"))?.share).toContain("golden%20hippo");
    expect(view(mockState("relay-winner"))?.share).toContain("golden%20hippo");
    const preview = { ...mockState("pending"), preview: true };
    expect(view(preview, { revealed: true })?.share).toBeNull();
    expect(view(mockState("ready"))?.share).toBeNull();
    expect(view(mockState("between-rounds-missed"))?.share).toBeNull();
  });

  it.each([
    ["standard" as const, null, ["Come back Wednesday for another shot at gold."]],
    ["pending" as const, { label: "Confirming", tone: "pending" }, [GOLDEN_HIPPO_COPY.pendingLine, "Next gift on Wed 16 Dec"]],
    ["approved" as const, { label: "Added", tone: "good" }, ["Added to your account. Enjoy!", "Next gift on Wed 16 Dec"]],
    ["rejected" as const, { label: "Not confirmed", tone: "bad" }, ["This prize couldn't be confirmed.", "Next gift on Wed 16 Dec"]],
  ])("shows a gift opened before (%s) as the hippo at rest, with its status", (preset, pill, lines) => {
    expect(view(mockState(preset))).toMatchObject({ screen: "opened", face: "revealed", pill, lines, primary: "done" });
  });

  it("shows the opened hippo after Done", () => {
    expect(view(mockState("pending"), { revealed: true, settled: true })?.screen).toBe("opened");
  });

  it("shows the hippo between rounds, and the next date when nothing was opened", () => {
    expect(view(mockState("between-rounds"))).toMatchObject({ screen: "opened", face: "revealed", result: "standard" });
    expect(view(mockState("between-rounds-missed"))).toMatchObject({
      screen: "between-rounds",
      face: "closed",
      title: "Your next gift arrives on Wed 16 Dec",
    });
  });

  it("wraps up when the campaign ends", () => {
    expect(view(mockState("ended"))).toMatchObject({
      screen: "ended",
      face: "revealed",
      lines: ["That's a wrap. Thanks for playing!"],
      pill: { label: "Added", tone: "good" },
    });
    expect(view({ ...mockState("ended"), unwrap: null, has_unwrapped: false })).toMatchObject({
      screen: "ended",
      face: "closed",
      title: "That's a wrap. Thanks for playing!",
    });
  });

  it("has a view for every mock preset but the hidden one", () => {
    for (const { id } of MOCK_PRESETS) {
      const v = view(mockState(id));
      if (id === "off") expect(v).toBeNull();
      else expect(v, id).not.toBeNull();
    }
  });

  it("formats days in UTC", () => {
    expect(dayDate("2026-12-16T00:00:00Z")).toBe("Wed 16 Dec");
    expect(dayDate(null)).toBeNull();
  });
});

describe("entryView", () => {
  it("says a gift is ready, hidden for the visit", () => {
    expect(entryView(mockState("ready"))).toMatchObject({
      kind: "ready",
      title: "Your gift is ready",
      line: "Open it to see which hippo is inside.",
      cta: "Unwrap",
      quiet: false,
      hideFor: "session",
      sidebarTitle: "Gift",
      sidebarLine: "A gift is ready for you. Let's unwrap it together.",
    });
    expect(entryView(mockState("three-rounds"))?.line).toBe("Open it to see which hippo is inside.");
  });

  it("says a gift is waiting for an email, hidden for the visit only", () => {
    expect(entryView(mockState("needs-email"))).toMatchObject({
      title: "A gift is waiting",
      line: "Add an email to your account to play.",
      cta: "Open",
      hideFor: "session",
    });
  });

  it("hides a gift that is unlocking for the visit only", () => {
    expect(entryView(mockState("needs-upload"), { counting: true })).toMatchObject({
      kind: "unlocking",
      title: "Your gift is unlocking",
      hideFor: "session",
    });
  });

  it("says a gift whose upload is long past the few minutes is still locked, not counting", () => {
    expect(entryView(mockState("needs-upload"), { counting: true, slow: true })).toMatchObject({
      kind: "unlocking",
      title: "Your gift is still locked",
      line: "Your upload hasn't been counted yet. Check again later.",
      cta: "Open",
    });
  });

  it("asks an account that has files for a new one, not a first one", () => {
    expect(entryView(mockState("needs-upload"), { hasFiles: true })).toMatchObject({
      kind: "needs-upload",
      title: "Upload a new file to unlock your gift",
      sidebarTitle: "Upload a new file to unlock your gift",
      action: "upload",
    });
  });

  it("asks an account with nothing in Drive to upload, from the entry itself", () => {
    expect(entryView(mockState("needs-upload"))).toMatchObject({
      title: "Upload a file to unlock your gift",
      line: null,
      cta: "Upload",
      action: "upload",
      hideFor: "session",
      sidebarTitle: "Upload a file to unlock your gift",
      sidebarLine: null,
    });
  });

  it("names the next gift's date once opened, or the campaign's end in the last round", () => {
    expect(entryView(mockState("standard"))).toMatchObject({
      kind: "opened",
      title: "Next gift on Wed 16 Dec",
      line: "You opened this week's gift.",
      cta: "View card",
      quiet: true,
      hideFor: "round",
    });
    expect(entryView({ ...mockState("standard"), next_round_starts_at: null })?.title).toBe(
      "The campaign ends on Tue 15 Dec",
    );
    expect(entryView(mockState("between-rounds"))?.title).toBe("Next gift on Wed 16 Dec");
  });

  it.each(["off", "ended", "between-rounds-missed"] as const)("shows nothing for %s", (preset) => {
    expect(entryView(mockState(preset))).toBeNull();
  });

  it("shows nothing for an excluded account or no state", () => {
    expect(entryView({ ...mockState("ready"), eligible: false, ineligible_reason: "excluded" })).toBeNull();
    expect(entryView(null)).toBeNull();
  });

  it("scopes a hide to the round and the kind, or the gap between rounds", () => {
    expect(hideScope(mockState("ready"), "ready")).toBe("round-1-ready");
    expect(hideScope(mockState("between-rounds"), "opened")).toBe("between-2026-12-16T00:00:00Z-opened");
  });
});

describe("the IPC client", () => {
  beforeEach(() => {
    // A block body: a function returned from beforeEach runs as its teardown.
    ipc.invoke.mockReset();
  });

  it("reads the state through Rust for the session account", async () => {
    ipc.invoke.mockResolvedValue({ ok: true, body: EXAMPLE });
    const client = createInvokeClient("5Account");
    await expect(client.getState()).resolves.toEqual({ ...EXAMPLE, total_rounds: null, preview: false });
    expect(ipc.invoke).toHaveBeenCalledWith("golden_hippo_state", { accountId: "5Account" });
    expect(GOLDEN_HIPPO_PATHS.state).toBe("/api/drive/golden-hippo/state/");
    expect(GOLDEN_HIPPO_PATHS.unwrap).toBe("/api/drive/golden-hippo/unwrap/");
  });

  it("unwraps through Rust", async () => {
    const opened = { ...EXAMPLE, has_unwrapped: true, unwrap: { round_number: 1, result: "silver", prize_status: "pending_approval", unwrapped_at: null } };
    ipc.invoke.mockResolvedValue({ ok: true, body: opened });
    const state = await createInvokeClient("5Account").unwrap();
    expect(state.unwrap?.result).toBe("silver");
    expect(ipc.invoke).toHaveBeenCalledWith("golden_hippo_unwrap", { accountId: "5Account" });
  });

  it("fails an answer the contract does not describe", async () => {
    ipc.invoke.mockResolvedValue({ ok: true, body: { enabled: true, status: "party" } });
    await expect(createInvokeClient("a").getState()).rejects.toBeInstanceOf(InvalidResponseError);
    expect(() => stateFromReply(null, "state")).toThrow(InvalidResponseError);
    expect(() => stateFromReply({ ok: "yes" } as never, "state")).toThrow(InvalidResponseError);
  });

  it("names each 403 refusal", async () => {
    for (const code of ["campaign_off", "needs_email", "needs_upload", "excluded"]) {
      ipc.invoke.mockResolvedValue({ ok: false, status: 403, code });
      const failure = await createInvokeClient("a")
        .unwrap()
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect(failure).toBeInstanceOf(GoldenHippoRefusal);
      expect(unwrapErrorCode(failure), code).toBe(code);
    }
  });

  it("names a 400 no_active_round refusal, and nothing for a server error", () => {
    expect(unwrapErrorCode(new GoldenHippoRefusal(400, "no_active_round"))).toBe("no_active_round");
    expect(unwrapErrorCode(new GoldenHippoRefusal(503, null))).toBeNull();
    expect(unwrapErrorCode(new GoldenHippoRefusal(503, "unavailable"))).toBeNull();
    expect(unwrapErrorCode({ kind: "Other", message: "connection refused" })).toBeNull();
  });

  it("hides on failures a retry cannot fix, and offers a retry on the rest", () => {
    expect(hidesOnFailure(new InvalidResponseError("state"))).toBe(true);
    expect(hidesOnFailure(new GoldenHippoRefusal(404, null))).toBe(true);
    expect(hidesOnFailure(new GoldenHippoRefusal(401, null))).toBe(true);
    expect(hidesOnFailure(new GoldenHippoRefusal(500, null))).toBe(false);
    expect(hidesOnFailure(new GoldenHippoRefusal(429, null))).toBe(false);
    // No answer at all: Rust's structured error, which a retry can fix.
    expect(hidesOnFailure({ kind: "Other", message: "connection refused" })).toBe(false);
  });
});

describe("the mock API", () => {
  it("opens one gift per round, whatever the number of calls", async () => {
    const client = createMockClient("ready-golden");
    const first = await client.unwrap();
    const second = await client.unwrap();
    expect(first.unwrap?.result).toBe("golden");
    expect(first.unwrap?.prize_status).toBe("pending_approval");
    expect(second.unwrap).toEqual(first.unwrap);
    expect(client.unwrapCalls).toBe(2);
  });

  it.each([
    ["off" as const, 403, "campaign_off"],
    ["needs-email" as const, 403, "needs_email"],
    ["needs-upload" as const, 403, "needs_upload"],
    ["between-rounds-missed" as const, 400, "no_active_round"],
    ["ended" as const, 400, "no_active_round"],
  ])("refuses an unwrap in %s like the API", async (preset, status, code) => {
    const failure = await createMockClient(preset).unwrap().catch((e) => e);
    expect(failure).toBeInstanceOf(GoldenHippoRefusal);
    expect(failure.status).toBe(status);
    expect(unwrapErrorCode(failure)).toBe(code);
  });

  it("fails once, then opens", async () => {
    const client = createMockClient("error");
    await expect(client.unwrap()).rejects.toMatchObject({ status: 503 });
    await expect(client.unwrap()).resolves.toMatchObject({ unwrap: { result: "silver" } });
  });

  it("makes an account eligible after an email or an upload", async () => {
    const email = createMockClient("needs-email");
    email.recordEmailVerified();
    expect((await email.getState()).ineligible_reason).toBeNull();

    const upload = createMockClient("needs-upload");
    upload.recordUpload();
    expect((await upload.getState()).eligible).toBe(true);
  });

  it("answers states the contract parses", () => {
    for (const { id } of MOCK_PRESETS) {
      const state = mockState(id);
      expect(parseGoldenHippoState(JSON.parse(JSON.stringify(state))), id).toEqual(state);
    }
    expect(worldFor("ready").status).toBe("active");
  });
});
