import type { AvailableUpdate } from "@/lib/tauri/updates";

/**
 * Dev-only preview data for UpdateDialog. The real update is null when no
 * update is available, so the dev panel's forced "available" and
 * "downloading" states borrow this to show a version, release notes and a
 * byte counter. UpdateDialog only reads it behind its NODE_ENV check, so it
 * drops out of production builds.
 */
export const MOCK_VERSION = "0.4.1.3";
export const MOCK_TOTAL_BYTES = 12 * 1024 * 1024; // 12 MB
const MOCK_BODY = `## What's New

We've made a couple of improvements to the Drive experience that have been bugging users for a while.

## Improvements

**Files and folders now sort the way you'd expect** Files and folders in My Drive are now sorted the same way macOS Finder sorts them. Symbols and underscores come first, then numbered files in the right order (so \`file9\` shows before \`file10\`), then everything else alphabetically.

**Filter dropdowns now open in the right place** Clicking the File Type, Size, or other filters now opens the menu anchored to the trigger button instead of jumping to the corner of the screen.`;

export const MOCK_UPDATE: AvailableUpdate = {
  version: MOCK_VERSION,
  currentVersion: MOCK_VERSION,
  notes: MOCK_BODY,
  channel: "production",
  installInPlace: true,
  releasePageUrl:
    "https://github.com/thenervelab/hippius-desktop/releases/latest",
  manualInstallHint:
    "Download the installer from https://github.com/thenervelab/hippius-desktop/releases/latest and run it.",
};
