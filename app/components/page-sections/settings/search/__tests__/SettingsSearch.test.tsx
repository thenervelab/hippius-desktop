import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import { useRef } from "react";

const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: nav.replace, push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(""),
}));
vi.mock("@/app/lib/utils/isMacPlatform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/utils/isMacPlatform")>()),
  isMacPlatform: () => true,
}));

import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { sidebarCollapsedAtom } from "@/components/sidebar/sideBarAtoms";
import SettingsSearchField, { isSettingsSearchShortcut } from "../SettingsSearchField";
import SettingsSearchResults from "../SettingsSearchResults";
import { settingSpotlightAtom, settingsSearchQueryAtom } from "../settingsSearchState";
import { SPOTLIGHT_MS, spotlightSetting, useSettingSpotlight } from "../useSettingSpotlight";

function setup(collapsed = false) {
  const store = createStore();
  store.set(sidebarCollapsedAtom, collapsed);
  store.set(serverCapabilitiesAtom, { drive_trash: true } as never);
  render(
    <Provider store={store}>
      <SettingsSearchField />
      <SettingsSearchResults />
    </Provider>,
  );
  return store;
}

const field = () => screen.getByRole("combobox", { name: "Search settings" });

beforeEach(() => {
  nav.replace.mockReset();
});

describe("the Settings search field", () => {
  it("lists what matches, by section, with the typed word marked", () => {
    setup();
    fireEvent.change(field(), { target: { value: "password" } });
    const list = screen.getByRole("listbox", { name: "Settings that match" });
    expect(list).toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Security" })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /Unlock password/ })).toBeInTheDocument();
    expect(screen.getAllByText("password", { selector: "mark" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("status")).toHaveTextContent(/settings match “password”/);
    expect(field()).toHaveAttribute("aria-expanded", "true");
  });

  it("says in one line when nothing matches", () => {
    setup();
    fireEvent.change(field(), { target: { value: "zzqq" } });
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.getAllByText("No settings match “zzqq”.").length).toBeGreaterThan(0);
  });

  it("moves through results with the arrows and opens one with Enter", () => {
    const store = setup();
    fireEvent.change(field(), { target: { value: "password" } });
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    expect(field()).toHaveAttribute("aria-activedescendant", options[0].id);

    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    // Not past the last one.
    for (let i = 0; i < 10; i++) fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(screen.getAllByRole("option").at(-1)).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(field(), { key: "ArrowUp" });

    const picked = screen.getAllByRole("option").find((o) => o.getAttribute("aria-selected") === "true")!;
    const id = picked.id.replace("settings-search-option-", "");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(nav.replace).toHaveBeenCalledWith("/settings?section=security");
    expect(store.get(settingSpotlightAtom)?.id).toBe(id);
    // The search is done: the field is empty and the section comes back.
    expect(store.get(settingsSearchQueryAtom)).toBe("");
  });

  it("opens a result with a click, in its own section", () => {
    const store = setup();
    fireEvent.change(field(), { target: { value: "delete" } });
    fireEvent.click(screen.getByRole("option", { name: /Skip Trash when deleting/ }));
    expect(nav.replace).toHaveBeenCalledWith("/settings?section=general");
    expect(store.get(settingSpotlightAtom)?.id).toBe("skip-trash");
  });

  it("clears on Escape, then leaves the field on a second Escape", () => {
    setup();
    field().focus();
    fireEvent.change(field(), { target: { value: "dark" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(field()).toHaveValue("");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(field()).not.toHaveFocus();
  });

  it("clears from its X button", () => {
    setup();
    fireEvent.change(field(), { target: { value: "dark" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(field()).toHaveValue("");
  });

  it("takes the focus on Cmd K, and leaves Cmd F to the top bar's file search", () => {
    setup();
    const f = fireEvent.keyDown(window, { key: "f", metaKey: true });
    expect(f).toBe(true);
    expect(field()).not.toHaveFocus();
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    expect(field()).toHaveFocus();
  });

  it("unfolds a folded sidebar to search", () => {
    const store = setup(true);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Search settings" }));
    expect(store.get(sidebarCollapsedAtom)).toBe(false);
    expect(field()).toHaveFocus();
  });

  it("ends the search when Settings closes", () => {
    const store = createStore();
    const { unmount } = render(
      <Provider store={store}>
        <SettingsSearchField />
      </Provider>,
    );
    fireEvent.change(field(), { target: { value: "dark" } });
    unmount();
    expect(store.get(settingsSearchQueryAtom)).toBe("");
  });
});

describe("the shortcut", () => {
  it("is Cmd K on a Mac and Ctrl K elsewhere, nothing else", () => {
    const k = { key: "k", metaKey: false, ctrlKey: false, altKey: false, shiftKey: false };
    expect(isSettingsSearchShortcut({ ...k, metaKey: true }, true)).toBe(true);
    expect(isSettingsSearchShortcut({ ...k, ctrlKey: true }, true)).toBe(false);
    expect(isSettingsSearchShortcut({ ...k, ctrlKey: true }, false)).toBe(true);
    expect(isSettingsSearchShortcut({ ...k, key: "f", metaKey: true }, true)).toBe(false);
    expect(isSettingsSearchShortcut({ ...k, metaKey: true, shiftKey: true }, true)).toBe(false);
  });
});

describe("arriving at the row", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("scrolls to the row, lights it for a moment and focuses its control", () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div data-setting-id="theme"><p>Theme</p><button>Dark</button></div>';
    const row = document.querySelector<HTMLElement>("[data-setting-id]")!;
    row.scrollIntoView = vi.fn();
    spotlightSetting(row);
    expect(row.scrollIntoView).toHaveBeenCalledWith(expect.objectContaining({ block: "center" }));
    expect(row).toHaveAttribute("data-search-hit");
    expect(screen.getByRole("button", { name: "Dark" })).toHaveFocus();
    vi.advanceTimersByTime(SPOTLIGHT_MS);
    expect(row).not.toHaveAttribute("data-search-hit");
  });

  it("focuses the chosen one of a set of choices", () => {
    document.body.innerHTML =
      '<div data-setting-id="countdown"><button aria-pressed="false">None</button><button aria-pressed="true">3 seconds</button></div>';
    spotlightSetting(document.querySelector<HTMLElement>("[data-setting-id]")!);
    expect(screen.getByRole("button", { name: "3 seconds" })).toHaveFocus();
  });

  it("focuses the row itself when it has no control", () => {
    document.body.innerHTML = '<div data-setting-id="note"><p>Read only</p></div>';
    const row = document.querySelector<HTMLElement>("[data-setting-id]")!;
    spotlightSetting(row);
    expect(row).toHaveAttribute("tabindex", "-1");
    expect(row).toHaveFocus();
  });

  it("waits for a row that is drawn later, then lights it once", async () => {
    const store = createStore();
    store.set(settingSpotlightAtom, { id: "late", at: 1 });
    function Page({ show }: { show: boolean }) {
      const ref = useRef<HTMLDivElement>(null);
      useSettingSpotlight(ref, true);
      return <div ref={ref}>{show && <div data-setting-id="late">Late row</div>}</div>;
    }
    const { rerender } = render(
      <Provider store={store}>
        <Page show={false} />
      </Provider>,
    );
    await act(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    expect(store.get(settingSpotlightAtom)).not.toBeNull();
    rerender(
      <Provider store={store}>
        <Page show />
      </Provider>,
    );
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(screen.getByText("Late row")).toHaveAttribute("data-search-hit");
    expect(store.get(settingSpotlightAtom)).toBeNull();
  });
});
