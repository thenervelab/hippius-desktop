import cn from "@/app/lib/utils/cn";
import { Icons } from "@/components/ui";
import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import SearchShortcutHint from "./SearchShortcutHint";
import SidebarSearchModal from "./SidebarSearchModal";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { UnifiedMediaDialog } from "@/app/components/page-sections/drive/file-preview";
import { downloadFile } from "@/app/lib/utils/downloadFile";
import { FileSelectionProvider } from "@/app/contexts/FileSelectionContext";
import DeleteFileConfirmDialog from "@/app/components/page-sections/drive/DeleteFileConfirmDialog";

interface SidebarSearchProps {
  collapsed?: boolean;
  /**
   * `topbar` draws the 248x36 "Search Files" field of the top bar; `sidebar`
   * (the default) keeps the field that sat in the sidebar. Either way this is
   * the one mount of the palette, the preview and the Cmd/Ctrl+F shortcut.
   */
  variant?: "sidebar" | "topbar";
}

// The sidebar field is now a trigger: clicking it (or ⌘/Ctrl+F) opens a
// screen-centered command palette (`SidebarSearchModal`) instead of an
// anchored dropdown. The palette owns the query, the cross-drive search, and
// the "last uploads" empty state; this component only owns the trigger chrome
// and the preview dialogs a selected file opens into.
const SidebarSearch: React.FC<SidebarSearchProps> = ({
  collapsed = false,
  variant = "sidebar",
}) => {
  const [searchOpen, setSearchOpen] = useState(false);
  const [selectedFile, setSelectedFile] = useState<FormattedUserFile | null>(
    null,
  );
  // The list the selected file was chosen from, handed to the preview dialog
  // so prev/next navigation walks the same set the user was looking at.
  const [previewList, setPreviewList] = useState<FormattedUserFile[]>([]);

  const { polkadotAddress } = useWalletAuth();

  // ⌘/Ctrl+F opens the palette from anywhere, regardless of whether the
  // sidebar is collapsed — the palette is a centered overlay and no longer
  // depends on the sidebar input being visible.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "f") return;
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      setSearchOpen(true);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  // Open the search palette when the tray popover's "Search Files" field is
  // clicked. The popover is a separate webview, so it emits this event instead
  // of reaching into the sidebar. The field is now a trigger for the centered
  // command palette, so we open that palette — same as ⌘/Ctrl+F above.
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
      {variant === "topbar" ? (
        <button
          type="button"
          aria-label="Search Files"
          title="Search all your drives"
          aria-haspopup="dialog"
          onClick={() => setSearchOpen(true)}
          className={cn(
            "flex h-9 w-[248px] min-w-[150px] shrink items-center gap-2 rounded-lg border border-drive-border bg-drive-muted px-2.5 py-[7px] text-left",
            "transition-colors hover:bg-drive-row-active focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-drive-border-strong",
          )}
        >
          <span className="flex size-[18px] flex-shrink-0 items-center justify-center text-drive-text/30">
            <Icons.Search className="size-[18px]" />
          </span>
          <span className="min-w-0 flex-1 truncate text-[16px] font-medium leading-[22px] tracking-[-0.32px] text-drive-text/30">
            Search Files
          </span>
          <SearchShortcutHint />
        </button>
      ) : collapsed ? (
        <button
          type="button"
          aria-label="Search Files"
          aria-haspopup="dialog"
          onClick={() => setSearchOpen(true)}
          className={cn(
            "flex items-center w-full rounded-[12px] bg-[#0000000F] p-[10px] text-[#1111114D] transition-colors overflow-hidden",
            "hover:bg-[#00000014] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#1111111A]",
            "dark:bg-[#FFFFFF0F] dark:text-white/30 dark:hover:bg-white/10 dark:focus-visible:ring-white/10",
          )}
        >
          <span className="size-[18px] flex-shrink-0 flex items-center justify-center">
            <Icons.Search className="size-[18px]" />
          </span>
        </button>
      ) : (
        <button
          type="button"
          aria-label="Search Files"
          aria-haspopup="dialog"
          onClick={() => setSearchOpen(true)}
          className={cn(
            "flex items-center gap-2 w-full rounded-[12px] bg-[#0000000F] px-3 py-2 text-left",
            "transition-colors hover:bg-[#00000014] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[#1111111f]",
            "dark:bg-[#FFFFFF0F] dark:hover:bg-white/10 dark:focus-visible:ring-inset dark:focus-visible:ring-white/10",
          )}
        >
          <span className="size-[18px] flex-shrink-0 flex items-center justify-center text-[#1111114D] dark:text-white/30">
            <Icons.Search className="size-[18px]" />
          </span>
          <span className="min-w-0 flex-1 text-[14px] leading-5 font-medium text-[#1111114D] dark:text-white/30">
            Search Files
          </span>
          <SearchShortcutHint />
        </button>
      )}

      {searchOpen && (
        <SidebarSearchModal
          onClose={() => setSearchOpen(false)}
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
