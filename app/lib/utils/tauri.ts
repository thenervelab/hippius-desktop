/* eslint-disable @typescript-eslint/no-explicit-any */
import { openUrl } from "@tauri-apps/plugin-opener";

export const openExternalLink = async (url: string) => {
  try {
    await openUrl(url);
  } catch (error) {
    console.error("Failed to open link:", error);
    // Fallback to window.open if tauri plugin fails (e.g. in browser dev mode)
    window.open(url, "_blank");
  }
};
