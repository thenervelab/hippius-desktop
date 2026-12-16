import { describe, expect, it } from "vitest";

import { filledBars, shareLabel, uploadSources } from "../sourceShares";

const NONE = {
  desktop: 0, desktop_bytes: 0,
  console: 0, console_bytes: 0,
  mobile: 0, mobile_bytes: 0,
  other: 0, other_bytes: 0,
};

describe("uploadSources", () => {
  it("puts the largest first, others last whatever their size, and leaves out what is empty", () => {
    const sources = uploadSources({ ...NONE, desktop: 2, desktop_bytes: 10, mobile: 1, mobile_bytes: 30, other: 5, other_bytes: 60 });
    expect(sources.map((s) => [s.key, s.share])).toEqual([["mobile", 0.3], ["desktop", 0.1], ["other", 0.6]]);
  });

  it("goes by the number of files when no size is known", () => {
    const sources = uploadSources({ ...NONE, desktop: 3, console: 1 });
    expect(sources.map((s) => [s.key, s.share])).toEqual([["desktop", 0.75], ["console", 0.25]]);
  });

  it("is empty with nothing uploaded, and before there is an answer", () => {
    expect(uploadSources(NONE)).toEqual([]);
    expect(uploadSources(undefined)).toEqual([]);
  });
});

describe("a source's part of the whole", () => {
  it("never says 0% of something that is there", () => {
    expect(shareLabel(0.0004)).toBe("<1%");
    expect(shareLabel(0.716)).toBe("72%");
    expect(shareLabel(1)).toBe("100%");
  });

  it("fills at least one bar for anything, and never more than there are", () => {
    expect(filledBars(0.0004, 16)).toBe(1);
    expect(filledBars(0.5, 16)).toBe(8);
    expect(filledBars(1, 16)).toBe(16);
    expect(filledBars(0, 16)).toBe(0);
  });
});
