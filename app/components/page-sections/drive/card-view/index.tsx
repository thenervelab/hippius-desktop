import React, { FC, useState, useCallback, memo, useRef } from "react";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { FileCardSkeleton } from "./CardViewSkeleton";
import { useLoadMoreSentinel } from "@/app/lib/hooks/use-load-more-sentinel";
import IconButton from "@/components/ui/IconButton";
import {
  Download,
  Eye,
  FolderOpen,
  FolderSymlink,
  Link2,
  MonitorDown,
  MoreVertical,
  Pencil,
  Trash2,
} from "lucide-react";
import { useAtomValue } from "jotai";
import {
  driveTrashEnabledAtom,
  folderShareFeatureEnabledAtom,
  memberFolderSharesEnabledAtom,
  shareFeatureEnabledAtom,
  shareModalFileAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { renameModalFileAtom } from "@/app/lib/global-atoms/renameAtoms";
import { canRenameFile, RENAME_DISABLED_TOOLTIP } from "@/app/lib/utils/renameGating";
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
  useMemberDriveLabels,
  useWritableMemberDriveLabels,
} from "@/app/lib/hooks/useSharedDriveRoles";

import { isPreviewableFileName } from "@/app/lib/utils/filePreviewType";

import { Icons } from "@/components/ui";
import FileCard from "./FileCard";
import { useFileInsightsItem } from "../useCaptureInsightsItem";
import { useCopyLinkItem } from "../useCopyExistingLink";
import { linkPathFor } from "../existingLink";
import SelectionActionBar, { type MenuPoint } from "../SelectionActionBar";
import TableActionMenu, { menuGroups } from "@/app/components/ui/alt-table/TableActionMenu";
import { editImageItems, unclearDriveItems } from "../fileMenuItems";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";
import MoveCard from "../move/MoveCard";
import { useDriveMove } from "../move/DriveMoveProvider";
import { normalizePath } from "@/app/lib/drive-move/moveLogic";
import { MOVE_DISABLED_TOOLTIP } from "@/app/lib/utils/renameGating";
import { useRouter } from "next/navigation";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { FileViewSharedState } from "@/app/components/page-sections/drive/shared/FileViewUtils";
import { fileDetailsPanelAtom } from "@/app/lib/global-atoms/fileDetailsAtoms";
import { useSetAtom } from "jotai";
import { useUrlParams } from "@/app/utils/hooks/useUrlParams";
import { Folder } from "@/app/components/ui/icons";
import { generateFolderUrl } from "@/app/utils/folderUrlUtils";
import { pageFolderHref, useDriveRoute } from "@/app/components/page-sections/drive/driveRoute";
import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import { selectionKey } from "@/app/contexts/fileSelectionLogic";
import { RowSelectionArea } from "@/app/lib/selection/RowSelection";
import { isSelectableRow } from "@/app/lib/utils/selectableRow";
import useDeleteFile from "@/app/lib/hooks/use-delete-file";
import { offersDeleteOnRow, useDeleteMenuAction, type DeleteMode } from "@/app/lib/trash/deleteMode";
import { revealFile } from "@/lib/utils/revealFile";
import { saveFileToDesktop } from "@/lib/utils/saveFileToDesktop";
import { revealMenuLabel } from "@/lib/utils/isMacPlatform";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";
import { toast } from "sonner";
import { rowLabels, useStars } from "@/app/lib/starred/useStars";
import { canStar } from "@/app/lib/starred/starState";
import { starMenuItem } from "@/app/lib/starred/starMenu";
import { queryClientAtom } from "jotai-tanstack-query";
import { useFolderAccessItems } from "../folderAccessItems";
import { failedRowMenuItem } from "../files-table/failedRowMenu";
import { resolveRowRelativePath } from "@/app/lib/utils/rowRelativePath";

const TIME_BEFORE_ERR = 30 * 60 * 1000;

interface CardViewProps {
  files: FormattedUserFile[];
  sharedState?: FileViewSharedState;
  handleFileDownload: (
    file: FormattedUserFile,
    polkadotAddress: string,
  ) => void;
  hasMore: boolean;
  loadMore: () => void;
  /** A remote server page is on the wire — appends skeleton cards inside
   *  the grid so the placeholders fill the same cells the incoming cards
   *  will occupy. */
  isLoadingMore?: boolean;
  /**
   * Drive-relative path of the folder currently being browsed, needed to
   * resolve a folder row's share path — its name alone is only the basename.
   */
  currentSubfolderPath?: string | null;
  /** The drive's owner, who a file with no recorded uploader is put down to. */
  driveOwnerSs58?: string;
  /** The drive owner's display name when known. */
  driveOwnerName?: string;
}

const CardView: FC<CardViewProps> = ({
  files,
  sharedState,
  handleFileDownload,
  hasMore,
  loadMore,
  isLoadingMore = false,
  currentSubfolderPath,
  driveOwnerSs58,
  driveOwnerName,
}) => {
  // Sentinel ref for infinite scroll — enter-transition-gated (see the hook).
  const sentinelRef = useRef<HTMLDivElement>(null);
  useLoadMoreSentinel(sentinelRef, hasMore, loadMore);

  const router = useRouter();
  const { polkadotAddress } = useWalletAuth();
  // Share-feature gating: hidden unless the connected hcfs-server
  // advertises `shares: true`. Atom populated once per session by
  // `useServerCapabilities` (mounted in SyncEventLogger).
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  const folderSharesEnabled = useAtomValue(folderShareFeatureEnabledAtom);
  // Which of this listing's rows sit in a drive shared WITH this account.
  const memberDriveLabels = useMemberDriveLabels();
  // Whether a folder in one of those drives may be shared by link: an
  // Editor or Manager, on a server that takes `owner_ss58` (hcfs #458).
  const memberFolderShares = useAtomValue(memberFolderSharesEnabledAtom);
  const writableMemberDriveLabels = useWritableMemberDriveLabels();
  // Edit image: the screenshot editor ships on this computer.
  const imageEditorEnabled = useCaptureAvailability() === "available";
  const setShareModalFile = useSetAtom(shareModalFileAtom);
  const fileInsightsItem = useFileInsightsItem();
  const copyLinkItem = useCopyLinkItem();
  const setRenameModalFile = useSetAtom(renameModalFileAtom);
  const { getParam } = useUrlParams();
  const driveRoute = useDriveRoute();
  const { basePath } = driveRoute;
  const { selectedFiles, isFileSelected, toggleFileSelection, toggleFolderSelection, replaceSelection } =
    useFileSelection();
  const driveMove = useDriveMove();
  const currentFolder = normalizePath(currentSubfolderPath);
  // Star / Unstar in every card menu; the drives on screen are fetched once.
  const starLabels = React.useMemo(() => rowLabels(files), [files]);
  const stars = useStars(starLabels);
  // Share folder and Manage access; one drive per listing, so the first
  // folder's label names it.
  const listingDriveLabel = React.useMemo(() => files.find((f) => f.isFolder)?.label ?? null, [files]);
  const folderAccessItems = useFolderAccessItems(listingDriveLabel);
  // Retry sync / Dismiss read the drive's saved failures from the cache.
  const queryClient = useAtomValue(queryClientAtom);

  // State for captured files to delete (to handle timing issue with clearSelection)
  const [filesToDelete, setFilesToDelete] = useState<FormattedUserFile[]>([]);

  // Initialize delete hook with filesToDelete instead of selectedFiles
  const { mutate: deleteFiles, isPending: isDeleting } = useDeleteFile({
    files: filesToDelete,
  });

  // The card whose menu is open, by the file it shows and not by its place:
  // a sync can add or remove a card before it while the menu is open.
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);

  // Defensive fallback: if no sharedState was passed, dispatch directly to
  // the global file-details atom so the inline panel still opens.
  const setFileDetailsAtom = useSetAtom(fileDetailsPanelAtom);

  const { setSelectedFile, handleShowFileDetails, handleContextMenu } =
    sharedState || {};

  // Handle file deletion with captured files from confirmation dialog
  const handleDeleteSelectedFiles = useCallback(
    (capturedFiles: FormattedUserFile[], turnOffLinks?: string[][], mode?: DeleteMode) => {
      if (capturedFiles.length === 0) return;
      // Each file's links to turn off ("Also turn off its links").
      const links = turnOffLinks
        ? new Map(capturedFiles.map((f, i) => [f, turnOffLinks[i] ?? []] as const))
        : undefined;

      setFilesToDelete(capturedFiles);

      // Use setTimeout to ensure the delete hook reinitializes with new files
      setTimeout(() => {
        deleteFiles({ turnOffLinks: links, mode }, {
          onSuccess: () => {
            setFilesToDelete([]);
          },
          onError: () => {
            setFilesToDelete([]);
          },
        });
      }, 100);
    },
    [deleteFiles],
  );

  const deleteMenu = useDeleteMenuAction();

  const localHandleShowFileDetails = useCallback(
    (file: FormattedUserFile) => {
      if (handleShowFileDetails) {
        handleShowFileDetails(file);
      } else {
        setFileDetailsAtom(file);
      }
    },
    [handleShowFileDetails, setFileDetailsAtom],
  );

  // As in the list: everything picked, or this card, picked first.
  const [selectionMenu, setSelectionMenu] = useState<MenuPoint | null>(null);
  const localHandleContextMenu = useCallback(
    (e: React.MouseEvent, file: FormattedUserFile) => {
      if (selectedFiles.length > 1 && isFileSelected(file)) {
        e.preventDefault();
        setSelectionMenu({ x: e.clientX, y: e.clientY });
        return;
      }
      if (isSelectableRow(file)) replaceSelection([file]);
      handleContextMenu?.(e, file);
    },
    [handleContextMenu, isFileSelected, replaceSelection, selectedFiles.length],
  );

  // Ensure files is always an array to prevent undefined errors

  return (
    <RowSelectionArea layout="grid" className="relative">
      {/* No minimum height: the card's border ends at the last row of
          cards, as the list's does at its last row. A floor here drew an
          empty box under a short folder. Drops from Finder land anywhere in
          the window (OsDropHost) and in-app moves land on folders, so the
          empty space was never a target. */}
      <div className="w-full relative">
        <div className="duration-300 delay-300">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(224px,1fr))] gap-x-2 gap-y-6 p-4">
            {files.map((file) => {
              const cardKey = selectionKey(file);
              let cardState: "success" | "pending" | "error" = "success";
              if (file.tempData) {
                cardState = "pending";
                if (Date.now() - file.tempData.uploadTime > TIME_BEFORE_ERR) {
                  cardState = "error";
                }
              }

              // Get folder URL if file is a folder. A page whose rows come
              // from many drives (Starred) says where a folder opens.
              let folderUrl = "";
              if (file.isFolder) {
                folderUrl =
                  pageFolderHref(driveRoute, file) ??
                  generateFolderUrl(file, getParam, undefined, basePath).url;
              }
              const cardStar = canStar(file, currentSubfolderPath)
                ? starMenuItem(stars.isStarred(file, currentSubfolderPath), () => {
                    setOpenMenuKey(null);
                    void stars.toggleRow(file, currentSubfolderPath);
                  })
                : null;

              const openCard = file.isFolder
                ? () => {
                    if (folderUrl) router.push(folderUrl);
                  }
                : () => setSelectedFile?.(file);
              const mayRename =
                !file.isDriveRoot &&
                offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels) &&
                canRenameFile(file);

              return (
                <MoveCard
                  key={cardKey}
                  file={file}
                  currentFolder={currentFolder}
                  className="card-container relative"
                  onContextMenu={(e) => localHandleContextMenu(e, file)}
                  selected={isSelectableRow(file) && isFileSelected(file)}
                  select={{
                    file,
                    selectable: isSelectableRow(file),
                    toggle: () => (file.isFolder ? toggleFolderSelection(file) : toggleFileSelection(file)),
                    open: () => openCard?.(),
                    rename: mayRename ? () => setRenameModalFile(file) : undefined,
                  }}
                >
                  <FileCard
                    file={file}
                    state={cardState}
                    selected={isSelectableRow(file) && isFileSelected(file)}
                    memberDrive={isMemberDriveLabel(file.label, memberDriveLabels)}
                    driveOwnerSs58={driveOwnerSs58}
                    driveOwnerName={driveOwnerName}
                    onOpen={file.isFolder ? undefined : openCard}
                    actionMenu={
                      <TableActionMenu
                        fileMenu
                        dropdownTitle=""
                        dropDownMenuTriggerClass="flex items-center"
                        open={openMenuKey === cardKey}
                        onOpenChange={(open) =>
                          setOpenMenuKey(open ? cardKey : null)
                        }
                        items={unclearDriveItems(file) ?? (file.isDriveRoot
                          ? // A whole drive's card (Starred): open and star
                            // only; its source is the drive's sync root.
                            menuGroups(
                              folderUrl
                                ? [
                                    {
                                      icon: <Folder className="size-4" />,
                                      itemTitle: "Open",
                                      onItemClick: () => {
                                        setOpenMenuKey(null);
                                        router.push(folderUrl);
                                      },
                                    },
                                  ]
                                : [],
                              cardStar ? [cardStar] : [],
                            )
                          : // Short groups with a divider between them, in the order
                            // every file menu uses (`fileMenuItems.tsx`).
                            menuGroups(
                            [
                            ...(file.isFolder && folderUrl
                              ? [
                                  {
                                    icon: <Folder className="size-4" />,
                                    itemTitle: "Open",
                                    onItemClick: () => {
                                      setOpenMenuKey(null);
                                      router.push(folderUrl);
                                    },
                                  },
                                ]
                              : []),
                            ...(!file.isFolder && isPreviewableFileName(file.name)
                              ? [
                                  {
                                    icon: <Eye className="size-4" />,
                                    itemTitle: "View",
                                    onItemClick: () => {
                                      setOpenMenuKey(null);
                                      setSelectedFile?.(file);
                                    },
                                  },
                                ]
                              : []),

                            // The screenshot editor, for a PNG or JPEG in an own drive
                            // (Rust checks again and opens it over this page).
                            ...editImageItems(file, {
                              enabled: imageEditorEnabled,
                              memberDrive: isMemberDriveLabel(file.label, memberDriveLabels),
                              basePath: currentSubfolderPath ?? "",
                              onOpen: () => setOpenMenuKey(null),
                            }),
                            ],
                            [
                            // Copy link: the link the card already has,
                            // directly above Share via link.
                            ...copyLinkItem(
                              file,
                              linkPathFor(file, currentSubfolderPath),
                              () => setOpenMenuKey(null),
                            ),
                            // Share via link: same gating as the right-click
                            // context menu and the table-view 3-dots menu: a file
                            // must be fully uploaded, a folder mints a live
                            // browsable link and shows disabled with a tooltip
                            // until the `folder_shares` capability is confirmed.
                            // A FOLDER on a drive shared with this account is
                            // not offered at all -- see `offersShareAction`.
                            ...((file.isFolder ||
                              file.syncStatus === "synced") &&
                            shareEnabled &&
                            offersShareAction(file, memberDriveLabels, {
              memberFolderShares,
              writableMemberDriveLabels,
            })
                              ? [
                                  {
                                    icon: <Link2 className="size-4" />,
                                    itemTitle: "Share via link",
                                    disabled:
                                      file.isFolder &&
                                      !canShareFolder(file, folderSharesEnabled),
                                    tooltip:
                                      file.isFolder &&
                                      !canShareFolder(file, folderSharesEnabled)
                                        ? FOLDER_SHARE_DISABLED_TOOLTIP
                                        : undefined,
                                    onItemClick: (e?: React.MouseEvent) => {
                                      if (e) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                      }
                                      if (
                                        file.isFolder &&
                                        !canShareFolder(file, folderSharesEnabled)
                                      ) {
                                        return;
                                      }
                                      setOpenMenuKey(null);
                                      setShareModalFile(
                                        shareTargetFor(file, currentSubfolderPath),
                                      );
                                    },
                                  },
                                ]
                              : []),
                            // View insights for any file, after Share via link.
                            ...fileInsightsItem(
                              file,
                              shareTargetFor(file, currentSubfolderPath).relativePath,
                              () => setOpenMenuKey(null),
                            ),
                            // Share folder and Manage access, as in the
                            // row and right-click menus.
                            ...folderAccessItems(file, {
                              basePath: currentSubfolderPath,
                              onOpen: () => setOpenMenuKey(null),
                            }),
                            ],
                            [
                            ...(cardStar ? [cardStar] : []),
                            // Rename: same local-presence gating as the
                            // table-view 3-dots menu (shared `canRenameFile`),
                            // and absent where the role cannot write.
                            ...(offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels)
                              ? [{
                              icon: <Pencil className="size-4" />,
                              itemTitle: "Rename",
                              disabled: !canRenameFile(file),
                              tooltip: !canRenameFile(file)
                                ? RENAME_DISABLED_TOOLTIP
                                : undefined,
                              onItemClick: (e?: React.MouseEvent) => {
                                if (e) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }
                                setOpenMenuKey(null);
                                if (canRenameFile(file)) {
                                  setRenameModalFile(file);
                                }
                              },
                            }]
                              : []),
                            // Move to…: the Rename gates, inside a drive folder.
                            ...(driveMove?.offersMove(file)
                              ? [{
                              icon: <FolderSymlink className="size-4" />,
                              itemTitle: "Move to\u2026",
                              disabled: !driveMove.canMove(file),
                              tooltip: !driveMove.canMove(file)
                                ? MOVE_DISABLED_TOOLTIP
                                : undefined,
                              onItemClick: (e?: React.MouseEvent) => {
                                if (e) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }
                                setOpenMenuKey(null);
                                if (driveMove.canMove(file)) {
                                  driveMove.openMoveDialog([file], currentFolder);
                                }
                              },
                            }]
                              : []),
                            ],
                            [
                            // Cloud-only FOLDER rows have no zip-export source;
                            // cloud-only FILE rows still download remotely.
                            ...(isCloudOnlyRow(file) && file.isFolder
                              ? []
                              : [
                                  {
                                    icon: <Download className="size-4" />,
                                    itemTitle: "Download",
                                    onItemClick: async (e?: React.MouseEvent) => {
                                      // Prevent event bubbling to avoid triggering card's onClick
                                      if (e) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                      }
                                      setOpenMenuKey(null);
                                      handleFileDownload(file, polkadotAddress ?? "");
                                    },
                                  },
                                ]),
                            // Save to Desktop: a copy of a file on this computer, next to
                            // Download (never a folder). Neither it nor Reveal is offered
                            // for a cloud-only row, which has nothing on disk.
                            ...(isCloudOnlyRow(file) || file.isFolder
                              ? []
                              : [
                                  {
                                    icon: <MonitorDown className="size-4" />,
                                    itemTitle: "Save to Desktop",
                                    onItemClick: async (e?: React.MouseEvent) => {
                                      if (e) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                      }
                                      setOpenMenuKey(null);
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
                                  },
                                ]),
                            // Nothing on disk to reveal for a cloud-only row.
                            ...(isCloudOnlyRow(file)
                              ? []
                              : [
                                  {
                                    icon: <FolderOpen className="size-4" />,
                                    itemTitle: revealMenuLabel(),
                                    onItemClick: async (e?: React.MouseEvent) => {
                                      if (e) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                      }
                                      setOpenMenuKey(null);
                                      try {
                                        await revealFile({
                                          sourcePath: file.source,
                                          label: file.label,
                                          accountId: polkadotAddress ?? undefined,
                                          fileName: file.actualFileName || file.name,
                                        });
                                      } catch (error) {
                                        console.error(
                                          "Failed to reveal file in file manager:",
                                          error,
                                        );
                                        toast.error(tauriErrorMessage(error));
                                      }
                                    },
                                  },
                                ]),
                            ],
                            [
                            // Retry sync or Dismiss on a file that failed
                            // to upload, before its details.
                            ...(() => {
                              if (file.isFolder || file.syncStatus !== "failed" || !file.label) return [];
                              const item = failedRowMenuItem({
                                label: file.label,
                                relativePath: resolveRowRelativePath(
                                  currentSubfolderPath ?? "",
                                  file.actualFileName || file.name,
                                ),
                                queryClient,
                                polkadotAddress,
                                disabled: false,
                              });
                              return item ? [item] : [];
                            })(),
                            {
                              icon: <Icons.InfoCircle className="size-4" />,
                              itemTitle: `${file?.isFolder ? "Folder" : "File"} details`,
                              onItemClick: (e?: React.MouseEvent) => {
                                // Prevent event bubbling to avoid triggering card's onClick
                                if (e) {
                                  e.preventDefault();
                                  e.stopPropagation();
                                }
                                setOpenMenuKey(null);
                                localHandleShowFileDetails(file);
                              },
                            },
                            ],
                            [
                            // Delete: disabled for unpinned files. A
                            // cloud-only row has it only while the server has
                            // Trash and where this account can write
                            // (`offersDeleteOnRow`).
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
                                      : deleteMenu.labelFor(file),
                                    disabled: !file.isAssigned,
                                    className: !file.isAssigned
                                      ? "cursor-not-allowed opacity-60"
                                      : "",
                                    tooltip: !file.isAssigned
                                      ? "This file is currently being synced and cannot be deleted yet. Please wait for the sync to complete."
                                      : undefined,
                                    onItemClick: (e?: React.MouseEvent) => {
                                      // Always prevent event bubbling to avoid triggering card's onClick
                                      if (e) {
                                        e.preventDefault();
                                        e.stopPropagation();
                                      }

                                      // Don't proceed if file is not assigned (disabled state)
                                      if (!file.isAssigned) {
                                        // Close the menu even for disabled items
                                        setOpenMenuKey(null);
                                        return;
                                      }

                                      // Close the menu
                                      setOpenMenuKey(null);
                                      // To Trash at once, or asks first
                                      // where the delete is permanent
                                      // (`useDeleteMenuAction`).
                                      deleteMenu.run(file);
                                    },
                                    variant: deleteMenu.toneFor(file),
                                  },
                                ]),
                            ],
                          ))}
                      >
                        <IconButton
                          label={file.isFolder ? "Folder options" : "File options"}
                          variant="secondary"
                          size="xs"
                        >
                          <MoreVertical />
                        </IconButton>
                      </TableActionMenu>
                    }
                  />
                </MoveCard>
              );
            })}
            {/* Placeholder cards while the next remote page is on the wire —
                rendered inside the SAME grid so they flow into the cells the
                incoming cards will occupy. */}
            {isLoadingMore &&
              Array.from({ length: 4 }).map((_, index) => (
                <FileCardSkeleton key={`loading-more-card-${index}`} />
              ))}
          </div>
        </div>
        {/* Sentinel element for infinite scroll */}
        <div ref={sentinelRef} className="h-1 -mt-1" />
      </div>

      {/* Selection action bar positioned above pagination */}
      {selectedFiles.length > 0 && (
        <SelectionActionBar
          onDelete={handleDeleteSelectedFiles}
          isDeleting={isDeleting}
          basePath={currentSubfolderPath}
          menuAt={selectionMenu}
          onMenuClose={() => setSelectionMenu(null)}
        />
      )}
    </RowSelectionArea>
  );
};

// Wrap the component with memo to prevent unnecessary re-renders
export default memo(CardView);
