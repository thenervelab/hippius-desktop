import { describe, it, expect } from "vitest";
import { notificationCategoryDescription, notificationCategoryLabel } from "../notificationCategories";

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

describe("notificationCategoryDescription", () => {
  it("replaces a line that only repeats the name", () => {
    expect(notificationCategoryDescription("Credits", "Notifications for credits")).toBe("Low balance warnings and top ups.");
    expect(notificationCategoryDescription("Link Activity", "Notifications for links")).toBe("New views on your share links.");
  });

  it("leaves out a repeating line for a category with no line of its own", () => {
    expect(notificationCategoryDescription("Storage", "Notifications for storage")).toBeNull();
    expect(notificationCategoryDescription("Storage", "")).toBeNull();
  });

  it("keeps any other stored text", () => {
    expect(notificationCategoryDescription("Chat", "Desktop notifications for new team chat messages and mentions")).toBe(
      "Desktop notifications for new team chat messages and mentions",
    );
  });
});
