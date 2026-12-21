import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const page = readFileSync(join(here, "../index.tsx"), "utf8")
  .replace(/\/\*[\s\S]*?\*\//g, "")
  .replace(/^\s*\/\/.*$/gm, "");

/**
 * Nothing on the home page is width-capped: the card row and the Files list
 * below it both run the full width of the page column.
 *
 * The row was capped when a single card sat in it and stretched into an
 * empty banner past about 700px. Split between two cards, each takes its
 * share of whatever the window gives, so the cap was holding the row
 * narrower than the page for a reason that had stopped applying.
 *
 * A page-wide cap on the WRAPPER is still wrong, and always was: it narrows
 * the Files list too, and that table spends real width on names.
 */
describe("the home page's width", () => {
  const caps = page.match(/max-w-\[[^\]]+\]/g) ?? [];

  it("caps nothing", () => {
    expect(caps).toHaveLength(0);
  });

  // Two equal halves of the whole row, so it fills the page rather than
  // leaving a margin the files table below it does not have.
  it("splits the card row in two", () => {
    const row = page.slice(
      page.lastIndexOf("<div", page.indexOf("<StorageOverviewCard")),
      page.indexOf("<StorageOverviewCard"),
    );
    expect(row).toMatch(/w-full/);
    expect(row).toContain("@3xl:grid-cols-2");
  });

  it("stacks the pair before it splits them", () => {
    const row = page.slice(
      page.lastIndexOf("<div", page.indexOf("<StorageOverviewCard")),
      page.indexOf("<StorageOverviewCard"),
    );
    expect(row).toMatch(/grid-cols-1[\s\S]{0,60}@3xl:grid-cols-2/);
  });

  it("does not cap the whole page column", () => {
    const wrapper = page.slice(
      page.indexOf("<DashboardTitleWrapper"),
      page.indexOf("<NoStoragePlanBanner"),
    );
    expect(wrapper).not.toMatch(/max-w-\[/);
    expect(wrapper).not.toContain("mx-auto");
  });

  it("does not cap the files block", () => {
    const files = page.slice(page.indexOf('id="files"'));
    expect(files).toContain("<OverviewFiles");
    expect(files).not.toMatch(/max-w-\[/);
  });
});

/**
 * The two Overview cards sit side by side: the grid stretches them to one
 * height, so they only read as a pair if neither opts out and both have the
 * same frame.
 */
describe("the Overview's two cards", () => {
  const read = (rel: string) =>
    readFileSync(join(here, rel), "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");

  const storage = read("../storage-overview/index.tsx");
  const sources = read("../UploadSources.tsx");

  it.each([["storage", storage], ["upload sources", sources]])("gives the %s card the shared frame", (_name, card) => {
    expect(card).toMatch(/"[^"]*flex-col[^"]* rounded-lg border border-drive-border [^"]*shadow-bevel"/);
    expect(card).not.toMatch(/self-start|items-start w-full/);
  });

  // One frame, one body: the grid gives them one height, and the same
  // paddings put the two rows of bars level.
  it("draws the two cards with the same frame and body", () => {
    const frame = (card: string) => card.match(/"flex w-full flex-col rounded-lg[^"]*"/)?.[0];
    const body = (card: string) => card.match(/"flex min-h-\[186px\][^"]*"/)?.[0];
    expect(frame(sources)).toBeDefined();
    expect(frame(sources)).toBe(frame(storage));
    expect(body(sources)).toBeDefined();
    expect(body(sources)).toBe(body(storage));
  });

  // The action sits on the figure's own line, which wraps when it has to.
  it("keeps the storage card's plan action beside the figure", () => {
    const row = storage.slice(storage.indexOf('data-testid="storage-usage-row"'), storage.lastIndexOf("<UsageBars"));
    expect(row).toContain("flex-wrap");
    expect(row).toContain("Manage");
    expect(row).toContain("Upgrade");
  });
});
