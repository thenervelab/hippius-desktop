// @vitest-environment jsdom
// Ported from the Hippius Drive web app's provider tests. The fake server
// below plays the API; the `invoke` mock plays Rust's `golden_hippo_*`
// commands in front of it (`src-tauri/src/billing/golden_hippo.rs`): an
// answer is `{ ok: true, body }`, an HTTP refusal `{ ok: false, status,
// code }`, and no answer at all rejects.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, renderHook, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import type { ReactNode } from "react";

const flags = vi.hoisted(() => ({ enabled: true }));
/** The fake server: called with the API path the command reads. */
const api = vi.hoisted(() => ({ fetch: vi.fn() }));
const browser = vi.hoisted(() => ({ open: vi.fn() }));
const uploads = vi.hoisted(() => ({ request: vi.fn() }));
/** The reads after an unlocking action: four (at once, then every 40 ms), unless a test sets more. */
const SHORT_CADENCE = [{ everyMs: 40, untilMs: 130 }];
const timing = vi.hoisted(() => ({
  cadence: [] as Array<{ everyMs: number; untilMs: number }>,
  /** How long an upload is said to be counted; the app's ten minutes unless a test sets less. */
  countWindowMs: 10 * 60_000,
}));
/** The signed-in session; a test signs out and in again by replacing it. */
const auth = vi.hoisted(() => ({
  session: { token: "tok", userId: 7, expiresAt: "2027-01-03T10:00:00.000Z" } as Record<string, unknown>,
  address: "5Grw",
}));
/** An HTTP refusal from the fake server. */
const http = vi.hoisted(() => {
  class ApiError extends Error {
    readonly status: number;
    readonly body?: { code?: string; detail?: string };
    constructor(status: number, message: string, body?: { code?: string; detail?: string }) {
      super(message);
      this.status = status;
      this.body = body;
    }
  }
  return { ApiError };
});
const { ApiError } = http;

vi.mock("@/lib/featureFlags", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/featureFlags")>();
  return {
    ...actual,
    get GOLDEN_HIPPO_ENABLED() {
      return flags.enabled;
    },
  };
});
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args: unknown) => {
    const path =
      command === "golden_hippo_state"
        ? "/api/drive/golden-hippo/state/"
        : command === "golden_hippo_unwrap"
          ? "/api/drive/golden-hippo/unwrap/"
          : command;
    try {
      return { ok: true, body: await api.fetch(path, args) };
    } catch (failure) {
      if (failure instanceof http.ApiError) {
        return { ok: false, status: failure.status, code: failure.body?.code ?? null };
      }
      throw failure;
    }
  },
}));
vi.mock("@/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({ oauthSession: auth.session, polkadotAddress: auth.address, isAuthenticated: true }),
}));
vi.mock("@/lib/utils/tauri", () => ({ openExternalLink: browser.open }));
vi.mock("@/lib/drive/uploadDialogRequest", () => ({ requestUploadDialog: uploads.request }));
// Short waits between the reads after an unlocking action, so a test runs them all.
vi.mock("@/lib/golden-hippo/unlock-watch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/golden-hippo/unlock-watch")>();
  return {
    ...actual,
    get UNLOCK_RECHECK_CADENCE() {
      return timing.cadence;
    },
    get UPLOAD_COUNT_WINDOW_MS() {
      return timing.countWindowMs;
    },
  };
});

import GoldenHippoBanner from "../GoldenHippoBanner";
import GoldenHippoBellItem from "../GoldenHippoBellItem";
import GoldenHippoProvider from "../GoldenHippoProvider";
import { GH_SIGN_IN_METHODS_URL } from "../GoldenHippoAppUi";
import type { GoldenHippoClient } from "@/lib/golden-hippo/client";
import { GOLDEN_HIPPO_PATHS, type GoldenHippoState } from "@/lib/golden-hippo/contract";
import { createMockClient, mockState } from "@/lib/golden-hippo/mock";
import {
  GoldenHippoClientContext,
  useGoldenHippoUploadFinished,
  useRefreshGoldenHippo,
} from "@/lib/golden-hippo/useGoldenHippo";
import { requestUnlockRecheck } from "@/lib/golden-hippo/unlock-watch";

const FIRST_SIGN_IN = { token: "tok", userId: 7, expiresAt: "2027-01-03T10:00:00.000Z" };
/** What the browser keeps for a dialog shown in the first sign-in. */
const SHOWN = "e2027-01-03T10:00:00.000Z";

/** Signs out and in again as the same account. */
function signOutAndIn(expiresAt: string) {
  auth.session = { ...FIRST_SIGN_IN, token: `tok-${expiresAt}`, expiresAt };
}

function renderHippo(client?: GoldenHippoClient, props: { autoOpen?: boolean } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (
    <GoldenHippoProvider {...props}>
      <p>My Drive</p>
      <GoldenHippoBanner />
      <GoldenHippoBellItem />
    </GoldenHippoProvider>
  );
  const wrap = (children: ReactNode) => (
    <QueryClientProvider client={queryClient}>
      {client ? (
        <GoldenHippoClientContext.Provider value={client}>{children}</GoldenHippoClientContext.Provider>
      ) : (
        children
      )}
    </QueryClientProvider>
  );
  return Object.assign(render(wrap(tree)), { queryClient });
}

function setReducedMotion(reduce: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: reduce && query.includes("reduce"),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

const banner = () => screen.findByTestId("golden-hippo-banner");
/** The card's Reveal, once the card is drawn (the flat card here: jsdom has no WebGL). */
async function reveal() {
  const button = await screen.findByRole("button", { name: "Reveal" });
  await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"));
  return button;
}
const stage = () => screen.getByTestId("golden-hippo-stage");
const caption = () => screen.getByTestId("golden-hippo-caption");
const dialog = () => screen.findByTestId("golden-hippo-dialog");
const dialogScreen = async () => (await dialog()).getAttribute("data-screen");
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });

async function openDialog() {
  fireEvent.click((await banner()).querySelector("button") as HTMLButtonElement);
  return dialog();
}

/** Answers the state read with `state`, and each unwrap with the next of `unwraps`. */
function answer(state: GoldenHippoState, unwraps: Array<() => Promise<unknown>> = []) {
  api.fetch.mockImplementation((path: string) => {
    if (path === GOLDEN_HIPPO_PATHS.state) return Promise.resolve(state);
    if (path === GOLDEN_HIPPO_PATHS.unwrap) return (unwraps.shift() ?? (() => Promise.reject(new Error("no answer"))))();
    return Promise.reject(new ApiError(404, "Not found."));
  });
}

/** Waits until the state reads stop: the same count across a pause longer than a re-read's wait. */
async function readsSettle(): Promise<number> {
  let last = -1;
  for (let i = 0; i < 20; i++) {
    await act(async () => new Promise((r) => setTimeout(r, 150)));
    const now = api.fetch.mock.calls.filter(([path]) => path === GOLDEN_HIPPO_PATHS.state).length;
    if (now === last) return now;
    last = now;
  }
  throw new Error("The state reads never stopped");
}
/** A cadence long enough for every read a test answers, however slow the machine. */
const LONG_CADENCE = [{ everyMs: 40, untilMs: 5_000 }];

const unwrapCalls = () => api.fetch.mock.calls.filter(([path]) => path === GOLDEN_HIPPO_PATHS.unwrap).length;
const stateReads = () => api.fetch.mock.calls.filter(([path]) => path === GOLDEN_HIPPO_PATHS.state).length;

beforeEach(() => {
  auth.session = { ...FIRST_SIGN_IN };
  auth.address = "5Grw";
  timing.cadence = SHORT_CADENCE;
  timing.countWindowMs = 10 * 60_000;
  flags.enabled = true;
  api.fetch.mockReset();
  browser.open.mockReset();
  uploads.request.mockReset();
  window.localStorage.clear();
  window.sessionStorage.clear();
  setReducedMotion(true);
  // jsdom draws no canvas: the card answers without drawing.
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as typeof HTMLCanvasElement.prototype.getContext;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("with the build flag off (production)", () => {
  it("renders the page alone and makes no request", async () => {
    flags.enabled = false;
    const fetchSpy = vi.spyOn(window, "fetch");
    const mock = createMockClient("ready");
    const getState = vi.spyOn(mock, "getState");
    renderHippo(mock);
    await settle();
    expect(screen.getByText("My Drive")).toBeInTheDocument();
    expect(screen.queryByTestId("golden-hippo-banner")).toBeNull();
    expect(api.fetch).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(getState).not.toHaveBeenCalled();
  });
});

describe("the banner", () => {
  it("reads the state with the session token and says a gift is ready", async () => {
    answer(mockState("ready"));
    renderHippo();
    expect(await banner()).toHaveAttribute("data-kind", "ready");
    expect(within(await banner()).getByText("Your gift is ready")).toBeInTheDocument();
    expect(within(await banner()).getByText("Open it to see which hippo is inside.")).toBeInTheDocument();
    // The bell's item says the gift is ready too, unread.
    expect(screen.getByTestId("golden-hippo-bell-item")).toHaveAttribute("data-unread", "true");
    expect(api.fetch).toHaveBeenCalledWith(GOLDEN_HIPPO_PATHS.state, { accountId: "5Grw" });
    // Nothing opens by itself.
    expect(screen.queryByTestId("golden-hippo-dialog")).toBeNull();
  });

  it.each([
    ["a 404 before the backend is deployed", () => Promise.reject(new ApiError(404, "Not found."))],
    ["a failed read", () => Promise.reject(new ApiError(503, "Down"))],
    ["an answer it does not recognise", () => Promise.resolve({ enabled: true, status: "party" })],
    ["the campaign off", () => Promise.resolve(mockState("off"))],
    ["the campaign over", () => Promise.resolve(mockState("ended"))],
    ["an excluded account", () => Promise.resolve({ ...mockState("ready"), eligible: false, ineligible_reason: "excluded" })],
  ])("shows nothing on %s", async (_name, reply) => {
    api.fetch.mockImplementation(reply);
    renderHippo();
    await waitFor(() => expect(api.fetch).toHaveBeenCalled());
    await settle();
    expect(screen.queryByTestId("golden-hippo-banner")).toBeNull();
  });

  it("hides a ready gift for this visit, and a waiting one for this visit too", async () => {
    answer(mockState("ready"));
    const first = renderHippo();
    fireEvent.click(within(await banner()).getByRole("button", { name: "Hide" }));
    expect(screen.queryByTestId("golden-hippo-banner")).toBeNull();
    expect(Object.keys(sessionStorage).some((k) => k.includes("round-1-ready"))).toBe(true);
    first.unmount();

    answer(mockState("needs-email"));
    renderHippo();
    fireEvent.click(within(await banner()).getByRole("button", { name: "Hide" }));
    expect(Object.keys(sessionStorage).some((k) => k.includes("round-1-needs-email"))).toBe(true);
    expect(Object.keys(localStorage).some((k) => k.includes("round-1-needs-email"))).toBe(false);
  });

  it("hides an opened gift for the round", async () => {
    answer(mockState("standard"));
    renderHippo();
    fireEvent.click(within(await banner()).getByRole("button", { name: "Hide" }));
    expect(Object.keys(localStorage).some((k) => k.includes("round-1-opened"))).toBe(true);
  });
});

describe("the dialog", () => {
  it("opens on a click straight to the card, and Esc closes it", async () => {
    answer(mockState("ready"));
    renderHippo();
    await openDialog();
    expect(await dialogScreen()).toBe("ready");
    expect((await dialog()).getAttribute("data-layout")).toBe("card");
    expect(screen.getByRole("dialog", { name: "You've got a gift!" })).toBeInTheDocument();
    expect(caption()).toHaveTextContent("Scratch the card to unwrap this week's gift.");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("golden-hippo-dialog")).toBeNull());
  });

  it("locks the gift in the small panel without an email and sends the player to Settings in the browser", async () => {
    answer(mockState("needs-email"));
    renderHippo();
    await openDialog();
    expect(await dialogScreen()).toBe("needs-email");
    expect((await dialog()).getAttribute("data-layout")).toBe("panel");
    // No card to scratch.
    expect(screen.queryByTestId("golden-hippo-stage")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Add an email" }));
    expect(browser.open).toHaveBeenCalledWith(GH_SIGN_IN_METHODS_URL);
    await waitFor(() => expect(screen.queryByTestId("golden-hippo-dialog")).toBeNull());
  });

  it("locks the gift without an upload, and opens the Upload File dialog from the banner and the dialog", async () => {
    answer(mockState("needs-upload"));
    renderHippo();
    fireEvent.click(within(await banner()).getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(uploads.request).toHaveBeenCalledTimes(1));
    uploads.request.mockReset();
    // The bell opens the locked dialog.
    fireEvent.click(screen.getByTestId("golden-hippo-bell-item"));
    expect(await dialogScreen()).toBe("needs-upload");
    fireEvent.click(screen.getByRole("button", { name: "Upload a file" }));
    expect(uploads.request).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByTestId("golden-hippo-dialog")).toBeNull());
  });

});

describe("unwrapping", () => {
  it("keeps the foil on while the call is pending, then reveals the hippo with its prize confirming", async () => {
    let resolve = (() => {}) as (state: unknown) => void;
    answer(mockState("ready"), [() => new Promise((r) => (resolve = r))]);
    renderHippo();
    await openDialog();
    fireEvent.click(await reveal());
    expect(await dialogScreen()).toBe("unwrapping");
    expect(stage()).toHaveAttribute("data-phase", "pending");
    expect(caption()).toHaveTextContent("Unwrapping your gift");
    await act(async () => resolve(mockState("pending")));
    await waitFor(() => expect(stage()).toHaveAttribute("data-phase", "landed"), { timeout: 2000 });
    expect(stage()).toHaveAttribute("data-phase", "landed");
    expect(stage()).toHaveAttribute("data-result", "silver");
    expect(screen.getByRole("dialog", { name: "You found a silver hippo!" })).toBeInTheDocument();
    // On the board the card carries the line; the caption names the hippo and how to flip it.
    expect(caption()).toHaveTextContent("You found a silver hippo! Click the card to flip it.");
    expect(screen.getByTestId("golden-hippo-details")).toHaveTextContent("$10 account balance");
    // A verified email gets the prize: nothing to confirm, it is confirming at once.
    expect(await dialogScreen()).toBe("confirming");
    expect(screen.getByTestId("golden-hippo-pill")).toHaveTextContent("Confirming");
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    // Share on X opens the post composer in the system browser.
    fireEvent.click(screen.getByRole("button", { name: "Share on X" }));
    expect(browser.open).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/x\.com\/intent\/post\?text=I%20found%20a%20silver%20hippo/),
    );
    expect(unwrapCalls()).toBe(1);
  });

  it.each([
    ["golden", mockState("approved"), "You found a golden hippo!"],
    ["standard", mockState("standard"), "You got the standard hippo!"],
  ])("reveals a %s hippo", async (tier, after, headline) => {
    answer(mockState("ready"), [() => Promise.resolve(after)]);
    renderHippo();
    await openDialog();
    fireEvent.click(await reveal());
    await waitFor(() => expect(stage()).toHaveAttribute("data-phase", "landed"), { timeout: 2000 });
    expect(stage()).toHaveAttribute("data-result", tier);
    expect(caption()).toHaveTextContent(headline);
  });

  it("sends one unwrap for a double press", async () => {
    answer(mockState("ready"), [() => new Promise((r) => setTimeout(() => r(mockState("standard")), 30))]);
    renderHippo();
    await openDialog();
    const box = await reveal();
    fireEvent.click(box);
    fireEvent.click(box);
    await waitFor(async () => expect(await dialogScreen()).toBe("result"), { timeout: 2000 });
    expect(unwrapCalls()).toBe(1);
  });

  it("grows the foil back with a retry when the call fails", async () => {
    answer(mockState("ready"), [
      () => Promise.reject(new ApiError(503, "Down")),
      () => Promise.resolve(mockState("standard")),
    ]);
    renderHippo();
    await openDialog();
    fireEvent.click(await reveal());
    await waitFor(async () => expect(await dialogScreen()).toBe("error"));
    expect(screen.getByRole("dialog", { name: "This gift is being stubborn. Try again." })).toBeInTheDocument();
    expect(stage()).toHaveAttribute("data-phase", "cover");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(async () => expect(await dialogScreen()).toBe("result"), { timeout: 2000 });
    expect(unwrapCalls()).toBe(2);
  });

  it.each([
    ["campaign_off", 403, mockState("off"), null],
    ["needs_email", 403, mockState("needs-email"), "needs-email"],
    ["needs_upload", 403, mockState("needs-upload"), "needs-upload"],
    ["excluded", 403, { ...mockState("ready"), eligible: false, ineligible_reason: "excluded" as const }, null],
    ["no_active_round", 400, mockState("between-rounds-missed"), "between-rounds"],
  ])("reads the state again on a %s refusal", async (code, status, after, shown) => {
    let current: GoldenHippoState = mockState("ready");
    api.fetch.mockImplementation((path: string) => {
      if (path === GOLDEN_HIPPO_PATHS.state) return Promise.resolve(current);
      current = after;
      return Promise.reject(new ApiError(status, "No", { code, detail: "No" }));
    });
    renderHippo();
    await openDialog();
    fireEvent.click(await reveal());
    if (shown) {
      await waitFor(async () => expect(await dialogScreen()).toBe(shown));
    } else {
      await waitFor(() => expect(screen.queryByTestId("golden-hippo-dialog")).toBeNull());
    }
    if (code === "needs_email" || code === "needs_upload") {
      // Locked: it keeps reading on the (short, here) cadence while it stays locked, then stops.
      expect(await readsSettle()).toBeGreaterThanOrEqual(3);
    } else {
      expect(stateReads()).toBe(2);
    }
  });

  it("shows a gift opened before revealed, with its status, and flips it over", async () => {
    answer(mockState("approved"));
    renderHippo();
    expect(within(await banner()).getByText("Next gift on Wed 16 Dec")).toBeInTheDocument();
    await openDialog();
    expect(await dialogScreen()).toBe("opened");
    expect(stage()).toHaveAttribute("data-phase", "landed");
    expect(screen.queryByRole("button", { name: "Reveal" })).toBeNull();
    expect(screen.getByTestId("golden-hippo-pill")).toHaveTextContent("Added");
    const flip = await screen.findByRole("button", { name: "Flip" });
    await waitFor(() => expect(stage()).not.toHaveAttribute("data-render", "loading"));
    expect(flip).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(flip);
    expect(flip).toHaveAttribute("aria-pressed", "true");
    expect(stage()).toHaveAttribute("data-flipped", "true");
    expect(unwrapCalls()).toBe(0);
  });
});

describe("the card", () => {
  it("lands after a full reveal, flips on each press, and shows revealed when reopened", async () => {
    setReducedMotion(false);
    answer(mockState("ready"), [() => Promise.resolve(mockState("standard"))]);
    renderHippo();
    await openDialog();
    const button = await reveal();
    fireEvent.click(button);
    await waitFor(async () => expect(await dialogScreen()).toBe("result"), { timeout: 4000 });
    // The same button, now Flip, keeps focus.
    expect(button).toHaveAccessibleName("Flip");
    fireEvent.click(button);
    fireEvent.click(button);
    expect(stage()).toHaveAttribute("data-flipped", "false");
    expect(caption()).toHaveTextContent("Click the card to flip it.");

    // Closed and opened again: revealed, front up, nothing to scratch.
    // The board has no Done: its close.
    expect(screen.queryByRole("button", { name: "Done" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByTestId("golden-hippo-dialog")).toBeNull());
    await openDialog();
    expect(await dialogScreen()).toBe("opened");
    expect(stage()).toHaveAttribute("data-phase", "landed");
    expect(stage()).toHaveAttribute("data-flipped", "false");
    expect(unwrapCalls()).toBe(1);
  }, 15_000);

  it("reveals at once with reduced motion", async () => {
    answer(mockState("ready"), [() => Promise.resolve(mockState("standard"))]);
    renderHippo();
    await openDialog();
    fireEvent.click(await reveal());
    await waitFor(async () => expect(await dialogScreen()).toBe("result"), { timeout: 1000 });
  }, 10_000);

  it("draws the flat card where WebGL cannot draw the 3D one", async () => {
    answer(mockState("ready"));
    renderHippo();
    await openDialog();
    await reveal();
    expect(stage()).toHaveAttribute("data-render", "2d");
    expect(stage().querySelector("canvas")).not.toBeNull();
  });

  it("puts the player, the round and the prize on the back", async () => {
    answer(mockState("pending"));
    renderHippo();
    await openDialog();
    const details = await screen.findByTestId("golden-hippo-details");
    expect(details).toHaveTextContent("PRIZE$10 account balance");
    expect(details).toHaveTextContent("STATUSConfirming");
    expect(details).toHaveTextContent(/ROUND[A-Z][a-z]{2} \d+ to /);
    expect(details).not.toHaveTextContent(/week \d|of \d/i);
  });
});

describe("opening by itself", () => {
  const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
  const shown = () => screen.queryByTestId("golden-hippo-dialog");

  it("opens once per round, after the page settles, and not again after a reload", async () => {
    answer(mockState("ready"));
    const first = renderHippo(undefined, { autoOpen: true });
    await banner();
    expect(shown()).toBeNull();
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    // By itself it invites first, in the small panel.
    expect(shown()).toHaveAttribute("data-layout", "panel");
    expect(screen.getByRole("dialog", { name: "Gift" })).toBeInTheDocument();
    expect(localStorage.getItem("golden-hippo:auto-opened:7:1")).toBe(SHOWN);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(shown()).toBeNull());
    first.unmount();

    renderHippo(undefined, { autoOpen: true });
    await banner();
    await wait(1200);
    expect(shown()).toBeNull();
  });

  it("goes from the panel to the card on Unwrap, and Close just closes", async () => {
    answer(mockState("ready"), [() => Promise.resolve(mockState("standard"))]);
    renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    expect(screen.queryByTestId("golden-hippo-stage")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Unwrap" }));
    expect(shown()).toHaveAttribute("data-layout", "card");
    expect(unwrapCalls()).toBe(0);
    fireEvent.click(await reveal());
    await waitFor(async () => expect(await dialogScreen()).toBe("result"), { timeout: 2000 });
    expect(unwrapCalls()).toBe(1);
  });

  it("opens on any signed-in page, not only Drive", async () => {
    window.history.replaceState(null, "", "/billing");
    answer(mockState("ready"));
    renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
  });

  it("opens again in the next round", async () => {
    localStorage.setItem("golden-hippo:auto-opened:7:1", SHOWN);
    answer(mockState("last-round"));
    renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    expect(localStorage.getItem("golden-hippo:auto-opened:7:2")).toBe(SHOWN);
  });

  it("does not open where it is not asked to", async () => {
    answer(mockState("ready"));
    renderHippo();
    await banner();
    await wait(1200);
    expect(shown()).toBeNull();
  });

  it.each([
    ["needs-upload", mockState("needs-upload")],
    ["excluded", { ...mockState("ready"), eligible: false, ineligible_reason: "excluded" as const }],
    ["an opened gift", mockState("pending")],
    ["between rounds", mockState("between-rounds")],
    ["the campaign over", mockState("ended")],
    ["the campaign off", mockState("off")],
  ])("never opens for %s", async (_name, state) => {
    answer(state);
    renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(api.fetch).toHaveBeenCalled());
    await wait(1200);
    expect(shown()).toBeNull();
    expect(Object.keys(localStorage).some((k) => k.includes("auto-opened"))).toBe(false);
  });

  it("opens once for an account that needs an email, on the locked panel", async () => {
    answer(mockState("needs-email"));
    const first = renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    expect(await dialogScreen()).toBe("needs-email");
    expect(screen.getByRole("button", { name: "Add an email" })).toBeInTheDocument();
    expect(localStorage.getItem("golden-hippo:auto-opened:7:1")).toBe(SHOWN);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(shown()).toBeNull());
    first.unmount();

    sessionStorage.clear();
    renderHippo(undefined, { autoOpen: true });
    await banner();
    await wait(1200);
    expect(shown()).toBeNull();
  });

  it("waits for an account's first upload, then opens once as unlocked", async () => {
    let current = mockState("needs-upload");
    api.fetch.mockImplementation((path: string) =>
      path === GOLDEN_HIPPO_PATHS.state ? Promise.resolve(current) : Promise.reject(new ApiError(404, "Not found.")),
    );
    const { queryClient } = renderHippo(undefined, { autoOpen: true });
    expect(within(await banner()).getByText("Upload a file to unlock your gift")).toBeInTheDocument();
    await wait(1200);
    expect(shown()).toBeNull();

    current = mockState("ready");
    await act(() => queryClient.invalidateQueries());
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    expect(screen.getByRole("dialog", { name: "Your gift is unlocked!" })).toBeInTheDocument();
    expect(localStorage.getItem("golden-hippo:auto-opened:7:1")).toBe(SHOWN);
  });

  it("starts an upload from the banner of an account with nothing in Drive", async () => {
    answer(mockState("needs-upload"));
    renderHippo();
    fireEvent.click(within(await banner()).getByRole("button", { name: "Upload" }));
    // After a quick read that finds it still locked.
    await waitFor(() => expect(uploads.request).toHaveBeenCalledTimes(1));
    expect(shown()).toBeNull();
  });

  it("never opens while the state is loading or has failed", async () => {
    api.fetch.mockImplementation(() => Promise.reject(new ApiError(503, "Down")));
    renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(api.fetch).toHaveBeenCalled());
    await wait(1200);
    expect(shown()).toBeNull();
  });

  it("waits for another open dialog to close, then opens", async () => {
    const other = document.createElement("div");
    other.setAttribute("role", "dialog");
    other.setAttribute("data-state", "open");
    document.body.appendChild(other);
    answer(mockState("ready"));
    renderHippo(undefined, { autoOpen: true });
    await banner();
    await wait(1200);
    expect(shown()).toBeNull();
    expect(localStorage.getItem("golden-hippo:auto-opened:7:1")).toBeNull();
    await act(async () => other.remove());
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
  });

  it("puts focus on the banner when the dialog it opened closes", async () => {
    answer(mockState("ready"));
    renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(shown()).toBeNull());
    await waitFor(() =>
      expect(document.activeElement).toBe(within(screen.getByTestId("golden-hippo-banner")).getByRole("button", { name: "Unwrap" })),
    );
  });
});

describe("a prize email", () => {
  it("keeps asking a relay winner who closes the card: reopened from the banner, the email step is back", async () => {
    renderHippo(createMockClient("relay-winner"));
    await openDialog();
    expect(await dialogScreen()).toBe("prize-email");
    expect(screen.getByText("Your prize is saved. You can add an email later from the gift card.")).toBeInTheDocument();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("golden-hippo-dialog")).toBeNull());
    await openDialog();
    expect(await dialogScreen()).toBe("prize-email");
    fireEvent.click(screen.getByRole("button", { name: "Add an email" }));
    expect(browser.open).toHaveBeenCalledWith(GH_SIGN_IN_METHODS_URL);
    // Still on the prize step: the email is added in the browser.
    expect(await dialogScreen()).toBe("prize-email");
  });

  it("reads the state again on the return from the browser, and the prize step goes", async () => {
    answer(mockState("relay-winner"));
    renderHippo();
    await openDialog();
    expect(await dialogScreen()).toBe("prize-email");
    fireEvent.click(screen.getByRole("button", { name: "Add an email" }));
    answer({ ...mockState("relay-winner"), needs_prize_email: false, is_apple_relay: false, prize_delivery_email: "me@example.com" });
    const before = stateReads();
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    await waitFor(async () => expect(await dialogScreen()).toBe("opened"));
    expect(stateReads()).toBeGreaterThan(before);
    expect(screen.getByTestId("golden-hippo-pill")).toHaveTextContent("Confirming");
  });

});


describe("opening by itself again after a new sign-in", () => {
  const wait = (ms: number) => act(async () => new Promise((r) => setTimeout(r, ms)));
  const shown = () => screen.queryByTestId("golden-hippo-dialog");

  it("opens again after signing out and in while the gift waits, saying so", async () => {
    answer(mockState("ready"));
    const first = renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    expect(screen.getByRole("dialog", { name: "Gift" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(shown()).toBeNull());
    first.unmount();

    signOutAndIn("2027-01-04T09:00:00.000Z");
    renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    expect(screen.getByRole("dialog", { name: "Your gift is waiting" })).toBeInTheDocument();
    expect(localStorage.getItem("golden-hippo:auto-opened:7:1")).toBe("e2027-01-04T09:00:00.000Z");
  });

  it("opens again for a locked gift that still needs an email", async () => {
    answer(mockState("needs-email"));
    const first = renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(shown()).toBeNull());
    first.unmount();

    signOutAndIn("2027-01-04T09:00:00.000Z");
    renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    expect(await dialogScreen()).toBe("needs-email");
  });

  it("does not open again after a restart in the same sign-in", async () => {
    answer(mockState("ready"));
    const first = renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(shown()).toBeNull());
    first.unmount();

    // A restart of the app: a new visit, the same sign-in.
    sessionStorage.clear();
    renderHippo(undefined, { autoOpen: true });
    await banner();
    await wait(1200);
    expect(shown()).toBeNull();
  });

  it("stops once the gift is opened, whatever the sign-in", async () => {
    answer(mockState("ready"), [() => Promise.resolve(mockState("standard"))]);
    const first = renderHippo(undefined, { autoOpen: true });
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    fireEvent.click(screen.getByRole("button", { name: "Unwrap" }));
    fireEvent.click(await reveal());
    await waitFor(async () => expect(await dialogScreen()).toBe("result"), { timeout: 2000 });
    first.unmount();

    answer(mockState("standard"));
    signOutAndIn("2027-01-04T09:00:00.000Z");
    renderHippo(undefined, { autoOpen: true });
    await banner();
    await wait(1200);
    expect(shown()).toBeNull();
  });

});

describe("a locked gift unlocks without a reload", () => {
  const shown = () => screen.queryByTestId("golden-hippo-dialog");
  const kind = async () => (await banner()).getAttribute("data-kind");

  /** State reads answer each of `states` in turn, then keep answering the last. */
  function answerInTurn(states: GoldenHippoState[], unwraps: Array<() => Promise<unknown>> = []) {
    api.fetch.mockImplementation((path: string) => {
      if (path === GOLDEN_HIPPO_PATHS.state) return Promise.resolve(states.length > 1 ? states.shift() : states[0]);
      if (path === GOLDEN_HIPPO_PATHS.unwrap) return (unwraps.shift() ?? (() => Promise.reject(new Error("no answer"))))();
      return Promise.reject(new ApiError(404, "Not found."));
    });
  }

  it("keeps reading after an upload until the server counts it, then opens as unlocked", async () => {
    // The server still says "no upload" twice after the upload finishes.
    timing.cadence = LONG_CADENCE;
    answerInTurn([mockState("needs-upload"), mockState("needs-upload"), mockState("needs-upload"), mockState("ready")]);
    renderHippo(undefined, { autoOpen: true });
    expect(await kind()).toBe("needs-upload");
    expect(stateReads()).toBe(1);

    act(() => {
      requestUnlockRecheck();
    });
    await waitFor(() => expect(stateReads()).toBe(4), { timeout: 2000 });
    expect(await kind()).toBe("ready");
    await waitFor(() => expect(shown()).not.toBeNull(), { timeout: 2000 });
    expect(screen.getByRole("dialog", { name: "Your gift is unlocked!" })).toBeInTheDocument();
  });

  it("starts from anything that can unlock it (an email linked in the browser)", async () => {
    timing.cadence = LONG_CADENCE;
    answerInTurn([mockState("needs-upload"), mockState("needs-upload"), mockState("ready")]);
    const { queryClient } = renderHippo();
    expect(await kind()).toBe("needs-upload");
    const { result } = renderHook(() => useRefreshGoldenHippo(), {
      wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    });
    act(() => result.current());
    await waitFor(async () => expect(await kind()).toBe("ready"), { timeout: 2000 });
    expect(stateReads()).toBe(3);
  });

  it("stops reading once the cadence runs out with nothing unlocked", async () => {
    answer(mockState("needs-upload"));
    renderHippo();
    await banner();
    act(() => {
      requestUnlockRecheck();
    });
    // One read on load, then a few on the (short, here) cadence, then none.
    expect(await readsSettle()).toBeGreaterThanOrEqual(3);
  });

  it("does not poll a gift that is not locked: one read for the action", async () => {
    answer(mockState("ready"));
    renderHippo();
    await banner();
    act(() => {
      requestUnlockRecheck();
    });
    await act(async () => new Promise((r) => setTimeout(r, 400)));
    expect(stateReads()).toBe(2);
  });

  it("reads a locked gift again on every return to the app", async () => {
    answerInTurn([mockState("needs-email"), mockState("ready")]);
    renderHippo();
    expect(await kind()).toBe("needs-email");
    act(() => {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
    });
    await waitFor(async () => expect(await kind()).toBe("ready"));
    focusManager.setFocused(undefined);
  });

  it("reads first on a click on the locked banner, and opens the gift when it has unlocked", async () => {
    answerInTurn([mockState("needs-upload"), mockState("ready")]);
    renderHippo();
    fireEvent.click(within(await banner()).getByRole("button", { name: "Upload" }));
    await waitFor(() => expect(shown()).not.toBeNull());
    expect(screen.getByRole("dialog", { name: "Your gift is unlocked!" })).toBeInTheDocument();
    expect(uploads.request).not.toHaveBeenCalled();
  });

  it("opens the locked dialog from a click when it is still locked, after one read", async () => {
    answer(mockState("needs-email"));
    renderHippo();
    await openDialog();
    expect(await dialogScreen()).toBe("needs-email");
    expect(stateReads()).toBe(2);
  });

  it("follows the server when an unwrap is refused as locked, and unlocks when it counts the file", async () => {
    timing.cadence = LONG_CADENCE;
    answerInTurn(
      [mockState("ready"), mockState("needs-upload"), mockState("needs-upload"), mockState("ready")],
      [() => Promise.reject(new ApiError(403, "No file yet.", { code: "needs_upload", detail: "No file yet." }))],
    );
    renderHippo();
    await openDialog();
    fireEvent.click(await reveal());
    await waitFor(async () => expect(await dialogScreen()).toBe("needs-upload"), { timeout: 2000 });
    await waitFor(async () => expect(await dialogScreen()).toBe("ready"), { timeout: 2000 });
    expect(stateReads()).toBe(4);
  });

});

describe("an access key session", () => {
  it("reads the state for its account and shows the locked gift that asks for an email", async () => {
    auth.session = { token: "key-tok", userId: 9, provider: "mnemonic", expiresAt: "2027-01-03T10:00:00.000Z" };
    auth.address = "5Key";
    answer(mockState("needs-email"));
    renderHippo();
    expect((await banner()).getAttribute("data-kind")).toBe("needs-email");
    expect(api.fetch).toHaveBeenCalledWith(GOLDEN_HIPPO_PATHS.state, { accountId: "5Key" });
  });
});

describe("an upload the server has not counted yet", () => {
  const kind = async () => (await banner()).getAttribute("data-kind");
  /** This account's upload in round 1, the round the mock's states are in. */
  const UPLOADED_KEY = "golden-hippo:uploaded:7:1";
  const uploadedAt = () => Number(localStorage.getItem(UPLOADED_KEY));

  /** State reads answer each of `states` in turn, then keep answering the last. */
  function answerInTurn(states: GoldenHippoState[]) {
    api.fetch.mockImplementation((path: string) => {
      if (path === GOLDEN_HIPPO_PATHS.state) return Promise.resolve(states.length > 1 ? states.shift() : states[0]);
      return Promise.reject(new ApiError(404, "Not found."));
    });
  }

  it("says the gift is unlocking after a finished upload, never asks for another, and opens once the server counts it", async () => {
    const counted = Array.from({ length: 6 }, () => mockState("needs-upload"));
    answerInTurn([...counted, mockState("ready")]);
    timing.cadence = LONG_CADENCE;
    renderHippo(undefined, { autoOpen: true });
    expect(await kind()).toBe("needs-upload");

    act(() => {
      requestUnlockRecheck("upload");
    });
    const entry = await banner();
    await waitFor(() => expect(entry.getAttribute("data-kind")).toBe("unlocking"));
    expect(within(entry).getByText("Your gift is unlocking")).toBeInTheDocument();
    expect(within(entry).getByText("We're counting your upload. This can take a few minutes.")).toBeInTheDocument();
    expect(uploadedAt()).toBeGreaterThan(0);
    // Past where the short cadence would stop (four reads), it keeps reading until it is counted.
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Your gift is unlocked!" })).toBeInTheDocument(), {
      timeout: 3000,
    });
    expect(stateReads()).toBe(7);
    expect(uploads.request).not.toHaveBeenCalled();
    // Counted: nothing left to remember.
    await waitFor(() => expect(localStorage.getItem(UPLOADED_KEY)).toBeNull());
  });

  it("hears a finished upload from the upload hook", async () => {
    answer(mockState("needs-upload"));
    const { queryClient } = renderHippo();
    expect(await kind()).toBe("needs-upload");
    const { result } = renderHook(() => useGoldenHippoUploadFinished(), {
      wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
    });
    act(() => result.current());
    await waitFor(async () => expect(await kind()).toBe("unlocking"));
    expect(uploadedAt()).toBeGreaterThan(0);
  });

  it("keeps unlocking after a restart soon after the upload, and keeps reading", async () => {
    localStorage.setItem(UPLOADED_KEY, String(Date.now() - 60_000));
    timing.cadence = LONG_CADENCE;
    answer(mockState("needs-upload"));
    renderHippo();
    expect(await kind()).toBe("unlocking");
    // No action on this page: the restart carries on reading.
    await waitFor(() => expect(stateReads()).toBeGreaterThanOrEqual(4), { timeout: 2000 });
  });

  // An account with thousands of files that the server still asks for an
  // upload: nothing of it is being counted, so the gift never says so.
  it("asks an account whose Drive has files for a new file, and does not say it is counting them", async () => {
    answer(mockState("needs-upload"));
    const { queryClient } = renderHippo();
    expect(await kind()).toBe("needs-upload");
    act(() => {
      queryClient.setQueryData(["drive-storage-stats", "5Grw"], { totalBytes: 180e9, fileCount: 54_096 });
    });
    const entry = await banner();
    await waitFor(() => expect(within(entry).getByText("Upload a new file to unlock your gift")).toBeInTheDocument());
    expect(entry.getAttribute("data-kind")).toBe("needs-upload");
    expect(within(entry).queryByText(/counting/)).toBeNull();
    // No reads on a timer either: nothing was uploaded.
    expect(await readsSettle()).toBe(1);
  });

  it("does not say unlocking for another account's upload, another round's, or a batch that failed", async () => {
    localStorage.setItem("golden-hippo:uploaded:8:1", String(Date.now()));
    localStorage.setItem("golden-hippo:uploaded:7:2", String(Date.now()));
    answer(mockState("needs-upload"));
    renderHippo();
    expect(await kind()).toBe("needs-upload");
    act(() => {
      requestUnlockRecheck("other");
    });
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect(await kind()).toBe("needs-upload");
  });

  it("a click while unlocking checks first and opens the gift when it has been counted", async () => {
    localStorage.setItem(UPLOADED_KEY, String(Date.now()));
    answer(mockState("needs-upload"));
    renderHippo();
    const entry = await banner();
    await waitFor(() => expect(entry.getAttribute("data-kind")).toBe("unlocking"));
    // Let the restart's own reads finish first.
    await readsSettle();
    answerInTurn([mockState("ready")]);
    fireEvent.click(within(await banner()).getByRole("button", { name: "Open" }));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "Your gift is unlocked!" })).toBeInTheDocument());
    expect(uploads.request).not.toHaveBeenCalled();
  });

  it("a click while still counting opens the unlocking panel, whose Check again reads again", async () => {
    localStorage.setItem(UPLOADED_KEY, String(Date.now()));
    answer(mockState("needs-upload"));
    renderHippo();
    await waitFor(async () => expect(await kind()).toBe("unlocking"));
    await readsSettle();
    fireEvent.click(within(await banner()).getByRole("button", { name: "Open" }));
    await waitFor(async () => expect(await dialogScreen()).toBe("unlocking"));
    expect(screen.getByRole("dialog", { name: "Your gift is unlocking" })).toBeInTheDocument();
    expect(uploads.request).not.toHaveBeenCalled();

    answer(mockState("ready"));
    const before = stateReads();
    fireEvent.click(screen.getByRole("button", { name: "Check again" }));
    await waitFor(async () => expect(await dialogScreen()).toBe("ready"));
    expect(stateReads()).toBe(before + 1);
    expect(screen.getByRole("dialog", { name: "Your gift is unlocked!" })).toBeInTheDocument();
  });
});

describe("an upload still not counted well past the few minutes", () => {
  const UPLOADED_KEY = "golden-hippo:uploaded:7:1";

  it("stops saying it is counting once the window closes, without a reload", async () => {
    timing.countWindowMs = 300;
    answer(mockState("needs-upload"));
    renderHippo();
    expect((await banner()).getAttribute("data-kind")).toBe("needs-upload");
    act(() => {
      requestUnlockRecheck("upload");
    });
    await waitFor(async () => expect(within(await banner()).getByText("Your gift is unlocking")).toBeInTheDocument());
    await waitFor(async () => expect(within(await banner()).getByText("Your gift is still locked")).toBeInTheDocument(), {
      timeout: 2000,
    });
  });

  it("says the gift is still locked, checks again on a click, and never asks for another upload", async () => {
    localStorage.setItem(UPLOADED_KEY, String(Date.now() - 11 * 60_000));
    answer(mockState("needs-upload"));
    renderHippo();
    const entry = await banner();
    await waitFor(() => expect(within(entry).getByText("Your gift is still locked")).toBeInTheDocument());
    expect(within(entry).getByText("Your upload hasn't been counted yet. Check again later.")).toBeInTheDocument();
    expect(entry.getAttribute("data-kind")).toBe("unlocking");
    const reads = stateReads();
    fireEvent.click(within(entry).getByRole("button", { name: "Open" }));
    await waitFor(async () => expect(await dialogScreen()).toBe("unlocking"));
    expect(screen.getByRole("dialog", { name: "Your gift is still locked" })).toBeInTheDocument();
    expect(stateReads()).toBe(reads + 1);
    expect(screen.queryByRole("button", { name: "Upload a file" })).toBeNull();
  });

  // A drive that syncs all day finishes uploads all day: only the round's
  // first one starts the count, so the gift does not say "counting" forever.
  it("does not start counting again with a later upload", async () => {
    const first = Date.now() - 11 * 60_000;
    localStorage.setItem(UPLOADED_KEY, String(first));
    answer(mockState("needs-upload"));
    renderHippo();
    await waitFor(async () => expect(within(await banner()).getByText("Your gift is still locked")).toBeInTheDocument());
    const before = await readsSettle();
    act(() => {
      requestUnlockRecheck("upload");
    });
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect(within(await banner()).getByText("Your gift is still locked")).toBeInTheDocument();
    expect(Number(localStorage.getItem(UPLOADED_KEY))).toBe(first);
    // One read for the upload, not a stretch of them.
    expect(await readsSettle()).toBe(before + 1);
  });
});
