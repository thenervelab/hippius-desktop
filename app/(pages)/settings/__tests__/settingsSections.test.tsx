import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";

const nav = vi.hoisted(() => ({ search: "" }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(nav.search),
}));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
vi.mock("@/app/lib/featureFlags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/featureFlags")>()),
  SCREEN_CAPTURE_ENABLED: true,
  VPN_FEATURE_ENABLED: true,
  API_TOKEN_FEATURE_ENABLED: true,
}));
const platform = vi.hoisted(() => ({ mac: true }));
vi.mock("@/app/lib/utils/isMacPlatform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/utils/isMacPlatform")>()),
  isMacPlatform: () => platform.mac,
}));
// Each block has its own tests and its own IPC; which ones a section holds,
// and in what order, is what matters here.
const block = vi.hoisted(() => (name: string) => ({ default: () => <p data-testid="block">{name}</p> }));
vi.mock("@/components/page-sections/settings/AppearanceSettings", () => block("theme"));
vi.mock("@/components/page-sections/settings/SkipTrashSetting", () => block("trash"));
vi.mock("@/components/page-sections/settings/LinkExpirySetting", () => block("links"));
vi.mock("@/components/page-sections/settings/FinderExtensionSetting", () => block("finder"));
vi.mock("@/components/page-sections/settings/DeviceNameSetting", () => block("this computer"));
vi.mock("@/components/page-sections/settings/NotificationSection", () => block("notifications"));
vi.mock("@/components/page-sections/settings/MultiFolderSyncManager", () => block("folders"));
vi.mock("@/components/page-sections/settings/CaptureSettings", () => block("capture"));
vi.mock("@/components/page-sections/settings/AccountAddressSetting", () => block("address"));
vi.mock("@/components/page-sections/settings/RecoveryPhraseSettings", () => block("security"));
vi.mock("@/components/page-sections/settings/devices/DevicesSettings", () => block("devices"));
vi.mock("@/components/page-sections/settings/ReleaseChannelSettings", () => block("updates"));
vi.mock("@/components/page-sections/settings/CustomizeRPC", () => block("network"));
vi.mock("@/components/page-sections/settings/ApiTokenSection", () => block("api token"));
vi.mock("@/components/page-sections/settings/VPNSettings", () => block("vpn"));
vi.mock("@/components/dashboard-title-wrapper/ProfileCard", () => ({ default: () => null }));

import SettingsPage from "../page";
import { settingsNavItems } from "@/app/components/sidebar/SettingsSidebar";
import { captureSupportKnownAtom, captureSupportedAtom } from "@/app/lib/capture/captureFlow";

function open(search: string) {
  nav.search = search;
  const store = createStore();
  store.set(captureSupportKnownAtom, true);
  store.set(captureSupportedAtom, true);
  render(
    <Provider store={store}>
      <SettingsPage />
    </Provider>,
  );
}

const blocks = () => screen.getAllByTestId("block").map((b) => b.textContent);

beforeEach(() => {
  platform.mac = true;
});

describe("the Settings page", () => {
  it.each(settingsNavItems.map((i) => [i.section, i.label]))(
    "heads %s with its sidebar name and draws something under it",
    (section, label) => {
      open(`section=${section}`);
      expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(label);
      expect(blocks().length).toBeGreaterThan(0);
    },
  );

  // "Skip Trash when deleting" sat under pages of drives, where nobody found
  // it. It is second on the first screen, as in the web Drive.
  it("opens on General, with the everyday choices in order", () => {
    open("");
    expect(blocks()).toEqual(["theme", "trash", "links", "finder", "this computer"]);
  });

  it("offers Finder on a Mac only", () => {
    platform.mac = false;
    open("");
    expect(blocks()).toEqual(["theme", "trash", "links", "this computer"]);
  });

  // The address moved here from the account menu, as on the Drive web app.
  it("puts the account address first in Security", () => {
    open("section=security");
    expect(blocks()).toEqual(["address", "security"]);
  });

  it("keeps only the folders in Synced folders", () => {
    open("section=sync");
    expect(blocks()).toEqual(["folders"]);
  });

  it.each([
    ["appearance", "General"],
    ["customize-rpc", "Network"],
    ["wallets", "General"],
  ])("opens the old %s address on %s", (section, title) => {
    open(`section=${section}`);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(title);
  });
});
