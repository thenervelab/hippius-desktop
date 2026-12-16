import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

vi.mock("@/app/contexts/FileSelectionContext", () => ({
  useFileSelection: () => ({
    isSelectionMode: true,
    selectedFiles: [],
    toggleFileSelection: vi.fn(),
    isFileSelected: () => false,
    addFilesToSelection: vi.fn(),
    removeFilesFromSelection: vi.fn(),
  }),
}));

import { SelectionColumn, SelectionHeaderColumn } from "../SelectionColumn";

const file = { name: "Budget.xlsx", actualFileName: "Budget.xlsx", label: "main", isAssigned: true } as unknown as FormattedUserFile;

describe("selection checkboxes", () => {
  it("name each row checkbox after its file and the header one Select all", () => {
    render(
      <>
        <SelectionHeaderColumn files={[file]} />
        <SelectionColumn row={{ original: file }} />
      </>,
    );
    expect(screen.getByRole("checkbox", { name: "Select all" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Select Budget.xlsx" })).toBeInTheDocument();
  });
});
