// A card's open menu belongs to its file. A sync adds and removes cards while
// a menu is open, and the menu must not pass to the card that takes the place.

import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

// No folder of this drive is shared on its own (Manage access stays out).
vi.mock("@/app/lib/hooks/useOwnedFolderSharing", () => ({ useOwnedFolderSharing: () => new Map() }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Me" }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/utils/hooks/useUrlParams", () => ({
  useUrlParams: () => ({ getParam: (_name: string, fallback = "") => fallback }),
}));
vi.mock("@/app/lib/hooks/use-load-more-sentinel", () => ({ useLoadMoreSentinel: () => {} }));
vi.mock("@/app/lib/hooks/useSharedDriveRoles", () => ({
  useMemberDriveLabels: () => new Set<string>(),
  useWritableMemberDriveLabels: () => new Set<string>(),
  useManageableMemberDriveLabels: () => new Set<string>(),
  useFolderShareInviteOffered: () => true,
}));
vi.mock("@/app/lib/hooks/use-delete-file", () => ({ default: () => ({ mutate: vi.fn(), isPending: false }) }));
vi.mock("@/app/lib/capture/useCaptureAvailability", () => ({ useCaptureAvailability: () => "unavailable" }));
vi.mock("@/app/lib/starred/useStars", () => ({
  rowLabels: () => [],
  useStars: () => ({ isStarred: () => false, toggleRow: vi.fn() }),
}));
vi.mock("../../useCaptureInsightsItem", () => ({
  useFileInsightsItem: () => () => [],
  useCaptureLinkTokens: () => () => [],
}));
vi.mock("../../useCopyExistingLink", () => ({ useCopyLinkItem: () => () => [] }));
vi.mock("../../move/DriveMoveProvider", () => ({ useDriveMove: () => ({ offersMove: () => false, canMove: () => false }) }));
vi.mock("../../move/MoveCard", () => ({ default: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../../SelectionActionBar", () => ({ default: () => null }));
vi.mock("../FileCard", () => ({
  default: ({ file, actionMenu }: { file: FormattedUserFile; actionMenu: ReactNode }) => (
    <section aria-label={file.name}>{actionMenu}</section>
  ),
}));
vi.mock("@/app/components/ui/alt-table/TableActionMenu", async (original) => ({
  ...(await original<object>()),
  default: ({
    open,
    onOpenChange,
    items,
  }: {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    items: { itemTitle?: string }[];
  }) => (
    <>
      <button type="button" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        Options
      </button>
      {open && (
        <ul aria-label="Card menu">
          {items.filter((i) => i.itemTitle).map((i) => (
            <li key={i.itemTitle}>{i.itemTitle}</li>
          ))}
        </ul>
      )}
    </>
  ),
}));

import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import CardView from "../index";

const file = (name: string, extra: Partial<FormattedUserFile> = {}) =>
  ({ name, actualFileName: name, label: "Docs", arionHash: "", isAssigned: true, createdAt: 1, ...extra }) as FormattedUserFile;

const view = (names: string[], extra: Partial<FormattedUserFile> = {}) => (
  <FileSelectionProvider>
    <CardView files={names.map((n) => file(n, extra))} handleFileDownload={vi.fn()} hasMore={false} loadMore={vi.fn()} />
  </FileSelectionProvider>
);
const options = (name: string) => within(screen.getByRole("region", { name })).getByRole("button");

describe("a card's open menu", () => {
  it("stays with its file when a card appears or goes before it", () => {
    const { rerender } = render(view(["a.txt", "b.txt"]));
    fireEvent.click(options("b.txt"));

    rerender(view(["new.txt", "a.txt", "b.txt"]));
    expect(options("b.txt")).toHaveAttribute("aria-expanded", "true");
    expect(options("a.txt")).toHaveAttribute("aria-expanded", "false");

    rerender(view(["b.txt", "c.txt"]));
    expect(options("b.txt")).toHaveAttribute("aria-expanded", "true");
    expect(options("c.txt")).toHaveAttribute("aria-expanded", "false");
  });

  it("closes with its file", () => {
    const { rerender } = render(view(["a.txt", "b.txt"]));
    fireEvent.click(options("a.txt"));
    rerender(view(["b.txt"]));
    expect(options("b.txt")).toHaveAttribute("aria-expanded", "false");
  });
});

describe("a card's menu items", () => {
  it("offers Retry sync on a file that failed to upload, before its details", () => {
    render(view(["a.txt"], { syncStatus: "failed" } as Partial<FormattedUserFile>));
    fireEvent.click(options("a.txt"));
    const titles = within(screen.getByRole("list", { name: "Card menu" }))
      .getAllByRole("listitem")
      .map((li) => li.textContent);
    expect(titles).toContain("Retry sync");
    expect(titles.indexOf("Retry sync")).toBeLessThan(titles.indexOf("File details"));
  });

  it("offers Share folder on a folder card, as the row menu does", () => {
    render(view(["Trips"], { isFolder: true } as Partial<FormattedUserFile>));
    fireEvent.click(options("Trips"));
    expect(within(screen.getByRole("list", { name: "Card menu" })).getByText("Share folder")).toBeInTheDocument();
  });
});
