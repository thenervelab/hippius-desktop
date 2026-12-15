import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

const ME = "5Me";
const OWNER = "5Owner";
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: ME }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/dynamic", () => ({ default: () => () => null }));
vi.mock("@/app/utils/hooks/useUrlParams", () => ({
  useUrlParams: () => ({ getParam: (_name: string, fallback = "") => fallback }),
}));
vi.mock("@/app/lib/hooks/useThumbnail", () => ({
  useThumbnail: () => ({ url: null, error: null, isLoading: false }),
  evictResolvedThumbnailUrl: vi.fn(),
}));
vi.mock("@/app/lib/hooks/useInView", () => ({ useInView: () => [() => {}, true] }));
const selection = vi.hoisted(() => ({ mode: false, picked: new Set<string>(), toggle: vi.fn() }));
vi.mock("@/app/contexts/FileSelectionContext", () => ({
  useFileSelection: () => ({
    isSelectionMode: selection.mode,
    isFileSelected: (f: FormattedUserFile) => selection.picked.has(f.name),
    toggleFileSelection: selection.toggle,
  }),
}));
const empty = vi.hoisted(() => ({ default: () => null as ReactNode }));
vi.mock("@/components/page-sections/drive/SharedLinkBadge", () => empty);
vi.mock("@/components/page-sections/drive/CaptureInsightsButton", () => empty);
vi.mock("@/components/page-sections/drive/FolderSharingMark", () => empty);
vi.mock("@/components/page-sections/drive/StarMark", () => ({ StarMark: () => null }));

import FileCard, { cardDate } from "../FileCard";

const YEAR = new Date().getFullYear();
const inMarch = (year: number) => new Date(year, 2, 5, 12).getTime();

const doc = (over: Partial<FormattedUserFile> = {}) =>
  ({
    name: "plan.pdf",
    actualFileName: "plan.pdf",
    label: "Drive",
    isAssigned: true,
    createdAt: inMarch(YEAR),
    ...over,
  }) as FormattedUserFile;

function card(file: FormattedUserFile, over: Record<string, unknown> = {}) {
  const onClick = vi.fn();
  const { container } = render(
    <FileCard file={file} state="success" onClick={onClick} actionMenu={<button type="button">Menu</button>} {...over} />,
  );
  return { onClick, tile: container.firstElementChild as HTMLElement };
}

beforeEach(() => {
  selection.mode = false;
  selection.picked = new Set();
  selection.toggle.mockReset();
});

describe("cardDate", () => {
  it("leaves the year out only for this one, in seconds or milliseconds", () => {
    expect(cardDate(inMarch(YEAR))).not.toContain(String(YEAR));
    expect(cardDate(inMarch(2021))).toContain("2021");
    expect(cardDate(inMarch(2021) / 1000)).toBe(cardDate(inMarch(2021)));
  });

  it("says nothing for a date that was never recorded", () => {
    expect(cardDate(undefined)).toBeNull();
    expect(cardDate(0)).toBeNull();
    expect(cardDate(1)).toBeNull();
  });
});

describe("who a card says changed it", () => {
  const shared = { memberDrive: true, driveOwnerSs58: OWNER, driveOwnerName: "Alex" };

  it.each([
    ["yours in your own drive, recorded or not", doc(), {}, "You modified"],
    ["the owner's by name, when it is recorded", doc({ uploadedBy: OWNER }), shared, "Alex modified"],
    ["the owner's when nothing is recorded", doc(), shared, "Alex modified"],
    ["yours when nothing is recorded in a drive you share", doc(), { driveOwnerSs58: ME }, "You modified"],
  ])("is %s", (_case, file, props, expected) => {
    card(file, props);
    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  it("is not guessed where the owner is not known: the date stands alone", () => {
    card(doc(), { memberDrive: true });
    expect(screen.queryByText(/modified$/)).toBeNull();
    expect(screen.getByText(cardDate(inMarch(YEAR))!)).toBeInTheDocument();
  });
});

describe("a card's click", () => {
  it("opens outside Select mode, and the menu's click does not", () => {
    const { tile, onClick } = card(doc());
    fireEvent.click(screen.getByText("Menu"));
    expect(onClick).not.toHaveBeenCalled();
    fireEvent.click(tile);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("ticks it in Select mode, once, wherever it is clicked", () => {
    selection.mode = true;
    selection.picked = new Set(["plan.pdf"]);
    const { tile, onClick } = card(doc());
    expect(tile).toHaveAttribute("data-selected", "true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Select plan.pdf" }));
    expect(selection.toggle).toHaveBeenCalledTimes(1);
    fireEvent.click(tile);
    expect(selection.toggle).toHaveBeenCalledTimes(2);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("cannot tick a file still being synced", () => {
    selection.mode = true;
    const { tile } = card(doc({ isAssigned: false }));
    fireEvent.click(tile);
    expect(selection.toggle).not.toHaveBeenCalled();
  });
});
