import { describe, expect, it } from "vitest";

import { plansGridColumns } from "../DrivePlansGrid";

/** Every column count the classes can reach, smallest width first. */
function columnSteps(classes: string): number[] {
  return [...classes.matchAll(/(?:^|\s)(?:@[a-z0-9]+:)?grid-cols-(\d+)/g)].map((m) => Number(m[1]));
}

describe("plansGridColumns", () => {
  it.each([4, 5])("never leaves one of %i plans alone on a row, at any width", (count) => {
    const steps = columnSteps(plansGridColumns(count));
    expect(steps.length).toBeGreaterThan(1);
    for (const columns of steps.slice(1)) {
      // One column is the phone-width fallback; every wider step either
      // fits all the plans on one row or leaves at least two on the last.
      expect(columns === count || count % columns !== 1).toBe(true);
    }
    expect(steps.at(-1)).toBe(count);
  });

  it.each([4, 5])("follows the content area, not the window, for %i plans", (count) => {
    // The same window is far narrower with the full sidebar open, so a
    // window breakpoint picks the wrong count for one of the two.
    const classes = plansGridColumns(count);
    expect(classes).not.toMatch(/(?:^|\s)(?:sm|md|lg|xl|2xl|\[@media[^\]]*\]):/);
    expect(classes).toMatch(/@[a-z0-9]+:grid-cols-/);
  });

  it("lets any other number of plans wrap as they fit", () => {
    expect(plansGridColumns(3)).toContain("auto-fit");
  });
});
