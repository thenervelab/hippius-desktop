import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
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
vi.mock("@tauri-apps/api/core", async (original) => ({
  ...(await original<typeof import("@tauri-apps/api/core")>()),
  convertFileSrc: (path: string) => `asset://localhost${path}`,
}));
const empty = vi.hoisted(() => ({ default: () => null as ReactNode }));
vi.mock("@/components/page-sections/drive/SharedLinkBadge", () => empty);
vi.mock("@/components/page-sections/drive/CaptureInsightsButton", () => empty);
vi.mock("@/components/page-sections/drive/FolderSharingMark", () => empty);
vi.mock("@/components/page-sections/drive/StarMark", () => ({ StarMark: () => null }));

import FileCard, { cardDate, cardName } from "../FileCard";
import { VIDEO_THUMBNAIL_TIMEOUT_MS } from "../useVideoThumbnail";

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
  const { container } = render(
    <FileCard file={file} state="success" actionMenu={<button type="button">Menu</button>} {...over} />,
  );
  return { tile: container.firstElementChild as HTMLElement };
}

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

describe("a card's name", () => {
  it("keeps a short name whole, and the start and the end of a long one", () => {
    expect(cardName("TheArtOfCriticismByMe.S01E01.mp4")).toBe("TheArtOfCriticismByMe.S01E01.mp4");
    const long = cardName("Q4 2026 customer research interviews, transcripts and forms (signed).pdf");
    expect(long).toHaveLength(40);
    expect(long).toMatch(/^Q4 2026 customer researc….*\(signed\)\.pdf$/);
  });

  it("opens the file, and the rest of the card does not", () => {
    const onOpen = vi.fn();
    const { tile } = card(doc(), { onOpen });
    fireEvent.click(tile);
    fireEvent.click(screen.getByText("Menu"));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "plan.pdf" }));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("is plain text where there is nothing to open the file in", () => {
    card(doc());
    expect(screen.queryByRole("button", { name: "plan.pdf" })).toBeNull();
  });

  it("shows that the card is picked", () => {
    expect(card(doc(), { selected: true }).tile).toHaveAttribute("data-selected", "true");
  });
});

describe("a folder's card", () => {
  it("links to the folder whatever its name and path hold", () => {
    const name = "Q&A #1 + 100%";
    const source = `/Users/me/Drive/${name}`;
    card(doc({ name, actualFileName: name, isFolder: true, source }));
    const href = screen.getByRole("link").getAttribute("href")!;
    const params = new URL(href, "app://x").searchParams;
    expect(params.get("folderName")).toBe(name);
    expect(params.get("folderSource")).toBe(source);
    expect(() => decodeURI(href)).not.toThrow();
  });
});

// A local video's card shows a frame of it. One that neither loads nor fails
// (a file the WebView cannot read) must give up and show its icon.
describe("a video's card", () => {
  const video = () =>
    doc({ name: "talk.mp4", actualFileName: "talk.mp4", arionHash: "h1", source: "/Users/me/Drive/talk.mp4" });
  const loading = (tile: HTMLElement) => tile.querySelector(".animate-pulse") !== null;

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("shows its icon once the frame has not come in time", () => {
    vi.useFakeTimers();
    vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
    const { tile } = card(video());
    expect(loading(tile)).toBe(true);
    act(() => {
      vi.advanceTimersByTime(VIDEO_THUMBNAIL_TIMEOUT_MS);
    });
    expect(loading(tile)).toBe(false);
  });

  it("lets go of the video when the card goes", () => {
    const load = vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
    const created: HTMLVideoElement[] = [];
    const create = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const el = create(tag, options);
      if (tag === "video") created.push(el as HTMLVideoElement);
      return el;
    }) as typeof document.createElement);
    const { unmount } = render(<FileCard file={video()} state="success" actionMenu={null} />);
    expect(created).toHaveLength(1);
    expect(created[0].getAttribute("src")).toContain("talk.mp4");
    unmount();
    expect(created[0].hasAttribute("src")).toBe(false);
    expect(load).toHaveBeenCalled();
  });
});
