import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { SETTINGS_SECTIONS, type SettingsSection } from "@/app/components/sidebar/settingsNavGating";
import {
  SETTINGS_SEARCH_INDEX,
  markMatches,
  queryTerms,
  searchSettings,
  type SettingsSearchContext,
} from "../settingsSearch";

const SECTIONS: { section: SettingsSection; label: string }[] = [
  { section: "general", label: "General" },
  { section: "notifications", label: "Notifications" },
  { section: "sync", label: "Synced folders" },
  { section: "capture", label: "Screenshots & Recording" },
  { section: "security", label: "Security" },
  { section: "devices", label: "Devices" },
  { section: "updates", label: "Updates" },
  { section: "network", label: "Network" },
];

const everything: SettingsSearchContext = {
  sections: new Set(SECTIONS.map((s) => s.section)),
  mac: true,
  trash: true,
  linkEmails: true,
  visitEmails: true,
  eventEmails: true,
};

const ids = (query: string, context: SettingsSearchContext = everything) =>
  searchSettings(query, context, SECTIONS).flatMap((g) => g.hits.map((h) => h.entry.id));

describe("finding a setting", () => {
  it("finds a row by a word it does not show", () => {
    expect(ids("dark")).toEqual(["theme"]);
    expect(ids("delete")).toContain("skip-trash");
    expect(ids("hotkey")).toEqual(["shortcut-record", "shortcut-screenshot"]);
  });

  it("finds the unlock password by passcode", () => {
    expect(ids("passcode")).toEqual(["unlock-password"]);
  });

  // Linked devices unlinks OTHER devices; this computer signs out from the
  // account menu, so "sign out" must not lead there.
  it("does not send sign out or log out to Linked devices", () => {
    expect(ids("sign out")).not.toContain("linked-devices");
    expect(ids("log out")).not.toContain("linked-devices");
  });

  it("finds both Security rows for password, and nothing outside the sections shown", () => {
    const found = ids("password");
    expect(found).toEqual(expect.arrayContaining(["recovery-seed", "unlock-password"]));
    // API Token is behind its gate here, so its row is not offered.
    expect(found).not.toContain("api-token");
  });

  it("matches the start of words, not the middle", () => {
    expect(ids("link")).toContain("link-expiry");
    expect(ids("ink")).not.toContain("link-expiry");
    // A band's name finds nothing on its own: "link" is not Skip Trash.
    expect(ids("link")).not.toContain("skip-trash");
  });

  it("needs every word, in any order, any case, with or without accents", () => {
    expect(ids("EXPIRE links")).toEqual(["link-expiry"]);
    expect(ids("thème")).toEqual(["theme"]);
    expect(ids("links zzz")).toEqual([]);
  });

  it("finds a whole section by its name", () => {
    expect(ids("security")).toEqual(["account-address", "recovery-seed", "unlock-password"]);
  });

  it("finds nothing for an empty query or punctuation", () => {
    expect(searchSettings("   ", everything, SECTIONS)).toEqual([]);
    expect(searchSettings("&&", everything, SECTIONS)).toEqual([]);
  });

  it("lists results by section in the sidebar's order, rows in the order drawn", () => {
    const groups = searchSettings("link", everything, SECTIONS);
    const order = groups.map((g) => g.section);
    expect(order).toEqual([...order].sort((a, b) => SECTIONS.findIndex((s) => s.section === a) - SECTIONS.findIndex((s) => s.section === b)));
    expect(order[0]).toBe("general");
    const capture = groups.find((g) => g.section === "capture")!.hits.map((h) => h.entry.id);
    expect(capture.indexOf("copy-link")).toBeLessThan(capture.indexOf("open-link"));
  });
});

describe("rows that are not drawn are not found", () => {
  it("leaves Skip Trash out while the server keeps no Trash", () => {
    expect(ids("trash", { ...everything, trash: false })).not.toContain("skip-trash");
  });

  it("leaves Finder out away from a Mac", () => {
    expect(ids("finder", { ...everything, mac: false })).toEqual([]);
  });

  it("finds the screen recording permission on a Mac only", () => {
    expect(ids("permission")).toContain("capture-permission");
    expect(ids("permission", { ...everything, mac: false })).not.toContain("capture-permission");
  });

  it("leaves a hidden section out (no capture on this computer)", () => {
    const sections = new Set(everything.sections);
    sections.delete("capture");
    expect(ids("shortcut", { ...everything, sections })).toEqual([]);
  });

  it("leaves the link emails out where the server sends none", () => {
    expect(ids("summary", { ...everything, linkEmails: false })).toEqual([]);
    expect(ids("nda", { ...everything, eventEmails: false })).toEqual([]);
  });
});

describe("marking what matched", () => {
  it("marks the start of each word as long as the word typed", () => {
    expect(markMatches("Links expire after", ["link"])).toEqual([
      { text: "Link", marked: true },
      { text: "s expire after", marked: false },
    ]);
  });

  it("marks several words, and nothing when nothing matched", () => {
    const parts = markMatches("For links made with Copy link", queryTerms("copy link"));
    expect(parts.filter((p) => p.marked).map((p) => p.text)).toEqual(["link", "Copy", "link"]);
    expect(markMatches("Theme", ["dark"])).toEqual([{ text: "Theme", marked: false }]);
  });

  it("keeps the text whole", () => {
    const text = "Show “Share with Hippius” in Finder";
    expect(markMatches(text, ["share", "fin"]).map((p) => p.text).join("")).toBe(text);
  });
});

describe("the index", () => {
  it("has one entry per id, each in a real section", () => {
    const all = SETTINGS_SEARCH_INDEX.map((e) => e.id);
    expect(new Set(all).size).toBe(all.length);
    for (const entry of SETTINGS_SEARCH_INDEX) expect(SETTINGS_SECTIONS).toContain(entry.section);
  });

  // A result scrolls to its row by `data-setting-id`: an id no row carries
  // would open the section and light nothing.
  it("names only rows the Settings code tags with that id", () => {
    const root = join(process.cwd(), "app/components/page-sections/settings");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const path = join(dir, name);
        if (name === "__tests__") continue;
        if (statSync(path).isDirectory()) walk(path);
        else if (/\.tsx?$/.test(name)) files.push(path);
      }
    };
    walk(root);
    const source = files.map((f) => readFileSync(f, "utf8")).join("\n");
    // The notification kinds come from Rust and are tagged by a template.
    const dynamic = /^(notify|email)-/;
    for (const { id } of SETTINGS_SEARCH_INDEX) {
      if (dynamic.test(id)) continue;
      expect(source, id).toMatch(new RegExp(`settingId[=:]\\s*"${id}"|row\\(\\s*"${id}"`));
    }
    expect(source).toContain("settingId={`notify-${item.id}`}");
    expect(source).toContain("settingId={`email-${key}`}");
  });
});
