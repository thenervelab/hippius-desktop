import { describe, it, expect } from "vitest";
import { parseUnitsToBase } from "../planckUnits";

describe("parseUnitsToBase", () => {
  it("parses whole and fractional amounts into base units", () => {
    expect(parseUnitsToBase("1", 18)).toBe(BigInt("1000000000000000000"));
    expect(parseUnitsToBase("0.5", 18)).toBe(BigInt("500000000000000000"));
    expect(parseUnitsToBase(".5", 9)).toBe(BigInt("500000000"));
    expect(parseUnitsToBase("3.", 9)).toBe(BigInt("3000000000"));
    expect(parseUnitsToBase("0", 18)).toBe(BigInt(0));
  });

  it("round-trips values beyond Number.MAX_SAFE_INTEGER exactly", () => {
    expect(parseUnitsToBase("737553.122357", 18)).toBe(
      BigInt("737553122357000000000000"),
    );
  });

  it("truncates fractional digits beyond the token's decimals", () => {
    expect(parseUnitsToBase("1.2345678999", 9)).toBe(BigInt("1234567899"));
  });

  it("rejects invalid input as null, never zero", () => {
    for (const bad of ["", " ", "-1", "+1", "1e5", "1,000", "1.2.3", "abc", "."]) {
      expect(parseUnitsToBase(bad, 18)).toBeNull();
    }
  });
});
