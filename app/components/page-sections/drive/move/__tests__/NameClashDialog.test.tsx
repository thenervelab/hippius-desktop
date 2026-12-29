import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import NameClashDialog from "../NameClashDialog";

const fileClash = (name: string, takenByFolder = false) => ({
  item: { path: name, isFolder: false, name },
  takenByFolder,
});

describe("NameClashDialog", () => {
  it("asks one clash at a time and returns every answer", () => {
    const onDone = vi.fn();
    render(
      <NameClashDialog
        request={{ clashes: [fileClash("a.txt"), fileClash("b.txt")], destinationName: "Reports" }}
        onDone={onDone}
      />,
    );
    expect(screen.getByRole("dialog").textContent).toContain("a.txt is already in Reports");
    fireEvent.click(screen.getByRole("button", { name: "Keep both" }));
    expect(screen.getByRole("dialog").textContent).toContain("b.txt is already in Reports");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(onDone).toHaveBeenCalledWith(
      new Map([
        ["a.txt", "keepBoth"],
        ["b.txt", "replace"],
      ]),
    );
  });

  it("never offers Replace for a folder, or over one", () => {
    const { rerender } = render(
      <NameClashDialog
        request={{ clashes: [fileClash("a.txt", true)], destinationName: "Reports" }}
        onDone={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    rerender(
      <NameClashDialog
        request={{
          clashes: [{ item: { path: "Trip", isFolder: true, name: "Trip" }, takenByFolder: false }],
          destinationName: "Reports",
        }}
        onDone={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
  });

  it.each([
    ["its words", () => screen.getByText(/Do this for all 3/)],
    ["its box", () => screen.getByRole("checkbox", { name: "Do this for all 3" })],
  ])("answers the rest with one choice, picked by %s, skipping Replace where it cannot apply", (_name, target) => {
    const onDone = vi.fn();
    render(
      <NameClashDialog
        request={{
          clashes: [fileClash("a.txt"), fileClash("b.txt", true), fileClash("c.txt")],
          destinationName: "Reports",
        }}
        onDone={onDone}
      />,
    );
    fireEvent.click(target());
    expect(screen.getByRole("checkbox")).toHaveAttribute("aria-checked", "true");
    fireEvent.click(screen.getByRole("button", { name: "Replace" }));
    expect(onDone).toHaveBeenCalledWith(
      new Map([
        ["a.txt", "replace"],
        ["b.txt", "skip"],
        ["c.txt", "replace"],
      ]),
    );
  });

  it("offers only Keep both and Skip for a move into another drive", () => {
    render(
      <NameClashDialog
        request={{ clashes: [fileClash("a.txt")], destinationName: "Team", noReplace: true }}
        onDone={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    expect(screen.getByRole("button", { name: "Keep both" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Skip" })).toBeTruthy();
  });

  it("leaves Replace out for a clash that rules it out itself", () => {
    // An upload whose name differs from the one there only in capitals.
    render(
      <NameClashDialog
        request={{
          clashes: [{ ...fileClash("Report.pdf"), replaceable: false }],
          destinationName: "Reports",
        }}
        layer="gate"
        onDone={vi.fn()}
      />,
    );
    expect(screen.queryByRole("button", { name: "Replace" })).toBeNull();
    expect(screen.getByRole("button", { name: "Keep both" })).toBeTruthy();
  });
});
