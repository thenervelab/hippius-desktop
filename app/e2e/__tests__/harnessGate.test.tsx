import React from "react";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

// The harnesses mount real app components; stand them in with markers so the
// test only asks whether the gate lets the harness mount at all.
vi.mock("@/components/page-sections/shares/insights/ShareInsightsSheet", () => ({
  default: () => <div data-testid="harness-mounted" />,
}));
vi.mock("@/components/page-sections/drive/ShareFileModal", () => ({ default: () => null }));
vi.mock("@/components/page-sections/drive/files-table/NameCell", () => ({ default: () => null }));
vi.mock("@/components/page-sections/settings/CaptureOptionsSetting", () => ({ default: () => null }));
vi.mock("@/app/lib/hooks/useSharedFiles", () => ({ useSharedFiles: () => undefined }));
vi.mock("@/app/lib/wallet-auth-context", () => ({
  WalletAuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));
vi.mock("@/app/(pages)/SyncStatusHandler", () => ({
  default: () => <div data-testid="harness-mounted" />,
}));

async function loadPage(route: "shots" | "sync-widget", flag: string | undefined) {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_E2E", flag as string);
  const mod =
    route === "shots"
      ? await import("../shots/page")
      : await import("../sync-widget/page");
  return mod.default;
}

afterEach(() => {
  vi.unstubAllEnvs();
  delete (window as { __shots?: unknown }).__shots;
  delete (window as { __e2ePushSyncFrame?: unknown }).__e2ePushSyncFrame;
  document.body.removeAttribute("data-shots-ready");
  document.body.removeAttribute("data-e2e-sync-ready");
});

describe.each(["shots", "sync-widget"] as const)("/e2e/%s gate", (route) => {
  it.each([undefined, "", "0", "true"])(
    "renders only the inert placeholder when NEXT_PUBLIC_E2E is %j",
    async (flag) => {
      const Page = await loadPage(route, flag);
      const { findByTestId, queryByTestId } = render(<Page />);
      expect(await findByTestId("e2e-disabled")).toBeTruthy();
      expect(queryByTestId("harness-mounted")).toBeNull();
      expect((window as { __shots?: unknown }).__shots).toBeUndefined();
      expect(
        (window as { __e2ePushSyncFrame?: unknown }).__e2ePushSyncFrame,
      ).toBeUndefined();
    },
  );

  it("mounts the harness under the e2e build flag", async () => {
    const Page = await loadPage(route, "1");
    const { findByTestId, queryByTestId } = render(<Page />);
    expect(await findByTestId("harness-mounted")).toBeTruthy();
    expect(queryByTestId("e2e-disabled")).toBeNull();
  });
});
