// Cmd/Ctrl-click and Shift-click select cards the way they select rows in
// the list view, so many items can be moved to Trash from the card view too.
import React from "react";
import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";

import { FileSelectionProvider, useFileSelection } from "@/app/contexts/FileSelectionContext";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useCardModifierSelect } from "../useCardModifierSelect";

/** Cards of a drive browsed from the server: ids, no local path. */
const card = (name: string, over: Partial<FormattedUserFile> = {}): FormattedUserFile =>
  ({ name, actualFileName: name, fileId: name.padEnd(64, "0"), label: "archive", isAssigned: true, ...over }) as FormattedUserFile;

const A = card("a.jpg");
const B = card("b.jpg");
const C = card("c.jpg");
const DRIVE = card("archive", { isFolder: true, isDriveRoot: true, fileId: undefined });
const CMD = { metaKey: true, ctrlKey: false, shiftKey: false };
const SHIFT = { metaKey: false, ctrlKey: false, shiftKey: true };
const PLAIN = { metaKey: false, ctrlKey: false, shiftKey: false };

function setup(cards: FormattedUserFile[]) {
  return renderHook(() => ({ cards: useCardModifierSelect(cards), selection: useFileSelection() }), {
    wrapper: ({ children }) => <FileSelectionProvider>{children}</FileSelectionProvider>,
  }).result;
}

describe("useCardModifierSelect", () => {
  it("selects with Cmd-click, extends with Shift-click, and leaves Select mode off", () => {
    const result = setup([A, B, C]);
    act(() => {
      expect(result.current.cards.onCardClick(A, CMD)).toBe(true);
    });
    act(() => {
      expect(result.current.cards.onCardClick(C, SHIFT)).toBe(true);
    });
    expect(result.current.selection.selectedFiles.map((f) => f.name)).toEqual(["a.jpg", "b.jpg", "c.jpg"]);
    expect(result.current.selection.isSelectionMode).toBe(false);
  });

  it("toggles a card off with a second Cmd-click", () => {
    const result = setup([A, B]);
    act(() => void result.current.cards.onCardClick(A, CMD));
    act(() => void result.current.cards.onCardClick(B, CMD));
    act(() => void result.current.cards.onCardClick(A, CMD));
    expect(result.current.selection.selectedFiles.map((f) => f.name)).toEqual(["b.jpg"]);
  });

  it("never selects a whole drive, and still swallows the click", () => {
    const result = setup([DRIVE, A]);
    act(() => {
      expect(result.current.cards.onCardClick(DRIVE, CMD)).toBe(true);
    });
    expect(result.current.selection.selectedFiles).toEqual([]);
  });

  it("drops the selection on a plain click, which then opens the card", () => {
    const result = setup([A, B]);
    act(() => void result.current.cards.onCardClick(A, CMD));
    act(() => {
      expect(result.current.cards.onCardClick(B, PLAIN)).toBe(false);
    });
    expect(result.current.selection.selectedFiles).toEqual([]);
  });

  it("leaves clicks to the card's own toggle in Select mode", () => {
    const result = setup([A, B]);
    act(() => result.current.selection.enterSelectionModeAndSelectFile(A));
    act(() => {
      expect(result.current.cards.onCardClick(B, CMD)).toBe(false);
    });
    expect(result.current.selection.selectedFiles.map((f) => f.name)).toEqual(["a.jpg"]);
  });
});
