import { describe, it, expect } from "vitest";
import {
  isExpectedNoSessionError,
  errorMessage,
  isLoadError,
  loadFailureCopy,
  loadFailureDetail,
  hasUserFacingCopy,
  userFacingErrorOr,
  GENERIC_LOAD_FAILURE,
  isRequestBlocked,
  plainErrorMessage,
} from "../errorUtils";

describe("errorMessage", () => {
  it("reads strings and {message} objects", () => {
    expect(errorMessage("boom")).toBe("boom");
    expect(errorMessage({ message: "nope" })).toBe("nope");
  });
});

describe("isExpectedNoSessionError", () => {
  it("treats the Rust AppError::Auth shape as expected (boot-gap)", () => {
    expect(
      isExpectedNoSessionError({ kind: "Auth", message: "No active account set" }),
    ).toBe(true);
  });

  // Auto-sync retry, credit notifications, the notification DB and the
  // recovery listener all rely on ANY `kind: "Auth"` being the quiet boot gap.
  it("keeps every Auth error quiet, whatever its message", () => {
    expect(
      isExpectedNoSessionError({
        kind: "Auth",
        message: "Authentication error: No authentication token found",
      }),
    ).toBe(true);
    expect(
      isExpectedNoSessionError({ kind: "Auth", message: "Authentication error: anything" }),
    ).toBe(true);
  });

  it("does not hide a rejected session or a locked keychain", () => {
    expect(isExpectedNoSessionError(SESSION_REJECTED)).toBe(false);
    expect(isExpectedNoSessionError(KEYCHAIN_UNAVAILABLE)).toBe(false);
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

// Wire shapes of `AppError::SessionRejected` / `AppError::KeychainUnavailable`
// (pinned on the Rust side by error.rs's serialization test).
const SESSION_REJECTED = {
  kind: "SessionRejected",
  message: "Your session has expired. Sign in again to load this.",
};
const KEYCHAIN_UNAVAILABLE = {
  kind: "KeychainUnavailable",
  message: "Your system keychain is locked. Unlock it and try again.",
};
// `AppError::ServiceUnavailable` from a listing that could not reach Hippius
// (`remote.rs`, `get_browse_page`).
const UNREACHABLE = {
  kind: "ServiceUnavailable",
  message: "Hippius can't be reached right now. Check your internet connection and try again.",
};

describe("isLoadError", () => {
  it("is false for a boot-gap rejection and true for a real failure", () => {
    expect(isLoadError(true, { kind: "Auth", message: "No active account set" })).toBe(false);
    expect(isLoadError(true, { kind: "NotReady", message: "x" })).toBe(false);
    expect(isLoadError(true, SESSION_REJECTED)).toBe(true);
    expect(isLoadError(true, UNREACHABLE)).toBe(true);
    expect(isLoadError(true, { kind: "Api", message: "API error (HTTP 502): x" })).toBe(true);
    expect(isLoadError(false, SESSION_REJECTED)).toBe(false);
  });
});

// Under a heading with its own Try again: Rust's words or nothing, never
// "Try again later" beside the button.
describe("loadFailureDetail", () => {
  it("keeps Rust's sentence for the actionable kinds", () => {
    expect(loadFailureDetail(SESSION_REJECTED)).toBe(SESSION_REJECTED.message);
    expect(loadFailureDetail(KEYCHAIN_UNAVAILABLE)).toBe(KEYCHAIN_UNAVAILABLE.message);
  });
  it("has no line for any other failure", () => {
    expect(loadFailureDetail({ kind: "Api", message: "API error (HTTP 502)" })).toBeNull();
    expect(loadFailureDetail(new Error("boom"))).toBeNull();
  });
});

describe("loadFailureCopy", () => {
  it("shows Rust's own copy for the actionable kinds", () => {
    expect(loadFailureCopy(SESSION_REJECTED)).toBe(SESSION_REJECTED.message);
    expect(loadFailureCopy(KEYCHAIN_UNAVAILABLE)).toBe(KEYCHAIN_UNAVAILABLE.message);
    expect(loadFailureCopy(UNREACHABLE)).toBe(UNREACHABLE.message);
  });

  it("chooses by kind, never by message text", () => {
    // A 403 or any other failure gets the generic sentence, even when its
    // body happens to talk about sessions.
    expect(
      loadFailureCopy({ kind: "Api", message: "API error (HTTP 403): session expired" }),
    ).toBe(GENERIC_LOAD_FAILURE);
    expect(loadFailureCopy({ kind: "Other", message: "boom" })).toBe(GENERIC_LOAD_FAILURE);
    expect(loadFailureCopy("Your session has expired.")).toBe(GENERIC_LOAD_FAILURE);
    expect(loadFailureCopy({ kind: "SessionRejected", message: "  " })).toBe(GENERIC_LOAD_FAILURE);
    expect(GENERIC_LOAD_FAILURE).not.toMatch(/connection/i);
  });

  it("only the actionable kinds carry user-facing copy", () => {
    expect(hasUserFacingCopy(SESSION_REJECTED)).toBe(true);
    expect(hasUserFacingCopy(KEYCHAIN_UNAVAILABLE)).toBe(true);
    expect(hasUserFacingCopy(UNREACHABLE)).toBe(true);
    expect(hasUserFacingCopy({ kind: "Auth", message: "x" })).toBe(false);
    expect(hasUserFacingCopy(null)).toBe(false);
  });
});

describe("userFacingErrorOr", () => {
  const FALLBACK = "Failed to open the payment page.";

  it("shows Rust's sentence for a refused payment link", () => {
    const refused = {
      kind: "UntrustedPaymentLink",
      message: "This payment page could not be verified as Stripe's, so it was not opened.",
    };
    expect(userFacingErrorOr(refused, FALLBACK)).toBe(refused.message);
  });

  it("keeps the caller's fallback for any other kind or a bare string", () => {
    expect(
      userFacingErrorOr({ kind: "Api", message: "API error (HTTP 502)" }, FALLBACK),
    ).toBe(FALLBACK);
    expect(userFacingErrorOr("UntrustedPaymentLink", FALLBACK)).toBe(FALLBACK);
    expect(userFacingErrorOr({ kind: "UntrustedPaymentLink", message: " " }, FALLBACK)).toBe(
      FALLBACK,
    );
  });
});

// The shape of the edge security check's refusal page, shortened.
const BLOCK_PAGE =
  '<!DOCTYPE html>\n<!--[if lt IE 7]> <html class="no-js ie6 oldie" lang="en-US"> <![endif]-->\n<head>\n<title>Attention Required! | Cloudflare</title>\n</head>\n<body><h1>Sorry, you have been blocked</h1></body></html>';

describe("isRequestBlocked", () => {
  it("reads Rust's RequestBlocked kind", () => {
    expect(isRequestBlocked({ kind: "RequestBlocked", message: "A security check blocked this request." })).toBe(true);
  });

  it("recognises a refusal page that arrived as error text", () => {
    expect(isRequestBlocked({ kind: "Api", message: `API error (HTTP 403): ${BLOCK_PAGE}` })).toBe(true);
    expect(isRequestBlocked(BLOCK_PAGE)).toBe(true);
  });

  it("leaves the API's own errors alone", () => {
    expect(isRequestBlocked({ kind: "Api", message: 'API error (HTTP 400): {"subject":["This field is required."]}' })).toBe(false);
    expect(isRequestBlocked({ kind: "Other", message: "No auth token found" })).toBe(false);
    expect(isRequestBlocked(null)).toBe(false);
  });
});

describe("plainErrorMessage", () => {
  const FALLBACK = "Failed to create ticket";

  it("never returns page markup", () => {
    expect(plainErrorMessage({ kind: "Api", message: `API error (HTTP 403): ${BLOCK_PAGE}` }, FALLBACK)).toBe(FALLBACK);
    expect(plainErrorMessage(`Upload failed (HTTP 502): <html><body>Bad gateway</body></html>`, FALLBACK)).toBe(FALLBACK);
  });

  it("falls back when there is no message", () => {
    expect(plainErrorMessage({}, FALLBACK)).toBe(FALLBACK);
    expect(plainErrorMessage({ kind: "Api", message: "  " }, FALLBACK)).toBe(FALLBACK);
  });

  it("keeps a plain message", () => {
    expect(plainErrorMessage({ kind: "Validation", message: "Invalid ticket ID" }, FALLBACK)).toBe("Invalid ticket ID");
  });
});
