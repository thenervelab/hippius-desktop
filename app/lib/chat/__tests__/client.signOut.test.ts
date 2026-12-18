import { beforeEach, describe, expect, it, vi } from "vitest";

// `signOutChat` with no live client: the IndexedDB sweep and the Rust
// bridge are replaced, what is under test is the webview-side state it
// must leave behind for the next account.
const tauri = {
  chatSignOut: vi.fn(async () => undefined),
  chatRefreshTokens: vi.fn(),
};
vi.mock("@/app/lib/tauri/chat", () => tauri);
const stores = {
  chatStoreNamesFor: vi.fn(async () => ({ cryptoPrefix: "p", syncStore: "s", cryptoStores: [] })),
  deleteChatStores: vi.fn(async () => undefined),
  deleteOtherChatStores: vi.fn(async () => 0),
};
vi.mock("@/app/lib/chat/stores", () => stores);

const { signOutChat } = await import("@/app/lib/chat/client");
const { loadDraft, saveDraft } = await import("@/app/lib/chat/compose");
const { mediaObjectUrl } = await import("@/app/lib/chat/media");

const ALICE = "@alice:hippius.com";
const BOB = "@bob:hippius.com";
const ROOM = "!general:hippius.com";

const session = {
  baseUrl: "https://chat.hippius.com",
  issuer: "https://chat.hippius.com/",
  clientId: "cid",
  userId: ALICE,
  deviceId: "DEV",
  accessToken: "a",
  storeLayout: "user-device" as const,
};

beforeEach(() => {
  window.sessionStorage.clear();
  tauri.chatSignOut.mockClear();
});

describe("signOutChat", () => {
  it("drops the signed-out user's unsent drafts and keeps other users'", async () => {
    saveDraft(ALICE, ROOM, null, "alice's unsent text");
    saveDraft(ALICE, ROOM, "$root", "alice's unsent thread reply");
    saveDraft(BOB, ROOM, null, "bob's unsent text");

    await signOutChat(null, session);

    expect(loadDraft(ALICE, ROOM, null)).toBe("");
    expect(loadDraft(ALICE, ROOM, "$root")).toBe("");
    expect(loadDraft(BOB, ROOM, null)).toBe("bob's unsent text");
    expect(tauri.chatSignOut).toHaveBeenCalledTimes(1);
  });

  it("lets go of the pictures it had loaded", async () => {
    const revoke = vi.fn();
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:picture", revokeObjectURL: revoke }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x")));
    const client = { mxcUrlToHttp: () => "https://chat.hippius.com/media/1", getAccessToken: () => null };
    await mediaObjectUrl(client as unknown as Parameters<typeof mediaObjectUrl>[0], "mxc://hippius.com/1");

    await signOutChat(null, session);

    await vi.waitFor(() => expect(revoke).toHaveBeenCalledWith("blob:picture"));
    vi.unstubAllGlobals();
  });
});
