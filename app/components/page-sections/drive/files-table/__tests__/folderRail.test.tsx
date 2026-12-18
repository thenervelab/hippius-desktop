// The chevron's rail before the names is there only while a folder is listed.

import React from "react";
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";

import { FILE_TABLE_NAME_START_PX } from "../fileTableStyles";
import { listHasFolder, NAME_START_NO_RAIL_PX, NameCellRail, nameStartPx } from "../FolderRail";

describe("the names' rail", () => {
  it("is needed only when the list shows a folder", () => {
    expect(listHasFolder([])).toBe(false);
    expect(listHasFolder([{ isFolder: false }, {}])).toBe(false);
    expect(listHasFolder([{ isFolder: false }, { isFolder: true }])).toBe(true);
  });

  it("puts the name past the rail, or at the cell's padding without one", () => {
    expect(nameStartPx(0)).toBe(FILE_TABLE_NAME_START_PX);
    expect(nameStartPx(1)).toBe(FILE_TABLE_NAME_START_PX + 24);
    expect(nameStartPx(0, false)).toBe(NAME_START_NO_RAIL_PX);
  });

  it("draws the empty slot before a file's name with a rail, and nothing without", () => {
    const withRail = render(<NameCellRail>a.txt</NameCellRail>);
    expect(withRail.container.querySelectorAll("span[aria-hidden]")).toHaveLength(1);
    withRail.unmount();
    const without = render(<NameCellRail showRail={false}>a.txt</NameCellRail>);
    expect(without.container.querySelectorAll("span[aria-hidden]")).toHaveLength(0);
    expect(without.container.textContent).toBe("a.txt");
  });
});
