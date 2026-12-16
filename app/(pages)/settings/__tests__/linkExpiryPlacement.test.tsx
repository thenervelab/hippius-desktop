import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@/app/lib/featureFlags", () => ({
  SCREEN_CAPTURE_ENABLED: true,
  VPN_FEATURE_ENABLED: false,
  API_TOKEN_FEATURE_ENABLED: false,
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams("section=sync"),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));
// The section's other rows have their own tests and their own IPC; only
// where the link-expiry row lands is under test here.
vi.mock("@/components/page-sections/settings/DeviceNameSetting", () => ({ default: () => null }));
vi.mock("@/components/page-sections/settings/MultiFolderSyncManager", () => ({ default: () => null }));
vi.mock("@/components/page-sections/settings/SkipTrashSetting", () => ({ default: () => null }));
vi.mock("@/components/page-sections/settings/FinderExtensionSetting", () => ({ default: () => null }));
vi.mock("@/components/page-sections/settings/CaptureSettings", () => ({ default: () => null }));

import SettingsPage from "../page";
import { captureSupportKnownAtom, captureSupportedAtom } from "@/app/lib/capture/captureFlow";

function renderSync(supported: boolean) {
  tauri.onInvoke("capture_get_options", () => ({ copyLink: true, linkExpiry: null, defaultLinkExpiry: "30d" }));
  const store = createStore();
  store.set(captureSupportKnownAtom, true);
  store.set(captureSupportedAtom, supported);
  render(
    <Provider store={store}>
      <SettingsPage />
    </Provider>,
  );
}

// F-31: the tray's Copy link and Insights' Create link make expiring links on
// every computer, so their lifetime must be choosable where Settings has no
// Screenshots & Recording section.
describe("where the link lifetime is chosen", () => {
  it("is under Sync & Storage where capture is not offered", async () => {
    renderSync(false);
    expect(await screen.findByRole("group", { name: "Links expire after" })).toBeInTheDocument();
  });

  it("is not repeated there where Screenshots & Recording has it", async () => {
    renderSync(true);
    // Let the options read settle before asserting nothing was drawn.
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByRole("group", { name: "Links expire after" })).toBeNull();
    expect(tauri.core.invoke).not.toHaveBeenCalledWith("capture_get_options", expect.anything());
  });
});
