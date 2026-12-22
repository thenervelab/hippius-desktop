import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { REFERRALS_FEATURE_ENABLED, VM_FEATURE_ENABLED } from "@/app/lib/featureFlags";

/**
 * Every page names itself once, in the top bar (`DashboardTitleWrapper` →
 * `TopBarTitle`), and draws no title or subtitle in its body. Overview and
 * My Drive used to draw a second, larger title with a subtitle under the top
 * bar's, which made them the only two pages that looked different.
 *
 * The two in-page title headers are what drew it, so the guard is on who
 * imports them.
 */

const here = dirname(fileURLToPath(import.meta.url));
const appRoot = join(here, "../../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === "__tests__") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

// `ui/page-header` and `home/PageHeader`, by alias or by relative path.
const importsInPageTitle = (src: string) =>
  /from\s+["'](?:[^"']*\/ui\/page-header|[^"']*\/home\/PageHeader|\.\/PageHeader)["']/.test(src);

// Pages that still draw one, each unreachable while its flag is off.
const BEHIND_A_FLAG = [
  "components/vm/index.tsx",
  "components/page-sections/referrals/index.tsx",
];

describe("page titles", () => {
  it("are drawn in the top bar only, never in a page's body", () => {
    const importers = sourceFiles(appRoot)
      .filter((path) => importsInPageTitle(readFileSync(path, "utf8")))
      .map((path) => relative(appRoot, path).split(sep).join("/"))
      .sort();
    expect(importers).toEqual([...BEHIND_A_FLAG].sort());
  });

  // Turning one of these on puts a page with its own title and subtitle in
  // front of users again. Take the header out of that page first, then drop
  // it from BEHIND_A_FLAG.
  it("stay out of sight on the pages that still draw one", () => {
    expect(VM_FEATURE_ENABLED).toBe(false);
    expect(REFERRALS_FEATURE_ENABLED).toBe(false);
  });

  // The info icon belongs beside the name, in the top bar. My Drive and Shared
  // each drew their own in the page, in two places and two looks. The ways to
  // pay are about the plans they stand beside, not about the page.
  it("carry the page's info icon with them, so no page draws its own", () => {
    const importers = sourceFiles(appRoot)
      .filter((path) => /from\s+["'][^"']*\/info-tooltip["']/.test(readFileSync(path, "utf8")))
      .map((path) => relative(appRoot, path).split(sep).join("/"))
      .sort();
    expect(importers).toEqual([
      "components/page-sections/billing/PaymentGuide.tsx",
      "components/page-sections/referrals/index.tsx",
      "components/top-bar/TopBarTitle.tsx",
    ]);
  });

  // The scan is only as good as its pattern: it must see the imports the
  // allowed pages actually write.
  it("are recognised however the header is imported", () => {
    expect(importsInPageTitle('import PageHeader from "@/components/ui/page-header";')).toBe(true);
    expect(importsInPageTitle('import PageHeader from "@/components/page-sections/home/PageHeader";')).toBe(true);
    expect(importsInPageTitle('import PageHeader from "./PageHeader";')).toBe(true);
    expect(importsInPageTitle('import TopBarTitle from "./TopBarTitle";')).toBe(false);
  });
});
