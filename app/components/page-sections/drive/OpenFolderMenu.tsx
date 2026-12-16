"use client";

import { useAtomValue } from "jotai";
import { FolderDown, Link2, Loader2, MoreHorizontal } from "lucide-react";

import IconButton from "@/components/ui/IconButton";
import Menu, { type MenuItem } from "@/components/ui/Menu";
import { shareFeatureEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import useNavigationLoader from "@/app/lib/hooks/useNavigationLoader";

/**
 * The small menu beside an open drive's or folder's name. It spins while the
 * folder is being packed, and is not drawn with nothing to offer.
 */
export default function OpenFolderMenu({
  onDownloadFolder,
  isDownloadingFolder = false,
}: {
  /** Saves the open folder as one .zip. Absent where it cannot be packed. */
  onDownloadFolder?: () => void;
  isDownloadingFolder?: boolean;
}) {
  // Off when the server does not offer share links.
  const shareEnabled = useAtomValue(shareFeatureEnabledAtom);
  const { push } = useNavigationLoader();

  const items: MenuItem[] = [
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
