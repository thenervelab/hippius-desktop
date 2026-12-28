import { invoke } from "@tauri-apps/api/core";

/**
 * Copy something the clipboard should not keep (the recovery seed). Rust
 * copies it, marked so clipboard history leaves it out, and takes it off
 * again after 30 seconds, but only while the clipboard still holds it: what
 * the user copied since is left alone. Rust holds the wait, so closing the
 * dialog or reloading the page does not cancel it. Rejects when it could
 * not be copied.
 */
export async function copySecret(secret: string): Promise<void> {
  await invoke("copy_secret_to_clipboard", { secret });
}
