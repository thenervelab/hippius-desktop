import { describe, expect, it } from "vitest";
import { allocateBars } from "../allocateBars";

// Odd on purpose: four slices cannot share it evenly.
const BARS = 35;

const slice = (key: string, count: number) => ({ key, count });

const sum = (ns: number[]) => ns.reduce((a, b) => a + b, 0);

describe("allocateBars", () => {
  // A chart a bar short of the one beside it reads as a rendering fault, so
  // the full budget is always spent when there is anything to draw.
  it("always spends the whole bar budget", () => {
    for (const counts of [
      [1, 1, 1, 1],
      [100, 3, 2, 1],
      [7, 0, 0, 0],
      [400000, 12, 5, 3],
      [5, 5, 5],
    ]) {
      const bars = allocateBars(counts.map((c, i) => slice(`s${i}`, c)), BARS);
      expect(sum(bars)).toBe(BARS);
    }
  });

  it("draws nothing when there is nothing", () => {
    expect(allocateBars([slice("a", 0), slice("b", 0)], BARS)).toEqual([0, 0]);
  });

  // A category that exists must be visible. Proportionally, 3 of 400,000 is
  // a fraction of one bar, and rounding it away hides a real bucket.
  it("keeps a tiny but non-empty category visible", () => {
    const bars = allocateBars([
      slice("huge", 400000),
      slice("tiny", 3),
      slice("empty", 0),
    ], BARS);
    expect(bars[1]).toBeGreaterThanOrEqual(1);
    expect(bars[2]).toBe(0);
    expect(sum(bars)).toBe(BARS);
  });

  // Two tiny kinds beside two big ones: flooring both up to a bar spends one
  // too many, and it is the biggest that gives it back, not the smallest.
  it("keeps every tiny category visible when several are floored up", () => {
    const counts = [13456, 2222, 76, 102];
    const bars = allocateBars(counts.map((c, i) => slice(`s${i}`, c)), 36);
    expect(sum(bars)).toBe(36);
    expect(bars[2]).toBe(1);
    expect(bars[3]).toBe(1);
  });

  it("gives an empty category no bars at all", () => {
    const bars = allocateBars([slice("a", 10), slice("b", 0), slice("c", 10)], BARS);
    expect(bars[1]).toBe(0);
  });

  it("splits an even distribution evenly", () => {
    const bars = allocateBars([
      slice("a", 25),
      slice("b", 25),
      slice("c", 25),
      slice("d", 25),
    ], BARS);
    expect(sum(bars)).toBe(BARS);
    // 35 does not divide by 4, so the remainder lands somewhere, but no
    // slice may be starved or hoard.
    for (const n of bars) {
      expect(n).toBeGreaterThanOrEqual(8);
      expect(n).toBeLessThanOrEqual(9);
    }
  });

  // More categories than bars: everything still fits inside the budget.
  it("does not overspend when every slice floors up to one", () => {
    const many = Array.from({ length: 40 }, (_, i) => slice(`s${i}`, 1));
    const bars = allocateBars(many, BARS);
    expect(sum(bars)).toBeLessThanOrEqual(BARS);
  });

  it("gives the larger category more bars", () => {
    const bars = allocateBars([slice("big", 90), slice("small", 10)], BARS);
    expect(bars[0]).toBeGreaterThan(bars[1]);
  });
});
