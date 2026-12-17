import { toast } from "sonner";

import type { FolderRow } from "./folderRows";

/**
 * Says why nothing is done when a row's name also answers to another drive
 * (`sharesItsName`), and whether that was so. Asked before anything that
 * changes a drive which is only online: it could reach the other one.
 */
export function refuseSharedName(row: Pick<FolderRow, "folderName" | "sharesItsName">): boolean {
  if (!row.sharesItsName) return false;
  toast.error(`You have two drives called “${row.folderName}”`, {
    description:
      "They can't be told apart from here, so neither was touched. Do this on the computer that syncs the one you mean.",
  });
  return true;
}
