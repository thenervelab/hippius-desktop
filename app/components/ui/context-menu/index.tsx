import React from "react";
import { deleteLabel, offersDeleteOnRow, useDeleteMode } from "@/app/lib/trash/deleteMode";
import {
  Copy,
  Download,
  Eye,
  FolderInput,
  FolderOpen,
  Link2,
  MonitorDown,
  Pencil,
  Trash2,
} from "lucide-react";
import { Icons } from "@/components/ui";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { isPreviewableFileName } from "@/app/lib/utils/filePreviewType";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import {
  canShareFolder,
  offersShareAction,
  offersWriteAction,
  isMemberDriveLabel,
  FOLDER_SHARE_DISABLED_TOOLTIP,
  shareTargetFor,
} from "@/app/lib/utils/folderShareGating";
import {
  canShareFolderGrant,
  folderGrantPathPrefix,
  FOLDER_GRANT_DISABLED_TOOLTIP,
} from "@/app/lib/utils/folderGrantGating";
import {
  useManageableMemberDriveLabels,
  useMemberDriveLabels,
  useWritableMemberDriveLabels,
  useFolderShareInviteOffered,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { revealFile } from "@/lib/utils/revealFile";
import { saveFileToDesktop } from "@/lib/utils/saveFileToDesktop";
import { useAtomValue, useSetAtom } from "jotai";
import { toast } from "sonner";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";
import { revealMenuLabel } from "@/lib/utils/isMacPlatform";
import { editImageItems, selectMenuItems } from "@/app/components/page-sections/drive/fileMenuItems";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { generateFolderUrl } from "@/app/utils/folderUrlUtils";
import { pageFolderHref, useDriveRoute } from "@/app/components/page-sections/drive/driveRoute";
import { Folder } from "@/components/ui/icons";
import { menuGroups, type ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import PointerMenu from "@/components/ui/context-menu/PointerMenu";
import {
  shareDialogAtom,
  driveTrashEnabledAtom,
  folderShareFeatureEnabledAtom,
  memberFolderSharesEnabledAtom,
  shareFeatureEnabledAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { FOLDER_ROLES_ENABLED, SHARED_DRIVES_ENABLED } from "@/app/lib/featureFlags";
import { canRenameFile, MOVE_DISABLED_TOOLTIP, RENAME_DISABLED_TOOLTIP } from "@/app/lib/utils/renameGating";
import { copyLinkLabel, linkPathFor } from "@/app/components/page-sections/drive/existingLink";
import { useExistingLinks } from "@/app/components/page-sections/drive/useExistingLinks";
import { useCopyExistingLink } from "@/app/components/page-sections/drive/useCopyExistingLink";
import { useDriveMove } from "@/app/components/page-sections/drive/move/DriveMoveProvider";
import { useFileInsightsItem } from "@/app/components/page-sections/drive/useCaptureInsightsItem";
import { useStars } from "@/app/lib/starred/useStars";
import { canStar, starLabelOf } from "@/app/lib/starred/starState";
import { StarMenuIcon, starMenuLabel } from "@/app/lib/starred/starMenu";

interface ContextMenuProps {
  x: number;
  y: number;
  file: FormattedUserFile | null;
  onClose: () => void;
  onDelete?: (file: FormattedUserFile) => void;
  /** "Select": the checkboxes, with this row ticked. Hidden when omitted. */
  onSelectRow?: (file: FormattedUserFile) => void;
  onSelectFile?: (file: FormattedUserFile) => void;
  onShowFileDetails?: (file: FormattedUserFile) => void;
  onFileDownload: (
    file: FormattedUserFile,
    polkadotAddress: string
  ) => void;
  /**
   * Open the "Share via link" modal for this file. Wired from
   * `DriveContent` via `shareModalFileAtom`. The menu hides the
   * Share row when this is omitted, so consumers that don't want
   * the feature don't need a no-op handler.
   */
  onShareFile?: (file: FormattedUserFile) => void;
  /**
   * Open the rename dialog for this file/folder. Wired from consumers via
   * `renameModalFileAtom`. The row is hidden when omitted (same convention
   * as `onShareFile`) and disabled — not hidden — when the entry isn't
   * renameable yet (`canRenameFile`), mirroring the Delete row's treatment
   * of mid-sync files.
   */
  onRename?: (file: FormattedUserFile) => void;
  /**
   * Open the Move to… picker for this row. Hidden when omitted, and under
   * the same write and sync gates as Rename.
   */
  onMove?: (file: FormattedUserFile) => void;
  /**
   * The drive-relative folder the listing is showing (the table's
   * `currentSubfolderPath`). A folder row may carry only its basename, so
   * "Share folder" resolves its path against this, the same way "Share via
   * link" does; without it a nested folder would resolve to a same-named
   * folder at the drive root.
   */
  basePath?: string | null;
}

/**
 * The right-click menu of a file or folder: the same items in the same order
 * as the row's three dots (`nestFileMenu`), drawn by the same menu, at the
 * pointer.
 */
export default function FileContextMenu({
  x,
  y,
  file,
  onClose,
  onDelete,
  onSelectRow,
  onSelectFile,
  onShowFileDetails,
  onFileDownload,
  onShareFile,
  onRename,
  onMove,
  basePath,
}: ContextMenuProps) {
  // "Delete", or with Trash on "Move to Trash" ("Delete forever" while
  // Option is held or Trash is skipped).
  const deleteMode = useDeleteMode(file ? [file] : []);
  const { polkadotAddress } = useWalletAuth();
  const { getParam } = useUrlParams();
  const driveRoute = useDriveRoute();
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  const folderSharesEnabled = useAtomValue(folderShareFeatureEnabledAtom);
  // "Share folder" is live: always behind the folder-roles flag, else once
  // the server advertises folder grants.
  const folderInvitesOffered = useFolderShareInviteOffered();
  const setInviteDialogTarget = useSetAtom(shareDialogAtom);
  // Which of this listing's rows sit in a drive shared WITH this account.
  const memberDriveLabels = useMemberDriveLabels();
  // Whether a folder in one of those drives may be shared by link: an
  // Editor or Manager, on a server that takes `owner_ss58` (hcfs #458).
  const memberFolderShares = useAtomValue(memberFolderSharesEnabledAtom);
  const writableMemberDriveLabels = useWritableMemberDriveLabels();
  const folderRolesEnabled = FOLDER_ROLES_ENABLED;
  const manageableMemberDriveLabels = useManageableMemberDriveLabels();
  // Copy link for a file or folder that already has a live link, by the same
  // lookup as the row's link icon and the three-dots menu.
  const { linkFor } = useExistingLinks();
  const copyExistingLink = useCopyExistingLink();
  const driveMove = useDriveMove();
  // View insights for any file, by the same rule as the row menus.
  const fileInsightsItem = useFileInsightsItem();
  // Edit image: the screenshot editor ships on this computer.
  const imageEditorEnabled = useCaptureAvailability() === "available";
  // Star / Unstar, first in the organize group.
  const stars = useStars(file ? [starLabelOf(file)] : []);

  if (!file) return null;

  const handleShowFileDetails = () => {
    onShowFileDetails?.(file);
  };

  const revealInFileManager = async () => {
    try {
      await revealFile({
        sourcePath: file.source,
        label: file.label,
        accountId: polkadotAddress ?? undefined,
        fileName: file.actualFileName || file.name,
      });
    } catch (error) {
      console.error("Failed to reveal in file manager:", error);
      toast.error(tauriErrorMessage(error));
    }
  };

  const saveToDesktop = async () => {
    try {
      toast.success(
        await saveFileToDesktop({
          sourcePath: file.source,
          label: file.label,
          accountId: polkadotAddress ?? undefined,
          fileName: file.actualFileName || file.name,
        }),
      );
    } catch (error) {
      toast.error(tauriErrorMessage(error));
    }
  };

  // A page whose rows come from many drives (Starred) says where a folder opens.
  const folderUrl =
    pageFolderHref(driveRoute, file) ?? generateFolderUrl(file, getParam, undefined, driveRoute.basePath).url;

  const linkPath = linkPathFor(file, basePath);
  const existingLink = linkFor(file, linkPath);
  // Resolved as Share via link resolves it (`shareTargetFor`), so the panel's
  // Create link makes the link for the same file Share would.
  const insightsItems = fileInsightsItem(file, shareTargetFor(file, basePath).relativePath, onClose);

  // A whole drive's row (Starred) offers Open and Star only: its source is
  // the drive's sync root, so Delete, Rename and the rest would act on the
  // whole drive folder.
  const wholeDrive = Boolean(file.isDriveRoot);
  const mayWrite = offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels);
  const item = (
    title: string,
    icon: React.ReactNode,
    run: () => void,
    over: Partial<ActionItem> = {},
  ): ActionItem => ({ itemTitle: title, icon, onItemClick: run, ...over });

  const editImage = editImageItems(file, {
    enabled: imageEditorEnabled,
    memberDrive: isMemberDriveLabel(file.label, memberDriveLabels),
    basePath: basePath ?? "",
    onOpen: onClose,
  });

  const openGroup: ActionItem[] = [];
  if (!wholeDrive && !file.isFolder && isPreviewableFileName(file.name) && onSelectFile) {
    openGroup.push(item("View", <Eye className="size-4" />, () => onSelectFile(file)));
  }
  if (file.isFolder) {
    openGroup.push({ itemTitle: "Open", icon: <Folder className="size-4" />, isLink: true, href: folderUrl });
  } else if (driveRoute.showInFolder) {
    // A list of files from everywhere (the Overview) goes to where this one is.
    openGroup.push(item("Open folder", <FolderOpen className="size-4" />, () => driveRoute.showInFolder?.(file)));
  }
  if (!wholeDrive) openGroup.push(...editImage);

  const shareGroup: ActionItem[] = [];
  if (!wholeDrive) {
    // Copy link: the link this file or folder already has, above Share via
    // link (which makes a new one).
    if (existingLink) {
      shareGroup.push(
        item(copyLinkLabel(existingLink), <Copy className="size-4" />, () => {
          void copyExistingLink(existingLink, { file, relativePath: linkPath });
        }),
      );
    }

    // Share via link: appears when the server advertises `shares: true`, a
    // parent wired `onShareFile`, and either a FILE the sync engine has
    // finished uploading (so the recipient's anonymous fetch will succeed) or
    // a FOLDER, which mints a live browsable link server-side.
    //
    // An in-flight file and an old-server deployment still hide the row
    // entirely. A folder shows DISABLED with a tooltip until the server
    // confirms the `folder_shares` capability (`canShareFolder`), matching
    // Rename: the capability stays discoverable and the reason is stated.
    if (
      (file.isFolder || file.syncStatus === "synced") &&
      shareEnabled &&
      offersShareAction(file, memberDriveLabels, { memberFolderShares, writableMemberDriveLabels }) &&
      onShareFile
    ) {
      const blocked = Boolean(file.isFolder && !canShareFolder(file, folderSharesEnabled));
      shareGroup.push(
        item("Share via link", <Link2 className="size-4" />, () => onShareFile(file), {
          disabled: blocked,
          tooltip: blocked ? FOLDER_SHARE_DISABLED_TOOLTIP : undefined,
        }),
      );
    }

    // View insights: a file with a link, after Share via link.
    shareGroup.push(...insightsItems);

    // Share folder: a folder invite. Join is console-only.
    if (SHARED_DRIVES_ENABLED && file.isFolder) {
      const canGrant = canShareFolderGrant(
        file,
        folderInvitesOffered,
        memberDriveLabels,
        folderRolesEnabled ? manageableMemberDriveLabels : undefined,
      );
      const notYet = !folderInvitesOffered && !isMemberDriveLabel(file.label, memberDriveLabels);
      if (canGrant || notYet) {
        shareGroup.push(
          item(
            "Share folder",
            <FolderInput className="size-4" />,
            () => {
              const pathPrefix = folderGrantPathPrefix(file, basePath);
              if (!file.label || !pathPrefix) return;
              setInviteDialogTarget({ label: file.label, folderName: file.name, pathPrefix });
            },
            canGrant ? {} : { disabled: true, tooltip: FOLDER_GRANT_DISABLED_TOOLTIP },
          ),
        );
      }
    }
  }

  const organizeGroup: ActionItem[] = [];
  if (canStar(file, basePath)) {
    const starred = stars.isStarred(file, basePath);
    organizeGroup.push(
      item(starMenuLabel(starred), <StarMenuIcon starred={starred} />, () => {
        void stars.toggleRow(file, basePath);
      }),
    );
  }
  if (!wholeDrive && onRename && mayWrite) {
    const ready = canRenameFile(file);
    organizeGroup.push(
      item("Rename", <Pencil className="size-4" />, () => onRename(file), {
        disabled: !ready,
        tooltip: ready ? undefined : RENAME_DISABLED_TOOLTIP,
      }),
    );
  }
  if (!wholeDrive && onMove && driveMove?.offersMove(file)) {
    const ready = driveMove.canMove(file);
    organizeGroup.push(
      item("Move to\u2026", <FolderInput className="size-4" />, () => onMove(file), {
        disabled: !ready,
        tooltip: ready ? undefined : MOVE_DISABLED_TOOLTIP,
      }),
    );
  }
  if (onSelectRow) organizeGroup.push(...selectMenuItems(file, () => onSelectRow(file)));

  const localGroup: ActionItem[] = [];
  if (!wholeDrive) {
    // Cloud-only FOLDER rows: the zip export needs a local sync root.
    // Cloud-only FILE rows still download via download_remote_file.
    if (!(isCloudOnlyRow(file) && file.isFolder)) {
      localGroup.push(
        item("Download", <Download className="size-4" />, () => onFileDownload(file, polkadotAddress ?? "")),
      );
    }
    // A copy of a file on this computer, next to Download. Neither it nor
    // Reveal is offered for a cloud-only row: nothing on disk.
    if (!isCloudOnlyRow(file)) {
      if (!file.isFolder) {
        localGroup.push(
          item("Save to Desktop", <MonitorDown className="size-4" />, () => void saveToDesktop()),
        );
      }
      localGroup.push(
        item(revealMenuLabel(), <FolderOpen className="size-4" />, () => void revealInFileManager()),
      );
    }
  }

  const infoGroup: ActionItem[] = wholeDrive
    ? []
    : [
        item(
          `${file.isFolder ? "Folder" : "File"} details`,
          <Icons.InfoCircle className="size-4" />,
          handleShowFileDetails,
        ),
      ];

  // A cloud-only row has Delete only while the server has Trash and where
  // this account can write (`offersDeleteOnRow`).
  const deleteGroup: ActionItem[] =
    !wholeDrive && offersDeleteOnRow(file, trashEnabled, mayWrite)
      ? [
          item(
            file.isAssigned ? deleteLabel(deleteMode) : "Delete (Syncing in progress...)",
            <Trash2 className="size-4" />,
            () => onDelete?.(file),
            {
              variant: "destructive",
              disabled: !file.isAssigned,
              tooltip: file.isAssigned
                ? undefined
                : "This file is currently being synced and cannot be deleted yet. Please wait for the sync to complete.",
            },
          ),
        ]
      : [];

  return (
    <PointerMenu
      x={x}
      y={y}
      label={`Actions for ${file.name}`}
      fileMenu
      onClose={onClose}
      items={menuGroups(openGroup, shareGroup, organizeGroup, localGroup, infoGroup, deleteGroup)}
    />
  );
}
