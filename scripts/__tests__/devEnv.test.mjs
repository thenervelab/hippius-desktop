// scripts/dev-env.mjs rewrites the gitignored src-tauri/.env in place before a
// packaged local build, so its parsing and filtering must keep exactly the
// variables CI keeps — no more (they would be bundled), no fewer (a setting
// would vanish from a developer's file).

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, expect } from "vitest";

import { ALLOWED_KEYS, droppedWarning, envLineKey, filterEnvText, parseArgs } from "../dev-env.mjs";

const scriptsDir = join(dirname(fileURLToPath(import.meta.url)), "..");

describe("ALLOWED_KEYS", () => {
  it("matches the allowlist scripts/write-tauri-env.sh applies in CI", () => {
    const shell = readFileSync(join(scriptsDir, "write-tauri-env.sh"), "utf8");
    const block = /ALLOWED_KEYS=\(([^)]*)\)/.exec(shell);
    expect(block).not.toBeNull();
    const shellKeys = block[1].split(/\s+/).filter(Boolean);
    expect([...shellKeys].sort()).toEqual([...ALLOWED_KEYS].sort());
  });
});

describe("envLineKey", () => {
  it("returns the assigned name, trimmed", () => {
    expect(envLineKey("HIPPIUS_INDEXER_URL=https://x")).toBe("HIPPIUS_INDEXER_URL");
    expect(envLineKey("  HIPPIUS_INDEXER_URL = https://x  ")).toBe("HIPPIUS_INDEXER_URL");
    expect(envLineKey("HIPPIUS_INDEXER_URL=https://x\r")).toBe("HIPPIUS_INDEXER_URL");
  });

  it("accepts an export prefix but not a name that merely starts with export", () => {
    expect(envLineKey("export HIPPIUS_INDEXER_URL=https://x")).toBe("HIPPIUS_INDEXER_URL");
    expect(envLineKey("exportHIPPIUS_INDEXER_URL=https://x")).toBe("exportHIPPIUS_INDEXER_URL");
    expect(envLineKey("EXPORTED=1")).toBe("EXPORTED");
  });

  it("returns null for blanks, comments, and lines without =", () => {
    expect(envLineKey("")).toBeNull();
    expect(envLineKey("   ")).toBeNull();
    expect(envLineKey("# HIPPIUS_INDEXER_URL=x")).toBeNull();
    expect(envLineKey("garbage")).toBeNull();
  });

  it("returns null for malformed keys and base64/PEM continuation lines", () => {
    expect(envLineKey("=secret")).toBeNull();
    expect(envLineKey("export =secret")).toBeNull();
    expect(envLineKey("MIIEvQIBADANBg==")).toBeNull();
    expect(envLineKey("abc==")).toBeNull();
    expect(envLineKey("MIIEvQIBADANBg+k/=")).toBeNull();
    expect(envLineKey("123BAD=secret")).toBeNull();
  });
});

describe("filterEnvText", () => {
  it("only counts malformed keys and base64 continuations, printing none of them", () => {
    const input = [
      "=secret",
      "export =secret",
      "MIIEvQIBADANBg==",
      "MIIEvQIBADANBg+k/=",
      "HIPPIUS_INDEXER_URL=https://staging.hippius.network",
    ].join("\n");

    const { text, dropped, unnamed } = filterEnvText(input);

    expect(text).toBe("HIPPIUS_INDEXER_URL=https://staging.hippius.network");
    expect(dropped).toEqual([]);
    expect(unnamed).toBe(4);
  });

  // The final line of a base64 or PEM block can be letters and digits ending
  // in a single `=`, which is shaped exactly like `NAME=`.
  it("never prints the prefix of a value line ending in a single =", () => {
    const input = [
      "SIGNING_KEY=-----BEGIN PRIVATE KEY-----",
      "MIIEvQIBADANBgkqhkiG9w0BAQEFAASC",
      "AbC123xyzQ=",
      "ABC123XYZ=",
      "-----END PRIVATE KEY-----",
      "INDEXER_API_KEY=value-not-printed",
    ].join("\n");

    const { dropped, unnamed } = filterEnvText(input);
    const warning = droppedWarning(dropped, unnamed);

    expect(dropped).toEqual(["INDEXER_API_KEY"]);
    expect(unnamed).toBe(5);
    for (const fragment of ["AbC123xyzQ", "ABC123XYZ", "SIGNING_KEY", "MIIEvQ", "value-not-printed"]) {
      expect(warning).not.toContain(fragment);
    }
    expect(warning).toContain("INDEXER_API_KEY and 5 other line(s)");
  });
  it("keeps comments, blanks and allowlisted keys, and names what it drops", () => {
    const input = [
      "# local config",
      "INDEXER_API_KEY=value-not-printed",
      "",
      "export HIPPIUS_INDEXER_URL=https://indexer.example.dev",
      "HIPPIUS_DRIVE_BASE_URL=https://drive.example.dev",
      "HIPPIUS_CONSOLE_BASE_URL=https://console.example.dev",
      "HIPPIUS_API_BASE_URL=https://api.example.dev",
      "not an assignment",
    ].join("\n");

    const { text, dropped, unnamed } = filterEnvText(input);

    expect(text).toBe(
      [
        "# local config",
        "",
        "export HIPPIUS_INDEXER_URL=https://indexer.example.dev",
        "HIPPIUS_DRIVE_BASE_URL=https://drive.example.dev",
        "HIPPIUS_CONSOLE_BASE_URL=https://console.example.dev",
      ].join("\n"),
    );
    expect(dropped).toEqual(["INDEXER_API_KEY", "HIPPIUS_API_BASE_URL"]);
    expect(unnamed).toBe(1);
    // Only names are reported, never values.
    expect(dropped.join(" ")).not.toContain("value-not-printed");
  });

  it("is a no-op on an already-clean file", () => {
    const clean = "# c\nHIPPIUS_INDEXER_URL=https://x\n";
    expect(filterEnvText(clean)).toEqual({ text: clean, dropped: [], unnamed: 0 });
  });

  it("leaves the committed template unchanged", () => {
    const template = readFileSync(join(scriptsDir, "..", "src-tauri", ".env.example"), "utf8");
    expect(filterEnvText(template)).toEqual({ text: template, dropped: [], unnamed: 0 });
  });
});

describe("parseArgs", () => {
  it("strips only for packaged builds", () => {
    expect(parseArgs([])).toEqual({ build: false });
    expect(parseArgs(["--soft"])).toEqual({ build: false });
    expect(parseArgs(["--build"])).toEqual({ build: true });
  });
});
