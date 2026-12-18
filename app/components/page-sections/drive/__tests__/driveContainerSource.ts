import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DRIVE = join(dirname(fileURLToPath(import.meta.url)), "..");

const readCode = (path: string) =>
  readFileSync(path, "utf8")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");

/**
 * The drive container's code, comments stripped: `DriveContainer.tsx` and the
 * hooks and views it is made of (`drive-container/`), one after the other.
 *
 * For the tests that pin the container's wiring. They care that a rule is
 * there, not which of its files holds it, so moving code between those files
 * does not break them.
 */
export function driveContainerSource(): string {
  const parts = join(DRIVE, "drive-container");
  return [
    join(DRIVE, "DriveContainer.tsx"),
    ...readdirSync(parts)
      .filter((name) => /\.tsx?$/.test(name))
      .sort()
      .map((name) => join(parts, name)),
  ]
    .map(readCode)
    .join("\n");
}
