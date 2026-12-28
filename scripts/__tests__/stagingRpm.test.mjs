// Staging builds an .rpm (tauri-staging.yml) and its versions are prereleases
// (`0.7.0-dev.1`). rpm allows no hyphen in a version, and the Tauri CLI writes
// one in rpm's form (`0.7.0~dev.1`) only from 2.12.5: before that the Linux
// job fails after the whole compile, and the release goes out with no Linux
// build. Here rather than in release_lane_pins.rs because a package.json
// change alone does not run the Rust lanes.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (file) => readFileSync(path.join(root, file), "utf8");

/** The first Tauri CLI that can put a prerelease version in an rpm. */
const FIRST_GOOD = [2, 12, 5];

/** Whether release `version` ("2.12.6") is at least `floor`. */
function atLeast(version, floor) {
  const parts = version.split(".").map(Number);
  const at = floor.findIndex((n, i) => parts[i] !== n);
  return at === -1 || parts[at] > floor[at];
}

describe("the staging rpm", () => {
  it("is built with a Tauri CLI that accepts a prerelease version", () => {
    // If staging stops building an rpm, this whole file can go.
    expect(read(".github/workflows/tauri-staging.yml")).toMatch(/--bundles \S*\brpm\b/);

    // Pinned exactly, so the CLI never moves on its own, and installed as pinned.
    const pinned = JSON.parse(read("package.json")).devDependencies["@tauri-apps/cli"];
    expect(pinned).toMatch(/^\d+\.\d+\.\d+$/);
    expect(read("pnpm-lock.yaml")).toContain(`'@tauri-apps/cli@${pinned}':`);
    expect(atLeast(pinned, FIRST_GOOD), `@tauri-apps/cli ${pinned} cannot build the staging rpm`).toBe(true);
  });

  it.each([
    ["2.12.4", false],
    ["2.12.5", true],
    ["2.13.0", true],
    ["3.0.0", true],
    ["2.9.9", false],
  ])("counts %s as new enough: %s", (version, ok) => {
    expect(atLeast(version, FIRST_GOOD)).toBe(ok);
  });
});
