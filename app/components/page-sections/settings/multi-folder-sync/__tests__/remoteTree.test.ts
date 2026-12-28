import { describe, expect, it } from "vitest";

import {
  buildTree,
  findNode,
  getAllLeaves,
  getNodeCheckState,
  type RemoteFileInfo,
} from "../remote-browser/remoteTree";

const file = (path: string, size = 10, createdAt = 100): RemoteFileInfo => ({
  file_id: path,
  path,
  name: path.split("/").pop() ?? path,
  size_bytes: size,
  arion_hash: null,
  created_at: createdAt,
  updated_at: createdAt,
});

const tree = buildTree([
  file("b.txt"),
  file("Photos/2026/a.png", 5, 300),
  file("Photos/c.png", 7, 200),
  file("a.txt"),
]);

describe("the tree Choose what syncs shows", () => {
  it("puts folders first, then names in order", () => {
    expect(tree.map((n) => n.name)).toEqual(["Photos", "a.txt", "b.txt"]);
  });

  it("gives a folder the size and the newest date of all that is in it", () => {
    const photos = findNode(tree, "Photos");
    expect(photos).toMatchObject({ isFolder: true, size_bytes: 12, timestamp: 300 });
    expect(photos && getAllLeaves(photos).map((n) => n.path).sort()).toEqual([
      "Photos/2026/a.png",
      "Photos/c.png",
    ]);
  });

  it("finds a folder below another, and nothing for a path that is not one", () => {
    expect(findNode(tree, "Photos/2026")?.path).toBe("Photos/2026");
    expect(findNode(tree, "Photos/c.png")).toBeNull();
    expect(findNode(tree, "")).toBeNull();
  });

  it("marks a folder ticked, mixed or empty by what is in it", () => {
    const photos = findNode(tree, "Photos")!;
    expect(getNodeCheckState(photos, new Set())).toBe("unchecked");
    expect(getNodeCheckState(photos, new Set(["Photos/c.png"]))).toBe("indeterminate");
    expect(getNodeCheckState(photos, new Set(["Photos/c.png", "Photos/2026/a.png"]))).toBe("checked");
  });
});
