// What a file or folder menu offers, in what order, shared by the row's
// three-dots menu (files table), the card's menu (card view) and the
// right-click menu (`ui/context-menu`), so the three cannot drift apart.
//
// The menu follows the design: View first, a line, then Share and Save as
// submenus around Rename, Star, Move to… and Select, File Details, and Move to Trash
// alone below a line. The groups behind it, in the order the builders give
// them, and a group with nothing in it leaves no divider:
//
//   1. open      Open, Expand Folder, View, Edit image
//   2. share     Copy link, Share via link, View insights, Share folder, Manage access
//   3. organize  Rename, Star, Move to…, Select
//   4. local     Download, Save to Desktop, Reveal in Finder
//   5. info      Retry sync / Dismiss, File Details
//   6. delete    Move to Trash (Delete forever), last
//
// `nestFileMenu` (`fileMenuNesting.ts`) regroups them into the design's
// shape: pass `fileMenu` to `TableActionMenu`, or build the right-click menu.
//
// An item that cannot apply to a row is left out rather than shown disabled
// (Edit image off a picture, View insights with no link, Reveal and Save to
// Desktop for a file not on this computer). An item that is disabled with a
// reason (Rename mid-sync, a folder link before the server has them) keeps
// its reason.

import React from "react";
import { PenLine, SquareCheck } from "lucide-react";
import { toast } from "sonner";

import type { ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { offersImageEditor } from "@/app/lib/capture/editor/driveEntry";
import { openFileInEditor } from "@/app/lib/tauri/captureEditor";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { isSelectableRow } from "@/app/lib/utils/selectableRow";
import { resolveRowRelativePath } from "@/app/lib/utils/rowRelativePath";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";

export { nestFileMenu } from "./fileMenuNesting";

export const EDIT_IMAGE_LABEL = "Edit image";
export const SELECT_LABEL = "Select";

/**
 * "Select": the checkboxes, with this row ticked, so more can be ticked and
 * moved or deleted together. Nothing for a row the selection does not take.
 */
export function selectMenuItems(file: FormattedUserFile, onSelect: () => void): ActionItem[] {
  if (!isSelectableRow(file)) return [];
  return [{ icon: <SquareCheck className="size-4" />, itemTitle: SELECT_LABEL, onItemClick: onSelect }];
}

export interface EditImageOptions {
  /** The editor ships on this computer (`useCaptureAvailability() === "available"`). */
  enabled: boolean;
  /** The row is in a drive shared with this account. */
  memberDrive: boolean;
  /** The folder the row is listed under, which its name is resolved against. */
  basePath: string;
  disabled?: boolean;
  /** Called first on a click: a menu that must close itself does it here. */
  onOpen?: () => void;
}

/**
 * "Edit image" for a PNG or JPEG in an own drive (`offersImageEditor`), or
 * nothing. Opens the screenshot editor on the clicked row's path, resolved
 * against the folder it is listed under (a nested `Trips/Shot.png` resolved
 * against the page's path would open a different file, or none). A picture
 * only on the server is opened by its id and content hash; Rust checks it
 * all again when the editor opens.
 */
export function editImageItems(file: FormattedUserFile, options: EditImageOptions): ActionItem[] {
  if (
    !offersImageEditor(
      {
        name: file.name,
        isFolder: Boolean(file.isFolder),
        label: file.label,
        cloudOnly: isCloudOnlyRow(file),
        serverFileId: file.fileId,
        memberDrive: options.memberDrive,
      },
      options.enabled,
    )
  ) {
    return [];
  }
  return [
    {
      icon: <PenLine className="size-4" />,
      itemTitle: EDIT_IMAGE_LABEL,
      onItemClick: () => {
        options.onOpen?.();
        if (!file.label) return;
        openFileInEditor(
          file.label,
          resolveRowRelativePath(options.basePath, file.actualFileName || file.name),
          { fileId: file.fileId, arionHash: file.arionCid },
        ).catch((error) => toast.error(tauriErrorMessage(error)));
      },
      disabled: options.disabled,
    },
  ];
}
