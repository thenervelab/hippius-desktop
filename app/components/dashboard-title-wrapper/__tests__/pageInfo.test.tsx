import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { render } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";

import DashboardTitleWrapper from "..";
import { dashboardPageHeaderAtom } from "../dashboardAtoms";
import { PAGE_INFO, trashInfo, type PageInfo } from "../pageInfo";

const DOCS_ORIGIN = "https://docs.hippius.com";

/** The docs pages the app's source links to by hand, without their section. */
const docsPagesInApp = () =>
  readdirSync("app", { recursive: true, encoding: "utf8" })
    .filter((file) => /\.tsx?$/.test(file) && !file.includes("__tests__") && !file.includes(".test."))
    .flatMap((file) => readFileSync(join("app", file), "utf8").match(/https:\/\/docs\.hippius\.com\/use\/[\w/-]+/g) ?? []);

describe("the page info", () => {
  // The number of days is the server's. Saying 30 before it answered would be
  // wrong on a server that keeps items for another time.
  it("says how long Trash keeps items only once the server has said", () => {
    expect(trashInfo(null).text).toBe("Deleted files and folders wait here. Restore puts them back where they were.");
    expect(trashInfo(14).text).toContain("deleted forever after 14 days.");
  });

  // The slugs are owned by the docs repo, and a page's file path is not its
  // address: checked when that repo is beside this one. A section is linked by
  // the id its heading declares, which outlives a change of its words.
  it("links only to pages and sections the docs have", () => {
    const docs = resolve(process.cwd(), "../hippius-doc/docs");
    if (!existsSync(docs)) return;
    const targets = new Set(
      readdirSync(docs, { recursive: true, encoding: "utf8" })
        .filter((file) => /\.mdx?$/.test(file))
        .flatMap((file) => {
          const page = readFileSync(join(docs, file), "utf8");
          const slug = page.match(/^slug: (.+)$/m)?.[1].trim();
          return slug ? [slug, ...[...page.matchAll(/^#+ .*\{#(.+)\}$/gm)].map(([, id]) => `${slug}#${id}`)] : [];
        }),
    );
    const links = [
      ...Object.values<PageInfo>(PAGE_INFO).flatMap(({ learnMoreUrl }) => learnMoreUrl ?? []),
      ...docsPagesInApp(),
    ];
    expect(links.filter((url) => !targets.has(url.replace(DOCS_ORIGIN, "")))).toEqual([]);
  });
});

describe("DashboardTitleWrapper", () => {
  // Trash builds its info while it renders, so it is a new object each time.
  it("sets the title again only when the words change", () => {
    const store = createStore();
    const page = (days: number) => (
      <Provider store={store}>
        <DashboardTitleWrapper mainText="Trash" info={trashInfo(days)}>
          page
        </DashboardTitleWrapper>
      </Provider>
    );
    const { rerender, unmount } = render(page(30));
    const changed = vi.fn();
    store.sub(dashboardPageHeaderAtom, changed);

    rerender(page(30));
    expect(changed).not.toHaveBeenCalled();

    rerender(page(14));
    expect(store.get(dashboardPageHeaderAtom).info?.text).toContain("14 days");

    unmount();
    expect(store.get(dashboardPageHeaderAtom).info).toBeUndefined();
  });
});
