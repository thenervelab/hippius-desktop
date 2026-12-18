/**
 * Copying something the clipboard should not keep (the recovery seed): it is
 * cleared again after a while, whatever has happened to the dialog it was
 * copied from. The wait lives in this module, not in a component, and holds
 * only a digest, never the text.
 *
 * Where the page may read the clipboard, what was copied since is left alone:
 * the content is compared first. This app's webviews do not grant that
 * (asking would raise a paste prompt out of nowhere), so there the clipboard
 * is cleared without looking. Losing something copied meanwhile costs a
 * second copy; a seed left behind costs the account.
 */
export const COPIED_SECRET_TTL_MS = 30_000;

interface Copied {
  digest: Promise<string | null>;
  timer: ReturnType<typeof setTimeout> | null;
  /**
   * The clipboard turned out unreadable. Retries then clear at once, inside
   * the click that set them off, which is the only time WebKit lets them.
   */
  unreadable: boolean;
}

let copied: Copied | null = null;

async function digestOf(text: string): Promise<string | null> {
  try {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/** Nothing left to clear. */
function forget() {
  if (copied?.timer) clearTimeout(copied.timer);
  copied = null;
  stopWaitingForUser();
}

const USER_SIGNS = ["focus", "pointerdown", "keydown"] as const;

function stopWaitingForUser() {
  for (const name of USER_SIGNS) window.removeEventListener(name, retry, true);
}

function retry() {
  stopWaitingForUser();
  if (copied) void clear(copied);
}

/** Whether the clipboard holds something else now; false when it cannot be told. */
async function holdsSomethingElse(target: Copied): Promise<boolean> {
  try {
    const permission = await navigator.permissions.query({ name: "clipboard-read" as PermissionName });
    if (permission.state === "granted") {
      const [was, now] = await Promise.all([target.digest, navigator.clipboard.readText().then(digestOf)]);
      return was !== null && now !== null && was !== now;
    }
  } catch {
    // Not readable, or no way to ask.
  }
  target.unreadable = true;
  return false;
}

async function clear(target: Copied) {
  if (!target.unreadable) {
    const other = await holdsSomethingElse(target);
    // Copied again while that was read.
    if (copied !== target) return;
    if (other) {
      forget();
      return;
    }
  }
  try {
    await navigator.clipboard.writeText("");
    if (copied === target) forget();
  } catch {
    // Refused while the window is in the background, or without a click
    // just before it: try again as soon as the user is back.
    if (copied !== target) return;
    for (const name of USER_SIGNS) window.addEventListener(name, retry, true);
  }
}

/** Copy `secret`, and clear it from the clipboard after `ttlMs`. Rejects when it could not be copied. */
export async function copySecret(secret: string, ttlMs: number = COPIED_SECRET_TTL_MS): Promise<void> {
  await navigator.clipboard.writeText(secret);
  forget();
  const target: Copied = { digest: digestOf(secret), timer: null, unreadable: false };
  target.timer = setTimeout(() => void clear(target), ttlMs);
  copied = target;
}
