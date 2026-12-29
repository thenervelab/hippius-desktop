"use client";

import { checkForUpdate, noteUpdatePrompted } from "@/lib/tauri/updates";
import { tauriErrorDetail } from "@/lib/utils/dispatchTauriError";
import {
  addNotification,
  updateNotificationExists,
} from "@/lib/helpers/notificationsDb";
import { toast } from "sonner";
import { openUpdateDialog } from "@/app/components/updater/updateStore";

/**
 * Shown only when a rejection carried no Rust-owned message: an IPC transport
 * failure, which arrives as a bare `{}`. Every error `updates.rs` returns
 * names a next step.
 */
export const UPDATE_FAILED_FALLBACK = "Please try again later.";

/**
 * Ask Rust for a newer version and, if there is one, put it in the bell and
 * open the update dialog, which then does the download and the restart.
 *
 * The check runs in Rust, not through the updater plugin's own `check()`: that
 * one only knows the update address compiled into the app, so a beta build
 * would ask for production releases.
 *
 * A failure is shown only when the person asked (`userStarted`, the bell's
 * Install update). The checks at launch and on Rust's timer fail quietly: a
 * red "Update failed" nobody asked for, often just because the computer was
 * offline at launch, says nothing they can act on.
 */
export async function checkForUpdates({ userStarted = false }: { userStarted?: boolean } = {}): Promise<void> {
  try {
    const update = await checkForUpdate();
    if (!update) return;
    const { version, notes } = update;

    if (!(await updateNotificationExists(version))) {
      await addNotification({
        userAddress: "system",
        notificationType: "Hippius",
        notificationSubtype: version,
        notificationTitleText: "Update available",
        notificationDescription: `Hippius Drive ${version} is ready. Install and restart now.`,
        notificationLinkText: "Install update",
        // A key, not words: the bell and the notifications page match it,
        // and rows saved by older versions carry it.
        notificationLink: "Install Update",
        notificationReleaseNotes: notes,
      });
    }

    openUpdateDialog();

    // The background check reads this, so a dialog that was closed is not
    // opened again by its timer.
    void noteUpdatePrompted(version);
  } catch (err) {
    console.warn("[Updater] check failed:", err);
    if (!userStarted) return;
    // Rust words every refusal and already names the way to install by hand.
    toast.error("Update failed", {
      description: tauriErrorDetail(err) || UPDATE_FAILED_FALLBACK,
      duration: 8000,
    });
  }
}
