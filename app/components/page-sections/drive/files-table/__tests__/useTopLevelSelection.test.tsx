import React from "react";
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { Row } from "@tanstack/react-table";

import { FileSelectionProvider, useFileSelection } from "@/app/contexts/FileSelectionContext";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useTopLevelSelection } from "../useTopLevelSelection";

const row = (actualFileName: string, isFolder = false) =>
  ({ name: actualFileName, actualFileName, label: "Work", isFolder, isAssigned: true, size: 1 }) as FormattedUserFile;

/** A flat list, as Starred shows it: a folder beside something inside it. */
const rows = [row("Photos", true), row("Photos/a.jpg"), row("Photos/b.jpg"), row("Docs", true), row("notes.txt")];

function selection() {
  const visibleRows = rows.map((original) => ({ original })) as Row<FormattedUserFile>[];
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <FileSelectionProvider>{children}</FileSelectionProvider>
  );
  const { result } = renderHook(
    () => ({
      table: useTopLevelSelection({ normalizedSubfolderPath: "", visibleRows }),
      picked: useFileSelection().selectedFiles.map((f) => f.actualFileName).sort(),
    }),
    { wrapper },
  );
  return {
    toggle: (name: string) =>
      act(() => result.current.table.handleToggleTopLevelRow(rows.find((r) => r.actualFileName === name)!)),
    picked: () => result.current.picked,
  };
}

describe("useTopLevelSelection", () => {
  it("unticking a row inside a selected folder leaves the other folders alone", () => {
    const { toggle, picked } = selection();
    toggle("Docs");
    toggle("Photos");
    toggle("Photos/a.jpg");
    expect(picked()).toEqual(["Docs", "Photos/b.jpg"]);
  });

  it("never selects a row outside the folder in its place", () => {
    const { toggle, picked } = selection();
    toggle("Photos");
    toggle("Photos/a.jpg");
    expect(picked()).not.toContain("notes.txt");
  });
});
