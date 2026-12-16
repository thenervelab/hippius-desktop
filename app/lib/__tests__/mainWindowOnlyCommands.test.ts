import { describe, it, expect } from "vitest";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, resolve, relative } from "node:path";

// Rust refuses the commands in `src-tauri/src/ipc_guard.rs` MAIN_WINDOW_ONLY
// unless the main window calls them. This test walks the code every other
// window loads (the tray popover and each capture window) and fails if any
// of it can call one of those commands, so a window never breaks at runtime
// because of the guard. It follows real imports (type-only imports are
// skipped, since they carry no code), so it over-approximates: a command in
// a shared module counts even if that window never reaches the call.

const ROOT = (() => {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(join(dir, "src-tauri", "src", "ipc_guard.rs"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new Error("could not find the repo root (src-tauri/src/ipc_guard.rs)");
})();

/** Every window except `main`, by the route it loads. */
const OTHER_WINDOW_ROUTES = [
  "tray-panel",
  "capture-overlay",
  "capture-controls",
  "capture-preview",
  "capture-camera",
  "capture-bubble-controls",
  "capture-pill-tip",
  "capture-area",
];

/** A `pub const NAME: &[&str] = &[...]` list from `ipc_guard.rs`. */
function guardList(name: string): string[] {
  const src = readFileSync(join(ROOT, "src-tauri", "src", "ipc_guard.rs"), "utf8");
  const start = src.indexOf(`pub const ${name}`);
  const end = src.indexOf("];", start);
  expect(start, `${name} not found`).toBeGreaterThan(-1);
  return [...src.slice(start, end).matchAll(/"([a-z0-9_]+)"/g)].map((m) => m[1]);
}

function mainWindowOnly(): string[] {
  return guardList("MAIN_WINDOW_ONLY");
}

/**
 * What Rust lets each window call (`small_window_allows`): every capture
 * window the capture set, the preview and the tray their own on top.
 */
function windowAllowList(route: string): Set<string> {
  const allowed = new Set(guardList("CAPTURE_WINDOW_COMMANDS"));
  if (route === "capture-preview") guardList("CAPTURE_PREVIEW_COMMANDS").forEach((c) => allowed.add(c));
  if (route === "tray-panel") guardList("TRAY_PANEL_COMMANDS").forEach((c) => allowed.add(c));
  return allowed;
}

const EXTENSIONS = ["", ".ts", ".tsx", ".js", "/index.ts", "/index.tsx", "/index.js"];

// tsconfig.json "paths": the longest prefix wins, as in TypeScript.
const ALIASES: [string, string][] = [
  ["@/lib/hooks/", "app/lib/hooks/"],
  ["@/components/", "app/components/"],
  ["@/services/", "app/lib/services/"],
  ["@/config/", "app/config/"],
  ["@/data/", "app/data/"],
  ["@/lib/", "app/lib/"],
  ["@/", ""],
];

function resolveImport(from: string, spec: string): string | null {
  let base: string;
  const alias = ALIASES.find(([prefix]) => spec.startsWith(prefix));
  if (alias) base = join(ROOT, alias[1] + spec.slice(alias[0].length));
  else if (spec.startsWith(".")) base = resolve(dirname(from), spec);
  else return null;
  for (const ext of EXTENSIONS) {
    const path = base + ext;
    if (existsSync(path) && statSync(path).isFile() && /\.(ts|tsx|js)$/.test(path)) return path;
  }
  return null;
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

const IMPORT =
  /(?:import|export)\s+(type\s+)?[^'"]*?from\s*["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)|import\s+["']([^"']+)["']/g;
const INVOKED = [
  /\b(?:invokeWithTimeout|invoke)\s*(?:<[^>]*>)?\s*\(\s*["']([a-z_][a-z0-9_]*)["']/g,
  /\bcommand:\s*["']([a-z_][a-z0-9_]*)["']/g,
];

// An invoke whose command is not a string literal: a const table
// (`ACTION_TO_COMMAND[action]`), a ternary, a template. INVOKED cannot read
// those, so a guarded command behind one would pass the walk unseen.
const DYNAMIC_INVOKE = /\b(?:invokeWithTimeout|invoke)\s*(?:<[^>]*>)?\s*\(\s*(?!["'])[^)\s]/g;

/**
 * The generic wrappers, which forward a command their callers name. Callers
 * pass it as `command: "lit"` or as the first argument, which INVOKED reads
 * at the call site, so the forwarding line itself needs no name.
 */
const FORWARDING_WRAPPERS = new Set([
  "app/lib/utils/invokeWithTimeout.ts",
  "app/lib/hooks/api/useInvokeMutation.ts",
  "app/lib/hooks/api/useInvokeQuery.ts",
]);

/** Every file a window's code loads, following real imports. */
function filesReachableFrom(entry: string): Set<string> {
  const seen = new Set<string>();
  const stack = [join(ROOT, entry)];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    for (const m of stripComments(readFileSync(file, "utf8")).matchAll(IMPORT)) {
      if (m[1]) continue;
      const next = resolveImport(file, m[2] ?? m[3] ?? m[4]);
      if (next && !next.includes("__tests__")) stack.push(next);
    }
  }
  return seen;
}

/** Command name -> the files in the window's code that call it. */
function commandsReachableFrom(entry: string): Map<string, string[]> {
  const commands = new Map<string, string[]>();
  for (const file of filesReachableFrom(entry)) {
    const src = stripComments(readFileSync(file, "utf8"));
    for (const re of INVOKED) {
      for (const m of src.matchAll(re)) {
        commands.set(m[1], [...(commands.get(m[1]) ?? []), relative(ROOT, file)]);
      }
    }
  }
  return commands;
}

describe("main-window-only commands", () => {
  const guarded = mainWindowOnly();

  it("parses a non-trivial list from ipc_guard.rs", () => {
    expect(guarded).toContain("get_drive_mnemonic");
    expect(guarded.length).toBeGreaterThan(20);
  });

  it.each(OTHER_WINDOW_ROUTES)("the %s window calls none of them", (route) => {
    const entry = join("app", route, "page.tsx");
    const reachable = commandsReachableFrom(entry);
    // Sanity: the walk found the window's own commands.
    expect(reachable.size, `${route} reaches no invoke at all`).toBeGreaterThan(0);
    const refused = guarded
      .filter((command) => reachable.has(command))
      .map((command) => `${command} (${reachable.get(command)!.join(", ")})`);
    expect(refused, `${route} would be refused`).toEqual([]);
  });

  it.each(OTHER_WINDOW_ROUTES)("the %s window calls only what its list allows", (route) => {
    // Rust refuses a small window anything its list does not name, so a
    // command reached here and missing there fails at runtime. Add it to the
    // window's list in ipc_guard.rs on purpose, or keep the window off it.
    const reachable = commandsReachableFrom(join("app", route, "page.tsx"));
    const allowed = windowAllowList(route);
    const missing = [...reachable.keys()]
      .filter((command) => !allowed.has(command))
      .map((command) => `${command} (${reachable.get(command)!.join(", ")})`);
    expect(missing, `${route} would be refused`).toEqual([]);
  });

  it.each(OTHER_WINDOW_ROUTES)("the %s window names every command it invokes", (route) => {
    // The walk above can only refuse what it can read. A window whose code
    // picks a command at runtime could reach a guarded one with nothing
    // failing here, so it must name each command as a literal.
    const unnamed: string[] = [];
    for (const file of filesReachableFrom(join("app", route, "page.tsx"))) {
      const path = relative(ROOT, file);
      if (FORWARDING_WRAPPERS.has(path)) continue;
      for (const m of stripComments(readFileSync(file, "utf8")).matchAll(DYNAMIC_INVOKE)) {
        unnamed.push(`${path}: ${m[0]}`);
      }
    }
    expect(unnamed, `${route} invokes a command it does not name`).toEqual([]);
  });

  it("sees a command picked at runtime", () => {
    // The main window does pick some at runtime (a failed file's Retry or
    // Dismiss), so this proves the pattern would catch one in a small window.
    const failed = stripComments(
      readFileSync(join(ROOT, "app", "components", "page-sections", "drive", "FailedFilesModal.tsx"), "utf8"),
    );
    expect([...failed.matchAll(DYNAMIC_INVOKE)].length).toBeGreaterThan(0);
    expect([...'invoke("get_tray_menu_data")'.matchAll(DYNAMIC_INVOKE)]).toEqual([]);
  });

  it("the theme provider every window mounts calls none of them", () => {
    const reachable = commandsReachableFrom(join("app", "lib", "theme-context.tsx"));
    expect(guarded.filter((command) => reachable.has(command))).toEqual([]);
  });

  it("the walk sees the main window's own use of a guarded command", () => {
    // Proves the walker would catch a guarded call: the recovery phrase is
    // revealed from the wallet auth context, which only the main window mounts.
    const reachable = commandsReachableFrom(join("app", "lib", "wallet-auth-context.tsx"));
    expect(reachable.has("get_drive_mnemonic")).toBe(true);
  });
});
