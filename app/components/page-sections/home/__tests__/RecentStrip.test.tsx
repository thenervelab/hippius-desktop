import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const query = vi.hoisted(() => ({ data: undefined as unknown, isLoading: false, isError: false }));
vi.mock("@/app/lib/hooks/useRecentUploads", () => ({ default: () => query }));
const thumb = vi.hoisted(() => ({ url: null as string | null }));
const evict = vi.hoisted(() => vi.fn());
vi.mock("@/app/lib/hooks/useThumbnail", () => ({
  useThumbnail: (file: unknown) => ({ url: file ? thumb.url : null }),
  evictResolvedThumbnailUrl: evict,
}));
vi.mock("@/app/components/page-sections/drive/file-preview", () => ({
  UnifiedMediaDialog: ({ file, allFiles, onDelete }: { file: { name: string }; allFiles: unknown[]; onDelete: (f: unknown) => void }) => (
    <div role="dialog" aria-label={`Viewer ${file.name}`}>
      {allFiles.length} files
      <button type="button" onClick={() => onDelete(file)}>Delete file</button>
    </div>
  ),
}));
vi.mock("@/app/components/page-sections/drive/DeleteFileConfirmDialog", () => ({
  default: ({ file }: { file: { name: string } | null }) => (file ? <div role="alertdialog">Delete {file.name}?</div> : null),
}));

import RecentStrip from "../RecentStrip";

const FILES = [
  { name: "Shot.png", arionHash: "a", fileId: "1" },
  { name: "Notes.pdf", arionHash: "b", fileId: "2" },
  { name: "Trips", arionHash: "c", fileId: "3", isFolder: true },
];

beforeEach(() => {
  Object.assign(query, { data: FILES, isLoading: false, isError: false });
  thumb.url = null;
  evict.mockReset();
});

describe("RecentStrip", () => {
  it("shows the latest files, and no folders", () => {
    render(<RecentStrip />);
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Preview Shot.png",
      "Preview Notes.pdf",
    ]);
  });

  it("fills a picture's tile with its thumbnail, and falls back to the icon when that fails", () => {
    thumb.url = "asset://shot.jpg";
    const { container } = render(<RecentStrip />);
    const picture = container.querySelector("img")!;
    expect(container.querySelectorAll("img")).toHaveLength(1);
    fireEvent.error(picture);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Shot.png")).toBeInTheDocument();
    expect(evict).toHaveBeenCalledTimes(1);
  });

  it("opens the viewer over the strip's files, and asks before its delete", () => {
    render(<RecentStrip />);
    fireEvent.click(screen.getByRole("button", { name: "Preview Notes.pdf" }));
    expect(screen.getByRole("dialog", { name: "Viewer Notes.pdf" })).toHaveTextContent("2 files");
    fireEvent.click(screen.getByRole("button", { name: "Delete file" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Delete Notes.pdf?");
  });

  it("tells a failed load from an account with nothing uploaded", () => {
    query.data = [];
    const { unmount } = render(<RecentStrip />);
    expect(screen.getByText("Nothing uploaded yet")).toBeInTheDocument();
    unmount();
    Object.assign(query, { data: undefined, isError: true });
    render(<RecentStrip />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load recent uploads.");
    expect(screen.queryByText("Nothing uploaded yet")).toBeNull();
  });
});
