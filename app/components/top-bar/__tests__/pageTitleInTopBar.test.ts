import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

import { REFERRALS_FEATURE_ENABLED, VM_FEATURE_ENABLED } from "@/app/lib/featureFlags";

/**
 * Every page names itself once, in the top bar (`DashboardTitleWrapper` →
 * `TopBarTitle`), and draws no title or subtitle in its body. Pages used to
 * draw a second, larger title with a subtitle under the top bar's, some of
 * them another name than the bar's ("Your Files" under "My Drive").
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

// Pages that still draw one. Nobody can reach them: VM and Referrals are each
// behind a flag that is off, and `/drive-plans` sends on to Plans & Billing.
const OUT_OF_REACH = [
  "components/page-sections/drive-plans/index.tsx",
  "components/page-sections/referrals/index.tsx",
  "components/vm/index.tsx",
];

describe("page titles", () => {
  it("are drawn in the top bar only, never in a page's body", () => {
    const importers = sourceFiles(appRoot)
      .filter((path) => importsInPageTitle(readFileSync(path, "utf8")))
      .map((path) => relative(appRoot, path).split(sep).join("/"))
      .sort();
    expect(importers).toEqual([...OUT_OF_REACH].sort());
  });

  // Turning one of these flags on puts a page with its own title and subtitle in
  // front of users again. Take the header out of that page first, then drop
  // it from OUT_OF_REACH.
  it("stay out of sight on the pages that still draw one", () => {
    expect(VM_FEATURE_ENABLED).toBe(false);
    expect(REFERRALS_FEATURE_ENABLED).toBe(false);
  });

  // The info icon belongs beside the name, in the top bar. The others here say
  // something about a part of a page: the ways to pay stand beside the plans,
  // and each Settings section has its own.
  it("carry the page's info icon with them, so no page draws its own", () => {
    const importers = sourceFiles(appRoot)
      .filter((path) => /from\s+["'][^"']*\/info-tooltip["']/.test(readFileSync(path, "utf8")))
      .map((path) => relative(appRoot, path).split(sep).join("/"))
      .sort();
    expect(importers).toEqual([
      "components/page-sections/billing/PaymentGuide.tsx",
      "components/page-sections/drive-plans/index.tsx",
      "components/top-bar/TopBarTitle.tsx",
      "(pages)/settings/page.tsx",
    ].sort());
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
