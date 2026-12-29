import cn from "@/app/lib/utils/cn";
import { Icons } from "@/components/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAtomValue } from "jotai";
import { listen } from "@tauri-apps/api/event";
import SearchShortcutHint from "./SearchShortcutHint";
import { isOtherModalOpen } from "./isOtherModalOpen";
import { opensSearchPalette } from "./searchShortcut";
import SidebarSearchModal from "./SidebarSearchModal";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { UnifiedMediaDialog } from "@/app/components/page-sections/drive/file-preview";
import { refuseUnclearDrive } from "@/app/lib/drive/unclearDrive";
import { downloadFile } from "@/app/lib/utils/downloadFile";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import DeleteFileConfirmDialog from "@/app/components/page-sections/drive/DeleteFileConfirmDialog";
import { routeSidebarAtom } from "@/components/shell/routeSidebar";

/**
 * The top bar's search field. It opens the search palette
 * (`SidebarSearchModal`), as Cmd or Ctrl and F and the tray's field do. The
 * palette owns the query, the search over every drive and the last uploads;
 * this owns the field and what a chosen file opens into. The one mount of all
 * of them.
 */
const SidebarSearch: React.FC = () => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<FormattedUserFile | null>(
    null,
  );
  // The list the selected file was chosen from, handed to the preview dialog
  // so prev/next navigation walks the same set the user was looking at.
  const [previewList, setPreviewList] = useState<FormattedUserFile[]>([]);

  const { polkadotAddress } = useWalletAuth();

  // ⌘/Ctrl+F opens the palette from anywhere, and ⌘/Ctrl+K from anywhere but
  // Settings, where K is the settings search's (`SettingsSearchField`).
  // Never over another dialog, a menu or the file viewer: the palette would
  // open behind them, take focus and eat the keys.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const onSettings = useAtomValue(routeSidebarAtom) === "settings";
  const onSettingsRef = useRef(onSettings);
  onSettingsRef.current = onSettings;
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!opensSearchPalette(event, onSettingsRef.current)) return;
      event.preventDefault();
      if (isOtherModalOpen(document)) return;
      setSearchOpen(true);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Open the search palette when the tray popover's "Search Files" field is
  // clicked. The popover is a separate webview, so it emits this event instead
  // of reaching into this window: same as ⌘/Ctrl+F above.
  useEffect(() => {
    const unlisten = listen("hippius:tray-focus-search", () => {
      setSearchOpen(true);
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  const handleSelect = useCallback(
    (file: FormattedUserFile, list: FormattedUserFile[]) => {
      if (refuseUnclearDrive(file)) return;
      setSelectedFile(file);
      setPreviewList(list);
      setSearchOpen(false);
    },
    [],
  );

  const handleClosePreview = useCallback(() => setSelectedFile(null), []);

  const handleFileDownload = useCallback(
    (file: FormattedUserFile, address: string) => {
      downloadFile(file, address);
    },
    [],
  );

  // Delete from the preview viewer. The drive page routes its viewer delete
  // through selection mode + the bottom action bar; the sidebar has neither, so
  // it deletes directly through the SAME `delete_files` call (`useDeleteFile`)
  // behind its own confirm dialog.
  const [fileToDelete, setFileToDelete] = useState<FormattedUserFile | null>(
    null,
  );
  const handleViewerDelete = useCallback((file: FormattedUserFile) => {
    setSelectedFile(null); // close the viewer; the confirm dialog takes over
    setFileToDelete(file);
  }, []);

  const closeDeleteConfirm = useCallback(() => setFileToDelete(null), []);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label="Search files"
        title="Search all your drives"
        aria-haspopup="dialog"
        onClick={() => setSearchOpen(true)}
        className={cn(
          "flex h-9 w-[320px] min-w-[150px] shrink items-center gap-[7px] rounded-lg border border-drive-border bg-drive-muted py-[7px] pl-2.5 pr-2 text-left",
          "transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent",
        )}
      >
        <span className="flex size-[18px] flex-shrink-0 items-center justify-center text-drive-text/30">
          <Icons.Search className="size-[18px]" />
        </span>
        <span className="min-w-0 flex-1 truncate text-[16px] font-medium leading-[22px] tracking-[-0.32px] text-drive-text-subtle">
          Search files
        </span>
        <SearchShortcutHint className="gap-1 px-0 text-[16px] leading-5" />
      </button>

      {searchOpen && (
        <SidebarSearchModal
          onClose={() => setSearchOpen(false)}
          returnFocusTo={triggerRef}
          accountId={polkadotAddress}
          onSelect={handleSelect}
        />
      )}

      {/* One viewer, the same one the drive page mounts — the palette only
          decides *which* file opens, never which dialog. The provider is
          required because `FileViewerLayout` calls `useFileSelection`, which
          throws with no provider in scope; a sidebar-scoped instance keeps
          selection state isolated from the drive page. */}
      {selectedFile && (
        <FileSelectionProvider>
          <UnifiedMediaDialog
            file={selectedFile}
            allFiles={previewList}
            onCloseClicked={handleClosePreview}
            onNavigate={setSelectedFile}
            handleFileDownload={handleFileDownload}
            onDelete={handleViewerDelete}
          />
        </FileSelectionProvider>
      )}

      {/* Direct delete for a previewed search result — same `delete_files`
          backend call the drive page uses, just triggered without the
          selection-mode action bar (which the sidebar doesn't render). */}
      <DeleteFileConfirmDialog
        file={fileToDelete}
        onClose={closeDeleteConfirm}
      />
    </>
  );
};

export default SidebarSearch;
