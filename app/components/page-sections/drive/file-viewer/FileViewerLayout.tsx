"use client";

import { offersDeleteOnRow, useDeleteMenuAction } from "@/app/lib/trash/deleteMode";
import React, {
  ReactNode,
  useEffect,
  useMemo,
  useCallback,
  useState,
} from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { useAtomValue, useSetAtom } from "jotai";
import { Share2, Download, Trash2, X, ArrowLeft, ArrowRight, PenLine, Pencil, Link2, MoreHorizontal } from "lucide-react";
import { toast } from "sonner";
import { offersImageEditor } from "@/app/lib/capture/editor/driveEntry";
import { useCaptureAvailability } from "@/app/lib/capture/useCaptureAvailability";
import { openFileInEditor } from "@/app/lib/tauri/captureEditor";
import { useMemberDriveLabels, useWritableMemberDriveLabels } from "@/app/lib/hooks/useSharedDriveRoles";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { isMemberDriveLabel, offersWriteAction } from "@/app/lib/utils/folderShareGating";
import { tauriErrorMessage } from "@/lib/utils/dispatchTauriError";

import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { cn } from "@/app/lib/utils";
import {
  TITLEBAR_BAND_H_54,
  titlebarClearanceClass,
} from "@/app/lib/utils/platformChrome";
import {
  getNextViewableFile,
  getPrevViewableFile,
  getViewableFiles,
} from "@/app/lib/utils/mediaNavigation";
import {
  driveTrashEnabledAtom,
  shareFeatureEnabledAtom,
  shareModalFileAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { canShareFile, shareTargetFor } from "@/app/lib/utils/folderShareGating";
import { renameModalFileAtom } from "@/app/lib/global-atoms/renameAtoms";
import { canRenameFile, RENAME_DISABLED_TOOLTIP } from "@/app/lib/utils/renameGating";
import type { MenuItem } from "@/components/ui/Menu";

import FileViewerThumbnailStrip from "./FileViewerThumbnailStrip";
import FileViewerTitle from "./FileViewerTitle";
import ViewerMoreMenu from "./ViewerMoreMenu";
import { copyLinkLabel, linkPathFor } from "../existingLink";
import { useExistingLinks } from "../useExistingLinks";
import { useCopyExistingLink } from "../useCopyExistingLink";
import { useStars } from "@/app/lib/starred/useStars";
import { canStar, starLabelOf } from "@/app/lib/starred/starState";
import { StarMenuIcon, starMenuLabel } from "@/app/lib/starred/starMenu";

/**
 * Stacking order of the full-screen file viewer overlay.
 *
 * Exported (rather than left as a bare `z-[999]` class) because anything that
 * must render ABOVE the viewer — e.g. the Live Photo badge's tooltip, which is
 * portalled to `document.body` and therefore escapes the dialog's own stacking
 * context — has to know this number. Hard-coding a guess there is exactly how
 * that tooltip ended up invisible behind the viewer.
 */
export const FILE_VIEWER_OVERLAY_Z_INDEX = 999;

interface FileViewerLayoutProps {
  file: FormattedUserFile;
  allFiles: FormattedUserFile[];
  onClose: () => void;
  onNavigate: (file: FormattedUserFile) => void;
  handleFileDownload: (
    file: FormattedUserFile,
    polkadotAddress: string,
  ) => void;
  /**
   * Optional direct delete handler. When provided (e.g. the sidebar search
   * preview, which has no drive-page selection bar), the trash button calls
   * this instead of entering selection mode. The drive page omits it and keeps
   * the selection-mode → action-bar flow.
   */
  onDelete?: (file: FormattedUserFile) => void;
  children: ReactNode;
}

const ActionButton = React.forwardRef<
  HTMLButtonElement,
  {
    onClick?: () => void;
    ariaLabel: string;
    /** Hover text, for a button whose icon alone may not say what it does. */
    title?: string;
    children: ReactNode;
  } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onClick" | "title" | "aria-label" | "children">
>(({ onClick, ariaLabel, title, children, className, ...rest }, ref) => (
  <button
    ref={ref}
    type="button"
    onClick={onClick}
    aria-label={ariaLabel}
    title={title}
    {...rest}
    className={cn(
      "flex size-[34px] items-center justify-center rounded-[8px]",
      "border border-drive-border bg-drive-surface shadow-raised-bevel",
      "text-drive-icon hover:text-drive-text hover:bg-drive-muted",
      "outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
      "transition-colors duration-150",
      className,
    )}
  >
    {children}
  </button>
));
ActionButton.displayName = "ActionButton";

const NavButton: React.FC<{
  onClick: () => void;
  ariaLabel: string;
  direction: "prev" | "next";
}> = ({ onClick, ariaLabel, direction }) => (
  <button
    type="button"
    onClick={onClick}
    aria-label={ariaLabel}
    className={cn(
      "flex size-[44px] items-center justify-center rounded-[11px]",
      "border border-drive-border bg-drive-surface shadow-raised-bevel",
      "text-drive-icon hover:text-drive-text",
      "outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40",
      "transition-colors duration-150",
    )}
  >
    {direction === "prev" ? (
      <ArrowLeft className="size-[22px]" />
    ) : (
      <ArrowRight className="size-[22px]" />
    )}
  </button>
);

const FileViewerLayout: React.FC<FileViewerLayoutProps> = ({
  file,
  allFiles,
  onClose,
  onNavigate,
  handleFileDownload,
  onDelete,
  children,
}) => {
  const { polkadotAddress } = useWalletAuth();
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const setShareModalFile = useSetAtom(shareModalFileAtom);
  const memberDriveLabels = useMemberDriveLabels();
  const writableMemberDriveLabels = useWritableMemberDriveLabels();
  const trashEnabled = useAtomValue(driveTrashEnabledAtom);
  // The screenshot editor is offered where capture is.
  const imageEditorEnabled = useCaptureAvailability() === "available";

  // What had focus when the viewer opened (the row, a search result). Closing
  // hands focus back there, so the keyboard picks up where it left off
  // instead of starting again from the page.
  const [opener] = useState<HTMLElement | null>(() => {
    if (typeof document === "undefined") return null;
    const active = document.activeElement;
    return active instanceof HTMLElement && active !== document.body ? active : null;
  });
  const returnFocusToOpener = useCallback(
    (event: Event) => {
      // Something else already took focus (a dialog the viewer handed over
      // to, such as Share or Rename): leave it there.
      const active = document.activeElement;
      if (active && active !== document.body) return;
      if (!opener?.isConnected) return;
      event.preventDefault();
      opener.focus({ preventScroll: true });
    },
    [opener],
  );

  const [isMac] = useState(() => {
    if (typeof navigator === "undefined") return false;
    const platform = (navigator.platform || "").toLowerCase();
    const ua = (navigator.userAgent || "").toLowerCase();
    return platform.includes("mac") || ua.includes("mac os");
  });

  // Include cloud-only files (uploaded from other devices / under server folders
  // not synced here) in BOTH the gallery strip and prev/next navigation. Their
  // thumbnails resolve through the Rust thumbnailer (the strip's `useThumbnail`)
  // and selecting one loads it in the main preview via `useViewableFileUrl`
  // (cache_remote_file). The old `localOnly: true` filtered them out, so server
  // files had no presence in the gallery at all.
  const navigationOptions = useMemo(() => ({ localOnly: false }), []);

  const viewableFiles = useMemo(
    () => getViewableFiles(allFiles, navigationOptions, file),
    [file, allFiles, navigationOptions],
  );

  const nextFile = useMemo(
    () => getNextViewableFile(file, allFiles, navigationOptions),
    [file, allFiles, navigationOptions],
  );

  const prevFile = useMemo(
    () => getPrevViewableFile(file, allFiles, navigationOptions),
    [file, allFiles, navigationOptions],
  );

  const handleNext = useCallback(() => {
    if (nextFile) onNavigate(nextFile);
  }, [nextFile, onNavigate]);

  const handlePrev = useCallback(() => {
    if (prevFile) onNavigate(prevFile);
  }, [prevFile, onNavigate]);

  const handleDownload = useCallback(() => {
    handleFileDownload(file, polkadotAddress ?? "");
  }, [handleFileDownload, file, polkadotAddress]);

  // Mirror the "Share via Link" table-row menu item: close the viewer
  // first so the share dialog isn't stacked over the full-screen
  // preview. ShareFileModal is mounted at the page root and reads the
  // atom, so setting it after onClose() opens it cleanly.
  const handleShare = useCallback(() => {
    onClose();
    // The viewer only ever opens previewable FILES, whose actualFileName is
    // already the full drive-relative path, so there is no base to resolve.
    setShareModalFile(shareTargetFor(file, ""));
  }, [onClose, setShareModalFile, file]);

  // Copy link, when the file already has a live link (the menus' rule). The
  // viewer only opens files, whose actualFileName is the drive-relative path.
  // An unlock opens over the page, so the viewer closes first for that.
  const { linkFor } = useExistingLinks();
  const copyExistingLink = useCopyExistingLink();
  const linkPath = linkPathFor(file, "");
  const existingLink = shareEnabled ? linkFor(file, linkPath) : null;
  const handleCopyLink = useCallback(() => {
    if (!existingLink) return;
    if (existingLink.state === "locked") onClose();
    copyExistingLink(existingLink, { file, relativePath: linkPath });
  }, [copyExistingLink, existingLink, file, linkPath, onClose]);

  // The screenshot editor, for the same pictures the Drive row's "Edit
  // image" offers (a PNG or JPEG in an own drive). The viewer closes first:
  // the editor opens over the page behind it. Rust checks the file again.
  const canEdit = offersImageEditor({
    name: file.actualFileName || file.name,
    isFolder: Boolean(file.isFolder),
    label: file.label,
    cloudOnly: isCloudOnlyRow(file),
    serverFileId: file.fileId,
    memberDrive: isMemberDriveLabel(file.label, memberDriveLabels),
  }, imageEditorEnabled);
  const handleEdit = useCallback(() => {
    if (!file.label) return;
    onClose();
    // The viewer only opens files, whose actualFileName is already the
    // full drive-relative path (see handleShare).
    openFileInEditor(file.label, file.actualFileName || file.name, {
      fileId: file.fileId,
      arionHash: file.arionCid,
    }).catch((error) => toast.error(tauriErrorMessage(error)));
  }, [file, onClose]);

  // Star / Unstar the file on screen; the viewer only opens files, whose id
  // is all a star needs.
  const stars = useStars([starLabelOf(file)]);
  const starrable = canStar(file, "");
  const starred = starrable && stars.isStarred(file, "");
  const { toggleRow } = stars;
  const handleStar = useCallback(() => {
    void toggleRow(file, "");
  }, [toggleRow, file]);

  const deleteMenu = useDeleteMenuAction();
  const handleDelete = useCallback(() => {
    onClose();
    // A direct handler (sidebar search preview) deletes straight away via its
    // own confirm + `useDeleteFile`; on the drive page the view behind does.
    if (onDelete) {
      onDelete(file);
    } else {
      // The drive view behind moves it to Trash, or asks first.
      deleteMenu.run(file);
    }
  }, [onDelete, file, onClose, deleteMenu]);

  // Rename, as the Drive row's menu has it: absent where the role cannot
  // write, greyed until the file is synced here. The viewer closes first so
  // the rename dialog is not stacked under the full-screen preview.
  const setRenameModalFile = useSetAtom(renameModalFileAtom);
  const offersRename = offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels);
  const renameAllowed = canRenameFile(file);
  const handleRename = useCallback(() => {
    if (!renameAllowed) return;
    onClose();
    setRenameModalFile(file);
  }, [renameAllowed, onClose, setRenameModalFile, file]);

  // Share is gated on the same conditions as the table-row "Share via link"
  // menu item: server advertises support, file is not a folder, file is
  // fully synced. `canShareFile` owns the rest of the rule, including
  // cloud-only rows, which Rust can share by fetching and re-encrypting.
  const canShare = shareEnabled && canShareFile(file);

  const canDelete =
    file.isAssigned &&
    offersDeleteOnRow(
      file,
      trashEnabled,
      offersWriteAction(file, memberDriveLabels, writableMemberDriveLabels),
    );
  const deleteLabel =
    deleteMenu.modeFor(file) === "legacy" ? "Delete file" : deleteMenu.labelFor(file);

  // The design's More menu: Rename, Copy link, Star, then what the design
  // leaves out (Edit image), and the destructive entry last.
  const moreItems: MenuItem[] = [
    {
      key: "rename",
      label: "Rename",
      icon: <Pencil />,
      onSelect: handleRename,
      hidden: !offersRename,
      disabled: !renameAllowed,
      disabledReason: renameAllowed ? undefined : RENAME_DISABLED_TOOLTIP,
    },
    {
      key: "copy-link",
      label: existingLink ? copyLinkLabel(existingLink) : "Copy link",
      icon: <Link2 />,
      onSelect: handleCopyLink,
      hidden: !existingLink,
    },
    {
      key: "star",
      label: starMenuLabel(starred),
      icon: <StarMenuIcon starred={starred} />,
      onSelect: handleStar,
      hidden: !starrable,
    },
    {
      key: "edit-image",
      label: "Edit image",
      icon: <PenLine />,
      onSelect: handleEdit,
      hidden: !canEdit,
    },
    {
      key: "delete",
      label: deleteLabel,
      icon: <Trash2 />,
      onSelect: handleDelete,
      // Red only where it cannot be undone; Move to Trash is neutral.
      destructive: deleteMenu.toneFor(file) === "destructive",
      // Set apart from the rest either way, as a red item is.
      separatorBefore: true,
      hidden: !canDelete,
    },
  ];

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Keys inside the More menu belong to the menu (its arrows, its Escape).
      if (e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("[role='menu']")) return;
      if (e.key === "ArrowRight" && nextFile) handleNext();
      else if (e.key === "ArrowLeft" && prevFile) handlePrev();
      else if (e.key === "Escape") onClose();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [nextFile, prevFile, handleNext, handlePrev, onClose]);

  // Prevent body and html scroll while open and snap to top so the
  // background image lines up with the page (matches the rest of the
  // protected layout, which is bg-fixed).
  useEffect(() => {
    const scrollY = window.scrollY;
    document.documentElement.style.overflow = "hidden";
    document.body.style.overflow = "hidden";
    window.scrollTo(0, 0);
    return () => {
      document.documentElement.style.overflow = "";
      document.body.style.overflow = "";
      window.scrollTo(0, scrollY);
    };
  }, []);

  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay
          style={{ zIndex: FILE_VIEWER_OVERLAY_Z_INDEX }}
          className={cn(
            "fixed inset-0",
            "data-[state=open]:animate-fade-in-0.3",
          )}
        >
          <Dialog.Content
            aria-describedby={undefined}
            onCloseAutoFocus={returnFocusToOpener}
            className="fixed inset-0 flex flex-col overflow-hidden bg-drive-backdrop backdrop-blur-drive focus:outline-none"
          >
            <div className="relative z-10 flex h-full flex-col">
              {/* Top bar: filename on the left, Share, Download, More and
                  Close on the right. Outer header is drag-region so window
                  dragging still works from the empty band; individual
                  buttons stop the drag via pointer events. Left padding
                  reserves space for the macOS traffic-light controls. */}
              <header
                data-tauri-drag-region
                className={cn(
                  "relative flex items-center justify-between w-full select-none shrink-0",
                  TITLEBAR_BAND_H_54,
                )}
              >
                <div
                  data-tauri-drag-region
                  className={cn(
                    "flex items-center select-none h-full shrink-0 min-w-0",
                    titlebarClearanceClass(isMac),
                  )}
                >
                  <FileViewerTitle file={file} />
                </div>
                <div className="flex items-center gap-[13px] pr-[19px]">
                  {canShare && (
                    <ActionButton onClick={handleShare} ariaLabel="Share file">
                      <Share2 className="size-[17px]" strokeWidth={1.8} />
                    </ActionButton>
                  )}
                  <ActionButton
                    onClick={handleDownload}
                    ariaLabel="Download file"
                  >
                    <Download className="size-[17px]" strokeWidth={1.8} />
                  </ActionButton>
                  <ViewerMoreMenu items={moreItems} layer={FILE_VIEWER_OVERLAY_Z_INDEX + 1}>
                    <ActionButton ariaLabel="More actions">
                      <MoreHorizontal className="size-[17px]" strokeWidth={1.8} />
                    </ActionButton>
                  </ViewerMoreMenu>
                  <ActionButton onClick={onClose} ariaLabel="Close viewer">
                    <X className="size-[17px]" strokeWidth={1.8} />
                  </ActionButton>
                </div>
              </header>

              {/* sr-only title for Radix's a11y contract; the visible
                  filename in the top bar is not wrapped in Dialog.Title
                  so screen readers only announce it once. */}
              <Dialog.Title className="sr-only">{file.name}</Dialog.Title>

              {/* Preview area — laid out as side rails plus a flexible
                  media column. This keeps the media in normal flow so it
                  always ends 60px above the thumbnail strip, while
                  preserving the 40px gap from the side nav buttons and the
                  30px gap below the top actions. */}
              <div className="flex-1 min-h-0 px-[24px] pt-[34px] pb-[60px]">
                <div className="flex h-full min-h-0 items-stretch gap-x-[40px]">
                  <div className="flex w-[44px] shrink-0 items-center justify-center">
                    {prevFile ? (
                      <NavButton
                        onClick={handlePrev}
                        ariaLabel="Previous file"
                        direction="prev"
                      />
                    ) : (
                      <div aria-hidden="true" className="size-[44px] shrink-0" />
                    )}
                  </div>

                  <div className="flex min-h-0 min-w-0 flex-1 items-center justify-center">
                    <div className="relative h-full w-full min-h-0 min-w-0 flex items-center justify-center">
                      {children}
                    </div>
                  </div>

                  <div className="flex w-[44px] shrink-0 items-center justify-center">
                    {nextFile ? (
                      <NavButton
                        onClick={handleNext}
                        ariaLabel="Next file"
                        direction="next"
                      />
                    ) : (
                      <div aria-hidden="true" className="size-[44px] shrink-0" />
                    )}
                  </div>
                </div>
              </div>

              {/* Thumbnail strip pinned to the bottom */}
              <FileViewerThumbnailStrip
                files={viewableFiles}
                currentFile={file}
                onSelect={onNavigate}
              />
            </div>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  );
};

export default FileViewerLayout;
