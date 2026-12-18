import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const onboarding = readFileSync(join(here, "../DriveOnboarding.tsx"), "utf8");

// Your folders' header keeps its buttons while the list loads: "+ Add"
// appearing only once the rows arrive pushed Sync a folder along.
describe("Your folders header while the list loads", () => {
  it("shows + Add while loading as well as once there are folders", () => {
    expect(onboarding).toMatch(/\{\(isLoading \|\| folderRows\.length > 0\) && \(\s*<NewMenu align="end" sync=\{false\}>/);
  });
});
