import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";

import { useCreateFolder } from "../useCreateFolder";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const invokeMock = vi.mocked(invoke);

describe("useCreateFolder", () => {
  beforeEach(() => {
    invokeMock.mockReset().mockResolvedValue(undefined);
  });

  const create = (destination: Parameters<ReturnType<typeof useCreateFolder>>[0]["destination"]) =>
    renderHook(() => useCreateFolder()).result.current({ accountId: "5Me", destination, name: "Trips" });

  it("makes a real directory in a synced drive", async () => {
    await create({ kind: "local", label: "Work", parentPath: "Docs" });
    expect(invokeMock).toHaveBeenCalledWith(
      "create_sync_folder",
      expect.objectContaining({ accountId: "5Me", label: "Work", parentPath: "Docs", name: "Trips" }),
    );
  });

  it("registers a folder in a browsed drive, at its root when there is no path", async () => {
    await create({ kind: "remote", label: "Work" });
    expect(invokeMock).toHaveBeenCalledWith(
      "create_remote_folder",
      expect.objectContaining({ label: "Work", parentPath: null, name: "Trips" }),
    );
  });

  it("names the owner when the browsed drive is someone else's", async () => {
    const owner = "5DSQAMf3JVb3VyuXwqWUx3tj6aX6EX9f5p1UDJYh5TMdSK63";
    await create({ kind: "remote", label: `shared:${owner}~263bad4ad83e395a` });
    expect(JSON.stringify(invokeMock.mock.calls[0][1])).toContain(owner);
  });

  it("passes Rust's refusal on as it is", async () => {
    const refusal = { kind: "Validation", message: "That name is already used." };
    invokeMock.mockRejectedValue(refusal);
    await expect(create({ kind: "local", label: "Work" })).rejects.toBe(refusal);
  });
});
