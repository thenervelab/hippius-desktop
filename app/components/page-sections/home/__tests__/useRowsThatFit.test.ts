import { describe, expect, it } from "vitest";

import { entriesThatFit } from "../useRowsThatFit";

/** `n` rows of 26px from y=100, as the table draws them. */
const rows = (n: number, top = 100, pitch = 26) =>
  Array.from({ length: n }, (_, i) => ({ top: top + i * pitch, bottom: top + i * pitch + 26 }));

describe("entriesThatFit", () => {
  it("keeps the rows whose bottom is above the limit, never a cut one", () => {
    expect(entriesThatFit(rows(20), 100 + 26 * 7 + 10, 3, null)?.count).toBe(7);
  });

  it("adds the rows there is room for under the last one, at the measured pitch", () => {
    const fit = entriesThatFit(rows(5), 100 + 26 * 12, 3, null);
    expect(fit).toMatchObject({ count: 12, pitch: 26, columns: 1 });
  });

  it("uses the pitch it saw before when one row is drawn", () => {
    expect(entriesThatFit(rows(1), 100 + 26 * 4, 1, { pitch: 26, columns: 1 })?.count).toBe(4);
  });

  it("never draws fewer than the least, on a very short window", () => {
    expect(entriesThatFit(rows(10), 120, 3, null)?.count).toBe(3);
  });

  it("counts whole lines of cards in card view, filling an open line first", () => {
    // 4 cards a line, 7 drawn (a line and three), 150px a line with the gap.
    const cards = Array.from({ length: 7 }, (_, i) => ({ top: 100 + Math.floor(i / 4) * 150, bottom: 100 + Math.floor(i / 4) * 150 + 139 }));
    const fit = entriesThatFit(cards, 100 + 150 * 3 + 139, 3, null);
    expect(fit).toMatchObject({ columns: 4, pitch: 150, count: 16 });
  });

  it("says nothing with nothing drawn", () => {
    expect(entriesThatFit([], 500, 3, null)).toBeNull();
  });
});
