// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

import FilesLoadError from "../FilesLoadError";

// What a remote listing rejects with when Hippius could not be reached
// (`AppError::ServiceUnavailable`, `remote.rs`).
const UNREACHABLE = {
  kind: "ServiceUnavailable",
  message: "Hippius can't be reached right now. Check your internet connection and try again.",
};

describe("FilesLoadError", () => {
  it("says why the files did not load when Rust names the cause", () => {
    render(<FilesLoadError error={UNREACHABLE} onRetry={() => {}} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Couldn't load your files right now.");
    expect(screen.getByText(UNREACHABLE.message)).toBeInTheDocument();
  });

  it("shows no raw transport text for any other failure", () => {
    render(<FilesLoadError error={{ kind: "Hcfs", message: "HCFS client error: browse request failed" }} onRetry={() => {}} />);
    expect(screen.queryByText(/HCFS client error/)).toBeNull();
  });

  it("tries again", () => {
    const onRetry = vi.fn();
    render(<FilesLoadError error={UNREACHABLE} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
