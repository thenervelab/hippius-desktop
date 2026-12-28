import { describe, it, expect } from "vitest";
import { isNavItemActive, navSections } from "../NavData";

// Which sidebar entry looks selected. Only the most specific one does, and
// `alsoActiveOn` lets an entry stay selected on a page it is the home of
// (Shared stays on while the Links tab, /shares, is open).
describe("isNavItemActive", () => {
  it("matches an item's own path and the routes below it", () => {
    const item = { path: "/files" };
    expect(isNavItemActive(item, "/files")).toBe(true);
    expect(isNavItemActive(item, "/files/projects")).toBe(true);
    expect(isNavItemActive(item, "/files-old")).toBe(false);
    expect(isNavItemActive(item, "/trash")).toBe(false);
  });

  it("keeps home active on / only", () => {
    const home = { path: "/" };
    expect(isNavItemActive(home, "/")).toBe(true);
    expect(isNavItemActive(home, "/files")).toBe(false);
  });

  it("stays active on the routes in alsoActiveOn and below them", () => {
    const item = { path: "/shared-drives", alsoActiveOn: ["/shares"] };
    expect(isNavItemActive(item, "/shared-drives")).toBe(true);
    expect(isNavItemActive(item, "/shares")).toBe(true);
    expect(isNavItemActive(item, "/shares/abc")).toBe(true);
    expect(isNavItemActive(item, "/sharesx")).toBe(false);
  });

  it("is not active when one of its sub-items is", () => {
    const item = {
      path: "/billing",
      alsoActiveOn: ["/plans"],
      subMenuItems: [{ label: "History", path: "/billing/history" }],
    };
    expect(isNavItemActive(item, "/billing")).toBe(true);
    expect(isNavItemActive(item, "/billing/history")).toBe(false);
  });

  it("keeps the real Shared entry selected on the links page", () => {
    const shared = navSections
      .flatMap((s) => s.items)
      .find((i) => i.alsoActiveOn?.includes("/shares"));
    expect(shared?.label).toBe("Shared");
    expect(isNavItemActive(shared!, "/shares")).toBe(true);
    expect(isNavItemActive(shared!, shared!.path)).toBe(true);
  });
});
