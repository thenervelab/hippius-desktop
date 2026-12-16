import { describe, expect, it } from "vitest";

import { bodyLimit } from "../useFitToWindow";

describe("bodyLimit", () => {
  it("ends the card 12px above the bottom of the window", () => {
    // 971 of page, the card 68 down it, 53 of toolbar and borders.
    expect(bodyLimit({ height: 971, top: 68, chrome: 53 })).toBe(838);
  });

  it("leaves the card alone where there is hardly room, or nothing is laid out", () => {
    expect(bodyLimit({ height: 500, top: 250, chrome: 53 })).toBeNull();
    expect(bodyLimit({ height: 0, top: 0, chrome: 0 })).toBeNull();
  });
});
