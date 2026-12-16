"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { FolderPlus, FolderSync, FolderUp, Upload } from "lucide-react";

import {
  newFolderTargetAtom,
  pageContextActionsAtom,
} from "@/app/lib/global-atoms/contextMenuAtoms";
import {
  UPLOAD_FILE_LABEL,
  UPLOAD_FOLDER_LABEL,
  SYNC_FOLDER_LABEL,
} from "@/app/components/page-sections/drive/uploadActions";
import { menuGroups, type ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";

import PointerMenu from "./PointerMenu";

/** Where the menu was opened, in viewport coordinates. */
interface MenuPoint {
  x: number;
  y: number;
}

/**
 * Whether the right-click landed on something the OS menu should handle:
 * a text field, or a selection the user may want to copy.
 */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  if (target.closest("input, textarea, [contenteditable='true']")) return true;
  return (window.getSelection()?.toString().length ?? 0) > 0;
}

/**
 * The app's own right-click menu, mounted once in `app/(pages)/layout.tsx`.
 *
 * Replaces the WebView's Back / Reload / Inspect Element menu, which is a
 * developer menu that says nothing a user of this app wants. What it
 * offers is whatever the current surface registered through
 * `pageContextActionsAtom`, so the menu and that page's own toolbar always
 * run the same handlers against the same folder.
 *
 * **Only on surfaces that registered.** Pages that manage files — Overview,
 * the drive list, and any folder opened inside a drive — register through
 * that atom; Settings, Security and the rest never do, and get no menu.
 * Without that check the menu opened everywhere and, with no page actions
 * to list, showed a lone New Folder item on pages that have no folders.
 *
 * **It yields to a menu that already handled the event.** File rows and
 * folder cards have their own menus and call `preventDefault`; checking
 * `defaultPrevented` rather than relying on `stopPropagation` means a row
 * menu wins whether or not it stops the event, and a row that forgets to
 * stop it does not get two menus.
 *
 * **It yields to editable text.** Right-clicking an input or a selection
 * should still offer Cut / Copy / Paste — replacing that with folder
 * actions takes away the only way to copy a wallet address by mouse.
 */
const AppContextMenu: React.FC = () => {
  const actions = useAtomValue(pageContextActionsAtom);
  const setNewFolderTarget = useSetAtom(newFolderTargetAtom);
  const [point, setPoint] = useState<MenuPoint | null>(null);

  const close = useCallback(() => setPoint(null), []);

  useEffect(() => {
    // No registration means this surface manages no files, so there is
    // nothing to offer and the event is left alone.
    if (!actions) return;

    const onContextMenu = (e: MouseEvent) => {
      // A row or card menu took it. Ours would otherwise open on top.
      if (e.defaultPrevented) return;
      if (isEditableTarget(e.target)) return;
      e.preventDefault();
      setPoint({ x: e.clientX, y: e.clientY });
    };
    document.addEventListener("contextmenu", onContextMenu);
    return () => document.removeEventListener("contextmenu", onContextMenu);
  }, [actions]);

  // A surface that unregisters while its menu is open — navigating away
  // with the menu up — must not leave it floating over the next page.
  useEffect(() => {
    if (!actions) close();
  }, [actions, close]);

  useEffect(() => {
    if (!point) return;
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, [point, close]);

  if (!point || !actions) return null;

  const uploadsBlocked = Boolean(actions.uploadsBlocked);
  // The New menu's order: a folder, then the uploads.
  const create: ActionItem[] = [
    {
      // Always offered. With no folder open (Overview, the drive list) it
      // creates in the main drive's root, which is the only unambiguous
      // "here" those surfaces have.
      itemTitle: "New folder",
      icon: <FolderPlus className="size-4" />,
      onItemClick: () => setNewFolderTarget(actions.newFolderTarget ?? { kind: "local" }),
    },
  ];
  if (actions.onUploadFile) {
    create.push({
      itemTitle: UPLOAD_FILE_LABEL,
      icon: <Upload className="size-4" />,
      onItemClick: actions.onUploadFile,
      disabled: uploadsBlocked,
    });
  }
  if (actions.onUploadFolder) {
    create.push({
      itemTitle: UPLOAD_FOLDER_LABEL,
      icon: <FolderUp className="size-4" />,
      onItemClick: actions.onUploadFolder,
      disabled: uploadsBlocked,
    });
  }
  const sync: ActionItem[] = actions.onSyncFolder
    ? [
        {
          itemTitle: SYNC_FOLDER_LABEL,
          icon: <FolderSync className="size-4" />,
          onItemClick: actions.onSyncFolder,
          disabled: uploadsBlocked,
        },
      ]
    : [];

  return (
    <PointerMenu
      x={point.x}
      y={point.y}
      label="New"
      items={menuGroups(create, sync)}
      onClose={close}
    />
  );
};

export default AppContextMenu;
