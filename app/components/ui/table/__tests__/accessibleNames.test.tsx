// What a screen reader hears from the table's controls: the page arrows by
// name, the sorted column and its direction, and which folder an arrow opens.
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Header } from "@tanstack/react-table";

import { MiniPaginationControl } from "../MiniPagination";
import { Th } from "../Th";
import { NameCellExpander } from "@/components/page-sections/drive/files-table/FolderRail";

function header(sorted: false | "asc" | "desc", canSort = true) {
  return {
    isPlaceholder: false,
    getContext: () => ({}),
    column: {
      getIsSorted: () => sorted,
      getCanSort: () => canSort,
      getToggleSortingHandler: () => () => {},
      columnDef: { header: "Name" },
    },
  } as unknown as Header<unknown, unknown>;
}

const inTable = (th: React.ReactNode) =>
  render(
    <table>
      <thead>
        <tr>{th}</tr>
      </thead>
    </table>,
  );

describe("table controls", () => {
  it("names the page arrows", () => {
    render(
      <MiniPaginationControl currentPage={2} totalPages={3} pageSize={20} totalCount={50} onPrev={vi.fn()} onNext={vi.fn()} />,
    );
    expect(screen.getByRole("button", { name: "Previous page" })).toBeEnabled();
    expect(screen.getByRole("button", { name: "Next page" })).toBeEnabled();
  });

  it("says which way a sortable column is sorted, and nothing for one that is not sortable", () => {
    const { unmount } = inTable(<Th header={header("desc")} />);
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "descending");
    unmount();

    const second = inTable(<Th header={header(false)} />);
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "none");
    second.unmount();

    inTable(<Th header={header(false, false)} />);
    expect(screen.getByRole("columnheader")).not.toHaveAttribute("aria-sort");
  });

  it("names the folder a row's arrow opens or closes", () => {
    const { rerender } = render(<NameCellExpander isFolder interactive expanded={false} name="Trip" onToggle={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Expand Trip" })).toHaveAttribute("aria-expanded", "false");
    rerender(<NameCellExpander isFolder interactive expanded name="Trip" onToggle={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Collapse Trip" })).toBeInTheDocument();
  });
});
