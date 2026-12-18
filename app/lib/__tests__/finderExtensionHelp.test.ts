// What the app says when the Finder extension stays off after Enable.
//
// The case behind it: a test build installed beside the released app. Both
// copies embed the same extension, macOS gives it to one of them, and the
// other can elect it as often as it likes without it turning on. Telling that
// user to flip a switch in System Settings sends them to a pane that already
// shows Hippius as on, so the notice must name the other copy instead.

import { describe, it, expect, vi, beforeEach } from "vitest";

import { explainFinderExtensionOff, loadFinderExtensionHelp } from "../finderExtensionHelp";

const invokeMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke: invokeMock }));

const revealMock = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: revealMock }));

const toastMock = vi.hoisted(() => ({ warning: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

type Options = { description?: string; action?: { label: string; onClick: () => void } };

/** The one warning the helper raised: its title and options. */
function warning(): [string, Options] {
  expect(toastMock.warning).toHaveBeenCalledTimes(1);
  return toastMock.warning.mock.calls[0] as [string, Options];
}

let help: unknown;

describe("explainFinderExtensionOff", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    revealMock.mockReset();
    toastMock.warning.mockReset();
    toastMock.error.mockReset();
    help = { otherCopies: [], settingsPath: "System Settings › General › Login Items & Extensions › File Providers" };
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "finder_extension_help") {
        if (help instanceof Error) throw help;
        return help;
      }
      if (command === "open_finder_extension_settings") return undefined;
      throw new Error(`unexpected command ${command}`);
    });
    revealMock.mockResolvedValue(undefined);
  });

  it("names the other copy and offers to show it", async () => {
    help = { otherCopies: ["/Applications/Hippius 2.app"], settingsPath: "anything" };
    await explainFinderExtensionOff();

    const [title, options] = warning();
    expect(title).toMatch(/Another copy of Hippius/);
    expect(options.description).toContain("/Applications/Hippius 2.app");
    // Not the Settings advice: that pane already shows Hippius as on.
    expect(options.description).not.toMatch(/File Providers/);

    expect(options.action?.label).toBe("Show copy");
    options.action?.onClick();
    expect(revealMock).toHaveBeenCalledWith("/Applications/Hippius 2.app");
  });

  it("names the pane for this macOS and opens it from a button", async () => {
    help = { otherCopies: [], settingsPath: "System Settings › Privacy & Security › Extensions › Added Extensions" };
    await explainFinderExtensionOff();

    const [, options] = warning();
    expect(options.description).toContain("Privacy & Security › Extensions › Added Extensions");
    expect(options.action?.label).toBe("Open Settings");
    options.action?.onClick();
    expect(invokeMock).toHaveBeenCalledWith("open_finder_extension_settings");
  });

  it("names the pane in an error when it will not open", async () => {
    invokeMock.mockImplementation(async (command: string) => {
      if (command === "finder_extension_help") return help;
      throw new Error("no pane");
    });
    await explainFinderExtensionOff();

    const [, options] = warning();
    options.action?.onClick();
    await vi.waitFor(() => expect(toastMock.error).toHaveBeenCalledTimes(1));
    expect((toastMock.error.mock.calls[0][1] as Options).description).toMatch(/File Providers/);
  });

  // macOS 15.0 and 15.1 list Finder Sync extensions nowhere in System
  // Settings, so a button to the pane would lead nowhere.
  it("offers no pane on a macOS that has no switch", async () => {
    help = { otherCopies: [], settingsPath: null };
    await explainFinderExtensionOff();

    const [, options] = warning();
    expect(options.description).toMatch(/Update macOS/);
    expect(options.action).toBeUndefined();
  });

  it("falls back to the current pane when Rust cannot be asked", async () => {
    help = new Error("command not found");
    await explainFinderExtensionOff();

    const [, options] = warning();
    expect(options.description).toMatch(/Login Items & Extensions › File Providers/);
    expect(options.action?.label).toBe("Open Settings");
  });
});

describe("loadFinderExtensionHelp", () => {
  beforeEach(() => invokeMock.mockReset());

  it("reads an answer without a copy list as no answer", async () => {
    invokeMock.mockResolvedValue(undefined);
    expect(await loadFinderExtensionHelp()).toBeNull();
    invokeMock.mockResolvedValue({ settingsPath: "x" });
    expect(await loadFinderExtensionHelp()).toBeNull();
  });
});
