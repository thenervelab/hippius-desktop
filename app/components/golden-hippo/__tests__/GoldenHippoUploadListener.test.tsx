// @vitest-environment jsdom
// A finished desktop upload (the sync engine's end of cycle, a delivered
// capture, or an upload straight into a browsed drive) reads the gift again:
// a gift locked until the first upload says "unlocking" and keeps reading
// until the server counts the file.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@/lib/wallet-auth-context", () => ({
  useWalletAuth: () => ({
    oauthSession: { token: "tok", userId: 7, expiresAt: "2027-01-03T10:00:00.000Z" },
    polkadotAddress: "5Grw",
    isAuthenticated: true,
  }),
}));
vi.mock("@/lib/golden-hippo/unlock-watch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/golden-hippo/unlock-watch")>();
  return { ...actual, UNLOCK_RECHECK_CADENCE: [{ everyMs: 40, untilMs: 130 }] };
});

import GoldenHippoBanner from "../GoldenHippoBanner";
import GoldenHippoProvider from "../GoldenHippoProvider";
import GoldenHippoUploadListener, { cycleUploadedFiles } from "../GoldenHippoUploadListener";
import { mockState } from "@/lib/golden-hippo/mock";

function renderWithListener() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <GoldenHippoProvider>
        <GoldenHippoUploadListener />
        <GoldenHippoBanner />
      </GoldenHippoProvider>
    </QueryClientProvider>,
  );
}

const kind = async () => (await screen.findByTestId("golden-hippo-banner")).getAttribute("data-kind");
const stateReads = () => tauri.core.invoke.mock.calls.filter(([command]) => command === "golden_hippo_state").length;

beforeEach(() => {
  tauri.reset();
  window.sessionStorage.clear();
  window.localStorage.clear();
  tauri.onInvoke("golden_hippo_state", () => ({ ok: true, body: mockState("needs-upload") }));
});

describe("cycleUploadedFiles", () => {
  it("is true only for a cycle that put a file on the server", () => {
    expect(cycleUploadedFiles({ files_uploaded: 2 })).toBe(true);
    expect(cycleUploadedFiles({ files_uploaded: 0 })).toBe(false);
    expect(cycleUploadedFiles({})).toBe(false);
    expect(cycleUploadedFiles(null)).toBe(false);
  });
});

describe("GoldenHippoUploadListener", () => {
  it("says unlocking after a sync cycle that uploaded a file, and reads again", async () => {
    renderWithListener();
    expect(await kind()).toBe("needs-upload");
    const before = stateReads();
    await act(() => tauri.emitEvent("hcfs_sync_completed", { files_uploaded: 1, files_downloaded: 0 }));
    await waitFor(async () => expect(await kind()).toBe("unlocking"));
    expect(Number(window.localStorage.getItem("golden-hippo:uploaded:7:1"))).toBeGreaterThan(0);
    await waitFor(() => expect(stateReads()).toBeGreaterThan(before));
  });

  it("unlocks once the server counts the file", async () => {
    renderWithListener();
    expect(await kind()).toBe("needs-upload");
    tauri.onInvoke("golden_hippo_state", () => ({ ok: true, body: mockState("ready") }));
    await act(() => tauri.emitEvent("hcfs_sync_completed", { files_uploaded: 1 }));
    await waitFor(async () => expect(await kind()).toBe("ready"));
  });

  it("says unlocking after a delivered capture", async () => {
    renderWithListener();
    expect(await kind()).toBe("needs-upload");
    await act(() => tauri.emitEvent("capture_delivered", {}));
    await waitFor(async () => expect(await kind()).toBe("unlocking"));
  });

  it("ignores a cycle that uploaded nothing", async () => {
    renderWithListener();
    expect(await kind()).toBe("needs-upload");
    const before = stateReads();
    await act(() => tauri.emitEvent("hcfs_sync_completed", { files_uploaded: 0, files_downloaded: 3 }));
    await act(async () => new Promise((r) => setTimeout(r, 100)));
    expect(await kind()).toBe("needs-upload");
    expect(stateReads()).toBe(before);
  });
});
