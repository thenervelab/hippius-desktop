#!/usr/bin/env node
//
// Make sure `src-tauri/.env` exists before a Tauri build reads it, and — for a
// packaged build — that it carries only allowlisted variables.
//
// `tauri.conf.json` lists `.env` as a bundle resource and `main.rs` loads it
// via dotenvy, so the file must exist even when empty. Every variable it can
// carry (`HIPPIUS_INDEXER_URL`, `HIPPIUS_CONSOLE_BASE_URL`) is optional and
// defaults sensibly, so this copies the committed template if `.env` is absent.
//
// With `--build` (used by `pnpm tauri:build` and `scripts/build-mac-local.sh`)
// it also rewrites an existing `.env` to keep only `ALLOWED_KEYS`, the same
// allowlist `scripts/write-tauri-env.sh` applies in CI. The file is packaged
// into the installer, so a key left over from an older setup (for example
// `INDEXER_API_KEY`) would otherwise ship in every local build. Removed key
// NAMES are printed; values never are.
//
// Node rather than bash because `pnpm tauri:dev` runs this on every start,
// including on Windows hosts without Git Bash on PATH.
//
// Usage:
//   node scripts/dev-env.mjs           # create src-tauri/.env if missing
//   node scripts/dev-env.mjs --soft    # identical; kept for script compatibility
//   node scripts/dev-env.mjs --build   # also strip non-allowlisted keys

import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/**
 * The only variables the app reads from the bundled `.env`. Must match
 * `ALLOWED_KEYS` in `scripts/write-tauri-env.sh` (pinned by
 * `scripts/__tests__/devEnv.test.mjs`).
 */
export const ALLOWED_KEYS = Object.freeze(["HIPPIUS_INDEXER_URL", "HIPPIUS_CONSOLE_BASE_URL"]);

const ENV_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * The variable name a `.env` line assigns, or `null` for a blank line, a
 * comment, a malformed assignment, or a multiline base64/PEM continuation
 * line. Accepts a leading `export `, as dotenvy does.
 */
export function envLineKey(line) {
  const trimmed = line.replace(/\r$/, "").trim();
  if (trimmed === "" || trimmed.startsWith("#")) return null;
  const eq = trimmed.indexOf("=");
  if (eq === -1) return null;
  // Base64/PEM continuation lines ending in `==` (e.g. `MIIEvQIBADANBg==`)
  // carry only padding after `=`; never treat the prefix as a variable name
  // or warnings would echo secret material.
  if (/^={2,}$/.test(trimmed.slice(eq))) return null;
  const rawKey = trimmed.slice(0, eq).trimStart();
  const exported = /^export\s+(.*)$/.exec(rawKey);
  const key = (exported ? exported[1] : rawKey).trim();
  return ENV_KEY_PATTERN.test(key) ? key : null;
}

/**
 * Keep blank lines, comments, and allowlisted assignments; drop everything
 * else. Returns the filtered text and the names of the dropped variables
 * (a line with no `=` is reported as `<invalid>`).
 */
export function filterEnvText(text, allowed = ALLOWED_KEYS) {
  const kept = [];
  const dropped = [];
  for (const line of text.split("\n")) {
    const trimmed = line.replace(/\r$/, "").trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      kept.push(line);
      continue;
    }
    const key = envLineKey(line);
    if (key !== null && allowed.includes(key)) {
      kept.push(line);
    } else {
      dropped.push(key ?? "<invalid>");
    }
  }
  return { text: kept.join("\n"), dropped };
}

/** Parse the CLI flags this script understands. */
export function parseArgs(argv) {
  return { build: argv.includes("--build") };
}

function enforceMode600(envFile) {
  try {
    chmodSync(envFile, 0o600);
  } catch {
    // Best-effort: Windows does not support POSIX permission bits.
  }
}

function main(argv = process.argv.slice(2)) {
  const { build } = parseArgs(argv);
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const envFile = join(repoRoot, "src-tauri", ".env");
  const template = join(repoRoot, "src-tauri", ".env.example");

  if (!existsSync(envFile)) {
    // The template is filtered too, so a key added to it by mistake is not
    // copied into the bundle either.
    const source = existsSync(template) ? readFileSync(template, "utf8") : "";
    writeFileSync(envFile, filterEnvText(source).text, { mode: 0o600 });
    enforceMode600(envFile);
    console.log("Created src-tauri/.env (all values optional).");
    return 0;
  }

  if (!build) return 0;

  const { text, dropped } = filterEnvText(readFileSync(envFile, "utf8"));
  if (dropped.length > 0) {
    writeFileSync(envFile, text, { mode: 0o600 });
    enforceMode600(envFile);
    console.warn(
      `WARNING: removed ${dropped.length} variable(s) from src-tauri/.env so they are not packaged ` +
        `into this build: ${dropped.join(", ")}. Only ${ALLOWED_KEYS.join(", ")} are bundled.`,
    );
  } else {
    enforceMode600(envFile);
  }
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}

export { main };
