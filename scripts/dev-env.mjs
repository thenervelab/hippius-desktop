#!/usr/bin/env node
//
// Make sure `src-tauri/.env` exists before a Tauri build reads it.
//
// `tauri.conf.json` lists `.env` as a bundle resource and `main.rs` loads it
// via dotenvy, so the file must exist even when empty. Every variable it can
// carry (`HIPPIUS_INDEXER_URL`, `HIPPIUS_CONSOLE_BASE_URL`) is optional and
// defaults sensibly, so this copies the committed template if `.env` is absent.
//
// Node rather than bash because `pnpm tauri:dev` runs this on every start,
// including on Windows hosts without Git Bash on PATH.
//
// Usage:
//   node scripts/dev-env.mjs          # create src-tauri/.env if missing
//   node scripts/dev-env.mjs --soft   # identical; kept for script compatibility

import { copyFileSync, existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

function main() {
  const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
  const envFile = join(repoRoot, "src-tauri", ".env");
  const template = join(repoRoot, "src-tauri", ".env.example");

  if (existsSync(envFile)) {
    return 0;
  }

  if (existsSync(template)) {
    copyFileSync(template, envFile);
  } else {
    writeFileSync(envFile, "");
  }

  console.log("Created src-tauri/.env (all values optional).");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}

export { main };
