"use client";

import { useAtomValue } from "jotai";
import type { SortingState } from "@tanstack/react-table";
import { ArrowDownUp, FolderDown, Link2, Loader2, MoreHorizontal, RefreshCw } from "lucide-react";

import IconButton from "@/components/ui/IconButton";
import Menu, { type MenuItem } from "@/components/ui/Menu";
import { shareFeatureEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import useNavigationLoader from "@/app/lib/hooks/useNavigationLoader";
import { refreshShortcutHint, useRefreshShortcut } from "@/app/lib/hooks/useRefreshShortcut";

/** What the files can be ordered by; the ids are the table's column ids. */
const SORTS = [
  { id: "name", label: "Name", desc: false },
  { id: "size", label: "Size", desc: true },
  { id: "date_uploaded", label: "Date Added", desc: true },
  { id: "type", label: "File Type", desc: false },
] as const;

/**
 * The small menu beside an open drive's or folder's name: what is done to the
 * list as a whole. It spins while the folder is being packed, and is not drawn
 * with nothing to offer.
 */
export default function OpenFolderMenu({
  onRefresh,
  sorting,
  onSortingChange,
  onDownloadFolder,
  isDownloadingFolder = false,
}: {
  /** Reads the list again; also Cmd or Ctrl and R. */
  onRefresh?: () => void;
  /** The order the list is in; left out where it is not chosen here. */
  sorting?: SortingState;
  onSortingChange?: (next: SortingState) => void;
  /** Saves the open folder as one .zip. Absent where it cannot be packed. */
  onDownloadFolder?: () => void;
  isDownloadingFolder?: boolean;
}) {
  // Off when the server does not offer share links.
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const { push } = useNavigationLoader();
  useRefreshShortcut(onRefresh);

  const active = sorting?.[0];
  const items: MenuItem[] = [
    {
      label: "Sort by",
      icon: <ArrowDownUp strokeWidth={1.5} />,
      hidden: !onSortingChange,
      items: SORTS.map(({ id, label, desc }) => ({
        label,
        checked: active?.id === id,
        // Picked again, it turns around, as a click on a heading does.
        onSelect: () => onSortingChange?.([{ id, desc: active?.id === id ? !active.desc : desc }]),
      })),
    },
    {
      label: "Refresh",
      icon: <RefreshCw strokeWidth={1.5} />,
      shortcut: refreshShortcutHint(),
      onSelect: () => onRefresh?.(),
      hidden: !onRefresh,
    },
    {
      label: "Download folder",
      icon: <FolderDown strokeWidth={1.5} />,
      onSelect: () => onDownloadFolder?.(),
      loading: isDownloadingFolder,
      hidden: !onDownloadFolder,
    },
    {
      label: "Shared links",
      icon: <Link2 strokeWidth={1.5} />,
      onSelect: () => push("/shares"),
      hidden: !shareEnabled,
    },
  ];
  if (items.every((item) => item.hidden)) return null;

  return (
    <Menu label="Folder actions" items={items} align="start">
      <IconButton label={isDownloadingFolder ? "Folder actions, downloading" : "Folder actions"}>
        {isDownloadingFolder ? (
          <Loader2 className="animate-spin motion-reduce:animate-none" />
        ) : (
          <MoreHorizontal />
        )}
      </IconButton>
    </Menu>
  );
}
