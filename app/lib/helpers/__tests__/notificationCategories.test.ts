import { describe, it, expect } from "vitest";
import { notificationCategoryLabel } from "../notificationCategories";

describe("notificationCategoryLabel", () => {
  it("surfaces the 'Files' category as 'Drive'", () => {
    expect(notificationCategoryLabel("Files")).toBe("Drive");
  });

  it("surfaces the 'Credits' category as 'Account Balance'", () => {
    expect(notificationCategoryLabel("Credits")).toBe("Account Balance");
  });

  it("returns the category key unchanged when it has no display override", () => {
    expect(notificationCategoryLabel("Hippius")).toBe("Hippius");
  });
});
