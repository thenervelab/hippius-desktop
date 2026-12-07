import { describe, expect, it } from "vitest";

import {
  DEFAULT_PAGE_HEIGHT_PX,
  DEFAULT_PAGE_WIDTH_PX,
  cssLengthToPx,
  fitScale,
  layoutPages,
  pageAtScroll,
  readPageBoxes,
} from "@/app/lib/utils/preview/documentLayout";

describe("cssLengthToPx", () => {
  it("converts the units docx-preview writes", () => {
    expect(cssLengthToPx("612.00pt")).toBeCloseTo(816);
    expect(cssLengthToPx("8.5in")).toBeCloseTo(816);
    expect(cssLengthToPx("21cm")).toBeCloseTo(793.7, 1);
    expect(cssLengthToPx("100px")).toBe(100);
  });

  it("refuses relative, negative or missing lengths", () => {
    expect(cssLengthToPx("50%")).toBeNull();
    expect(cssLengthToPx("-3pt")).toBeNull();
    expect(cssLengthToPx("")).toBeNull();
    expect(cssLengthToPx(undefined)).toBeNull();
  });
});

describe("readPageBoxes", () => {
  it("reads each page's paper size and falls back to Letter when it has none", () => {
    const doc = document.implementation.createHTMLDocument("");
    const a4 = doc.createElement("section");
    a4.style.width = "595.3pt";
    a4.style.minHeight = "841.9pt";
    const bare = doc.createElement("section");
    const [first, second] = readPageBoxes([a4, bare]);
    expect(first.width).toBeCloseTo(793.7, 1);
    expect(first.height).toBeCloseTo(1122.5, 1);
    expect(second).toEqual({ width: DEFAULT_PAGE_WIDTH_PX, height: DEFAULT_PAGE_HEIGHT_PX });
  });
});

describe("layoutPages", () => {
  it("stacks pages with the frame's padding and gaps, at the widest page's width", () => {
    const layout = layoutPages(
      [
        { width: 800, height: 1000 },
        { width: 1000, height: 600 },
        { width: 800, height: 1000 },
      ],
      { padding: 16, gap: 16 },
    );
    expect(layout.pageTops).toEqual([16, 1032, 1648]);
    expect(layout.contentHeight).toBe(16 + 1000 + 16 + 600 + 16 + 1000 + 16);
    expect(layout.frameWidth).toBe(1032);
  });
});

describe("fitScale", () => {
  it("shrinks to fit and never enlarges", () => {
    expect(fitScale(424, 848)).toBe(0.5);
    expect(fitScale(2000, 848)).toBe(1);
  });

  it("keeps natural size before the container is measured", () => {
    expect(fitScale(0, 848)).toBe(1);
  });
});

describe("pageAtScroll", () => {
  const tops = [0, 1000, 2000];

  it("follows the page under the upper third of the viewport", () => {
    expect(pageAtScroll(tops, 0, 900, 3000)).toBe(0);
    expect(pageAtScroll(tops, 600, 900, 3000)).toBe(0);
    expect(pageAtScroll(tops, 750, 900, 3000)).toBe(1);
    expect(pageAtScroll(tops, 1800, 900, 3000)).toBe(2);
  });

  it("reports the last page at the bottom even when it is short", () => {
    expect(pageAtScroll([0, 1000, 2000, 2100], 2100, 900, 3000)).toBe(3);
  });
});
