import { afterEach, describe, expect, it } from "vitest";

import { isOtherModalOpen } from "../isOtherModalOpen";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("isOtherModalOpen", () => {
  it("is false on a bare page", () => {
    expect(isOtherModalOpen(document)).toBe(false);
  });

  it("is true while an open dialog such as the file viewer is up", () => {
    document.body.innerHTML = '<div role="dialog" data-state="open"></div>';
    expect(isOtherModalOpen(document)).toBe(true);
  });

  it("is true for an alert dialog and for another aria-modal", () => {
    document.body.innerHTML = '<div role="alertdialog" data-state="open"></div>';
    expect(isOtherModalOpen(document)).toBe(true);
    document.body.innerHTML = '<div aria-modal="true"></div>';
    expect(isOtherModalOpen(document)).toBe(true);
  });

  it("is true while a menu is open, so a shortcut does not open behind it", () => {
    document.body.innerHTML = '<div role="menu"></div>';
    expect(isOtherModalOpen(document)).toBe(true);
  });

  it("ignores a closed dialog", () => {
    document.body.innerHTML = '<div role="dialog" data-state="closed"></div>';
    expect(isOtherModalOpen(document)).toBe(false);
  });

  it("does not count the search palette against itself", () => {
    document.body.innerHTML = '<div role="dialog" aria-modal="true" data-search-palette=""></div>';
    expect(isOtherModalOpen(document)).toBe(false);
  });
});
