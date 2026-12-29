import { describe, it, expect } from "vitest";
import { CHALLENGE_REFUSED_KIND, WALLET_VERIFICATION_REQUIRED, walletLoginErrorText } from "../walletLoginError";

const REFUSED_COPY = "Sign-in couldn't be completed. Please try again later.";

describe("walletLoginErrorText", () => {
  it("shows the Rust verification message from an AppError", () => {
    const message = `${WALLET_VERIFICATION_REQUIRED}: update Hippius, or sign in at drive.hippius.com.`;
    expect(walletLoginErrorText({ kind: "Other", message })).toBe(message);
  });

  it("shows the Rust copy of a refused challenge, matched on its kind", () => {
    expect(walletLoginErrorText({ kind: CHALLENGE_REFUSED_KIND, message: REFUSED_COPY })).toBe(REFUSED_COPY);
  });

  it("does not match a refused challenge on its text alone", () => {
    expect(walletLoginErrorText({ kind: "Other", message: REFUSED_COPY })).toMatch(/^That access key didn't work/);
    expect(walletLoginErrorText(REFUSED_COPY)).toMatch(/^That access key didn't work/);
  });

  it("keeps the generic text for any other login failure", () => {
    const generic = walletLoginErrorText({ kind: "Other", message: "Authentication failed (HTTP 401). Please try again." });
    expect(generic).toMatch(/^That access key didn't work/);
    expect(walletLoginErrorText({ kind: "Other", message: "Invalid BIP-39 mnemonic: bad word" })).toBe(generic);
    expect(walletLoginErrorText({ kind: "Auth", message: "Authentication error: Something else" })).toBe(generic);
  });

  it("shows an Error's own message, as before", () => {
    expect(walletLoginErrorText(new Error("boom"))).toBe("boom");
  });
});
