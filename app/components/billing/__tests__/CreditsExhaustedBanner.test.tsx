// Top up on the out-of-balance banner opens Storage & Plan in the app, where
// the Account Balance card tops up, instead of sending the person to the web.

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
const openUrl = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));

import CreditsExhaustedBanner from "../CreditsExhaustedBanner";
import { creditsExhaustedAtom } from "@/lib/store/syncAtoms";
import { BILLING_ROUTE } from "@/lib/routes";

function renderBanner() {
  const store = createStore();
  store.set(creditsExhaustedAtom, { label: "default", balanceCents: 50, requiredCents: 400, fileCount: 2 });
  render(
    <Provider store={store}>
      <CreditsExhaustedBanner />
    </Provider>,
  );
  return store;
}

beforeEach(() => vi.clearAllMocks());

describe("CreditsExhaustedBanner", () => {
  it("says what is waiting and what it needs", () => {
    renderBanner();
    expect(screen.getByText("2 files waiting. This needs $4.00 and you have $0.50.")).toBeInTheDocument();
  });

  it("opens Storage & Plan in the app on Top up, never the browser", () => {
    renderBanner();
    fireEvent.click(screen.getByRole("button", { name: "Top up" }));
    expect(push).toHaveBeenCalledWith(BILLING_ROUTE);
    expect(openUrl).not.toHaveBeenCalled();
  });

  it("goes away when dismissed", () => {
    const store = renderBanner();
    fireEvent.click(screen.getByRole("button", { name: /Dismiss/ }));
    expect(store.get(creditsExhaustedAtom)).toBeNull();
  });
});
