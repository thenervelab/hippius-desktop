/**
 * BigInt base-unit math for token amounts (display/input side only — the
 * authoritative balance/affordability gates stay in Rust, same rule as
 * `formatPlanckToHip`).
 *
 * Why not `Number(planck) / 1e18`: realistic balances exceed
 * `Number.MAX_SAFE_INTEGER`, so the float path rounds to the nearest double
 * BEFORE truncating — a value the client showed as affordable could clear an
 * inline guard yet be rejected by the authoritative Rust validator (audit
 * R-26 / W-21). `decimals` is the token's base-unit exponent, 18 for HIP.
 */

/**
 * Parse a user-typed decimal amount string into base units (BigInt).
 *
 * Accepts plain non-negative decimals (`"12"`, `"0.5"`, `".5"`, `"3."`).
 * Fractional digits beyond `decimals` are truncated (they cannot be
 * represented on-chain). Returns `null` for anything else — empty, signs,
 * exponents, grouping separators, multiple dots — so callers treat
 * unparseable input as "cannot submit", never as zero.
 */
export function parseUnitsToBase(amount: string, decimals: number): bigint | null {
  const trimmed = amount.trim();
  if (!/^(\d+(\.\d*)?|\.\d+)$/.test(trimmed)) return null;

  const [wholePart = "", fractionPart = ""] = trimmed.split(".");
  const fraction = fractionPart.slice(0, decimals).padEnd(decimals, "0");

  return (
    BigInt(wholePart || "0") * BigInt(10) ** BigInt(decimals) + BigInt(fraction || "0")
  );
}
