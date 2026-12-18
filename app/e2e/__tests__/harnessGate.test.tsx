import React from "react";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The harness mounts a real app component; a marker stands in for it, so the
// test only asks whether the gate lets the harness mount at all.
vi.mock("@/app/(pages)/SyncStatusHandler", () => ({
  default: () => <div data-testid="harness-mounted" />,
}));

async function loadPage(flag: string | undefined) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_E2E", flag as string);
  return (await import("../sync-widget/page")).default;
}

afterEach(() => {
  vi.unstubAllEnvs();
  delete (window as { __e2ePushSyncFrame?: unknown }).__e2ePushSyncFrame;
  document.body.removeAttribute("data-e2e-sync-ready");
});

describe("/e2e/sync-widget gate", () => {
  it.each([undefined, "", "0", "true"])(
    "renders only the inert placeholder when NEXT_PUBLIC_E2E is %j",
    async (flag) => {
      const Page = await loadPage(flag);
      const { findByTestId, queryByTestId } = render(<Page />);
      expect(await findByTestId("e2e-disabled")).toBeTruthy();
      expect(queryByTestId("harness-mounted")).toBeNull();
      expect(
        (window as { __e2ePushSyncFrame?: unknown }).__e2ePushSyncFrame,
      ).toBeUndefined();
    },
  );

  it("mounts the harness under the e2e build flag", async () => {
    const Page = await loadPage("1");
    const { findByTestId, queryByTestId } = render(<Page />);
    expect(await findByTestId("harness-mounted")).toBeTruthy();
    expect(queryByTestId("e2e-disabled")).toBeNull();
  });
});
