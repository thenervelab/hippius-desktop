import { describe, it, expect } from "vitest";
import { logsNotAttachedDescription } from "../logsNotAttached";

const STILL_CREATED =
  "Your ticket was created. You can attach the logs to a reply, or support will ask for them.";

describe("logsNotAttachedDescription", () => {
  it("says why when the server refused the file", () => {
    expect(
      logsNotAttachedDescription({
        kind: "Validation",
        message: "Unsupported file extension: .zip",
      })
    ).toBe(`Unsupported file extension: .zip. ${STILL_CREATED}`);
    expect(
      logsNotAttachedDescription({
        kind: "Validation",
        message: "Too many attachments on this ticket.",
      })
    ).toBe(`Too many attachments on this ticket. ${STILL_CREATED}`);
  });

  it("keeps the plain sentence for any other failure", () => {
    for (const error of [
      {
        kind: "Other",
        message: 'Upload failed (HTTP 500): {"detail":"Server error"}',
      },
      { kind: "Other", message: "Upload request failed: connection reset" },
      { kind: "RequestBlocked", message: "A security check blocked this." },
      { kind: "Validation", message: "" },
      { kind: "Validation", message: "<html><body>Bad Request</body></html>" },
      "Failed",
      null,
      undefined,
    ]) {
      expect(logsNotAttachedDescription(error)).toBe(STILL_CREATED);
    }
  });
});
