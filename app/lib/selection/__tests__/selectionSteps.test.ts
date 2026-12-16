import { describe, expect, it } from "vitest";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { gridStep, keysBetween, stepKey, withoutCovered } from "../selectionSteps";

const order = ["a", "b", "c", "d"];

describe("stepKey", () => {
  it("moves one row and stops at both ends", () => {
    expect(stepKey(order, "b", 1)).toBe("c");
    expect(stepKey(order, "a", -1)).toBe("a");
    expect(stepKey(order, "d", 1)).toBe("d");
    expect(stepKey(order, "b", Infinity)).toBe("d");
    expect(stepKey(order, "c", -Infinity)).toBe("a");
  });

  it("starts at the near end with nothing to step from, or a row that has gone", () => {
    expect(stepKey(order, null, 1)).toBe("a");
    expect(stepKey(order, "gone", -1)).toBe("d");
    expect(stepKey([], null, 1)).toBeNull();
  });
});

describe("keysBetween", () => {
  it("takes everything from the anchor, whichever way it runs", () => {
    expect(keysBetween(order, "b", "d")).toEqual(["b", "c", "d"]);
    expect(keysBetween(order, "d", "b")).toEqual(["b", "c", "d"]);
    expect(keysBetween(order, null, "c")).toEqual(["c"]);
  });
});

describe("gridStep", () => {
  it("goes across by one and down by a line", () => {
    expect(["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "x"].map((k) => gridStep(k, 4))).toEqual([1, -1, 4, -4, 0]);
  });
});

describe("withoutCovered", () => {
  it("keeps an open folder and drops its own files, but not a folder with a longer name", () => {
    const row = (name: string, isFolder = false, parentRelativePath = "") =>
      ({ name, actualFileName: name, label: "w", isFolder, parentRelativePath }) as FormattedUserFile;
    const kept = withoutCovered([row("Trips", true), row("Trips/a.jpg"), row("2026", true, "Trips"), row("Trips 2/b.jpg")]);
    expect(kept.map((f) => f.name)).toEqual(["Trips", "Trips 2/b.jpg"]);
  });
});
