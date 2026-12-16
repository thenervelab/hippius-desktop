import { describe, expect, it } from "vitest";

import { trimSizeZeros } from "../trimSizeZeros";

describe("trimSizeZeros", () => {
  it.each([
    ["500.00 GB", "500 GB"],
    ["321.53 GB", "321.53 GB"],
    ["321.50 GB", "321.5 GB"],
    ["1.05 TB", "1.05 TB"],
    ["10 GB", "10 GB"],
    ["100 GB", "100 GB"],
    ["0 B", "0 B"],
    ["Updating…", "Updating…"],
    ["", ""],
  ])("%s reads %s", (size, shown) => {
    expect(trimSizeZeros(size)).toBe(shown);
  });
});
