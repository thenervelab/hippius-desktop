"use client";

import { useEffect } from "react";
import { useSetAtom } from "jotai";
import { checkForUpdates } from "@/app/components/updater/checkForUpdates";
import { updateCheckCompleteAtom } from "@/app/components/updater/updateStore";
import { refreshUnreadCountAtom } from "@/components/page-sections/notifications/notificationStore";

/** One check per page load, however often the component mounts. */
let checkedThisLoad = false;

/**
 * Looks for an update when the app starts and says when it has looked: the
 * splash waits for that before it moves on. Renders nothing; the update dialog
 * is mounted by `UpdateDialogWrapper`.
 */
export default function UpdateChecker() {
  const refreshUnread = useSetAtom(refreshUnreadCountAtom);
  const setUpdateCheckComplete = useSetAtom(updateCheckCompleteAtom);

  useEffect(() => {
    if (checkedThisLoad) {
      setUpdateCheckComplete(true);
      return;
    }
    checkedThisLoad = true;
    void checkForUpdates()
      .then(() => refreshUnread())
      .catch((err) => console.warn("[UpdateChecker] failed:", err))
      .finally(() => setUpdateCheckComplete(true));
  }, [refreshUnread, setUpdateCheckComplete]);

  return null;
}
