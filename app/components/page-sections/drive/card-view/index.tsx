import React, { FC, useState, useCallback, memo, useRef } from "react";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { FileCardSkeleton } from "./CardViewSkeleton";
import { useLoadMoreSentinel } from "@/app/lib/hooks/use-load-more-sentinel";
import { Button } from "@/components/ui/button";
import { MoreVertical, Download, FolderOpen, FolderSymlink, Link2, MonitorDown, Pencil, SquareCheck } from "lucide-react";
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
import { arionContentHash, fileTrackerUrl } from "@/lib/utils/arionContentHash";
import {
  canShareFolder,
  offersShareAction,
  offersWriteAction,
  FOLDER_SHARE_DISABLED_TOOLTIP,
  shareTargetFor,
} from "@/app/lib/utils/folderShareGating";
import {
  useMemberDriveLabels,
  useWritableMemberDriveLabels,
} from "@/app/lib/hooks/useSharedDriveRoles";
import { cn } from "@/lib/utils";

import { isPreviewableFileName } from "@/app/lib/utils/filePreviewType";

import { Icons } from "@/components/ui";
import FileCard from "./FileCard";
import { useFileInsightsItem } from "../useCaptureInsightsItem";
import { useCopyLinkItem } from "../useCopyExistingLink";
import { linkPathFor } from "../existingLink";
import SelectionActionBar from "../SelectionActionBar";
import TableActionMenu from "@/app/components/ui/alt-table/TableActionMenu";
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
import { useCardModifierSelect } from "./useCardModifierSelect";
import useDeleteFile from "@/app/lib/hooks/use-delete-file";
import { SELECT_LABEL, TrashRequestRunner, offersDeleteOnRow, offersSelectOnRow, useDeleteMenuAction, type DeleteMode } from "@/app/lib/trash/deleteMode";
import { openUrl } from "@tauri-apps/plugin-opener";
import { revealFile } from "@/lib/utils/revealFile";
import { saveFileToDesktop } from "@/lib/utils/saveFileToDesktop";
import { fileManagerLabel } from "@/lib/utils/isMacPlatform";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";
import { toast } from "sonner";
import { rowLabels, useStars } from "@/app/lib/starred/useStars";
import { canStar } from "@/app/lib/starred/starState";
import { starMenuItem, withStarItem } from "@/app/lib/starred/starMenu";

const TIME_BEFORE_ERR = 30 * 60 * 1000;

interface CardViewProps {
  files: FormattedUserFile[];
  isRecentFiles?: boolean;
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
}

const CardView: FC<CardViewProps> = ({
  files,
  isRecentFiles = false,
  sharedState,
  handleFileDownload,
  hasMore,
  loadMore,
  isLoadingMore = false,
  currentSubfolderPath,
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
  const setShareModalFile = useSetAtom(shareModalFileAtom);
  const fileInsightsItem = useFileInsightsItem();
  const copyLinkItem = useCopyLinkItem();
  const setRenameModalFile = useSetAtom(renameModalFileAtom);
  const { getParam } = useUrlParams();
  const driveRoute = useDriveRoute();
  const { basePath } = driveRoute;
  const { isSelectionMode, selectedFiles, enterSelectionModeAndSelectFile } =
    useFileSelection();
  const { onCardClick } = useCardModifierSelect(files);
  const driveMove = useDriveMove();
  const currentFolder = normalizePath(currentSubfolderPath);
  // Star / Unstar in every card menu; the drives on screen are fetched once.
  const starLabels = React.useMemo(() => rowLabels(files), [files]);
  const stars = useStars(starLabels);

  // State for captured files to delete (to handle timing issue with clearSelection)
  const [filesToDelete, setFilesToDelete] = useState<FormattedUserFile[]>([]);

  // Initialize delete hook with filesToDelete instead of selectedFiles
  const { mutate: deleteFiles, isPending: isDeleting } = useDeleteFile({
    files: filesToDelete,
  });

  const [openMenuIndex, setOpenMenuIndex] = useState<number | null>(null);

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

  // Move to Trash from a menu or the viewer, without the selection bar.
  const runTrashRequest = useCallback(
    (files: FormattedUserFile[]) => handleDeleteSelectedFiles(files, undefined, "trash"),
    [handleDeleteSelectedFiles],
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

  const localHandleContextMenu = useCallback(
    (e: React.MouseEvent, file: FormattedUserFile) => {
      if (handleContextMenu) {
        handleContextMenu(e, file);
      }
    },
    [handleContextMenu],
  );

  // Ensure files is always an array to prevent undefined errors

  return (
    <div className="flex flex-col gap-y-8 relative">
      <div
        className={cn(
          "w-full relative",
          isRecentFiles ? "min-h-[12.5rem]" : "min-h-[43.75rem]",
        )}
      >
        <div className="duration-300 delay-300">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
            {files.map((file, index) => {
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
                    setOpenMenuIndex(null);
                    void stars.toggleRow(file, currentSubfolderPath);
                  })
                : null;

              return (
                <MoveCard
                  key={`${file.arionHash || file.actualFileName || file.name}-${file.label || ""}-${index}`}
                  file={file}
                  currentFolder={currentFolder}
                  className="card-container relative"
                  onContextMenu={(e) => localHandleContextMenu(e, file)}
                >
                  <FileCard
                    file={file}
                    state={cardState}
                    onClick={(e) => {
                      // Don't handle card clicks if dropdown menu is open
                      if (openMenuIndex === index) {
                        return;
                      }
                      // Cmd/Shift-click selects (`useCardModifierSelect`).
                      if (onCardClick(file, e)) return;

                      // Normal mode behavior - only if not in selection mode
                      if (!isSelectionMode) {
                        if (!file.isFolder && isPreviewableFileName(file.name)) {
                          setSelectedFile?.(file);
                        } else if (file.isFolder) {
                          router.push(folderUrl);
                        }
                      }
                    }}
                    actionMenu={
                      <TableActionMenu
                        dropdownTitle=""
                        dropDownMenuTriggerClass="size-5 text-grey-60 flex items-center"
                        open={openMenuIndex === index}
                        onOpenChange={(open) =>
                          setOpenMenuIndex(open ? index : null)
                        }
                        items={file.isDriveRoot
                          ? // A whole drive's card (Starred): open and star
                            // only; its source is the drive's sync root.
                            withStarItem(
                              folderUrl
                                ? [
                                    {
                                      icon: <Folder className="size-4" />,
                                      itemTitle: "Open",
                                      onItemClick: () => {
                                        setOpenMenuIndex(null);
                                        router.push(folderUrl);
                                      },
                                    },
                                  ]
                                : [],
                              cardStar,
                            )
                          : withStarItem([
                          ...(file.isFolder && folderUrl
                            ? [
                                {
                                  icon: <Folder className="size-4" />,
                                  itemTitle: "Open",
                                  onItemClick: () => {
                                    setOpenMenuIndex(null);
                                    router.push(folderUrl);
                                  },
                                },
                              ]
                            : []),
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
                                    setOpenMenuIndex(null);
                                    handleFileDownload(file, polkadotAddress ?? "");
                                  },
                                },
                              ]),
                          ...(!file.isFolder && isPreviewableFileName(file.name)
                            ? [
                                {
                                  icon: <Icons.Eye className="size-4" />,
                                  itemTitle: "View",
                                  onItemClick: () => {
                                    setOpenMenuIndex(null);
                                    setSelectedFile?.(file);
                                  },
                                },
                              ]
                            : []),

                          // Nothing on disk to reveal for a cloud-only row.
                          ...(isCloudOnlyRow(file)
                            ? []
                            : [
                                {
                                  icon: <FolderOpen className="size-4" />,
                                  itemTitle: `Reveal in ${fileManagerLabel()}`,
                                  onItemClick: async (e?: React.MouseEvent) => {
                                    if (e) {
                                      e.preventDefault();
                                      e.stopPropagation();
                                    }
                                    setOpenMenuIndex(null);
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
                                ...(file.isFolder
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
                                          setOpenMenuIndex(null);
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
                              ]),
                          {
                            icon: <Icons.InfoCircle className="size-4" />,
                            itemTitle: `${file?.isFolder ? "Folder" : "File"} Details`,
                            onItemClick: (e?: React.MouseEvent) => {
                              // Prevent event bubbling to avoid triggering card's onClick
                              if (e) {
                                e.preventDefault();
                                e.stopPropagation();
                              }
                              setOpenMenuIndex(null);
                              localHandleShowFileDetails(file);
                            },
                          },
                          ...(() => {
                            const contentHash = arionContentHash(file);
                            if (!contentHash) return [];
                            return [
                              {
                                icon: (
                                  <Icons.SendSquare2 className="size-4" />
                                ),
                                itemTitle: "View on Explorer",
                                onItemClick: async (e?: React.MouseEvent) => {
                                  if (e) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                  }
                                  setOpenMenuIndex(null);
                                  try {
                                    await openUrl(fileTrackerUrl(contentHash));
                                  } catch (error) {
                                    console.error(
                                      "Failed to open Explorer:",
                                      error,
                                    );
                                  }
                                },
                              },
                            ];
                          })(),
                          // Copy link: the link the card already has,
                          // directly above Share via link.
                          ...copyLinkItem(
                            file,
                            linkPathFor(file, currentSubfolderPath),
                            () => setOpenMenuIndex(null),
                          ),
                          // Share via link — same gating as the right-click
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
                                    setOpenMenuIndex(null);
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
                            () => setOpenMenuIndex(null),
                          ),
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
                              setOpenMenuIndex(null);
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
                              setOpenMenuIndex(null);
                              if (driveMove.canMove(file)) {
                                driveMove.openMoveDialog([file], currentFolder);
                              }
                            },
                          }]
                            : []),
                          // Select: with Trash on, Delete moves one card
                          // at once; this picks many to move together.
                          ...(offersSelectOnRow(
                            file,
                            trashEnabled,
                            offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels),
                          )
                            ? [{
                            icon: <SquareCheck className="size-4" />,
                            itemTitle: SELECT_LABEL,
                            onItemClick: (e?: React.MouseEvent) => {
                              if (e) {
                                e.preventDefault();
                                e.stopPropagation();
                              }
                              setOpenMenuIndex(null);
                              enterSelectionModeAndSelectFile(file);
                            },
                          }]
                            : []),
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
                                  icon: <Icons.Trash className="size-4" />,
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
                                      setOpenMenuIndex(null);
                                      return;
                                    }

                                    // Close the menu
                                    setOpenMenuIndex(null);
                                    // Move to Trash runs at once; Delete and
                                    // Delete forever select the card for the
                                    // bar's confirmation.
                                    deleteMenu.run(file, () => enterSelectionModeAndSelectFile(file));
                                  },
                                  variant: "destructive" as const,
                                },
                              ]),
                        ], cardStar)}
                      >
                        <Button
                          variant="ghost"
                          size="auto"
                          className="text-grey-70 focus:outline-none focus:ring-0 focus:ring-transparent active:ring-0 focus-visible:ring-0 focus-visible:ring-offset-0"
                        >
                          <MoreVertical className="size-4" />
                        </Button>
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
      {(isSelectionMode || selectedFiles.length > 0) && (
        <SelectionActionBar
          onDelete={handleDeleteSelectedFiles}
          isDeleting={isDeleting}
          basePath={currentSubfolderPath}
        />
      )}
      <TrashRequestRunner onTrash={runTrashRequest} />

    </div>
  );
};

// Wrap the component with memo to prevent unnecessary re-renders
export default memo(CardView);
