import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const readCode = (rel: string) =>
  readFileSync(join(here, rel), "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

/**
 * The page is laid out as Drive web's Storage & Plan: usage and balance in
 * one row, two thirds and one third, then the plans, then the payments.
 */
describe("the Storage & Plan page's order", () => {
  const sections = readCode("../BillingSections.tsx");

  it("puts usage beside the balance, above the plans, and the payments last", () => {
    const usage = sections.indexOf("<UsageCard />");
    const balance = sections.indexOf("<BalanceCard />");
    const plans = sections.indexOf("<DrivePlansSection");
    const payments = sections.indexOf("<PaymentsCard");
    expect(usage).toBeGreaterThan(-1);
    expect(usage).toBeLessThan(balance);
    // The row is handed to the plans section as its summary, so it renders
    // above the plans, under anything the account must act on.
    expect(sections).toMatch(/summary=\{[\s\S]*<UsageCard \/>[\s\S]*<BalanceCard \/>/);
    expect(plans).toBeLessThan(payments);
  });

  it("splits the row two to one, with room for the balance, and stacks before it squeezes", () => {
    expect(sections).toMatch(/grid-cols-1[\s\S]{0,40}@3xl:grid-cols-\[minmax\(0,2fr\)_minmax\(300px,1fr\)\]/);
  });

  it("gives the payments card Drive web's three tabs", () => {
    expect(sections).toMatch(/<PaymentsCard[\s\S]*value: "invoices"[\s\S]*value: "details"/);
  });

  it("keeps the old cards off the page", () => {
    expect(sections).not.toContain("CreditsWidget");
    expect(sections).not.toContain("NextChargeCard");
    expect(sections).not.toContain("TaoDepositWidget");
  });
});
