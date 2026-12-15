// Settings shows this account's full address and its invite-key fingerprint:
// the two an owner approving an invitation to this account is asked to check.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import "@testing-library/jest-dom";

const ownInviteKeyMock = vi.fn();
vi.mock("@/app/lib/tauri/sharedDrives", () => ({
  ownInviteKey: (...a: unknown[]) => ownInviteKeyMock(...a),
}));

import InviteKeySection from "../InviteKeySection";
import { syncRequiresReauthAtom } from "@/app/lib/global-atoms/unpinAtoms";

const ACCOUNT = "5EPCUjPxiHAcNooYipQFWr9NmmXJKpNG5RhcntXwbtUySrgH";

describe("InviteKeySection", () => {
  beforeEach(() => ownInviteKeyMock.mockReset());

  it("shows the full account and the key fingerprint", async () => {
    ownInviteKeyMock.mockResolvedValue({ account: ACCOUNT, fingerprint: "1a2b 3c4d 5e6f 7a8b" });
    render(<InviteKeySection />);
    expect(await screen.findByTestId("own-account")).toHaveTextContent(ACCOUNT);
    expect(screen.getByTestId("own-key-fingerprint")).toHaveTextContent("1a2b 3c4d 5e6f 7a8b");
  });

  it("asks for an unlock when the key cannot be derived", async () => {
    ownInviteKeyMock.mockResolvedValue({ account: ACCOUNT });
    render(<InviteKeySection />);
    expect(await screen.findByTestId("own-key-fingerprint")).toHaveTextContent("Unlock the app to show it");
  });

  it("shows the fingerprint once the app unlocks, without leaving Settings", async () => {
    const store = createStore();
    store.set(syncRequiresReauthAtom, true);
    ownInviteKeyMock.mockResolvedValueOnce({ account: ACCOUNT });
    render(
      <Provider store={store}>
        <InviteKeySection />
      </Provider>,
    );
    expect(await screen.findByTestId("own-key-fingerprint")).toHaveTextContent("Unlock the app to show it");

    ownInviteKeyMock.mockResolvedValueOnce({ account: ACCOUNT, fingerprint: "1a2b 3c4d 5e6f 7a8b" });
    act(() => store.set(syncRequiresReauthAtom, false));
    await waitFor(() => expect(screen.getByTestId("own-key-fingerprint")).toHaveTextContent("1a2b 3c4d 5e6f 7a8b"));
    expect(ownInviteKeyMock).toHaveBeenCalledTimes(2);
  });
});
