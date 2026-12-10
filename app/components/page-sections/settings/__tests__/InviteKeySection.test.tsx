// Settings shows this account's full address and its invite-key fingerprint:
// the two an owner approving an invitation to this account is asked to check.

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const ownInviteKeyMock = vi.fn();
vi.mock("@/app/lib/tauri/sharedDrives", () => ({
  ownInviteKey: (...a: unknown[]) => ownInviteKeyMock(...a),
}));

import InviteKeySection from "../InviteKeySection";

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
});
