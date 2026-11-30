import React, { useEffect, useState } from "react";
import { SELECT_LABEL, deleteLabel, offersDeleteOnRow, offersSelectOnRow, useDeleteMode } from "@/app/lib/trash/deleteMode";
import { createPortal } from "react-dom";
import { Copy, Download, Link2, Trash2, FolderOpen, MonitorDown, Pencil, FolderInput, FolderSymlink, SquareCheck } from "lucide-react";
import { Icons } from "@/components/ui";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { isPreviewableFileName } from "@/app/lib/utils/filePreviewType";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { arionContentHash, fileTrackerUrl } from "@/lib/utils/arionContentHash";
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
import { openUrl } from "@tauri-apps/plugin-opener";
import { revealFile } from "@/lib/utils/revealFile";
import { saveFileToDesktop } from "@/lib/utils/saveFileToDesktop";
import { useAtomValue, useSetAtom } from "jotai";
import { toast } from "sonner";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";
import { fileManagerLabel } from "@/lib/utils/isMacPlatform";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import Link from "next/link";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { generateFolderUrl } from "@/app/utils/folderUrlUtils";
import { pageFolderHref, useDriveRoute } from "@/app/components/page-sections/drive/driveRoute";
import { Folder } from "@/components/ui/icons";
import cn from "@/app/lib/utils/cn";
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
  /**
   * "Select": open the checkboxes with this row ticked. Shown only while
   * the server has Trash and the row's Delete is offered
   * (`offersSelectOnRow`); hidden when omitted.
   */
  onSelect?: (file: FormattedUserFile) => void;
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

export default function FileContextMenu({
  x,
  y,
  file,
  onClose,
  onDelete,
  onSelect,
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
  // Star / Unstar, right after Download (after Open where there is none).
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
    top: `${Math.min(y, window.innerHeight - 250)}px`,
    left: `${Math.min(x, window.innerWidth - 200)}px`
  };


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
  const fileManagerName = fileManagerLabel();

  const linkPath = linkPathFor(file, basePath);
  const existingLink = linkFor(file, linkPath);
  // Resolved as Share via link resolves it (`shareTargetFor`), so the panel's
  // Create link makes the link for the same file Share would.
  const insightsItems = fileInsightsItem(file, shareTargetFor(file, basePath).relativePath, onClose);

  const menuItemClass = "flex items-center gap-2 p-2 text-xs font-medium !text-grey-30 hover:!text-grey-40 hover:bg-grey-90 border-b border-grey-80 cursor-pointer dark:!text-grey-dark-200 dark:hover:!text-grey-light-100 dark:hover:bg-white/5 dark:border-black-300";

  return createPortal(
    <div
      className="fixed z-50"
      style={menuStyle}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="bg-white border border-grey-80 shadow-[0px_12px_32px_8px_rgba(51,51,51,0.1)] rounded-lg overflow-hidden p-0 min-w-[9.375rem] dark:bg-black-500 dark:border-black-300 dark:shadow-[0px_12px_32px_8px_rgba(0,0,0,0.3)]">
        <div className="flex flex-col">
          {file.isFolder && (
            <Link
              href={folderUrl}
              prefetch={false}
              className={menuItemClass}
            >
              <Folder className="size-4" />
              <span>Open</span>
            </Link>
          )}

          {/* Cloud-only FOLDER rows: the zip export needs a local sync root.
              Cloud-only FILE rows still download via download_remote_file.
              A whole drive (Starred) offers Open and Star only. */}
          {!file.isDriveRoot && !(isCloudOnlyRow(file) && file.isFolder) && (
            <button
              className={menuItemClass}
              onClick={() => {
                onFileDownload(file, polkadotAddress ?? "");
                onClose();
              }}
            >
              <Download className="size-4" />
              <span>Download</span>
            </button>
          )}

          {canStar(file, basePath) && (() => {
            const starred = stars.isStarred(file, basePath);
            return (
              <button
                className={menuItemClass}
                onClick={() => {
                  void stars.toggleRow(file, basePath);
                  onClose();
                }}
              >
                <StarMenuIcon starred={starred} />
                <span>{starMenuLabel(starred)}</span>
              </button>
            );
          })()}

          {/* A whole drive's row (Starred): nothing below acts on a drive.
              Its source is the drive's sync root, so Delete, Rename and the
              rest would act on the whole drive folder. */}
          {!file.isDriveRoot && (<>

          {!file.isFolder && isPreviewableFileName(file.name) &&
            onSelectFile && (
              <button
                className={menuItemClass}
                onClick={() => {
                  onSelectFile(file);
                  onClose();
                }}
              >
                <Icons.Eye className="size-4" />
                <span>View</span>
              </button>
            )}

          {/* Nothing on disk to reveal for a cloud-only row. */}
          {!isCloudOnlyRow(file) && (
            <button className={menuItemClass} onClick={revealInFileManager}>
              <FolderOpen className="size-4" />
              <span>Reveal in {fileManagerName}</span>
            </button>
          )}

          {!isCloudOnlyRow(file) && !file.isFolder && (
            <button className={menuItemClass} onClick={() => void saveToDesktop()}>
              <MonitorDown className="size-4" />
              <span>Save to Desktop</span>
            </button>
          )}

          <button className={menuItemClass} onClick={handleShowFileDetails}>
            <Icons.InfoCircle className="size-4" />
            <span>{file.isFolder ? "Folder" : "File"} Details</span>
          </button>

          {!file.isFolder && (() => {
            const cid = arionContentHash(file);
            return cid ? (
              <button
                className={menuItemClass}
                onClick={async () => {
                  try {
                    await openUrl(fileTrackerUrl(cid));
                  } catch (error) {
                    console.error("Failed to open Explorer:", error);
                  }
                  onClose();
                }}
              >
                <Icons.SendSquare2 className="size-4" />
                <span>View on Explorer</span>
              </button>
            ) : null;
          })()}

          {/* Copy link: the link this file or folder already has, above
              Share via link (which makes a new one). */}
          {existingLink && (
            <button
              className={menuItemClass}
              onClick={() => {
                copyExistingLink(existingLink, { file, relativePath: linkPath });
                onClose();
              }}
            >
              <Copy className="size-4" />
              <span>{copyLinkLabel(existingLink)}</span>
            </button>
          )}

          {/*
            Share via link — appears when the server advertises `shares: true`,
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
          */}
          {(file.isFolder || file.syncStatus === "synced")
            && shareEnabled
            && offersShareAction(file, memberDriveLabels, {
            memberFolderShares,
            writableMemberDriveLabels,
          })
            && onShareFile && (
              <button
                // `menuItemClass` hard-codes cursor-pointer and hover styling
                // with no disabled variant, so without this the row looks fully
                // enabled and the first click is a dead one. Mirrors the Rename
                // and Delete rows below.
                className={cn(menuItemClass, {
                  "opacity-60 cursor-not-allowed":
                    file.isFolder && !canShareFolder(file, folderSharesEnabled),
                })}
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
            )}

          {/* View insights: every file, after Share via link. */}
          {insightsItems.map((item, i) => (
            <button
              key={`insights-${i}`}
              className={menuItemClass}
              onClick={(e) => item.onItemClick?.(e)}
            >
              {item.icon}
              <span>{item.itemTitle}</span>
            </button>
          ))}

          {/* Share folder: a folder invite. Join is console-only. */}
          {SHARED_DRIVES_ENABLED
            && file.isFolder
            && canShareFolderGrant(
              file,
              folderInvitesOffered,
              memberDriveLabels,
              folderRolesEnabled ? manageableMemberDriveLabels : undefined,
            ) && (
              <button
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
            )}

          {file.isFolder
            && SHARED_DRIVES_ENABLED
            && !folderInvitesOffered
            && !isMemberDriveLabel(file.label, memberDriveLabels) && (
              <button
                className={cn(menuItemClass, "opacity-60 cursor-not-allowed")}
                disabled
                title={FOLDER_GRANT_DISABLED_TOOLTIP}
              >
                <FolderInput className="size-4" />
                <span>Share folder</span>
              </button>
            )}

          {onRename && offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels) && (
            <button
              // No `pointer-events-none` here: it would stop the element
              // from ever being a hover target, making the `title` tooltip
              // unreachable. The `disabled` attribute + onClick guard
              // already block activation.
              className={cn(menuItemClass, {
                "opacity-60 cursor-not-allowed": !canRenameFile(file),
              })}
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
          )}

          {onMove && driveMove?.offersMove(file) && (
            <button
              className={cn(menuItemClass, {
                "opacity-60 cursor-not-allowed": !driveMove.canMove(file),
              })}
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
              <span>Move to{"\u2026"}</span>
            </button>
          )}

          {onSelect && offersSelectOnRow(
            file,
            trashEnabled,
            offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels),
          ) && (
            <button
              className={menuItemClass}
              onClick={() => {
                onSelect(file);
                onClose();
              }}
            >
              <SquareCheck className="size-4" />
              <span>{SELECT_LABEL}</span>
            </button>
          )}

          {/* A cloud-only row has Delete only while the server has Trash
              and where this account can write (`offersDeleteOnRow`). */}
          {offersDeleteOnRow(
            file,
            trashEnabled,
            offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels),
          ) && (
            <button
              // Same rationale as the Rename row: `pointer-events-none` made
              // the disabled-state `title` tooltip unreachable.
              className={cn("flex items-center gap-2 p-2 text-xs font-medium hover:bg-grey-90 dark:hover:bg-error-70/10", {
                "hover:!text-error-70 !text-error-60 cursor-pointer dark:!text-error-70 dark:hover:!text-error-60": file.isAssigned,
                "opacity-60 cursor-not-allowed !text-grey-30 dark:!text-grey-dark-200": !file.isAssigned
              })}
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
          )}
          </>)}
        </div>
      </div>
    </div>,
    document.body
  );
}
