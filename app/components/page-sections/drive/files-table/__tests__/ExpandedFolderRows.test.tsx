// What an open folder shows besides its files: that it could not be read,
// that it is empty, and the rows past its first page.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

const listing = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock("@/app/lib/hooks/use-nested-folder-listing", async (original) => ({
  ...(await original<typeof import("@/app/lib/hooks/use-nested-folder-listing")>()),
  useNestedFolderListing: () => listing.value,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("../NameCell", () => ({ default: ({ rawName }: { rawName: string }) => <span>{rawName}</span> }));
vi.mock("../../move/MoveTr", () => ({
  default: ({ className, children }: React.HTMLAttributes<HTMLTableRowElement>) => (
    <tr className={className}>{children}</tr>
  ),
}));
vi.mock("../../move/MoveDropTr", () => ({
  default: ({ className, children }: React.HTMLAttributes<HTMLTableRowElement>) => (
    <tr className={className}>{children}</tr>
  ),
}));

import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import ExpandedFolderRows from "../ExpandedFolderRows";

const file = (name: string) =>
  ({ name, actualFileName: `Trips/${name}`, label: "Work", size: 5, createdAt: 0, isFolder: false, isAssigned: true, lastChargedAt: 0 }) as FormattedUserFile;
const folder = { ...file("Trips"), actualFileName: "Trips", isFolder: true, source: "remote://Work" } as FormattedUserFile;

const observers: Array<() => void> = [];
beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: (entries: Array<{ isIntersecting: boolean }>) => void) {
        observers.push(() => cb([{ isIntersecting: true }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  listing.value = {
    data: [],
    isLoading: false,
    isRefreshing: false,
    refresh: vi.fn(),
    error: null,
    hasMore: false,
    loadMore: vi.fn(),
    isLoadingMore: false,
  };
});

const show = (sort: { sortBy?: "name"; sortDir?: "asc" } = {}) =>
  render(
    <FileSelectionProvider>
      <table>
        <tbody>
          <ExpandedFolderRows
            folder={folder}
            accountId="5Me"
            syncPath={null}
            label="Work"
            orderedColumnIds={["name", "size", "date_uploaded", "actions"]}
            createTableItems={() => []}
            onSelectFile={vi.fn()}
            onOpenRow={vi.fn()}
            renameRow={() => undefined}
            {...sort}
          />
        </tbody>
      </table>
    </FileSelectionProvider>,
  );

describe("ExpandedFolderRows", () => {
  it("says a folder could not be opened, and tries again, instead of calling it empty", () => {
    listing.value = { ...listing.value, error: { kind: "Api", message: "no answer" } };
    show();
    expect(screen.getByText("Couldn't open this folder.")).toBeInTheDocument();
    expect(screen.queryByText("This folder is empty.")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(listing.value.refresh).toHaveBeenCalledTimes(1);
  });

  it("says a folder is empty when it is", () => {
    show();
    expect(screen.getByText("This folder is empty.")).toBeInTheDocument();
  });

  it("asks the server for the next page once the rows in hand are all shown", () => {
    listing.value = { ...listing.value, data: [file("a.txt"), file("b.txt")], hasMore: true };
    show();
    act(() => observers.at(-1)!());
    expect(listing.value.loadMore).toHaveBeenCalledTimes(1);
  });

  it("keeps the stripes: a row is a row, with nothing else between them", () => {
    listing.value = { ...listing.value, data: [file("a.txt"), file("b.txt")], hasMore: true };
    const { container } = show();
    expect(container.querySelectorAll("tr")).toHaveLength(2);
    // Name, Size, Date Added and the menu, as the table's own rows have.
    for (const row of container.querySelectorAll("tr")) expect(row.children).toHaveLength(4);
  });

  it("sorts names as the table does, file2 before file10", () => {
    listing.value = { ...listing.value, data: [file("file10.txt"), file("File1.txt"), file("file2.txt")] };
    const { container } = show({ sortBy: "name", sortDir: "asc" });
    expect([...container.querySelectorAll("tr")].map((row) => /file\d+\.txt/i.exec(row.textContent ?? "")?.[0])).toEqual([
      "File1.txt",
      "file2.txt",
      "file10.txt",
    ]);
  });
});
