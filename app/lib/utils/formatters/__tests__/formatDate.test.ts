import { describe, expect, it } from "vitest";

import { formatDate, formatDay, formatShortDay, formatTime } from "../formatDate";

// Built from local parts, so the expectations hold in any time zone.
const MORNING = new Date(2026, 11, 15, 4, 7);
const NOON = new Date(2026, 3, 27, 12, 32);
const MIDNIGHT = new Date(2026, 0, 5, 0, 0);

describe("the app's one date style", () => {
  it("writes the day and the time", () => {
    expect(formatDate(MORNING)).toBe("Dec 15, 2026 at 4:07 am");
    expect(formatDate(NOON)).toBe("Apr 27, 2026 at 12:32 pm");
    expect(formatTime(MIDNIGHT)).toBe("12:00 am");
    expect(formatDay(MIDNIGHT)).toBe("Jan 5, 2026");
  });

  it("reads seconds, milliseconds, bigints and ISO strings as the same moment", () => {
    const ms = MORNING.getTime();
    for (const input of [ms, ms / 1000, BigInt(ms / 1000), MORNING.toISOString()]) {
      expect(formatDate(input)).toBe("Dec 15, 2026 at 4:07 am");
    }
  });

  it("drops the year from a short day only within the same year", () => {
    expect(formatShortDay(NOON, MORNING)).toBe("Apr 27");
    expect(formatShortDay(NOON, new Date(2027, 0, 1))).toBe("Apr 27, 2026");
  });

  it("shows a dash for a date it cannot read", () => {
    expect(formatDate("not a date")).toBe("—");
    expect(formatDay(Number.NaN)).toBe("—");
  });
});
