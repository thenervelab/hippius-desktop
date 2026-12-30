import { describe, expect, it } from "vitest";

import { NO_PLAN_RETENTION_DAYS } from "../service-status/driveStatusBannerState";
import {
  blockedUploadInteraction,
  getUploadBlockDialogCopy,
} from "../uploadBlockCopy";

describe("getUploadBlockDialogCopy", () => {
  it("matches the no-plan banner: 30-day deletion, Subscribe", () => {
    const copy = getUploadBlockDialogCopy("no-plan");
    expect(copy.title).toBe("You don't have a subscription plan");
    expect(copy.description).toContain(`${NO_PLAN_RETENTION_DAYS} days`);
    expect(copy.description).toContain("permanently deleted");
    expect(copy.description).toContain("nothing new can be uploaded");
    expect(copy.primaryLabel).toBe("Subscribe");
    expect(copy.description).not.toMatch(/—/);
    expect(copy.description).not.toMatch(/\bstay available\b/);
  });

  it("matches the free over-quota banner: 30 days, then deleted, Upgrade", () => {
    const copy = getUploadBlockDialogCopy("over-capacity", "free", true);
    expect(copy.title).toBe("You're over your free storage");
    expect(copy.description).toBe(
      `Uploads are paused. You have ${NO_PLAN_RETENTION_DAYS} days to download files or pick a plan. After that, files over the free 10 GB are deleted.`,
    );
    expect(copy.primaryLabel).toBe("Upgrade");
    expect(copy.description).not.toMatch(/—|stay available/);
  });

  // Exactly full is not over: nothing is on the clock.
  it("words a full free storage without a deadline", () => {
    const copy = getUploadBlockDialogCopy("over-capacity", "free");
    expect(copy.title).toBe("Your free storage is full");
    expect(copy.description).toBe("Uploads are paused. Upgrade or free up space.");
    expect(copy.description).not.toContain("days");
  });

  it("matches the paid over-quota banner: files stay, Upgrade", () => {
    const copy = getUploadBlockDialogCopy("over-capacity", "subscription");
    expect(copy.title).toBe("You're over your plan's storage");
    expect(copy.description).toContain("files stay available");
    expect(copy.description).not.toContain("days");
    expect(copy.primaryLabel).toBe("Upgrade");
    expect(copy.description).not.toMatch(/—/);
  });
});

describe("blockedUploadInteraction", () => {
  it("disables toolbar buttons and context-menu items", () => {
    expect(blockedUploadInteraction("button")).toBe("disable");
    expect(blockedUploadInteraction("context-menu")).toBe("disable");
  });

  it("opens the dialog on drag-and-drop instead of uploading", () => {
    expect(blockedUploadInteraction("drag-drop")).toBe("show-dialog");
  });
});
