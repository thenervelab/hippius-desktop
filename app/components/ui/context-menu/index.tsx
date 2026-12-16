import React, { useEffect, useState } from "react";
import { deleteLabel, offersDeleteOnRow, useDeleteMode } from "@/app/lib/trash/deleteMode";
import { createPortal } from "react-dom";
import { ChevronRight, Copy, Download, Link2, Save, Share2, Trash2, FolderOpen, MonitorDown, Pencil, FolderInput, FolderSymlink, SquareCheck } from "lucide-react";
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
import { editImageItems, SELECT_LABEL } from "@/app/components/page-sections/drive/fileMenuItems";
import { isSelectableRow } from "@/app/lib/utils/selectableRow";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import Link from "next/link";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { generateFolderUrl } from "@/app/utils/folderUrlUtils";
import { pageFolderHref, useDriveRoute } from "@/app/components/page-sections/drive/driveRoute";
import { Folder } from "@/components/ui/icons";
import cn from "@/app/lib/utils/cn";
import {
  MENU_ITEM_CLASS,
  MENU_ITEM_DESTRUCTIVE_CLASS,
  MENU_SEPARATOR_CLASS,
  MENU_SURFACE_CLASS,
} from "@/components/ui/dropdown-menu";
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
 * A row that opens a second card of rows beside the menu (Share, Save).
 * Opens on hover, on a click and on the arrow keys; the card sits to the
 * right, or to the left when the menu is too near the window's edge.
 */
function SubmenuRow({
  label,
  icon,
  flipLeft,
  className,
  children,
}: {
  label: string;
  icon: React.ReactNode;
  flipLeft: boolean;
  className: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div
      className="relative"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        className={cn(className, open && "bg-drive-method-hover")}
        onClick={(e) => {
          e.stopPropagation();
          // Never closes it: the pointer that clicks has already opened it
          // by hovering, so a toggle would shut the card under the click.
          setOpen(true);
        }}
        onKeyDown={(e) => {
          if (e.key === (flipLeft ? "ArrowLeft" : "ArrowRight")) setOpen(true);
          if (e.key === (flipLeft ? "ArrowRight" : "ArrowLeft")) setOpen(false);
        }}
      >
        {icon}
        <span className="flex-1 truncate text-left">{label}</span>
        <ChevronRight className="ml-auto" aria-hidden />
      </button>
      {open && (
        <div
          role="menu"
          aria-label={label}
          className={cn(
            "absolute top-0 flex flex-col gap-0.5",
            MENU_SURFACE_CLASS,
            flipLeft ? "right-full" : "left-full",
          )}
        >
          {children}
        </div>
      )}
    </div>
  );
}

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
  const [mounted, setMounted] = useState(false);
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

  useEffect(() => {
    setMounted(true);

    // Close menu on any click outside
    const handleClickOutside = () => onClose();
    document.addEventListener("click", handleClickOutside);

    // Close menu on escape key
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", handleEscape);

    return () => {
      document.removeEventListener("click", handleClickOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [onClose]);

  if (!mounted || !file) return null;

  // Calculate position to ensure menu stays within viewport
  const menuStyle = {
    top: `${Math.min(y, window.innerHeight - 366)}px`,
    left: `${Math.min(x, window.innerWidth - 230)}px`
  };
  // The Share and Save cards open to the right unless there is no room.
  const flipLeft = Number.parseFloat(menuStyle.left) + 2 * 232 > window.innerWidth;


  const handleShowFileDetails = () => {
    if (onShowFileDetails && file) {
      onShowFileDetails(file);
    }
    onClose();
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
    onClose();
  };

  const saveToDesktop = async () => {
    onClose();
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

  // No line under each item: the lines are between groups.
  const menuItemClass = cn(
    MENU_ITEM_CLASS,
    "w-full text-left hover:bg-drive-method-hover disabled:cursor-not-allowed disabled:opacity-50",
  );

  // Short groups with a divider between them, in the order every file menu
  // uses (`fileMenuItems.tsx`). A group with nothing in it leaves no divider.
  type Entry = React.ReactNode;
  const present = (entries: Entry[]) => entries.filter((e) => e !== null && e !== false && e !== undefined);

  // A whole drive's row (Starred) offers Open and Star only: its source is
  // the drive's sync root, so Delete, Rename and the rest would act on the
  // whole drive folder.
  const wholeDrive = Boolean(file.isDriveRoot);

  const editImage = editImageItems(file, {
    enabled: imageEditorEnabled,
    memberDrive: isMemberDriveLabel(file.label, memberDriveLabels),
    basePath: basePath ?? "",
    onOpen: onClose,
  });

  const openGroup: Entry[] = [
    !wholeDrive && !file.isFolder && isPreviewableFileName(file.name) && onSelectFile && (
      <button
        key="view"
        className={menuItemClass}
        onClick={() => {
          onSelectFile(file);
          onClose();
        }}
      >
        <Icons.Eye className="size-4" />
        <span>View</span>
      </button>
    ),
    file.isFolder && (
      <Link key="open" href={folderUrl} prefetch={false} className={menuItemClass}>
        <Folder className="size-4" />
        <span>Open</span>
      </Link>
    ),
    !file.isFolder && driveRoute.showInFolder && (
      <button
        key="open-folder"
        className={menuItemClass}
        onClick={() => {
          driveRoute.showInFolder?.(file);
          onClose();
        }}
      >
        <FolderOpen className="size-4" />
        <span>Open folder</span>
      </button>
    ),
    ...(wholeDrive ? [] : editImage).map((item) => (
      <button key="edit-image" className={menuItemClass} onClick={(e) => item.onItemClick?.(e)}>
        {item.icon}
        <span>{item.itemTitle}</span>
      </button>
    )),
  ];

  const shareGroup: Entry[] = wholeDrive ? [] : [
    // Copy link: the link this file or folder already has, above Share via
    // link (which makes a new one).
    existingLink && (
      <button
        key="copy-link"
        className={menuItemClass}
        onClick={() => {
          copyExistingLink(existingLink, { file, relativePath: linkPath });
          onClose();
        }}
      >
        <Copy className="size-4" />
        <span>{copyLinkLabel(existingLink)}</span>
      </button>
    ),

    /*
      Share via link: appears when the server advertises `shares: true`,
      a parent wired `onShareFile`, and either:
      - a FILE the sync engine has finished uploading (`syncStatus ===
        "synced"`), so the recipient's anonymous fetch will succeed, or
      - a FOLDER, which mints a live browsable link server-side.

      An in-flight file and an old-server deployment still hide the row
      entirely. A folder shows DISABLED with a tooltip until the server
      confirms the `folder_shares` capability (`canShareFolder`),
      matching Rename: the capability stays discoverable and the reason
      is stated, rather than the item silently differing between two
      folders that look alike.
    */
    (file.isFolder || file.syncStatus === "synced")
      && shareEnabled
      && offersShareAction(file, memberDriveLabels, {
        memberFolderShares,
        writableMemberDriveLabels,
      })
      && onShareFile && (
        <button
          key="share"
          // `menuItemClass` hard-codes cursor-pointer and hover styling
          // with no disabled variant, so without this the row looks fully
          // enabled and the first click is a dead one. Mirrors the Rename
          // and Delete rows below.
          className={menuItemClass}
          disabled={file.isFolder && !canShareFolder(file, folderSharesEnabled)}
          title={
            file.isFolder && !canShareFolder(file, folderSharesEnabled)
              ? FOLDER_SHARE_DISABLED_TOOLTIP
              : undefined
          }
          onClick={() => {
            if (file.isFolder && !canShareFolder(file, folderSharesEnabled)) return;
            onShareFile(file);
            onClose();
          }}
        >
          <Link2 className="size-4" />
          <span>Share via link</span>
        </button>
      ),

    // View insights: a file with a link, after Share via link.
    ...insightsItems.map((item, i) => (
      <button
        key={`insights-${i}`}
        className={menuItemClass}
        onClick={(e) => item.onItemClick?.(e)}
      >
        {item.icon}
        <span>{item.itemTitle}</span>
      </button>
    )),

    // Share folder: a folder invite. Join is console-only.
    SHARED_DRIVES_ENABLED
      && file.isFolder
      && canShareFolderGrant(
        file,
        folderInvitesOffered,
        memberDriveLabels,
        folderRolesEnabled ? manageableMemberDriveLabels : undefined,
      ) && (
        <button
          key="share-folder"
          className={menuItemClass}
          onClick={() => {
            if (!file.label) return;
            const pathPrefix = folderGrantPathPrefix(file, basePath);
            if (!pathPrefix) return;
            setInviteDialogTarget({
              label: file.label,
              folderName: file.name,
              pathPrefix,
            });
            onClose();
          }}
        >
          <FolderInput className="size-4" />
          <span>Share folder</span>
        </button>
      ),

    file.isFolder
      && SHARED_DRIVES_ENABLED
      && !folderInvitesOffered
      && !isMemberDriveLabel(file.label, memberDriveLabels) && (
        <button
          key="share-folder-off"
          className={menuItemClass}
          disabled
          title={FOLDER_GRANT_DISABLED_TOOLTIP}
        >
          <FolderInput className="size-4" />
          <span>Share folder</span>
        </button>
      ),
  ];

  const starred = canStar(file, basePath) ? stars.isStarred(file, basePath) : null;
  const organizeGroup: Entry[] = [
    !wholeDrive && onRename && offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels) && (
      <button
        key="rename"
        // No `pointer-events-none` here: it would stop the element
        // from ever being a hover target, making the `title` tooltip
        // unreachable. The `disabled` attribute + onClick guard
        // already block activation.
        className={menuItemClass}
        disabled={!canRenameFile(file)}
        title={!canRenameFile(file) ? RENAME_DISABLED_TOOLTIP : undefined}
        onClick={() => {
          if (canRenameFile(file)) {
            onRename(file);
            onClose();
          }
        }}
      >
        <Pencil className="size-4" />
        <span>Rename</span>
      </button>
    ),

    starred !== null && (
      <button
        key="star"
        className={menuItemClass}
        onClick={() => {
          void stars.toggleRow(file, basePath);
          onClose();
        }}
      >
        <StarMenuIcon starred={starred} />
        <span>{starMenuLabel(starred)}</span>
      </button>
    ),

    !wholeDrive && onMove && driveMove?.offersMove(file) && (
      <button
        key="move"
        className={menuItemClass}
        disabled={!driveMove.canMove(file)}
        title={!driveMove.canMove(file) ? MOVE_DISABLED_TOOLTIP : undefined}
        onClick={() => {
          if (driveMove.canMove(file)) {
            onMove(file);
            onClose();
          }
        }}
      >
        <FolderSymlink className="size-4" />
        <span>Move to{"…"}</span>
      </button>
    ),

    onSelectRow && isSelectableRow(file) && (
      <button key="select" className={menuItemClass} onClick={() => onSelectRow(file)}>
        <SquareCheck className="size-4" />
        <span>{SELECT_LABEL}</span>
      </button>
    ),
  ];

  const localGroup: Entry[] = wholeDrive ? [] : [
    // Cloud-only FOLDER rows: the zip export needs a local sync root.
    // Cloud-only FILE rows still download via download_remote_file.
    !(isCloudOnlyRow(file) && file.isFolder) && (
      <button
        key="download"
        className={menuItemClass}
        onClick={() => {
          onFileDownload(file, polkadotAddress ?? "");
          onClose();
        }}
      >
        <Download className="size-4" />
        <span>Download</span>
      </button>
    ),

    // A copy of a file on this computer, next to Download. Neither it nor
    // Reveal is offered for a cloud-only row: nothing on disk.
    !isCloudOnlyRow(file) && !file.isFolder && (
      <button key="save-to-desktop" className={menuItemClass} onClick={() => void saveToDesktop()}>
        <MonitorDown className="size-4" />
        <span>Save to Desktop</span>
      </button>
    ),

    !isCloudOnlyRow(file) && (
      <button key="reveal" className={menuItemClass} onClick={revealInFileManager}>
        <FolderOpen className="size-4" />
        <span>{revealMenuLabel()}</span>
      </button>
    ),
  ];

  const infoGroup: Entry[] = wholeDrive ? [] : [
    <button key="details" className={menuItemClass} onClick={handleShowFileDetails}>
      <Icons.InfoCircle className="size-4" />
      <span>{file.isFolder ? "Folder" : "File"} Details</span>
    </button>,
  ];

  // A cloud-only row has Delete only while the server has Trash and where
  // this account can write (`offersDeleteOnRow`).
  const deleteGroup: Entry[] = wholeDrive ? [] : [
    offersDeleteOnRow(
      file,
      trashEnabled,
      offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels),
    ) && (
      <button
        key="delete"
        // Same rationale as the Rename row: `pointer-events-none` made
        // the disabled-state `title` tooltip unreachable.
        className={cn(
          menuItemClass,
          file.isAssigned && cn(MENU_ITEM_DESTRUCTIVE_CLASS, "hover:bg-drive-danger-soft"),
        )}
        disabled={!file.isAssigned}
        title={!file.isAssigned ? "This file is currently being synced and cannot be deleted yet. Please wait for the sync to complete." : deleteMode === "legacy" ? "Delete this file" : deleteLabel(deleteMode)}
        onClick={() => {
          if (file.isAssigned && onDelete) {
            onDelete(file);
            onClose();
          }
        }}
      >
        <Trash2 className="size-4" />
        <span>{!file.isAssigned ? "Delete (Syncing in progress...)" : deleteLabel(deleteMode)}</span>
      </button>
    ),
  ];

  // The design's order: View first, then Share and Save as submenus around
  // Rename, Star and Move to, then Details, and Move to Trash alone below a
  // line. A submenu with a single row in it is not made.
  const submenu = (label: string, icon: React.ReactNode, entries: Entry[]): Entry[] => {
    const rows = present(entries);
    if (rows.length <= 1) return rows;
    return [
      <SubmenuRow key={`sub-${label}`} label={label} icon={icon} flipLeft={flipLeft} className={menuItemClass}>
        {rows}
      </SubmenuRow>,
    ];
  };
  const middleGroup: Entry[] = [
    ...submenu("Share", <Share2 className="size-4" />, shareGroup),
    ...organizeGroup,
    ...submenu("Save", <Save className="size-4" />, localGroup),
    ...infoGroup,
  ];

  const groups = [openGroup, middleGroup, deleteGroup]
    .map(present)
    .filter((group) => group.length > 0);

  return createPortal(
    <div
      className="fixed z-float"
      style={menuStyle}
      onClick={(e) => e.stopPropagation()}
    >
      <div role="menu" className={cn(MENU_SURFACE_CLASS, "overflow-visible")}>
        <div className="flex flex-col gap-0.5">
          {groups.map((group, i) => (
            <React.Fragment key={i}>
              {/* A line between groups: role="separator" for a screen
                  reader, and never a stop for Tab. */}
              {i > 0 && <div role="separator" className={cn(MENU_SEPARATOR_CLASS, "-mx-1.5")} />}
              {group}
            </React.Fragment>
          ))}
        </div>
      </div>
    </div>,
    document.body
  );
}
