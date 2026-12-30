// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";

import SyncAnnouncer, { getSyncPhase } from "../SyncAnnouncer";

const NONE = { isRetrying: false, hasFailed: false, isDone: false, isPreparing: false };

describe("getSyncPhase", () => {
  it("reads the panel's states in the title's order", () => {
    expect(getSyncPhase(NONE)).toBe("running");
    expect(getSyncPhase({ ...NONE, isPreparing: true })).toBe("preparing");
    expect(getSyncPhase({ ...NONE, isDone: true, isPreparing: true })).toBe("done");
    expect(getSyncPhase({ ...NONE, hasFailed: true, isDone: true })).toBe("failed");
    expect(getSyncPhase({ ...NONE, isRetrying: true, hasFailed: true })).toBe("retrying");
  });
});

describe("SyncAnnouncer", () => {
  it("is a polite live region that is empty until after it mounts", async () => {
    render(<SyncAnnouncer phase="running" text="Uploading 12 files" />);
    const region = screen.getByRole("status");
    expect(region).toHaveAttribute("aria-live", "polite");
    await waitFor(() => expect(region).toHaveTextContent("Uploading 12 files"));
  });

  it("says nothing new while the step stays the same, and speaks when it changes", async () => {
    const { rerender } = render(<SyncAnnouncer phase="running" text="Uploading 12 files" />);
    const region = screen.getByRole("status");
    await waitFor(() => expect(region).toHaveTextContent("Uploading 12 files"));

    rerender(<SyncAnnouncer phase="running" text="Uploading 13 files" />);
    expect(region).toHaveTextContent("Uploading 12 files");

    rerender(<SyncAnnouncer phase="failed" text="3 files failed" />);
    await waitFor(() => expect(region).toHaveTextContent("3 files failed"));
  });
});
