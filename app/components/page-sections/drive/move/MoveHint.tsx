"use client";

import { useEffect } from "react";
import { toast } from "sonner";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { shouldShowMoveHint } from "@/app/lib/drive-move/moveLogic";
import { useDriveMove } from "./DriveMoveProvider";

export const MOVE_HINT = "Drag files onto a folder to move them";

/**
 * Says once, in a toast, that rows can be dragged onto folders: the first time
 * a drive shows a folder and something to put in it. Draws nothing, so it
 * never pushes the files down.
 */
export default function MoveHint({ rows }: { rows: readonly FormattedUserFile[] }) {
  const move = useDriveMove();
  const dismiss = move?.dismissHint;
  const due = Boolean(
    move && !move.target.readOnlyReason && move.hintSeen === false && shouldShowMoveHint(rows, false),
  );
  useEffect(() => {
    if (!due || !dismiss) return;
    toast(MOVE_HINT, { id: "move-hint" });
    dismiss();
  }, [due, dismiss]);
  return null;
}
