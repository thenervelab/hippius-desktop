import { describe, it, expect } from "vitest";
import {
  isExpectedNoSessionError,
  isSessionAuthError,
  getSessionAuthErrorMessage,
  errorMessage,
} from "../errorUtils";

const INDEXER_REJECTED_ERROR = {
  kind: "Auth",
  message:
    "Authentication error: The indexer did not accept this session. Please sign out and sign back in.",
};

const NO_STORED_TOKEN_ERROR = {
  kind: "Auth",
  message:
    "Authentication error: No API token stored for this session. Please sign in again.",
};

describe("errorMessage", () => {
  it("reads strings and {message} objects", () => {
    expect(errorMessage("boom")).toBe("boom");
    expect(errorMessage({ message: "nope" })).toBe("nope");
  });
});

describe("isExpectedNoSessionError", () => {
  it("treats boot-gap Rust AppError::Auth shapes as expected", () => {
    expect(
      isExpectedNoSessionError({
        kind: "Auth",
        message: "No active account set",
      }),
    ).toBe(true);
    expect(
      isExpectedNoSessionError({
        kind: "Auth",
        message: "Authentication error: No active account set",
      }),
    ).toBe(true);
    expect(
      isExpectedNoSessionError({
        kind: "Auth",
        message:
          "Authentication error: Requested account is not the active session account",
      }),
    ).toBe(true);
  });

  it("does NOT hide rejected-session or missing-token Auth errors", () => {
    expect(isExpectedNoSessionError(INDEXER_REJECTED_ERROR)).toBe(false);
    expect(isExpectedNoSessionError(NO_STORED_TOKEN_ERROR)).toBe(false);
    expect(
      isExpectedNoSessionError({
        kind: "Auth",
        message: "Authentication error: Sign in again to continue.",
      }),
    ).toBe(false);
  });

  it("treats NotReady kinds as expected", () => {
    expect(isExpectedNoSessionError({ kind: "NotReady", message: "x" })).toBe(true);
  });

  it("treats the bare empty-object boot rejection as expected", () => {
    expect(isExpectedNoSessionError({})).toBe(true);
  });

  it("treats null/undefined rejections as expected", () => {
    expect(isExpectedNoSessionError(null)).toBe(true);
    expect(isExpectedNoSessionError(undefined)).toBe(true);
  });

  it("matches no-session / account-transition messages regardless of shape", () => {
    expect(isExpectedNoSessionError("No active account set")).toBe(true);
    expect(isExpectedNoSessionError("Requested account is not the active session account")).toBe(true);
    expect(isExpectedNoSessionError({ message: "wallet not ready" })).toBe(true);
  });

  it("does NOT swallow genuine errors", () => {
    expect(
      isExpectedNoSessionError({ kind: "Database", message: "no such table: notifications" }),
    ).toBe(false);
    expect(isExpectedNoSessionError("disk full")).toBe(false);
    expect(isExpectedNoSessionError({ kind: "Hcfs", message: "500 from server" })).toBe(false);
    // A refused sign-in challenge is a real failure the user must see.
    expect(
      isExpectedNoSessionError({
        kind: "ChallengeRefused",
        message: "Sign-in couldn't be completed. Please try again later.",
      }),
    ).toBe(false);
  });
});

describe("isSessionAuthError", () => {
  it("identifies rejected-session and missing-token Auth errors", () => {
    expect(isSessionAuthError(INDEXER_REJECTED_ERROR)).toBe(true);
    expect(isSessionAuthError(NO_STORED_TOKEN_ERROR)).toBe(true);
  });

  it("returns false for boot-gap Auth errors and non-Auth errors", () => {
    expect(
      isSessionAuthError({
        kind: "Auth",
        message: "Authentication error: No active account set",
      }),
    ).toBe(false);
    expect(
      isSessionAuthError({
        kind: "Auth",
        message:
          "Authentication error: Requested account is not the active session account",
      }),
    ).toBe(false);
    expect(isSessionAuthError({ kind: "Api", message: "HTTP 403" })).toBe(false);
    expect(isSessionAuthError({ kind: "NotReady", message: "x" })).toBe(false);
    expect(isSessionAuthError("some string")).toBe(false);
    expect(isSessionAuthError(null)).toBe(false);
  });
});

describe("getSessionAuthErrorMessage", () => {
  it("strips the Rust Authentication error prefix", () => {
    expect(getSessionAuthErrorMessage(INDEXER_REJECTED_ERROR)).toBe(
      "The indexer did not accept this session. Please sign out and sign back in.",
    );
  });

  it("falls back to a clear re-login sentence for blank messages", () => {
    expect(getSessionAuthErrorMessage({ kind: "Auth", message: "Authentication error:   " })).toBe(
      "Your session was not accepted. Please sign out and sign back in.",
    );
  });
});
