import { describe, it, expect, vi } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const opener = vi.hoisted(() => ({ openUrl: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/plugin-opener", () => opener);
vi.mock("@/components/updater/checkForUpdates", () => ({ checkForUpdates: vi.fn() }));

import { APP_LINKS, isAppLinkAllowed, openAppLink } from "../links";

// Every link the app opens on its own (docs, billing, legal pages, its
// constants) is https: a plain-http link can be read or rewritten on the way.
// Links inside the user's own documents and chat may still be http; those go
// through other code and are not the app's to upgrade.

const APP_DIR = join(process.cwd(), "app");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) {
      if (name !== "__tests__" && name !== "node_modules" && name !== "testing") sourceFiles(path, out);
    } else if (/\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name)) {
      out.push(path);
    }
  }
  return out;
}

describe("links the app opens", () => {
  it("are all https in APP_LINKS", () => {
    for (const [key, url] of Object.entries(APP_LINKS)) {
      expect(isAppLinkAllowed(url), `${key}: ${url}`).toBe(true);
    }
  });

  it("are never plain http in a URL constant or an openUrl call", () => {
    const offenders: string[] = [];
    const patterns = [
      /\b[A-Z][A-Z0-9_]*_URL\s*=\s*["'`]http:\/\/(?!127\.0\.0\.1|localhost)/g,
      /\b(?:openUrl|openAppLink)\(\s*["'`]http:\/\//g,
    ];
    for (const file of sourceFiles(APP_DIR)) {
      const src = readFileSync(file, "utf8");
      for (const re of patterns) {
        for (const m of src.matchAll(re)) offenders.push(`${relative(APP_DIR, file)}: ${m[0]}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("openAppLink refuses anything but https", async () => {
    opener.openUrl.mockClear();
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    for (const url of ["http://console.hippius.com", "file:///etc/passwd", "javascript:alert(1)", "", undefined]) {
      await openAppLink(url as string);
    }
    expect(opener.openUrl).not.toHaveBeenCalled();
    await openAppLink("https://hipstats.com/accounts/5Abc");
    expect(opener.openUrl).toHaveBeenCalledWith("https://hipstats.com/accounts/5Abc");
    error.mockRestore();
  });
});
