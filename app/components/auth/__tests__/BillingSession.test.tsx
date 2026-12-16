import { beforeEach, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

const wallet = vi.hoisted(() => ({
  value: { isAuthenticated: false, polkadotAddress: null as string | null },
}));
vi.mock("@/lib/wallet-auth-context", () => ({ useWalletAuth: () => wallet.value }));
const invoke = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import BillingSession from "../BillingSession";

const signIn = (polkadotAddress: string | null) => {
  wallet.value = { isAuthenticated: polkadotAddress !== null, polkadotAddress };
};

beforeEach(() => {
  invoke.mockClear();
  signIn(null);
});

it("asks for every account that signs in, not only the first since the app started", () => {
  const view = render(<BillingSession />);
  expect(invoke).not.toHaveBeenCalled();

  for (const account of ["5First", null, "5Second"]) {
    signIn(account);
    view.rerender(<BillingSession />);
  }
  expect(invoke.mock.calls).toEqual([
    ["ensure_billing_auth", { accountId: "5First" }],
    ["ensure_billing_auth", { accountId: "5Second" }],
  ]);
});
