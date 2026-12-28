import { describe, expect, it } from "vitest";

import { linkListProblem } from "../linkListProblem";

const OK = { failed: false, hasData: true };
const FAILED = { failed: true, hasData: false };
const STALE = { failed: true, hasData: true };

describe("linkListProblem", () => {
  it("says nothing while both listings answer, with or without links", () => {
    expect(linkListProblem(OK, OK, 0)).toEqual({ kind: "none" });
  });

  it("never lets a failed listing read as having no links", () => {
    expect(linkListProblem(FAILED, OK, 0)).toEqual({ kind: "blank" });
    expect(linkListProblem(OK, FAILED, 0)).toEqual({ kind: "blank" });
  });

  it("names the kind that is missing beside the links that did load", () => {
    expect(linkListProblem(FAILED, OK, 2)).toEqual({
      kind: "partial",
      message: "File links couldn't load, so they're missing from this list.",
    });
    expect(linkListProblem(OK, FAILED, 2)).toEqual({
      kind: "partial",
      message: "Folder links couldn't load, so they're missing from this list.",
    });
  });

  it("calls a failed refresh out of date, since its links are still shown", () => {
    expect(linkListProblem(STALE, OK, 2)).toEqual({
      kind: "partial",
      message: "Couldn't refresh the list. It may be out of date.",
    });
  });
});
