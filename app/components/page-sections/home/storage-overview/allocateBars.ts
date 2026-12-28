/**
 * Allocate whole bars to slices, proportionally, losing nothing.
 *
 * Largest-remainder rather than rounding each share independently: rounding
 * can spend 34 or 36 bars, and a chart that is a bar short of its neighbour
 * reads as a rendering fault.
 *
 * Every slice with at least one file keeps at least one bar, so a category
 * that exists is never invisible, EXCEPT when there are more non-empty
 * slices than bars, where the smallest shares go dark instead of the row
 * overflowing. Both of the storage card's views draw four slices, so that
 * branch is a guard rather than a case anyone sees.
 */
export function allocateBars(
  slices: readonly { count: number }[],
  totalBars: number,
): number[] {
  const total = slices.reduce((sum, s) => sum + Math.max(0, s.count), 0);
  if (total <= 0) return slices.map(() => 0);

  const exact = slices.map((s) => (Math.max(0, s.count) / total) * totalBars);
  // A non-empty slice floors to at least one, so "3 files out of 400000"
  // still shows up as something rather than nothing.
  const base = exact.map((value, i) =>
    slices[i].count > 0 ? Math.max(1, Math.floor(value)) : 0,
  );

  let spent = base.reduce((sum, n) => sum + n, 0);
  // Hand out what rounding left over, biggest remainder first.
  const order = slices
    .map((_, i) => i)
    .filter((i) => slices[i].count > 0)
    .sort((a, b) => exact[b] - Math.floor(exact[b]) - (exact[a] - Math.floor(exact[a])));

  let cursor = 0;
  while (spent < totalBars && order.length > 0) {
    base[order[cursor % order.length]] += 1;
    cursor += 1;
    spent += 1;
  }
  // Over-spent by the slices floored up to 1. The largest give those bars
  // back while they have one to spare.
  while (spent > totalBars) {
    const largest = base.indexOf(Math.max(...base));
    if (base[largest] <= 1) break;
    base[largest] -= 1;
    spent -= 1;
  }
  // Still over: more non-empty slices than bars, every one at 1. The
  // smallest shares go dark rather than the row overflowing, because a bar
  // row that wraps to a second line stops reading as one chart.
  if (spent > totalBars) {
    const smallestFirst = [...order].sort((a, b) => exact[a] - exact[b]);
    for (const i of smallestFirst) {
      if (spent <= totalBars) break;
      const take = Math.min(base[i], spent - totalBars);
      base[i] -= take;
      spent -= take;
    }
  }
  return base;
}
