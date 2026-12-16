import { describe, expect, it } from "vitest";

import { baseNameOf, parentOf } from "../drivePath";

describe("drive-relative paths", () => {
  it("finds a path's folder", () => {
    expect(parentOf("Captures/a.mp4")).toBe("Captures");
    expect(parentOf("/a/b/c.png")).toBe("a/b");
    expect(parentOf("a.png")).toBe("");
  });

  it("finds a path's own name", () => {
    expect(baseNameOf("Captures/2026/Recording.mp4")).toBe("Recording.mp4");
    expect(baseNameOf("/a.png")).toBe("a.png");
    expect(baseNameOf("Notes /a b.txt")).toBe("a b.txt");
  });
});
