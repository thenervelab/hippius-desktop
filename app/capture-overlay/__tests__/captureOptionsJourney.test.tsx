/**
 * Journey: Settings and the capture bar change the capture options at the
 * same time, and neither undoes the other.
 *
 * Mounts the REAL Settings capture tab and the REAL overlay page (the bar)
 * together over ONE `makeTauriMock`. Its `capture_set_options` does what
 * Rust does (`bar::CaptureOptionsPatch` merged into what is stored under one
 * lock, a `seq` per save, `capture_options_changed` sent before the reply),
 * so each page's own handling of saves, replies and events is what is under
 * test. Rust's half is `src-tauri/tests/capture_options_journey.rs`.
 *
 * The bar opens while Settings is saving, so its first copy predates the
 * saves (the case a stale copy came from): the overlay's context read is
 * answered with what was stored when it was asked.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import "@testing-library/jest-dom";
import { Provider, createStore } from "jotai";
import type { CaptureOptions, CaptureOverlayContext, CaptureSavedOptions, CaptureSurfaces } from "@/app/lib/tauri/capture";
import type { ServerCapabilities } from "@/app/lib/tauri/shares";

const tauri = await vi.hoisted(async () => {
  const { makeTauriMock } = await import("@/app/lib/test-utils/tauriMock");
  return makeTauriMock();
});
vi.mock("@tauri-apps/api/core", () => tauri.core);
vi.mock("@tauri-apps/api/event", () => tauri.event);
vi.mock("@/app/lib/featureFlags", () => ({ SCREEN_CAPTURE_ENABLED: true }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/app/lib/capture/shortcutLabel", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/lib/capture/shortcutLabel")>()),
  isMacPlatform: () => true,
}));

import CaptureOverlayPage from "../page";
import CaptureSettings from "@/components/page-sections/settings/CaptureSettings";
import LinkExpirySetting from "@/components/page-sections/settings/LinkExpirySetting";
import {
  captureRecordingAtom,
  captureRecordingNoteAtom,
  captureSupportedAtom,
  captureSurfacesAtom,
} from "@/app/lib/capture/captureFlow";
import { serverCapabilitiesAtom } from "@/app/lib/global-atoms/sharesAtoms";

const STORED: CaptureOptions = {
  timerSecs: 0,
  microphone: false,
  microphoneDevice: null,
  screen: true,
  camera: false,
  cameraDevice: null,
  cameraSize: "small",
  showClicks: false,
  systemAudio: false,
  lastKind: "recording",
  lastMode: "area",
  copyLink: true,
  openLink: true,
  chatPreview: true,
  linkInsights: true,
  recordCountdownSecs: 3,
  linkExpiry: null,
  defaultLinkExpiry: "30d",
};

const MAC: CaptureSurfaces = {
  selection: "overlay",
  modes: { screenshot: ["area", "window", "screen"], recording: ["area", "window", "screen"] },
  screenshotTimer: true,
  recordCountdown: true,
  systemAudio: true,
  microphoneUnavailableMessage: null,
  continuityHint: null,
  shortcut: { supported: true, via: "plugin", unavailableMessage: null, command: null },
  recordShortcut: { supported: true, via: "plugin", unavailableMessage: null, command: null },
  systemPickerNote: null,
  linuxSession: null,
};

/** The overlay's context for a recording, around `options`. */
const context = (options: CaptureOptions): CaptureOverlayContext => ({
  mode: "area",
  displayId: 1,
  kind: "recording",
  windows: [],
  hostsBar: true,
  options,
  countdownSecs: options.recordCountdownSecs,
  recordingAvailable: true,
  recordingUnavailable: null,
  recordingUnavailableMessage: null,
  microphoneAvailable: true,
  showClicksAvailable: true,
  selection: "overlay",
  modes: MAC.modes,
  screenshotTimer: true,
  recordCountdown: true,
  systemAudio: true,
  microphoneUnavailableMessage: null,
  continuityHint: null,
  shortcut: { supported: true, via: "plugin", unavailableMessage: null },
  systemPickerNote: null,
  linuxSession: null,
  cameraOnlyAvailable: true,
  cameraFilmed: true,
  destination: { label: "Work", displayName: "Work" },
  pending: { target: "area", displayId: 1, rect: { x: 100, y: 100, width: 400, height: 300 } },
  instant: false,
  panel: false,
  frozen: false,
});

let stored: CaptureOptions;
let seq: number;
let confirm: Mock;
/** Answers the overlay's context read with what was stored when it asked. */
let openBar: () => void;

/** Rust's `capture_set_options`: merge, number, announce, reply. */
function rustSave(args: unknown): CaptureSavedOptions {
  const patch = (args as { options: Partial<CaptureOptions> }).options;
  const rustOwn = new Set(["lastKind", "lastMode", "defaultLinkExpiry"]);
  for (const [key, value] of Object.entries(patch)) {
    if (!rustOwn.has(key)) (stored as unknown as Record<string, unknown>)[key] = value;
  }
  const saved = { options: { ...stored }, countdownSecs: stored.recordCountdownSecs, cameraFilmed: true, seq: ++seq };
  // Sent while the save holds the lock, so before the reply.
  void tauri.emitEvent("capture_options_changed", saved);
  return saved;
}

function mountBoth() {
  tauri.onInvoke("capture_get_options", () => ({ ...stored }));
  tauri.onInvoke("capture_set_options", rustSave);
  tauri.onInvoke("capture_overlay_context", () => {
    const asked = context({ ...stored });
    return new Promise((resolve) => {
      openBar = () => resolve(asked);
    });
  });
  // Settings' other rows.
  tauri.onInvoke("share_switches_in_plan", () => true);
  tauri.onInvoke("capture_get_shortcut", () => ({ accelerator: null, defaultAccelerator: "CommandOrControl+Shift+2" }));
  tauri.onInvoke("capture_drive_status", () => ({ state: "needsSetup", suggested: { path: "/x", place: "Documents" }, waiting: 0 }));
  tauri.onInvoke("capture_editor_save_preference", () => "ask");
  // The bar's other calls.
  tauri.onInvoke("capture_camera_context", () => ({
    shape: null,
    hidden: false,
    deviceId: null,
    deviceName: null,
    size: "small",
    recording: false,
    cameraFilmed: true,
    recorderOwnsCamera: false,
  }));
  tauri.onInvoke("capture_refresh_windows", () => []);
  tauri.onInvoke("capture_cameras", () => []);
  tauri.onInvoke("capture_microphones", () => []);
  tauri.onInvoke("capture_set_pending", () => null);
  tauri.onInvoke("capture_hold_bar", () => null);
  tauri.onInvoke("capture_cancel", () => null);
  tauri.onInvoke("capture_confirm", (args) => confirm(args));
  tauri.onInvoke("capture_mic_meter_start", () => 1);
  tauri.onInvoke("capture_mic_meter_stop", () => null);
  tauri.onInvoke("capture_check_recording_start", () => null);
  tauri.onInvoke("capture_free_plan_notice", () => null);
  tauri.onInvoke("capture_plan_status", () => ({ state: "ready", message: null, action: null }));

  const store = createStore();
  store.set(captureSupportedAtom, true);
  store.set(captureRecordingAtom, true);
  store.set(captureRecordingNoteAtom, null);
  store.set(captureSurfacesAtom, MAC);
  store.set(serverCapabilitiesAtom, { shares: true, share_insights: false } as ServerCapabilities);
  render(
    <>
      <section aria-label="Settings">
        <Provider store={store}>
          <LinkExpirySetting />
          <CaptureSettings />
        </Provider>
      </section>
      <CaptureOverlayPage />
    </>,
  );
}

const settings = () => within(screen.getByRole("region", { name: "Settings" }));
const sentOptions = () =>
  vi.mocked(tauri.core.invoke).mock.calls.filter(([c]) => c === "capture_set_options").map(([, a]) => (a as { options: unknown }).options);

beforeEach(() => {
  tauri.reset();
  stored = { ...STORED };
  seq = 0;
  confirm = vi.fn(() => new Promise(() => undefined));
  window.history.replaceState({}, "", "/capture-overlay?display=1");
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Settings and the capture bar save the same options", () => {
  it("keeps Settings' lifetime through the bar's toggles, and the bar follows Settings' countdown", async () => {
    mountBoth();

    // 1. Settings: links expire after 7 days.
    const lifetime = await settings().findByRole("group", { name: "Links expire after" });
    fireEvent.click(within(lifetime).getByRole("button", { name: "7 days" }));
    await waitFor(() => expect(stored.linkExpiry).toBe("7d"));

    // The bar finishes opening on the copy it asked for before those saves.
    await act(async () => openBar());
    fireEvent.click(await screen.findByRole("button", { name: /Options/ }));

    // 2. The bar toggles chat preview, then Copy link: each sent alone.
    fireEvent.click(await screen.findByRole("menuitemcheckbox", { name: "Show a preview in chats" }));
    await waitFor(() => expect(stored.chatPreview).toBe(false));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Copy a share link after capture" }));
    await waitFor(() => expect(stored.copyLink).toBe(false));
    expect(screen.getByRole("menuitemradio", { name: "3 seconds" })).toHaveAttribute("aria-checked", "true");
    // Settings hears the bar's toggles only through `capture_options_changed`.
    await waitFor(() =>
      expect(settings().getByRole("switch", { name: "Show a preview in chats" })).toHaveAttribute("aria-checked", "false"),
    );
    expect(settings().getByRole("switch", { name: "Copy a share link after capture" })).toHaveAttribute("aria-checked", "false");

    // Settings then changes the countdown while the bar is up: the bar
    // hears it only through `capture_options_changed`.
    const countdown = settings().getByRole("group", { name: "Recording countdown" });
    fireEvent.click(within(countdown).getByRole("button", { name: "5 seconds" }));
    await waitFor(() => expect(stored.recordCountdownSecs).toBe(5));
    expect(sentOptions()).toEqual([{ linkExpiry: "7d" }, { chatPreview: false }, { copyLink: false }, { recordCountdownSecs: 5 }]);
    expect(stored).toEqual({ ...STORED, linkExpiry: "7d", recordCountdownSecs: 5, chatPreview: false, copyLink: false });

    // 3. Both surfaces show the merged options.
    await waitFor(() =>
      expect(settings().getByRole("switch", { name: "Show a preview in chats" })).toHaveAttribute("aria-checked", "false"),
    );
    expect(settings().getByRole("switch", { name: "Copy a share link after capture" })).toHaveAttribute("aria-checked", "false");
    expect(within(lifetime).getByRole("button", { name: "7 days" })).toHaveAttribute("aria-pressed", "true");
    expect(within(countdown).getByRole("button", { name: "5 seconds" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("menuitemcheckbox", { name: "Show a preview in chats" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("menuitemcheckbox", { name: "Copy a share link after capture" })).toHaveAttribute("aria-checked", "false");
    await waitFor(() => expect(screen.getByRole("menuitemradio", { name: "5 seconds" })).toHaveAttribute("aria-checked", "true"));

    // 4. The bar records with the countdown Settings chose.
    fireEvent.keyDown(window, { key: "Escape" });
    vi.useFakeTimers();
    fireEvent.keyDown(window, { key: "Enter" });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByText("Recording in 5")).toBeInTheDocument();
  });
});
