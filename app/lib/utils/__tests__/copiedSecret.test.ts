import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn<(command: string, args?: unknown) => Promise<unknown>>());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

import { copySecret } from "@/app/lib/utils/copiedSecret";

const SEED = "alpha bravo charlie delta echo foxtrot";

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: vi.fn(async () => undefined), readText: vi.fn(async () => "") },
  });
});

describe("a copied secret", () => {
  it("is handed to Rust, which copies it and clears it later", async () => {
    await copySecret(SEED);
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("copy_secret_to_clipboard", { secret: SEED });
  });

  it("never goes through the page's clipboard, which cannot tell what was copied since", async () => {
    await copySecret(SEED);
    expect(navigator.clipboard.writeText).not.toHaveBeenCalled();
    expect(navigator.clipboard.readText).not.toHaveBeenCalled();
  });

  it("rejects when it could not be copied", async () => {
    invoke.mockRejectedValueOnce({ kind: "Other", message: "Could not copy" });
    await expect(copySecret(SEED)).rejects.toBeTruthy();
  });
});
