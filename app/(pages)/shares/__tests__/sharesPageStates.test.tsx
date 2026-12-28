// The Shared links page reads file links and folder links apart. While either
// is on its way, or could not be read, it must never say there are no links.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Provider, createStore } from "jotai";
import "@testing-library/jest-dom";

import type { ShareSummary } from "@/app/lib/tauri/shares";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/shares",
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Account" }) }));
vi.mock("@/components/dashboard-title-wrapper", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const read = vi.hoisted(() => ({ files: vi.fn(), folders: vi.fn() }));
vi.mock("@/app/lib/tauri/shares", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/tauri/shares")>()),
  listShares: read.files,
  listFolderShares: read.folders,
}));
vi.mock("@/app/lib/tauri/shareHistory", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/tauri/shareHistory")>()),
  listShareHistory: vi.fn(async () => []),
}));

import MySharesPage from "../page";

const LINK = {
  shareToken: "t1",
  filename: "report.pdf",
  plaintextSize: 10,
  ciphertextSize: 10,
  mimeType: "application/pdf",
  createdAt: "2026-10-01T10:00:00Z",
  expiresAt: null,
  shareUrl: "https://drive.hippius.com/share/t1#k=x",
  isPrivate: false,
} as ShareSummary;

const NO_LINKS = "No shared links yet";

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const store = createStore();
  store.set(serverCapabilitiesAtom, { shares: true, folder_shares: true } as never);
  render(
    <QueryClientProvider client={client}>
      <Provider store={store}>
        <MySharesPage />
      </Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  read.files.mockReset().mockResolvedValue([]);
  read.folders.mockReset().mockResolvedValue([]);
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

describe("the Shared links page", () => {
  it("does not say there are no links until both lists have answered", async () => {
    let answer: (rows: never[]) => void = () => {};
    read.folders.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderPage();
    await vi.waitFor(() => expect(read.files).toHaveBeenCalled());
    await Promise.resolve();
    expect(screen.queryByText(NO_LINKS)).toBeNull();
    answer([]);
    expect(await screen.findByText(NO_LINKS)).toBeInTheDocument();
  });

  // File links can be on hand from earlier while folder links are still on
  // their way; drawn at once they were pushed around when the folders landed.
  it("draws the list once, when the folder links have answered too", async () => {
    let answer: (rows: never[]) => void = () => {};
    read.files.mockResolvedValue([LINK]);
    read.folders.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    renderPage();
    await vi.waitFor(() => expect(read.files).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByLabelText("Loading shared links")).toBeInTheDocument();
    expect(screen.queryByText("report.pdf")).toBeNull();
    answer([]);
    expect(await screen.findByText("report.pdf")).toBeInTheDocument();
    expect(screen.queryByLabelText("Loading shared links")).toBeNull();
  });

  it("shows the links it has, says what is missing, and reads again on request", async () => {
    read.files.mockResolvedValue([LINK]);
    read.folders.mockRejectedValue(new Error("offline"));
    renderPage();
    expect(await screen.findByText("report.pdf", undefined, { timeout: 4000 })).toBeInTheDocument();
    expect(
      await screen.findByText("Folder links couldn't load, so they're missing from this list.", undefined, {
        timeout: 4000,
      }),
    ).toBeInTheDocument();
    const before = read.folders.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await vi.waitFor(() => expect(read.folders.mock.calls.length).toBeGreaterThan(before));
  });

  it("offers Try again, not the empty state, when nothing could be read", async () => {
    read.files.mockRejectedValue(new Error("offline"));
    read.folders.mockRejectedValue(new Error("offline"));
    renderPage();
    expect(await screen.findByRole("button", { name: "Try again" }, { timeout: 4000 })).toBeInTheDocument();
    expect(screen.queryByText(NO_LINKS)).toBeNull();
  });
});
