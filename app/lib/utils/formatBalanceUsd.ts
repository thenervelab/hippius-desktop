/**
 * The account balance, in dollars.
 *
 * One credit is one dollar, so this is a formatting choice rather than a
 * conversion. The app quotes money in dollars everywhere else (see
 * `formatPlanPrice`), and the balance is the one number a reader is most
 * likely to hold against a price, so quoting it in a second unit asked them
 * to learn an exchange rate to answer "can I afford this".
 *
 * BigInt throughout, never `Number(planck) / 1e18`: realistic balances exceed
 * `Number.MAX_SAFE_INTEGER`, so the float path rounds to the nearest double
 * before it reaches cents. Here the cents are derived exactly, then cut down
 * to the cent, never rounded up: $9.999 reads as $9.99, so the app never
 * shows more money than the account holds. Drive web and the console cut
 * the same way, so no two apps quote the same account a cent apart.
 *
 * Display only. The authoritative affordability gate is Rust's
 * `check_action_eligibility`, reached through `useCreditCheck`.
 */

import { parseUnitsToBase } from "./planckUnits";

const PER_DOLLAR = BigInt(10) ** BigInt(18);
const HUNDRED = BigInt(100);

/** Thousands separators, so a four-figure balance reads as money. */
function group(whole: bigint): string {
  return whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * `null` and `undefined` render as "---" rather than "$0.00": a balance that
 * has not been read yet is unknown, and quoting zero for it tells the reader
 * they have nothing when the truth is that nobody has looked.
 */
export function formatBalanceUsd(
  /**
   * Either the 18-decimal planck integer, or the HIP decimal string Rust
   * already formatted (`credits_hip` on the storage overview). The string is
   * parsed back to base units exactly rather than through `Number`, so the
   * two inputs cannot round to different cents.
   */
  balance: bigint | string | null | undefined,
): string {
  if (balance === null || balance === undefined) return "---";

  // A string may carry a sign (a balance can go below zero); the unit
  // parser reads unsigned amounts only, so the sign is taken off first.
  const text = typeof balance === "string" ? balance.trim() : null;
  const minus = text?.startsWith("-") ?? false;
  const unsigned = text === null ? null : parseUnitsToBase(minus ? text.slice(1) : text, 18);
  const planck =
    text === null ? (balance as bigint) : unsigned === null ? null : minus ? -unsigned : unsigned;
  // Unparseable is unknown, not zero, for the same reason as null.
  if (planck === null) return "---";

  // Exact cents, floored: a positive balance drops its part cent, and a
  // negative one goes down to the next cent rather than towards zero.
  let signedCents = (planck * HUNDRED) / PER_DOLLAR;
  if (planck < BigInt(0) && (planck * HUNDRED) % PER_DOLLAR !== BigInt(0)) {
    signedCents -= BigInt(1);
  }
  const negative = signedCents < BigInt(0);
  const cents = negative ? -signedCents : signedCents;
  const dollars = cents / HUNDRED;
  const remainder = cents % HUNDRED;

  return `${negative ? "-" : ""}$${group(dollars)}.${remainder
    .toString()
    .padStart(2, "0")}`;
}

/**
 * The same, for a balance a dialog already holds as dollars in a `number`
 * (`Number(planck) / 1e18`). Cut down to the cent like Drive web, with a
 * billionth of a dollar of slack so float noise (4.1 held as
 * 4.0999999999999996) does not cost a cent.
 */
export function formatBalanceUsdFromDollars(dollars: number | null | undefined): string {
  if (dollars === null || dollars === undefined || !Number.isFinite(dollars)) return "---";
  const cents = BigInt(Math.floor(dollars * 100 + 1e-9));
  return formatBalanceUsd(cents * (PER_DOLLAR / HUNDRED));
}
