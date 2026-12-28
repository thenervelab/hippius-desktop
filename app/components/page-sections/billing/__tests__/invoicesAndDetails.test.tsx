// The Invoices and Billing details tabs, with only Rust's answers stubbed.

import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const h = vi.hoisted(() => ({
  invoke: vi.fn(),
  save: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
  subscription: { data: { active: false } as unknown },
}));
vi.mock("@tauri-apps/api/core", () => ({ invoke: h.invoke }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: h.save }));
vi.mock("@tauri-apps/api/path", () => ({
  downloadDir: async () => "/Users/alex/Downloads",
  join: async (...parts: string[]) => parts.join("/"),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("sonner", () => ({ toast: h.toast }));
vi.mock("@/app/lib/wallet-auth-context", () => ({ useWalletAuth: () => ({ polkadotAddress: "5Account" }) }));
vi.mock("@/lib/hooks/api/useDriveSubscription", () => ({ useDriveSubscription: () => h.subscription }));

import Invoices from "../Invoices";
import BillingDetails, { SAVE_FAILED, profileAddress } from "../BillingDetails";

const INVOICE = {
  id: 7,
  number: "HIP-2026-0007",
  kind: "invoice",
  issued_at: "2026-12-01T00:00:00Z",
  currency: "USD",
  lines: [{ description: "Plus plan\nDec 1 to Dec 31" }],
  total: "7.00",
};
const PROFILE = {
  company_name: "Acme",
  address_line1: "Street 1",
  address_line2: "",
  city: "Berlin",
  postal_code: "10115",
  region: "",
  country: "DE",
  tax_id: "",
  billing_email: "",
  updated_at: null,
};

function routes(map: Record<string, (args: Record<string, unknown>) => unknown>) {
  h.invoke.mockImplementation(async (cmd: string, args: Record<string, unknown>) => {
    const route = map[cmd];
    if (!route) throw { kind: "Api", message: `unexpected ${cmd}` };
    return route(args);
  });
}

function renderWith(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{node}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  h.subscription.data = { active: false };
});

describe("the Invoices tab", () => {
  it("lists each invoice with its first line, total and Paid", async () => {
    routes({ get_invoices: () => ({ results: [INVOICE, { ...INVOICE, id: 8, number: "HIP-CN-1", kind: "credit_note", total: "7.00" }], count: 2 }) });
    renderWith(<Invoices />);
    expect(await screen.findByText("HIP-2026-0007")).toBeInTheDocument();
    expect(screen.getAllByText("Plus plan")).toHaveLength(2);
    expect(screen.getByText("$7.00")).toBeInTheDocument();
    expect(screen.getByText("-$7.00")).toBeInTheDocument();
    expect(screen.getByText("Paid")).toBeInTheDocument();
    expect(screen.getByText("Credit note")).toBeInTheDocument();
    expect(h.invoke).toHaveBeenCalledWith("get_invoices", { accountId: "5Account", page: 1, pageSize: 10 });
  });

  // The loading rows sit under the real headings, never where they will be.
  it("keeps its headings over the loading rows", () => {
    h.invoke.mockImplementation(() => new Promise(() => {}));
    renderWith(<Invoices />);
    const loading = screen.getByLabelText("Loading invoices");
    const headings = within(loading).getAllByRole("columnheader").map((th) => th.textContent);
    expect(headings).toEqual(["Invoice", "Item and period", "Amount", "Status", "PDF"]);
    // The loading rows are in the body, under the heading row.
    expect(loading.querySelectorAll("thead tr")).toHaveLength(1);
    expect(loading.querySelectorAll("tbody tr")).toHaveLength(4);
  });

  it("says when there are none yet", async () => {
    routes({ get_invoices: () => ({ results: [], count: 0 }) });
    renderWith(<Invoices />);
    expect(await screen.findByText("No invoices yet")).toBeInTheDocument();
  });

  it("saves a PDF where the dialog says, named for the invoice", async () => {
    routes({ get_invoices: () => ({ results: [INVOICE], count: 1 }), save_invoice_pdf: () => null });
    h.save.mockResolvedValue("/Users/alex/Downloads/HIP-2026-0007.pdf");
    renderWith(<Invoices />);
    fireEvent.click(await screen.findByRole("button", { name: "Download HIP-2026-0007 as PDF" }));
    await waitFor(() =>
      expect(h.invoke).toHaveBeenCalledWith("save_invoice_pdf", {
        accountId: "5Account",
        invoiceId: 7,
        destination: "/Users/alex/Downloads/HIP-2026-0007.pdf",
      }),
    );
    expect(h.save).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "/Users/alex/Downloads/HIP-2026-0007.pdf" }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalledWith("Saved HIP-2026-0007.pdf"));
  });

  it("downloads nothing when the save dialog is dismissed", async () => {
    routes({ get_invoices: () => ({ results: [INVOICE], count: 1 }) });
    h.save.mockResolvedValue(null);
    renderWith(<Invoices />);
    fireEvent.click(await screen.findByRole("button", { name: "Download HIP-2026-0007 as PDF" }));
    await waitFor(() => expect(h.save).toHaveBeenCalled());
    expect(h.invoke).not.toHaveBeenCalledWith("save_invoice_pdf", expect.anything());
  });

  it("says Rust's reason when the file cannot be written there", async () => {
    routes({
      get_invoices: () => ({ results: [INVOICE], count: 1 }),
      save_invoice_pdf: () => {
        throw { kind: "Validation", message: "A file already exists at /Users/alex/Downloads/HIP-2026-0007.pdf" };
      },
    });
    h.save.mockResolvedValue("/Users/alex/Downloads/HIP-2026-0007.pdf");
    renderWith(<Invoices />);
    fireEvent.click(await screen.findByRole("button", { name: "Download HIP-2026-0007 as PDF" }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalledWith(expect.stringContaining("already exists")));
  });
});

describe("the Billing details tab", () => {
  it("shows what invoices carry, and Not added for what is missing", async () => {
    routes({ get_billing_profile: () => PROFILE });
    renderWith(<BillingDetails />);
    const info = await screen.findByRole("region", { name: "Billing information" });
    expect(await within(info).findByText("Your account email")).toBeInTheDocument();
    expect(within(info).getByText("Street 1, Berlin 10115, DE")).toBeInTheDocument();
    expect(within(info).getByText("Not added")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Payment method" })).toHaveTextContent("No card saved");
  });

  it("shows the card a card plan renews from, with Replace card", async () => {
    h.subscription.data = {
      active: true,
      plan: "solo",
      funding: "card",
      card: { saved: { id: "c", brand: "visa", last4: "4242", exp: "04/29" }, next_charge: { date: null, credits: "4", covered_by_balance: false, topup_planned: true } },
    };
    routes({ get_billing_profile: () => PROFILE });
    renderWith(<BillingDetails />);
    expect(await screen.findByText("Visa •••• 4242")).toBeInTheDocument();
    expect(screen.getByText("Expires 04/29")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace card" })).toBeInTheDocument();
  });

  it("saves the details through Rust and says Rust's reason for a field it refuses", async () => {
    let saved: unknown = null;
    routes({
      get_billing_profile: () => PROFILE,
      update_billing_profile: (args) => {
        saved = args.profile;
        if ((args.profile as typeof PROFILE).country === "Germany") throw { kind: "Validation", message: "Choose a country from the list." };
        return args.profile;
      },
    });
    renderWith(<BillingDetails />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    const dialog = screen.getByRole("dialog", { name: "Invoice details" });
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Country code" }), { target: { value: "Germany" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("Choose a country from the list.");
    expect((saved as typeof PROFILE).country).toBe("Germany");

    fireEvent.change(within(dialog).getByRole("textbox", { name: "Country code" }), { target: { value: "FR" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(h.toast.success).toHaveBeenCalled());
  });

  it("says its own sentence when saving fails otherwise", async () => {
    routes({
      get_billing_profile: () => PROFILE,
      update_billing_profile: () => {
        throw { kind: "Api", message: "API error (HTTP 500): boom" };
      },
    });
    renderWith(<BillingDetails />);
    fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(SAVE_FAILED);
  });

  it("writes an address without empty parts", () => {
    expect(profileAddress({ ...PROFILE, address_line1: "", city: "", postal_code: "", country: "" })).toBeNull();
  });
});
