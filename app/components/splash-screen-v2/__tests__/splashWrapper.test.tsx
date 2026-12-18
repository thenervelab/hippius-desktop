import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { Provider, createStore } from "jotai";

// The pictures; only the order of things is tested here.
vi.mock("../LoadingScreen", () => ({ default: () => <div data-testid="splash" /> }));
vi.mock("../PixelateTransition", () => ({ default: () => null }));
vi.mock("../GrainTexture", () => ({ default: () => null }));
vi.mock("@/app/components/PageLoader", () => ({ default: () => <div data-testid="loader" /> }));

import SplashWrapper from "../index";
import {
  closeUpdateDialog,
  openUpdateDialog,
  updateCheckCompleteAtom,
} from "@/app/components/updater/updateStore";

const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function start({ updateChecked = true } = {}) {
  const store = createStore();
  store.set(updateCheckCompleteAtom, updateChecked);
  render(
    <Provider store={store}>
      <SplashWrapper>
        <p>The app</p>
      </SplashWrapper>
    </Provider>,
  );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  closeUpdateDialog();
  vi.useRealTimers();
});

describe("SplashWrapper", () => {
  it("mounts the app under the loader first, then takes the splash away", async () => {
    start();
    await advance(1500);
    expect(screen.queryByText("The app")).toBeNull();

    await advance(500);
    expect(screen.getByText("The app").parentElement).toHaveAttribute("aria-hidden", "true");
    expect(screen.getByTestId("loader")).toBeTruthy();

    await advance(1000);
    expect(screen.getByText("The app").parentElement).toHaveAttribute("aria-hidden", "false");
    expect(screen.queryByTestId("splash")).toBeNull();
  });

  it("does not let a slow update check hold the app back", async () => {
    start({ updateChecked: false });
    await advance(2500);
    expect(screen.queryByText("The app")).toBeNull();

    await advance(1500);
    await advance(1000);
    expect(screen.getByText("The app").parentElement).toHaveAttribute("aria-hidden", "false");
  });

  it("waits for an open update dialog, and goes on when it closes", async () => {
    start();
    act(() => openUpdateDialog());
    await advance(20_000);
    expect(screen.queryByText("The app")).toBeNull();

    act(() => closeUpdateDialog());
    await advance(8000);
    expect(screen.getByText("The app")).toBeTruthy();
  });

  it("keeps the app when the dialog is opened later", async () => {
    start();
    await advance(8000);
    await advance(2000);
    act(() => openUpdateDialog());
    await advance(1000);
    expect(screen.getByText("The app").parentElement).toHaveAttribute("aria-hidden", "false");
  });
});
