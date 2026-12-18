import { beforeEach, describe, expect, it } from "vitest";

import { lastUploadDrive, menuUploadDrive, rememberUploadDrive } from "../lastUploadDrive";

beforeEach(() => window.localStorage.clear());

describe("the drive last uploaded to", () => {
  it("is remembered for the account that used it", () => {
    rememberUploadDrive("5Account", "work");
    expect(lastUploadDrive("5Account")).toBe("work");
    rememberUploadDrive("5Account", "Photos");
    expect(lastUploadDrive("5Account")).toBe("Photos");
  });

  it("means nothing to another account, or to no account", () => {
    rememberUploadDrive("5Account", "work");
    expect(lastUploadDrive("5Other")).toBeNull();
    expect(lastUploadDrive(null)).toBeNull();
  });

  it("keeps the last one when an upload names no drive", () => {
    rememberUploadDrive("5Account", "work");
    rememberUploadDrive("5Account", null);
    expect(lastUploadDrive("5Account")).toBe("work");
  });

  it("reads nothing from a broken entry", () => {
    window.localStorage.setItem("hippius:last-upload-drive", "{not json");
    expect(lastUploadDrive("5Account")).toBeNull();
  });
});

describe("menuUploadDrive", () => {
  it("opens on the last drive while it can still take files", () => {
    expect(menuUploadDrive("work", ["default", "work"], [])).toBe("work");
    expect(menuUploadDrive("Photos", ["default"], ["Photos"])).toBe("Photos");
  });

  it("leaves the choice to the dialog otherwise", () => {
    expect(menuUploadDrive(null, ["default"], ["Photos"])).toBeNull();
    expect(menuUploadDrive("Old", ["default"], ["Photos"])).toBeNull();
  });
});
