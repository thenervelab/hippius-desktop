import { beforeEach, describe, expect, it, vi } from "vitest";

import { copySecret } from "@/app/lib/utils/copiedSecret";

const SEED = "alpha bravo charlie delta echo foxtrot";
const TTL = 20;

/** A clipboard that behaves as one; `read: false` refuses as the app's webviews do. */
function fakeClipboard({ read }: { read: boolean }) {
  const clipboard = { text: "", refuseWrites: false };
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: vi.fn(async (text: string) => {
        if (clipboard.refuseWrites) throw new DOMException("no focus", "NotAllowedError");
        clipboard.text = text;
      }),
      readText: vi.fn(async () => {
        if (!read) throw new DOMException("denied", "NotAllowedError");
        return clipboard.text;
      }),
    },
  });
  Object.defineProperty(navigator, "permissions", {
    configurable: true,
    value: { query: vi.fn(async () => ({ state: read ? "granted" : "prompt" })) },
  });
  return clipboard;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

beforeEach(() => vi.restoreAllMocks());

describe("a copied secret", () => {
  it("is off the clipboard after the wait", async () => {
    const clipboard = fakeClipboard({ read: true });
    await copySecret(SEED, TTL);
    expect(clipboard.text).toBe(SEED);
    await vi.waitFor(() => expect(clipboard.text).toBe(""));
  });

  it("leaves what another app put there since, where the clipboard can be read", async () => {
    const clipboard = fakeClipboard({ read: true });
    await copySecret(SEED, TTL);
    clipboard.text = "a shopping list";
    await wait(TTL * 5);
    expect(clipboard.text).toBe("a shopping list");
  });

  it("is cleared where the clipboard cannot be read, and never asks to read it", async () => {
    const clipboard = fakeClipboard({ read: false });
    await copySecret(SEED, TTL);
    await vi.waitFor(() => expect(clipboard.text).toBe(""));
    expect(navigator.clipboard.readText).not.toHaveBeenCalled();
  });

  it("is cleared once the window is back, when the clear was refused in the background", async () => {
    const clipboard = fakeClipboard({ read: false });
    await copySecret(SEED, TTL);
    clipboard.refuseWrites = true;
    await wait(TTL * 5);
    expect(clipboard.text).toBe(SEED);

    clipboard.refuseWrites = false;
    window.dispatchEvent(new Event("focus"));
    await vi.waitFor(() => expect(clipboard.text).toBe(""));
  });

  it("keeps trying until a clear is let through", async () => {
    const clipboard = fakeClipboard({ read: false });
    await copySecret(SEED, TTL);
    clipboard.refuseWrites = true;
    await wait(TTL * 5);
    window.dispatchEvent(new Event("focus"));
    await wait(TTL);
    expect(clipboard.text).toBe(SEED);

    clipboard.refuseWrites = false;
    window.dispatchEvent(new Event("pointerdown"));
    // At once, while the click still counts as one.
    expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith("");
    expect(navigator.clipboard.writeText).toHaveBeenCalledTimes(4);
    await vi.waitFor(() => expect(clipboard.text).toBe(""));
  });

  it("says so when it could not be copied, and clears nothing later", async () => {
    const clipboard = fakeClipboard({ read: false });
    clipboard.text = "already there";
    clipboard.refuseWrites = true;
    await expect(copySecret(SEED, TTL)).rejects.toThrow();
    clipboard.refuseWrites = false;
    await wait(TTL * 5);
    expect(clipboard.text).toBe("already there");
  });
});
