import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";

const failure = vi.hoisted(() => ({ error: null as unknown, refetch: vi.fn() }));

vi.mock("@/app/lib/hooks/api/useStorageOverview", () => ({
  useStorageOverview: () => ({
    data: undefined,
    isLoading: false,
    isError: true,
    error: failure.error,
    isFetching: false,
    refetch: failure.refetch,
  }),
}));

vi.mock("@/app/lib/hooks/api/useDriveSummaries", () => ({
  useFileTypeSummary: () => ({
    data: { images: 3, videos: 1, docs: 0, others: 0, total: 4 },
    isLoading: false,
    isError: false,
  }),
  useSourceSummary: () => ({
    data: { desktop: 4, console: 0, mobile: 0, other: 0, total: 4 },
    isLoading: false,
    isError: false,
  }),
}));

import StorageOverviewCard from "../storage-overview";

// The home storage card says why it has no figure, choosing its sentence by
// the error's kind, and never mistakes a failure for a real "0 B" or "no plan".
describe("the storage card when the overview fails", () => {
  it("asks the user to sign in again when the session was rejected", () => {
    failure.error = {
      kind: "SessionRejected",
      message: "Your session has expired. Sign in again to load this.",
    };
    render(<StorageOverviewCard />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load storage");
    expect(alert).toHaveTextContent("Your session has expired. Sign in again to load this.");
  });

  it("asks the user to unlock a locked keychain", () => {
    failure.error = {
      kind: "KeychainUnavailable",
      message: "Your system keychain is locked. Unlock it and try again.",
    };
    render(<StorageOverviewCard />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Your system keychain is locked. Unlock it and try again.",
    );
  });

  it("shows the generic sentence for any other failure, not a connection hint", () => {
    failure.error = { kind: "Api", message: "API error (HTTP 403): forbidden" };
    render(<StorageOverviewCard />);
    const alert = screen.getByRole("alert");
    expect(alert).toHaveTextContent("Couldn't load this right now. Try again later.");
    expect(alert).not.toHaveTextContent(/connection/i);
  });

  it("can be tried again from the card", () => {
    failure.error = { kind: "Api", message: "API error (HTTP 502)" };
    failure.refetch.mockReset().mockResolvedValue({});
    render(<StorageOverviewCard />);
    fireEvent.click(screen.getByRole("button", { name: "Refresh storage" }));
    expect(failure.refetch).toHaveBeenCalledTimes(1);
  });

  it("stays neutral through a boot-gap rejection mid account switch", () => {
    failure.error = { kind: "Auth", message: "Authentication error: No active account set" };
    render(<StorageOverviewCard />);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText("No storage available")).not.toBeInTheDocument();
  });
});
