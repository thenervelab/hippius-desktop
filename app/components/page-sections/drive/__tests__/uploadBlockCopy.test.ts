import { describe, expect, it } from "vitest";

import {
  blockedUploadInteraction,
  getUploadBlockDialogCopy,
} from "../uploadBlockCopy";

describe("getUploadBlockDialogCopy", () => {
  it("matches the no-plan banner: read-only after 90 days, nothing deleted, Subscribe", () => {
    const copy = getUploadBlockDialogCopy("no-plan");
    expect(copy.title).toBe("You don't have a subscription plan");
    expect(copy.description).toBe(
      "Your account has no storage, so nothing new can be uploaded until you subscribe. After 90 days without a plan, your drive becomes read-only. Your files are not deleted.",
    );
    expect(copy.description).not.toMatch(/permanently deleted/);
    expect(copy.primaryLabel).toBe("Subscribe");
    expect(copy.description).not.toMatch(/—/);
    expect(copy.description).not.toMatch(/\bstay available\b/);
  });

  it("matches the free over-quota banner: read-only after 14 days, nothing deleted, Upgrade", () => {
    const copy = getUploadBlockDialogCopy("over-capacity", "free", true);
    expect(copy.title).toBe("You're over your free storage");
    expect(copy.description).toBe(
      "Uploads are paused. 14 days after your plan ends, your drive becomes read-only until you free up space or pick a plan. Your files are not deleted.",
    );
    expect(copy.primaryLabel).toBe("Upgrade");
    expect(copy.description).not.toMatch(/\u2014|\u2013|stay available|are deleted/);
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
