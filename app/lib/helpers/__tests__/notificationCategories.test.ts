import { describe, it, expect } from "vitest";
import { notificationCategoryLabel } from "../notificationCategories";

describe("notificationCategoryLabel", () => {
  it("surfaces the 'Files' category as 'Drive'", () => {
    expect(notificationCategoryLabel("Files")).toBe("Drive");
  });

  it("surfaces the 'Credits' category as 'Account balance'", () => {
    expect(notificationCategoryLabel("Credits")).toBe("Account balance");
  });

  it("shows a Title Case name in sentence case", () => {
    expect(notificationCategoryLabel("Link Activity")).toBe("Link activity");
    expect(notificationCategoryLabel("Link activity")).toBe("Link activity");
  });

  it("returns the category key unchanged when it has no display override", () => {
    expect(notificationCategoryLabel("Hippius")).toBe("Hippius");
  });
});
