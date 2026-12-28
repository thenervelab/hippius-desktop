import { beforeEach, describe, expect, it, vi } from "vitest";
import { pageBeforeSettings, rememberPageBeforeSettings } from "../settingsReturn";

beforeEach(() => window.sessionStorage.clear());

describe("where Back in Settings goes", () => {
  it("is the last page before Settings, with its query", () => {
    rememberPageBeforeSettings("/files");
    rememberPageBeforeSettings("/shared-drives?openLabel=Docs");
    expect(pageBeforeSettings()).toBe("/shared-drives?openLabel=Docs");
  });

  // Switching sections, the bell's link and Cmd+, while Settings is open.
  it("is never Settings itself", () => {
    rememberPageBeforeSettings("/trash");
    rememberPageBeforeSettings("/settings");
    rememberPageBeforeSettings("/settings?section=security");
    expect(pageBeforeSettings()).toBe("/trash");
  });

  it("is the Overview when Settings was the first page", () => {
    expect(pageBeforeSettings()).toBe("/");
  });

  it("only ever opens a page of the app", () => {
    for (const href of ["https://example.com", "//example.com", "files"]) {
      window.sessionStorage.setItem("settings-return-to", href);
      expect(pageBeforeSettings()).toBe("/");
    }
  });

  it("is the Overview when storage is not available", () => {
    const read = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    expect(pageBeforeSettings()).toBe("/");
    read.mockRestore();
  });
});
