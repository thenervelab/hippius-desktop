// The one-time notice after an update turned Open at login on for this
// computer. Rust decides whether it is owed and hands it out once; the
// component only shows it, with a way to Settings.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";

import OpenAtLoginNotice, { OPEN_AT_LOGIN_NOTICE_LINE, OPEN_AT_LOGIN_NOTICE_TITLE } from "../OpenAtLoginNotice";
import { settingSpotlightAtom } from "@/components/page-sections/settings/search/settingsSearchState";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const toastMock = vi.hoisted(() => vi.fn());
vi.mock("sonner", () => ({ toast: toastMock }));

const pushMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: pushMock }) }));

function renderNotice() {
  const store = createStore();
  render(
    <Provider store={store}>
      <OpenAtLoginNotice />
    </Provider>,
  );
  return store;
}

describe("OpenAtLoginNotice", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    toastMock.mockReset();
    pushMock.mockReset();
  });

  it("shows the notice when Rust says it is owed, and Settings opens the row", async () => {
    invokeMock.mockResolvedValue(true);
    const store = renderNotice();

    await waitFor(() => expect(toastMock).toHaveBeenCalledTimes(1));
    expect(invokeMock).toHaveBeenCalledWith("take_open_at_login_notice");
    const [title, options] = toastMock.mock.calls[0];
    expect(title).toBe(OPEN_AT_LOGIN_NOTICE_TITLE);
    expect(options.description).toBe(OPEN_AT_LOGIN_NOTICE_LINE);

    options.action.onClick();
    expect(pushMock).toHaveBeenCalledWith("/settings?section=general");
    expect(store.get(settingSpotlightAtom)?.id).toBe("open-at-login");
  });

  it("shows nothing when nothing is owed", async () => {
    invokeMock.mockResolvedValue(false);
    renderNotice();
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    await Promise.resolve();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("shows nothing on an older backend", async () => {
    invokeMock.mockRejectedValue(new Error("command take_open_at_login_notice not found"));
    renderNotice();
    await waitFor(() => expect(invokeMock).toHaveBeenCalled());
    await Promise.resolve();
    expect(toastMock).not.toHaveBeenCalled();
  });

  it("never uses a dash in what it says", () => {
    for (const text of [OPEN_AT_LOGIN_NOTICE_TITLE, OPEN_AT_LOGIN_NOTICE_LINE]) {
      expect(text).not.toMatch(/[\u2013\u2014]/);
    }
  });
});
