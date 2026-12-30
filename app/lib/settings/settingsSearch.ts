/**
 * Search across every Settings section: what each row is called, its one
 * line, and a few other words people use for it ("dark" for Theme,
 * "password" for the Security rows, "delete" for Skip Trash).
 *
 * Pure and framework free: the index, the matching and the marks. The rows
 * themselves carry the same ids (`data-setting-id`), so a result can scroll
 * to its row and light it up. `settingsSearch.test.ts` holds the two
 * together: every id here is on a row in the Settings code.
 */

import type { SettingsSection } from "@/app/components/sidebar/settingsNavGating";

/** What decides whether a row is on screen at all, beside its section's own gate. */
export interface SettingsSearchContext {
  /** The sections the sidebar lists (the feature gates and capture support). */
  sections: ReadonlySet<SettingsSection>;
  /** macOS only: Finder's "Share with Hippius", the screen recording permission. */
  mac: boolean;
  /** The server keeps a Trash (`drive_trash`), so Skip Trash is offered. */
  trash: boolean;
  /** The server sends emails about share links (`share_notifications`). */
  linkEmails: boolean;
  /** ...and return visit emails (`share_link_notifications`). */
  visitEmails: boolean;
  /** ...and NDA and refused viewer emails (`share_event_notifications`). */
  eventEmails: boolean;
}

type Gate = Exclude<keyof SettingsSearchContext, "sections">;

export interface SettingsSearchEntry {
  /** The row's `data-setting-id`. */
  id: string;
  section: SettingsSection;
  /** The band the row is in, as its label reads (not upper case). */
  group: string;
  title: string;
  /** The row's line, or a short one for a row whose line changes. */
  description?: string;
  /** Other words that find it, never shown. */
  keywords?: readonly string[];
  /** Only while this is on. */
  when?: Gate;
}

/**
 * Every row, in the order the sections and their bands draw them. A row the
 * server decides on (the notification kinds, which Rust lists) is here by
 * the ids the app ships with.
 */
export const SETTINGS_SEARCH_INDEX: readonly SettingsSearchEntry[] = [
  // General
  {
    id: "theme",
    section: "general",
    group: "Appearance",
    title: "Theme",
    description: "Light, dark, or the same as your system.",
    keywords: ["appearance", "dark mode", "light mode", "night", "colour", "color", "look"],
  },
  {
    id: "skip-trash",
    section: "general",
    group: "Files and links",
    title: "Skip Trash when deleting",
    description: "Items you delete from your own drives are removed for good.",
    keywords: ["delete", "remove", "permanently", "forever", "bin", "recycle"],
    when: "trash",
  },
  {
    id: "link-expiry",
    section: "general",
    group: "Files and links",
    title: "Links expire after",
    description: "For links made with Copy link or after a capture.",
    keywords: ["share", "expiry", "expiration", "days", "never", "copy link"],
  },
  {
    id: "open-at-login",
    section: "general",
    group: "This computer",
    title: "Open at login",
    description: "Starts in the tray, so your files keep syncing after a restart.",
    keywords: ["startup", "start up", "boot", "launch", "login", "log in", "sign in", "background", "tray", "restart"],
  },
  {
    id: "finder",
    section: "general",
    group: "This computer",
    title: "Finder integration",
    description: "Sync badges and right-click sharing.",
    keywords: ["extension", "context menu", "right click", "mac", "share with hippius", "badge", "icon"],
    when: "mac",
  },
  {
    id: "device-name",
    section: "general",
    group: "This computer",
    title: "Device name",
    description: "Shown on your other devices and on files you upload here.",
    keywords: ["computer name", "rename", "this computer", "hostname"],
  },

  // Notifications
  {
    id: "notify-credits",
    section: "notifications",
    group: "In the app",
    title: "Account balance",
    description: "Low balance warnings and completed top ups.",
    keywords: ["credits", "money", "alerts"],
  },
  {
    id: "notify-files",
    section: "notifications",
    group: "In the app",
    title: "Drive",
    description: "Finished syncs and failures.",
    keywords: ["sync", "files", "upload", "errors", "alerts"],
  },
  {
    id: "notify-chat",
    section: "notifications",
    group: "In the app",
    title: "Chat",
    description: "New messages and mentions in team chat.",
    keywords: ["messages", "mentions", "team"],
  },
  {
    id: "notify-link_activity",
    section: "notifications",
    group: "In the app",
    title: "Link activity",
    description: "New views on your shared links.",
    keywords: ["views", "share"],
  },
  {
    id: "email-enabled",
    section: "notifications",
    group: "Email",
    title: "Email notifications",
    keywords: ["mail", "inbox", "unsubscribe"],
  },
  {
    id: "email-low_credit_alerts",
    section: "notifications",
    group: "Email",
    title: "Low account balance alerts",
    keywords: ["email", "credits", "money"],
  },
  {
    id: "email-zero_balance_alerts",
    section: "notifications",
    group: "Email",
    title: "Zero balance alerts",
    keywords: ["email", "credits", "money", "account balance"],
  },
  {
    id: "email-marketing_emails",
    section: "notifications",
    group: "Email",
    title: "Marketing emails & newsletter",
    keywords: ["news", "unsubscribe", "email"],
  },
  {
    id: "link-first-views",
    section: "notifications",
    group: "Emails about your links",
    title: "First views",
    description: "When a link is opened for the first time.",
    keywords: ["email", "share", "opened"],
    when: "linkEmails",
  },
  {
    id: "link-return-visits",
    section: "notifications",
    group: "Emails about your links",
    title: "Return visits",
    description: "When people come back to a link a day or more later.",
    keywords: ["email", "share", "views"],
    when: "visitEmails",
  },
  {
    id: "link-comments",
    section: "notifications",
    group: "Emails about your links",
    title: "New comments",
    description: "Comments are encrypted, so the email says how many, not what they say.",
    keywords: ["email", "share", "link", "replies"],
    when: "linkEmails",
  },
  {
    id: "link-nda",
    section: "notifications",
    group: "Emails about your links",
    title: "NDA accepted",
    description: "When people accept the NDA on a link.",
    keywords: ["email", "share", "agreement"],
    when: "eventEmails",
  },
  {
    id: "link-refused",
    section: "notifications",
    group: "Emails about your links",
    title: "Refused viewers",
    description: "When your allow list turns someone away, with a link to let them in.",
    keywords: ["email", "share", "blocked", "access", "allow list"],
    when: "eventEmails",
  },
  {
    id: "link-summary",
    section: "notifications",
    group: "Emails about your links",
    title: "Summary",
    description: "Views and comments across all your links.",
    keywords: ["email", "digest", "weekly", "daily", "report"],
    when: "linkEmails",
  },

  // Synced folders
  {
    id: "synced-folders",
    section: "sync",
    group: "On this computer",
    title: "Sync a folder",
    description: "The folders this computer keeps in sync, with pause, resume and what to leave out.",
    keywords: ["add folder", "backup", "exclusions", "exclude", "ignore", "remove folder", "stop syncing"],
  },

  // Screenshots & Recording
  {
    id: "shortcut-record",
    section: "capture",
    group: "Shortcuts",
    title: "Recording shortcut",
    description: "From any app, open the capture bar ready to record.",
    keywords: ["keyboard", "hotkey", "keys", "video", "screen recording"],
  },
  {
    id: "shortcut-screenshot",
    section: "capture",
    group: "Shortcuts",
    title: "Screenshot shortcut",
    description: "From any app, drag over an area to capture it and copy its link.",
    keywords: ["keyboard", "hotkey", "keys", "capture"],
  },
  {
    id: "capture-folder",
    section: "capture",
    group: "Saving",
    title: "Capture folder",
    description: "Where screenshots and recordings are saved.",
    keywords: ["location", "drive", "save", "captures"],
  },
  {
    id: "desktop-copy",
    section: "capture",
    group: "Saving",
    title: "Also save a copy to the Desktop",
    description: "As well as the one in your drive.",
    keywords: ["duplicate", "local"],
  },
  {
    id: "desktop-copy-recordings",
    section: "capture",
    group: "Saving",
    title: "Include recordings",
    description: "Recordings can be large.",
    keywords: ["desktop", "video"],
  },
  {
    id: "edited-image",
    section: "capture",
    group: "Saving",
    title: "When saving an edited image",
    description: "What Save does in the screenshot editor.",
    keywords: ["editor", "overwrite", "replace", "copy", "annotate"],
  },
  {
    id: "copy-link",
    section: "capture",
    group: "Sharing",
    title: "Copy a share link after capture",
    description: "Anyone with the link can view it.",
    keywords: ["clipboard", "automatic"],
  },
  {
    id: "open-link",
    section: "capture",
    group: "Sharing",
    title: "Open the link in your browser",
    description: "As soon as it's ready.",
    keywords: ["web", "automatic"],
  },
  {
    id: "chat-preview",
    section: "capture",
    group: "Sharing",
    title: "Show a preview in chats",
    description: "A pasted link shows the picture.",
    keywords: ["slack", "unfurl", "thumbnail", "paste"],
  },
  {
    id: "track-views",
    section: "capture",
    group: "Sharing",
    title: "Track views, comments and reactions",
    description: "See how many people view a link and for how long.",
    keywords: ["insights", "analytics", "stats"],
  },
  {
    id: "countdown",
    section: "capture",
    group: "Recording",
    title: "Countdown",
    description: "Time to get ready after you press Record.",
    keywords: ["timer", "delay", "seconds"],
  },
  {
    id: "system-audio",
    section: "capture",
    group: "Recording",
    title: "Record system audio",
    description: "What your computer plays.",
    keywords: ["sound", "speakers", "microphone"],
  },
  {
    id: "capture-permission",
    section: "capture",
    group: "Permission",
    title: "Screen recording permission",
    description: "macOS asks again about once a month.",
    keywords: ["privacy", "allow", "prompt", "system settings", "private window picker", "bypass"],
    when: "mac",
  },

  // Security
  {
    id: "account-address",
    section: "security",
    group: "Account",
    title: "Account address",
    description: "Copy it, or see it on Hipstats.",
    keywords: ["wallet", "ss58", "copy address", "hipstats", "explorer", "id"],
  },
  {
    id: "recovery-seed",
    section: "security",
    group: "Encryption",
    title: "Recovery seed",
    // The row's line depends on how the account signs in; this one is true for both.
    description: "Opens your files if you forget your unlock password.",
    keywords: ["back up", "backup", "mnemonic", "phrase", "words", "key", "password", "access key"],
  },
  {
    id: "unlock-password",
    section: "security",
    group: "Encryption",
    title: "Unlock password",
    description: "Opens your files on the web and on other computers.",
    keywords: ["change password", "web", "sign in", "key", "passcode"],
  },

  // Devices
  {
    id: "linked-devices",
    section: "devices",
    group: "Linked devices",
    title: "Linked devices",
    description: "The phones and computers signed in to your account.",
    // Not "sign out" or "log out": the action here is Unlink for other
    // devices, and this computer signs out from the account menu.
    keywords: ["unlink", "phone", "computer", "mobile", "remove device"],
  },
  {
    id: "mobile-app",
    section: "devices",
    group: "Apps",
    title: "Mobile app",
    description: "Your files on iPhone and Android.",
    keywords: ["phone", "ios", "android", "app store", "google play", "download", "install"],
  },

  // Updates
  {
    id: "app-version",
    section: "updates",
    group: "App updates",
    title: "Check for updates",
    description: "The version of Hippius on this computer.",
    keywords: ["version", "upgrade", "update", "about"],
  },
  {
    id: "release-channel",
    section: "updates",
    group: "App updates",
    title: "Release channel",
    description: "Stable releases, or new versions early.",
    keywords: ["beta", "stable", "preview", "early access"],
  },

  // Network
  {
    id: "rpc-endpoint",
    section: "network",
    group: "Blockchain",
    title: "RPC endpoint",
    description: "The address Hippius uses to reach the blockchain.",
    keywords: ["node", "websocket", "wss", "chain", "server", "url"],
  },

  // API Token and VPN, behind their release gates
  {
    id: "api-token",
    section: "api-key",
    group: "Your token",
    title: "API token",
    description: "Full access to your account. Treat it like a password.",
    keywords: ["developer", "authorization", "header", "key"],
  },
  {
    id: "vpn-autoconnect",
    section: "vpn",
    group: "Connection",
    title: "Autoconnect on startup",
    description: "Connect to the VPN when Hippius starts.",
    keywords: ["vpn", "launch", "login"],
  },
];

/** Lower case, no accents, straight quotes: what is compared. */
export function foldForSearch(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .toLowerCase();
}

/** The words of a query, folded; punctuation is not a word. */
export function queryTerms(query: string): string[] {
  return foldForSearch(query)
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Whether a word in `text` starts with `term`. */
function hasWordStartingWith(text: string, term: string): boolean {
  return wordStarts(text).some((start) => foldForSearch(text).startsWith(term, start));
}

/** Where each word of `text` starts. */
function wordStarts(text: string): number[] {
  const starts: number[] = [];
  const re = /[\p{L}\p{N}]+/gu;
  for (let m = re.exec(text); m; m = re.exec(text)) starts.push(m.index);
  return starts;
}

/** A piece of a title or line, marked where the query matched it. */
export interface MarkedPart {
  text: string;
  marked: boolean;
}

/**
 * `text` cut where a word starts with one of `terms`: the start of each such
 * word, as long as the term, is marked ("link" marks "Link" in "Links").
 */
export function markMatches(text: string, terms: readonly string[]): MarkedPart[] {
  if (terms.length === 0 || !text) return [{ text, marked: false }];
  const folded = foldForSearch(text);
  // Folding can change a string's length (a ligature); then marks would land
  // on the wrong letters, so nothing is marked.
  if (folded.length !== text.length) return [{ text, marked: false }];
  const marks: Array<[number, number]> = [];
  for (const start of wordStarts(text)) {
    let longest = 0;
    for (const term of terms) if (term.length > longest && folded.startsWith(term, start)) longest = term.length;
    if (longest > 0) marks.push([start, start + longest]);
  }
  if (marks.length === 0) return [{ text, marked: false }];
  const parts: MarkedPart[] = [];
  let at = 0;
  for (const [from, to] of marks) {
    if (from > at) parts.push({ text: text.slice(at, from), marked: false });
    parts.push({ text: text.slice(from, to), marked: true });
    at = to;
  }
  if (at < text.length) parts.push({ text: text.slice(at), marked: false });
  return parts;
}

export interface SettingsSearchHit {
  entry: SettingsSearchEntry;
  title: MarkedPart[];
  description: MarkedPart[] | null;
}

export interface SettingsSearchGroup {
  section: SettingsSection;
  hits: SettingsSearchHit[];
}

/** Whether the row is drawn for this account on this computer. */
export function isSearchable(entry: SettingsSearchEntry, context: SettingsSearchContext): boolean {
  return context.sections.has(entry.section) && (!entry.when || context[entry.when]);
}

/**
 * The rows that match every word of `query`, by section in the sidebar's
 * order and in each section in the order it draws them. A word matches the
 * start of a word in the row's title, line, section name or its other words. Nothing for an empty query.
 */
export function searchSettings(
  query: string,
  context: SettingsSearchContext,
  sectionOrder: readonly { section: SettingsSection; label: string }[],
  index: readonly SettingsSearchEntry[] = SETTINGS_SEARCH_INDEX,
): SettingsSearchGroup[] {
  const terms = queryTerms(query);
  if (terms.length === 0) return [];
  const labels = new Map(sectionOrder.map((s) => [s.section, s.label]));
  const groups: SettingsSearchGroup[] = [];
  for (const { section } of sectionOrder) {
    const hits: SettingsSearchHit[] = [];
    for (const entry of index) {
      if (entry.section !== section || !isSearchable(entry, context)) continue;
      // Not the band's name: "link" would find every row of "Files and links".
      const haystack = [
        entry.title,
        entry.description ?? "",
        labels.get(section) ?? "",
        ...(entry.keywords ?? []),
      ].join(" • ");
      if (!terms.every((term) => hasWordStartingWith(haystack, term))) continue;
      hits.push({
        entry,
        title: markMatches(entry.title, terms),
        description: entry.description ? markMatches(entry.description, terms) : null,
      });
    }
    if (hits.length > 0) groups.push({ section, hits });
  }
  return groups;
}

/** Every hit in the order it is listed: what the arrow keys walk. */
export function flattenHits(groups: readonly SettingsSearchGroup[]): SettingsSearchHit[] {
  return groups.flatMap((g) => g.hits);
}

/** "1 setting" or "6 settings". */
export function settingsCount(count: number): string {
  return `${count} ${count === 1 ? "setting" : "settings"}`;
}
