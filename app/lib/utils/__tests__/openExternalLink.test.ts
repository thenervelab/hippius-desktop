import { afterEach, describe, expect, it, vi } from "vitest";

const opener = vi.hoisted(() => ({ openUrl: vi.fn() }));
const core = vi.hoisted(() => ({ isTauri: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => opener);
vi.mock("@tauri-apps/api/core", () => core);

import { openExternalLink } from "@/app/lib/utils/tauri";

const URL_TO_OPEN = "https://docs.hippius.com/";

afterEach(() => vi.restoreAllMocks());

describe("openExternalLink when the opener refuses", () => {
  it("opens nothing in the app", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    opener.openUrl.mockRejectedValue(new Error("not allowed"));
    core.isTauri.mockReturnValue(true);
    await openExternalLink(URL_TO_OPEN);
    expect(open).not.toHaveBeenCalled();
  });

  it("opens a tab in a plain browser", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    opener.openUrl.mockRejectedValue(new Error("no opener"));
    core.isTauri.mockReturnValue(false);
    await openExternalLink(URL_TO_OPEN);
    expect(open).toHaveBeenCalledWith(URL_TO_OPEN, "_blank");
  });
});
