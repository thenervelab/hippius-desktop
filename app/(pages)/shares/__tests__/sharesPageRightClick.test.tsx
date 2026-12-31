// A right-click on a Shared links row opens the row's own menu at the
// pointer: the same items its three dots offer, for file and folder links.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { getDefaultStore } from "jotai";
import "@testing-library/jest-dom";

import type { FolderShareSummary, ServerCapabilities, ShareSummary } from "@/app/lib/tauri/shares";
import type { LinkActivity } from "@/app/lib/tauri/folderInsights";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { folderInsightsAtom } from "@/components/page-sections/shares/folder-insights/folderInsightsTarget";
import { insightsSheetAtom } from "@/app/lib/global-atoms/sharesAtoms";

const nav = vi.hoisted(() => ({ search: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
  useSearchParams: () => new URLSearchParams(nav.search),
  usePathname: () => "/shares",
}));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Account" }) }));
vi.mock("@/components/dashboard-title-wrapper", () => ({
  default: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));

const FILE: ShareSummary = {
  shareToken: "tok1",
  filename: "report.pdf",
  plaintextSize: 10,
  ciphertextSize: 10,
  mimeType: "application/pdf",
  createdAt: "2026-11-02T10:00:00Z",
  expiresAt: null,
  shareUrl: "https://drive.hippius.com/share/tok1#k=x",
  isPrivate: false,
  folderLabel: null,
  relativePath: null,
};
const FOLDER = {
  tokenHash: "b".repeat(64),
  folderHash: "0123456789abcdef",
  pathPrefix: "Room",
  displayName: "Board room",
  createdAt: "2026-11-01T10:00:00Z",
  expiresAt: null,
  revokedAt: null,
  resolvable: true,
  shareToken: "ftok",
  shareUrl: "https://drive.hippius.com/share/folder/ftok#s=x",
  isPrivate: false,
  source: "drive",
  linkFormat: "envelope",
  reshareOffered: false,
} as unknown as FolderShareSummary;

const ACTIVITY: LinkActivity = {
  files: [{ shareToken: "tok1", insightsOn: true, counts: { views: 12, uniqueViewers: 7, comments: 3, newSinceSeen: false } }],
  folders: [{ tokenHash: FOLDER.tokenHash, insightsOn: false }],
};

const activityMock = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/tauri/shares", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/tauri/shares")>()),
  listShares: vi.fn(async () => [FILE]),
  listFolderShares: vi.fn(async () => [FOLDER]),
}));
vi.mock("@/app/lib/tauri/shareHistory", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/tauri/shareHistory")>()),
  listShareHistory: vi.fn(async () => []),
}));
vi.mock("@/app/lib/tauri/folderInsights", async (orig) => ({
  ...(await orig<typeof import("@/app/lib/tauri/folderInsights")>()),
  getLinkActivity: activityMock,
}));

import MySharesPage from "../page";

const ALL_ON = {
  shares: true,
  folder_shares: true,
  folder_share_revoke_by_hash: true,
  folder_grants: false,
  share_insights: true,
  share_listing_counts: true,
  folder_share_insights: true,
} as ServerCapabilities;

function renderPage(caps: ServerCapabilities | null) {
  act(() => getDefaultStore().set(serverCapabilitiesAtom, caps));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MySharesPage />
    </QueryClientProvider>,
  );
}

function rowOf(name: string): HTMLElement {
  return screen.getByText(name).closest("tr") as HTMLElement;
}

beforeEach(() => {
  nav.search = "";
  getDefaultStore().set(insightsSheetAtom, null);
  activityMock.mockReset();
  activityMock.mockResolvedValue(ACTIVITY);
  getDefaultStore().set(folderInsightsAtom, null);
  HTMLElement.prototype.scrollIntoView = vi.fn();
});

/** The items of the menu named `name`, in order. */
async function menuItems(name: string): Promise<string[]> {
  const menu = await screen.findByRole("menu", { name });
  return within(menu).getAllByRole("menuitem").map((item) => item.textContent ?? "");
}

describe("Shared links right-click", () => {
  it("opens a file link's menu at the pointer", async () => {
    renderPage(ALL_ON);
    await screen.findByText("report.pdf");
    fireEvent.contextMenu(rowOf("report.pdf"), { clientX: 300, clientY: 200 });
    expect(await menuItems("report.pdf")).toEqual(["View insights", "Copy link", "Change expiry", "Revoke"]);
  });

  it("opens a folder link's menu at the pointer, and View insights opens its Insights", async () => {
    renderPage(ALL_ON);
    await screen.findByText("Board room");
    fireEvent.contextMenu(rowOf("Board room"), { clientX: 300, clientY: 240 });
    expect(await menuItems("Board room")).toEqual(["View insights", "Copy link", "Change expiry", "Revoke"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "View insights" }));
    await waitFor(() => expect(getDefaultStore().get(folderInsightsAtom)?.tokenHash).toBe(FOLDER.tokenHash));
    expect(screen.queryByRole("menu", { name: "Board room" })).toBeNull();
  });

  it("leaves the system menu to a selected piece of text", async () => {
    renderPage(ALL_ON);
    await screen.findByText("report.pdf");
    const getSelection = vi.spyOn(window, "getSelection").mockReturnValue({ toString: () => "report" } as Selection);
    const event = fireEvent.contextMenu(rowOf("report.pdf"), { clientX: 300, clientY: 200 });
    expect(event).toBe(true);
    expect(screen.queryByRole("menu", { name: "report.pdf" })).toBeNull();
    getSelection.mockRestore();
  });
});
