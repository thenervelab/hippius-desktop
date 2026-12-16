import { isTauri } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";

/** Open a link in the system browser (or mail app), never inside the app. */
export const openExternalLink = async (url: string) => {
  try {
    await openUrl(url);
  } catch (error) {
    console.error("Failed to open link:", error);
    // Only in a plain browser (`pnpm dev`), where the opener is not there.
    if (!isTauri()) window.open(url, "_blank");
  }
};
