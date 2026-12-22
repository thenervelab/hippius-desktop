import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import type { ReactNode } from "react";
import { Provider, createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { dashboardPageHeaderAtom } from "@/components/dashboard-title-wrapper/dashboardAtoms";

const { openUrlMock } = vi.hoisted(() => ({ openUrlMock: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: openUrlMock }));

// Radix owns hover/focus visibility; rendering its slots inline puts the
// tooltip's guide in the document so its words can be read, as the
// InfoTooltip's own test does.
vi.mock("@radix-ui/react-tooltip", () => ({
  Provider: ({ children }: { children: ReactNode }) => children,
  Root: ({ children }: { children: ReactNode }) => children,
  Trigger: ({ children }: { children: ReactNode }) => children,
  Portal: ({ children }: { children: ReactNode }) => children,
  Content: ({ children }: { children: ReactNode }) => <div data-testid="tooltip">{children}</div>,
  Arrow: () => null,
}));

// The body reads plans, balances and history over IPC and has its own
// tests; only the page around it is under test here.
vi.mock("../BillingSections", () => ({
  default: () => <div data-testid="billing-sections" />,
}));

import Billing from "..";
import { BILLING_DOCS_URL } from "../billingDocs";
import PaymentGuide from "../PaymentGuide";
import { PAGE_INFO } from "@/components/dashboard-title-wrapper/pageInfo";

function renderPage() {
  const store = createStore();
  const view = render(
    <Provider store={store}>
      <Billing />
    </Provider>,
  );
  return { store, ...view };
}

beforeEach(() => openUrlMock.mockReset());

/**
 * Plans & Billing is a page of its own under the main sidebar, as in the
 * console. Inside Settings the top bar read "Settings" over it.
 */
describe("the Plans & Billing page", () => {
  it("names itself in the top bar as the sidebar does, not Settings", () => {
    const { store } = renderPage();
    expect(store.get(dashboardPageHeaderAtom).mainText).toBe("Plans & Billing");
  });

  it("gives the top bar back when it is left", () => {
    const { store, unmount } = renderPage();
    unmount();
    expect(store.get(dashboardPageHeaderAtom).mainText).not.toBe("Plans & Billing");
  });

  // The top bar says the name and what the page is, so the page starts with
  // the billing itself.
  it("draws no title or subtitle over the billing body", () => {
    const { store } = renderPage();
    expect(store.get(dashboardPageHeaderAtom).info).toEqual(PAGE_INFO.billing);
    expect(screen.getByRole("heading", { name: "Plans & Billing" })).toHaveClass("sr-only");
    expect(screen.queryByText(PAGE_INFO.billing.text)).toBeNull();
    expect(screen.getByTestId("billing-sections")).toBeInTheDocument();
  });
});

/** The guide behind the icon beside the plans. */
describe("the ways to pay for a plan", () => {
  const renderGuide = () => render(<PaymentGuide />);
  const tooltip = () => screen.getByTestId("tooltip");

  // It is about the plans, so it stands in their card's head.
  it("stands beside the plans", () => {
    const plans = readFileSync(resolve(process.cwd(), "app/components/page-sections/drive-plans/DrivePlansSection.tsx"), "utf8");
    expect(plans).toMatch(/Subscription plans\s*<\/p>\s*<PaymentGuide \/>/);
  });

  it("explains both ways to pay: by card, or from the account balance", () => {
    renderGuide();
    expect(tooltip()).toHaveTextContent("Two ways to pay for a storage plan");
    expect(tooltip()).toHaveTextContent(/By card:/);
    expect(tooltip()).toHaveTextContent(/From your account balance:/);
    expect(tooltip()).toHaveTextContent(/in dollars/);
  });

  // The balance is the account balance, in dollars, as on the console and
  // the balance card: "credits" asked the reader to learn an exchange rate.
  it("never speaks of credits, in the guide or the page's info", () => {
    renderGuide();
    expect(tooltip().textContent).not.toMatch(/credit/i);
    expect(PAGE_INFO.billing.text).not.toMatch(/credit/i);
  });

  // Plain punctuation: the tooltip is a short guide, and em dashes read as
  // an aside inside instructions.
  it("uses no em dashes", () => {
    renderGuide();
    expect(tooltip().textContent).not.toContain("—");
  });

  // Documentation opens in the user's browser through Tauri, never in the
  // app webview.
  it("links to the desktop billing docs, opened outside the app", () => {
    renderGuide();
    fireEvent.click(screen.getByRole("button", { name: "Learn More" }));
    expect(openUrlMock).toHaveBeenCalledWith(BILLING_DOCS_URL);
    expect(BILLING_DOCS_URL).toBe("https://docs.hippius.com/use/desktop/billing");
  });

  // The slug is owned by the docs site; if that repo is checked out beside
  // this one, keep the two in step.
  it("matches the slug the docs declare, when they are available", () => {
    const doc = resolve(process.cwd(), "../hippius-doc/docs/use/desktop/billing.md");
    if (!existsSync(doc)) return;
    expect(readFileSync(doc, "utf8")).toContain("slug: /use/desktop/billing");
  });
});
