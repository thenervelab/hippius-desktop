// "Share folder" and "Manage access" for a folder row, built once for the
// three file menus (the row's three dots, the card's menu and the right
// click), so a folder offers the same two items however its menu is opened.

import React, { useCallback } from "react";
import { useSetAtom } from "jotai";
import { FolderInput, Users } from "lucide-react";

import type { ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import { FOLDER_ROLES_ENABLED, SHARED_DRIVES_ENABLED } from "@/app/lib/featureFlags";
import { shareDialogAtom, shareDriveModalAtom } from "@/app/lib/global-atoms/sharesAtoms";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useOwnedFolderSharing } from "@/app/lib/hooks/useOwnedFolderSharing";
import {
  useFolderShareInviteOffered,
  useManageableMemberDriveLabels,
  useMemberDriveLabels,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { folderSharingKey } from "@/app/lib/shared-drives/folderRowSharing";
import {
  canShareFolderGrant,
  folderGrantPathPrefix,
  FOLDER_GRANT_DISABLED_TOOLTIP,
} from "@/app/lib/utils/folderGrantGating";
import { isMemberDriveLabel } from "@/app/lib/utils/folderShareGating";

export interface FolderAccessOptions {
  /** The folder the row is listed under; a folder row may carry only its name. */
  basePath: string | null | undefined;
  /** The row is mid-deletion: both items show, disabled. */
  disabled?: boolean;
  /** Called first on a click: a menu that must close itself does it here. */
  onOpen?: () => void;
}

/**
 * Builds a folder's Share folder and Manage access items.
 *
 * - Share folder: a folder invite, in an own drive or one this account
 *   manages. Shown disabled with its reason until the server takes folder
 *   grants.
 * - Manage access: only on a folder shared on its own, the same panel its
 *   row mark opens. `driveLabel` is the drive whose shared folders are
 *   looked up (one request per drive, shared by every row of it).
 */
export function useFolderAccessItems(
  driveLabel: string | null | undefined,
): (file: FormattedUserFile, options: FolderAccessOptions) => ActionItem[] {
  const folderGrantsEnabled = useFolderShareInviteOffered();
  const memberDriveLabels = useMemberDriveLabels();
  const manageableMemberDriveLabels = useManageableMemberDriveLabels();
  const manageableLabels = FOLDER_ROLES_ENABLED ? manageableMemberDriveLabels : undefined;
  const sharedFolders = useOwnedFolderSharing(driveLabel);
  const setInviteDialogTarget = useSetAtom(shareDialogAtom);
  const setManageAccessTarget = useSetAtom(shareDriveModalAtom);

  return useCallback(
    (file, { basePath, disabled = false, onOpen }) => {
      if (!SHARED_DRIVES_ENABLED || !file.isFolder) return [];
      const items: ActionItem[] = [];

      const label = file.label;
      const pathPrefix = folderGrantPathPrefix(file, basePath ?? "");
      if (!isMemberDriveLabel(label, memberDriveLabels) || Boolean(label && manageableLabels?.has(label))) {
        const canGrant = canShareFolderGrant(file, folderGrantsEnabled, memberDriveLabels, manageableLabels);
        items.push({
          icon: <FolderInput className="size-4" />,
          itemTitle: "Share folder",
          onItemClick: () => {
            if (!canGrant || !label || !pathPrefix) return;
            onOpen?.();
            setInviteDialogTarget({ label, folderName: file.name, pathPrefix });
          },
          disabled: disabled || !canGrant,
          tooltip: !disabled && !canGrant ? FOLDER_GRANT_DISABLED_TOOLTIP : undefined,
        });
      }

      const sharedKey = folderSharingKey(pathPrefix);
      if (label && label === driveLabel && sharedFolders.has(sharedKey)) {
        items.push({
          icon: <Users className="size-4" />,
          itemTitle: "Manage access",
          onItemClick: () => {
            onOpen?.();
            setManageAccessTarget({ label, folderName: file.name, pathPrefix: sharedKey });
          },
          disabled,
        });
      }
      return items;
    },
    [
      driveLabel,
      folderGrantsEnabled,
      memberDriveLabels,
      manageableLabels,
      sharedFolders,
      setInviteDialogTarget,
      setManageAccessTarget,
    ],
  );
}
