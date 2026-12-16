import { useCallback, useMemo } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useAtomValue, useSetAtom } from "jotai";
import {
  ChevronDown,
  ChevronRight,
  Download,
  Eye,
  Folder,
  FolderInput,
  FolderOpen,
  FolderSymlink,
  Link2,
  MonitorDown,
  Pencil,
  Trash2,
  Users,
} from "lucide-react";
import { toast } from "sonner";

import { Icons } from "@/app/components/ui";
import {
  menuGroups,
  type ActionItem,
} from "@/app/components/ui/alt-table/TableActionMenu";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";
import { FOLDER_ROLES_ENABLED, SHARED_DRIVES_ENABLED } from "@/app/lib/featureFlags";
import { renameModalFileAtom } from "@/app/lib/global-atoms/renameAtoms";
import {
  shareDialogAtom,
  shareDriveModalAtom,
  driveTrashEnabledAtom,
  folderShareFeatureEnabledAtom,
  memberFolderSharesEnabledAtom,
  shareFeatureEnabledAtom,
  shareModalFileAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useOwnedFolderSharing } from "@/app/lib/hooks/useOwnedFolderSharing";
import {
  useFolderShareInviteOffered,
  useManageableMemberDriveLabels,
  useMemberDriveLabels,
  useWritableMemberDriveLabels,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { folderSharingKey } from "@/app/lib/shared-drives/folderRowSharing";
import { canStar } from "@/app/lib/starred/starState";
import { starMenuItem } from "@/app/lib/starred/starMenu";
import { rowLabels, useStars } from "@/app/lib/starred/useStars";
import { offersDeleteOnRow } from "@/app/lib/trash/deleteMode";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { isPreviewableFileName } from "@/app/lib/utils/filePreviewType";
import {
  canShareFolderGrant,
  folderGrantPathPrefix,
  FOLDER_GRANT_DISABLED_TOOLTIP,
} from "@/app/lib/utils/folderGrantGating";
import {
  canShareFolder,
  offersShareAction,
  offersWriteAction,
  isMemberDriveLabel,
  FOLDER_SHARE_DISABLED_TOOLTIP,
  shareTargetFor,
} from "@/app/lib/utils/folderShareGating";
import {
  canRenameFile,
  MOVE_DISABLED_TOOLTIP,
  RENAME_DISABLED_TOOLTIP,
} from "@/app/lib/utils/renameGating";
import { resolveRowRelativePath } from "@/app/lib/utils/rowRelativePath";
import { generateFolderUrl } from "@/app/utils/folderUrlUtils";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";
import { revealMenuLabel } from "@/lib/utils/isMacPlatform";
import { revealFile } from "@/lib/utils/revealFile";
import { saveFileToDesktop } from "@/lib/utils/saveFileToDesktop";

import { pageFolderHref, useDriveRoute } from "../driveRoute";
import { linkPathFor } from "../existingLink";
import { editImageItems, selectMenuItems } from "../fileMenuItems";
import { useDriveMove } from "../move/DriveMoveProvider";
import { useFileInsightsItem } from "../useCaptureInsightsItem";
import { useCopyLinkItem } from "../useCopyExistingLink";
import { failedRowMenuItem } from "./failedRowMenu";

/**
 * Builds a row's three-dots menu, for the table's own rows and the ones in
 * an expanded folder.
 */
export function useRowMenu({
  files,
  allFiles,
  normalizedSubfolderPath,
  polkadotAddress,
  handleDownload,
  handleSetSelectedFile,
  localHandleShowFileDetails,
  handleDeleteFile,
  handleSelectRow,
  deleteMenuLabelFor,
  isItemDeleting,
}: {
  files: FormattedUserFile[];
  allFiles: FormattedUserFile[];
  normalizedSubfolderPath: string;
  polkadotAddress: string | null;
  handleDownload: (file: FormattedUserFile) => void;
  handleSetSelectedFile: (file: FormattedUserFile, previewSiblings?: FormattedUserFile[]) => void;
  localHandleShowFileDetails: (file: FormattedUserFile) => void;
  handleDeleteFile: (file: FormattedUserFile, parentSubFolderPath?: string) => void;
  /** The menu's Select: the checkboxes, with this row ticked. */
  handleSelectRow: (file: FormattedUserFile, parentSubFolderPath?: string) => void;
  deleteMenuLabelFor: (file: FormattedUserFile) => string;
  isItemDeleting: (file: FormattedUserFile, parentPath: string) => boolean;
}) {
  // For the row "Retry sync" action: invalidate the drive's failures query
  // after a retry so the badge/reason clears immediately.
  const queryClient = useQueryClient();
  // Star / Unstar in every row menu; the drives on screen are fetched once.
  const starLabels = useMemo(() => rowLabels(allFiles ?? files), [allFiles, files]);
  const { isStarred: isRowStarred, toggleRow: toggleRowStar } = useStars(starLabels);
  // Share-feature gating: only show the menu item when the connected
  // hcfs-server advertises `shares: true`. The atom is populated once
  // per session by `useServerCapabilities` (mounted in SyncEventLogger).
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  const folderSharesEnabled = useAtomValue(folderShareFeatureEnabledAtom);
  // "Share folder" is live: always behind the folder-roles flag, else once
  // the server advertises folder grants.
  const folderGrantsEnabled = useFolderShareInviteOffered();
  // Which of this listing's rows sit in a drive shared WITH this account.
  const memberDriveLabels = useMemberDriveLabels();
  // "Edit image" is the screenshot editor: offered where capture is.
  const imageEditorEnabled = useCaptureAvailability() === "available";
  // Whether a folder in one of those drives may be shared by link: an
  // Editor or Manager, on a server that takes `owner_ss58` (hcfs #458).
  const memberFolderShares = useAtomValue(memberFolderSharesEnabledAtom);
  const writableMemberDriveLabels = useWritableMemberDriveLabels();
  // With folder roles on: drives somebody else owns where this account is a
  // Manager, so it may share a folder there too. Never a granted folder:
  // Manager is not a folder role.
  const folderRolesEnabled = FOLDER_ROLES_ENABLED;
  const manageableMemberDriveLabels = useManageableMemberDriveLabels();
  const manageableLabels = folderRolesEnabled
    ? manageableMemberDriveLabels
    : undefined;
  const setShareModalFile = useSetAtom(shareModalFileAtom);
  const fileInsightsItem = useFileInsightsItem();
  const copyLinkItem = useCopyLinkItem();
  const setInviteDialogTarget = useSetAtom(shareDialogAtom);
  const setManageAccessTarget = useSetAtom(shareDriveModalAtom);
  // The folders of this listing's drive shared on their own, for the
  // folder rows' "Manage access" item. One drive per listing, so the first
  // folder's label names it; the hook asks nothing for a member drive.
  const listingDriveLabel = useMemo(
    () => allFiles.find((f) => f.isFolder)?.label ?? null,
    [allFiles],
  );
  const sharedFolders = useOwnedFolderSharing(listingDriveLabel);
  const setRenameModalFile = useSetAtom(renameModalFileAtom);
  const { getParam } = useUrlParams();
  const driveRoute = useDriveRoute();
  const drivePagePath = driveRoute.basePath;
  const router = useRouter();
  const driveMove = useDriveMove();

  return useCallback(
    (
      file: FormattedUserFile,
      fileType: string | null,
      canPreview: boolean = true,
      folderExpansion?: { expanded: boolean; onToggle: () => void },
      // Parent path inside the sync drive when the action menu is
      // built for a row in an inline-expanded subtree. Without it,
      // the "Open" item would inherit the page URL's subFolderPath
      // and skip the intermediate folders the user expanded into.
      parentSubFolderPath?: string,
      // Sibling rows of an inline-expanded subtree, forwarded into the
      // viewer by the "View" item so the thumbnail rail / prev-next
      // walk the folder the file lives in (see handleSetSelectedFile).
      previewSiblings?: FormattedUserFile[],
    ) => {
      // Compute folderUrl if file is a folder
      let folderUrl: string | undefined = undefined;
      if (file.isFolder) {
        // A page whose rows come from many drives (Starred) says where a
        // folder opens; elsewhere the Drive's own link.
        folderUrl =
          pageFolderHref(driveRoute, file, parentSubFolderPath) ??
          generateFolderUrl(file, getParam, parentSubFolderPath, drivePagePath)
            .url;
      }

      // Action-menu items disable themselves when their row is
      // mid-deletion. The parent-path used for the key MUST match
      // what the row was rendered with: top-level rows use
      // `normalizedSubfolderPath`, nested rows use the calling
      // ExpandedFolderRows' `folderRelativePath` (passed via
      // `parentSubFolderPath`).
      const itemDeleting = isItemDeleting(
        file,
        parentSubFolderPath ?? normalizedSubfolderPath,
      );

      // Star / Unstar leads the organize group (with Rename and Move),
      // resolved against the folder the row lives in.
      const starBase = parentSubFolderPath ?? normalizedSubfolderPath;
      const starItem = canStar(file, starBase)
        ? starMenuItem(
            isRowStarred(file, starBase),
            () => void toggleRowStar(file, starBase),
            itemDeleting,
          )
        : null;

      const expandItems: ActionItem[] =
        file.isFolder && folderExpansion
          ? [
              {
                icon: folderExpansion.expanded ? (
                  <ChevronDown className="size-4" />
                ) : (
                  <ChevronRight className="size-4" />
                ),
                itemTitle: folderExpansion.expanded
                  ? "Collapse folder"
                  : "Expand folder",
                onItemClick: folderExpansion.onToggle,
                disabled: itemDeleting,
              },
            ]
          : [];
      const openItems: ActionItem[] =
        file.isFolder && folderUrl
          ? [
              {
                icon: <Folder className="size-4" />,
                itemTitle: "Open",
                onItemClick: () => {
                  router.push(folderUrl);
                },
                disabled: itemDeleting,
              },
            ]
          : !file.isFolder && driveRoute.showInFolder
            ? [
                {
                  icon: <FolderOpen className="size-4" />,
                  itemTitle: "Open folder",
                  onItemClick: () => driveRoute.showInFolder?.(file),
                  disabled: itemDeleting,
                },
              ]
            : [];

      // A whole drive's row (Starred): expand, open, star. Its source is
      // the drive's sync root, so every other item would act on the whole
      // drive folder.
      if (file.isDriveRoot) {
        return menuGroups([...openItems, ...expandItems], starItem ? [starItem] : []);
      }

      // Short groups with a divider between them, in the order every file
      // menu uses (`fileMenuItems.tsx`); a group with nothing in it leaves
      // no divider.
      return menuGroups(
        [
          ...openItems,
          ...expandItems,
          ...(!file.isFolder && isPreviewableFileName(file.name) && canPreview
            ? [
                {
                  icon: <Eye className="size-4" />,
                  itemTitle: "View",
                  onItemClick: () =>
                    handleSetSelectedFile(file, previewSiblings),
                  disabled: itemDeleting,
                },
              ]
            : []),
          // The screenshot editor, for a PNG or JPEG in an own drive synced
          // here (Rust checks again and opens it over this page).
          ...editImageItems(file, {
            enabled: imageEditorEnabled,
            memberDrive: isMemberDriveLabel(file.label, memberDriveLabels),
            basePath: parentSubFolderPath ?? normalizedSubfolderPath,
            disabled: itemDeleting,
          }),
        ],
        [
          // Copy link: the link the row already has, directly above Share
          // via link (which makes a new one). Nothing for a row with no link.
          ...copyLinkItem(
            file,
            linkPathFor(file, parentSubFolderPath ?? normalizedSubfolderPath),
          ),
          // Share via link: same gating as the right-click context menu in
          // `app/components/ui/context-menu/index.tsx`. A FILE must be fully
          // uploaded so the recipient's anonymous fetch succeeds. A FOLDER
          // mints a live browsable link server-side, so it is shown but
          // disabled until the server confirms the `folder_shares` capability
          // (`canShareFolder`), visible-but-disabled, like Rename, so the
          // capability is discoverable rather than silently absent.
          // A FOLDER on a drive shared with this account is not offered at
          // all: only its owner can mint a folder link (`offersShareAction`).
          ...((file.isFolder || file.syncStatus === "synced") &&
          shareEnabled &&
          offersShareAction(file, memberDriveLabels, {
            memberFolderShares,
            writableMemberDriveLabels,
          })
            ? [
                {
                  icon: <Link2 className="size-4" />,
                  itemTitle: "Share via link",
                  onItemClick: () => {
                    if (file.isFolder && !canShareFolder(file, folderSharesEnabled)) {
                      return;
                    }
                    // `parentSubFolderPath` is the expanded subtree's own path;
                    // falling back to the page's path would resolve a nested
                    // folder against the drive root and share a DIFFERENT
                    // folder. Same expression as the delete and retry items.
                    setShareModalFile(
                      shareTargetFor(
                        file,
                        parentSubFolderPath ?? normalizedSubfolderPath,
                      ),
                    );
                  },
                  disabled:
                    itemDeleting ||
                    (file.isFolder && !canShareFolder(file, folderSharesEnabled)),
                  tooltip:
                    !itemDeleting &&
                    file.isFolder &&
                    !canShareFolder(file, folderSharesEnabled)
                      ? FOLDER_SHARE_DISABLED_TOOLTIP
                      : undefined,
                },
              ]
            : []),
          // View insights for any file, after Share via link.
          ...fileInsightsItem(
            file,
            shareTargetFor(file, parentSubFolderPath ?? normalizedSubfolderPath).relativePath,
          ),
          ...(SHARED_DRIVES_ENABLED &&
          file.isFolder &&
          (!isMemberDriveLabel(file.label, memberDriveLabels) ||
            Boolean(file.label && manageableLabels?.has(file.label)))
            ? [
                {
                  icon: <FolderInput className="size-4" />,
                  itemTitle: "Share folder",
                  onItemClick: () => {
                    if (
                      !canShareFolderGrant(
                        file,
                        folderGrantsEnabled,
                        memberDriveLabels,
                        manageableLabels,
                      )
                    ) {
                      return;
                    }
                    if (!file.label) return;
                    const pathPrefix = folderGrantPathPrefix(
                      file,
                      parentSubFolderPath ?? normalizedSubfolderPath ?? "",
                    );
                    if (!pathPrefix) return;
                    setInviteDialogTarget({
                      label: file.label,
                      folderName: file.name,
                      pathPrefix,
                    });
                  },
                  disabled:
                    itemDeleting ||
                    !canShareFolderGrant(
                      file,
                      folderGrantsEnabled,
                      memberDriveLabels,
                      manageableLabels,
                    ),
                  tooltip:
                    !itemDeleting &&
                    !canShareFolderGrant(
                      file,
                      folderGrantsEnabled,
                      memberDriveLabels,
                      manageableLabels,
                    )
                      ? FOLDER_GRANT_DISABLED_TOOLTIP
                      : undefined,
                },
              ]
            : []),
          // "Manage access" on a folder shared on its own: the same panel its
          // row mark opens, scoped to the folder. Only where the mark is.
          ...(() => {
            if (!SHARED_DRIVES_ENABLED || !file.isFolder || !file.label) return [];
            const pathPrefix = folderSharingKey(
              folderGrantPathPrefix(
                file,
                parentSubFolderPath ?? normalizedSubfolderPath ?? "",
              ),
            );
            if (file.label !== listingDriveLabel || !sharedFolders.has(pathPrefix)) {
              return [];
            }
            const label = file.label;
            return [
              {
                icon: <Users className="size-4" />,
                itemTitle: "Manage access",
                onItemClick: () =>
                  setManageAccessTarget({
                    label,
                    folderName: file.name,
                    pathPrefix,
                  }),
                disabled: itemDeleting,
              },
            ];
          })(),
        ],
        [
          ...(starItem ? [starItem] : []),
          // Rename shares the delete-style gating plus the local-presence
          // gate in `canRenameFile`. Absent where this account's role in
          // somebody else's drive cannot write (`offersWriteAction`).
          ...(offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels)
            ? [
                {
                  icon: <Pencil className="size-4" />,
                  itemTitle: "Rename",
                  disabled: itemDeleting || !canRenameFile(file),
                  tooltip:
                    !itemDeleting && !canRenameFile(file)
                      ? RENAME_DISABLED_TOOLTIP
                      : undefined,
                  onItemClick: () => {
                    if (!itemDeleting && canRenameFile(file)) {
                      setRenameModalFile(file);
                    }
                  },
                },
              ]
            : []),
          // Move to…: the Rename gates, offered only inside a drive folder.
          ...(driveMove?.offersMove(file)
            ? [
                {
                  icon: <FolderSymlink className="size-4" />,
                  itemTitle: "Move to\u2026",
                  disabled: itemDeleting || !driveMove.canMove(file),
                  tooltip:
                    !itemDeleting && !driveMove.canMove(file)
                      ? MOVE_DISABLED_TOOLTIP
                      : undefined,
                  onItemClick: () => {
                    if (!itemDeleting && driveMove.canMove(file)) {
                      driveMove.openMoveDialog(
                        [file],
                        parentSubFolderPath ?? normalizedSubfolderPath,
                      );
                    }
                  },
                },
              ]
            : []),
          ...(itemDeleting
            ? []
            : selectMenuItems(file, () => handleSelectRow(file, parentSubFolderPath))),
        ],
        [
          // Cloud-only FOLDER rows have no zip-export source (the pack walks
          // the local sync root); per-file downloads still work via
          // download_remote_file, so only the folder case hides.
          ...(isCloudOnlyRow(file) && file.isFolder
            ? []
            : [
                {
                  icon: <Download className="size-4" />,
                  itemTitle: "Download",
                  onItemClick: () => handleDownload(file),
                  disabled: itemDeleting,
                },
              ]),
          // Save to Desktop: a copy of a file on this computer, next to
          // Download (folders are left out: a capture or a document is what
          // people drop on the Desktop). Reveal opens its folder. Neither is
          // offered for a cloud-only row, which has nothing on disk.
          ...(isCloudOnlyRow(file) || file.isFolder
            ? []
            : [
                {
                  icon: <MonitorDown className="size-4" />,
                  itemTitle: "Save to Desktop",
                  onItemClick: async () => {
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
                  },
                  disabled: itemDeleting,
                },
              ]),
          ...(isCloudOnlyRow(file)
            ? []
            : [
                {
                  icon: <FolderOpen className="size-4" />,
                  itemTitle: revealMenuLabel(),
                  onItemClick: async () => {
                    try {
                      await revealFile({
                        sourcePath: file.source,
                        label: file.label,
                        accountId: polkadotAddress ?? undefined,
                        fileName: file.actualFileName || file.name,
                      });
                    } catch (error) {
                      console.error("Failed to reveal file in file manager:", error);
                      toast.error(tauriErrorMessage(error));
                    }
                  },
                  disabled: itemDeleting,
                },
              ]),
        ],
        [
          // A refused file offers Dismiss, an undecryptable one nothing: the
          // action follows the saved failure's kind (`failedRowAction`).
          ...(() => {
            if (file.isFolder || file.syncStatus !== "failed" || !file.label) {
              return [];
            }
            const item = failedRowMenuItem({
              label: file.label,
              relativePath: resolveRowRelativePath(
                parentSubFolderPath ?? normalizedSubfolderPath,
                file.actualFileName || file.name,
              ),
              queryClient,
              polkadotAddress,
              disabled: itemDeleting,
            });
            return item ? [item] : [];
          })(),
          {
            icon: <Icons.InfoCircle className="size-4" />,
            itemTitle: `${file?.isFolder ? "Folder" : "File"} details`,
            onItemClick: () => localHandleShowFileDetails(file),
            disabled: itemDeleting,
          },
        ],
        [
          // Delete is gated by both sync state (unassigned files are
          // mid-upload) and live deletion state (already in flight). A
          // cloud-only row has it only while the server has Trash (Rust
          // trashes it on Hippius) and where this account can write;
          // `offersDeleteOnRow` decides.
          ...(!offersDeleteOnRow(
            file,
            trashEnabled,
            offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels),
          )
            ? []
            : [
                {
                  icon: <Trash2 className="size-4" />,
                  itemTitle: !file.isAssigned
                    ? "Delete (Syncing in progress...)"
                    : itemDeleting
                      ? "Deleting..."
                      : deleteMenuLabelFor(file),
                  disabled: !file.isAssigned || itemDeleting,
                  tooltip: !file.isAssigned
                    ? "This file is currently being synced and cannot be deleted yet. Please wait for the sync to complete."
                    : itemDeleting
                      ? "This item is already being deleted."
                      : undefined,
                  onItemClick: () => {
                    if (file.isAssigned && !itemDeleting) {
                      handleDeleteFile(file, parentSubFolderPath);
                    }
                  },
                  variant: "destructive" as const,
                },
              ]),
        ],
      );
    },
    [
      isRowStarred,
      toggleRowStar,
      handleDownload,
      handleSetSelectedFile,
      localHandleShowFileDetails,
      handleDeleteFile,
      handleSelectRow,
      deleteMenuLabelFor,
      trashEnabled,
      getParam,
      drivePagePath,
      driveRoute,
      router,
      polkadotAddress,
      shareEnabled,
      folderSharesEnabled,
      // Missing before: a folder row's "Share folder" item kept whatever
      // capability answer the first render saw, so it stayed disabled after
      // the server confirmed folder grants.
      folderGrantsEnabled,
      memberDriveLabels,
      imageEditorEnabled,
      memberFolderShares,
      writableMemberDriveLabels,
      manageableLabels,
      setShareModalFile,
      copyLinkItem,
      setInviteDialogTarget,
      setManageAccessTarget,
      listingDriveLabel,
      sharedFolders,
      setRenameModalFile,
      driveMove,
      isItemDeleting,
      normalizedSubfolderPath,
      queryClient,
      fileInsightsItem,
    ],
  );
}
