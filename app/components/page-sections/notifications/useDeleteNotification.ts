import { useCallback, useState } from "react";
import { useSetAtom } from "jotai";
import { toast } from "sonner";

import { deleteNotification } from "@/app/lib/helpers/notificationsDb";
import { refreshNotificationsAtom } from "./notificationStore";

/** Long enough for the row to fade out before the list closes over it. */
const FADE_MS = 160;

/**
 * Delete one notification. `deleting` hides its row meanwhile; a refusal
 * brings the row back and says so.
 */
export function useDeleteNotification(id: number | undefined) {
  const refresh = useSetAtom(refreshNotificationsAtom);
  const [deleting, setDeleting] = useState(false);

  const remove = useCallback(async () => {
    if (id === undefined) return;
    setDeleting(true);
    try {
      await new Promise((resolve) => setTimeout(resolve, FADE_MS));
      await deleteNotification(id);
    } catch (error) {
      console.error("Failed to delete notification:", error);
      setDeleting(false);
      toast.error("Couldn't delete the notification");
      return;
    }
    await refresh();
  }, [id, refresh]);

  return { deleting, remove };
}
