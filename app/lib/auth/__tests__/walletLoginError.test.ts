import { describe, it, expect } from "vitest";
import { CHALLENGE_REFUSED_MESSAGE, WALLET_VERIFICATION_REQUIRED, walletLoginErrorText } from "../walletLoginError";

describe("walletLoginErrorText", () => {
  it("shows the Rust verification message from an AppError", () => {
    const message = `${WALLET_VERIFICATION_REQUIRED}: update Hippius, or sign in at console.hippius.com.`;
    expect(walletLoginErrorText({ kind: "Other", message })).toBe(message);
  });

  it("shows the plain challenge-refused message for an AppError::Auth without the wire prefix", () => {
    expect(
      walletLoginErrorText({
        kind: "Auth",
        message: `Authentication error: ${CHALLENGE_REFUSED_MESSAGE}`,
      }),
    ).toBe(CHALLENGE_REFUSED_MESSAGE);
  });

  it("shows the plain challenge-refused message when unprefixed", () => {
    expect(walletLoginErrorText({ kind: "Other", message: CHALLENGE_REFUSED_MESSAGE })).toBe(CHALLENGE_REFUSED_MESSAGE);
    expect(walletLoginErrorText(CHALLENGE_REFUSED_MESSAGE)).toBe(CHALLENGE_REFUSED_MESSAGE);
  });

  it("keeps the generic text for any other login failure", () => {
    const generic = walletLoginErrorText({ kind: "Other", message: "Authentication failed (HTTP 401). Please try again." });
    expect(generic).toMatch(/^Invalid access key/);
    expect(walletLoginErrorText({ kind: "Other", message: "Invalid BIP-39 mnemonic: bad word" })).toBe(generic);
    expect(walletLoginErrorText({ kind: "Auth", message: "Authentication error: Something else" })).toBe(generic);
  });

  it("shows an Error's own message, as before", () => {
    expect(walletLoginErrorText(new Error("boom"))).toBe("boom");
  });
});
