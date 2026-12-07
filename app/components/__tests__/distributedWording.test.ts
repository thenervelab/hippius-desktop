import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const APP = join(dirname(fileURLToPath(import.meta.url)), "../..");

/** Every source file under `app/`, tests excluded. */
function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "__tests__" || entry.name === "node_modules" ? [] : sources(path);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/**
 * Hippius copy says "distributed", never "decentralized". Older strings
 * (the default page header, the referral share texts) kept the old word
 * after the product changed it, because nothing looked. A technical
 * identifier that must keep the word (the S3 region is named
 * `decentralized`) goes in ALLOWED with its reason.
 */
const ALLOWED: string[] = [];

describe("product wording", () => {
  it("says distributed, never decentralized, anywhere in the app", () => {
    const hits = sources(APP).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => ({ where: `${relative(APP, file)}:${i + 1}`, line }))
        .filter(({ line }) => /decentrali[sz]/i.test(line))
        .filter(({ where }) => !ALLOWED.some((allowed) => where.startsWith(allowed)))
        .map(({ where }) => where),
    );
    expect(hits).toEqual([]);
  });
});
