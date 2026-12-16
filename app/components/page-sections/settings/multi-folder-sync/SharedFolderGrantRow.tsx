"use client";

// One FOLDER shared with this account (folder roles, HCFS #475): its own row
// in "Shared with me", beside the whole drives. It names the folder and who
// owns it, carries the "Folder in a drive" chip and the role chip (Viewer or
// Editor), and offers Open (rooted at the folder) and Leave. It does not
// name the drive the folder lives in, as the console does not: the owner
// shared a folder, not the drive. No Manage
// access: Manager is not a folder role, so a holder never manages the folder.
// No "Sync to this computer": syncing a granted folder to disk is not
// supported.
//
// Its size and file count are the FOLDER's own, from browsing the folder
// (`folder_grant_stats`), never the drive's totals, which would overstate
// it: a skeleton while they load, a dash if they cannot be read. The member
// count is the server's count of people with access to this folder, the
// viewer included and the owner left out; it is omitted when the server
// does not send one.

import React from "react";

import { Skeleton } from "@/components/ui";
import { formatBytes } from "@/lib/utils/formatBytes";
import DriveRow, {
  DriveRowFacts,
  fileCountLabel,
} from "@/components/page-sections/drive/folder-list/DriveRow";
import { DriveRowPill } from "@/components/page-sections/drive/folder-list/driveRowMarks";
import { useFolderGrantStats } from "@/app/lib/hooks/useFolderGrantStats";
import AccountLabel from "@/components/page-sections/drive/AccountLabel";
import DriveRoleChip from "@/components/page-sections/drive/DriveRoleChip";
import FolderGrantChip from "@/components/page-sections/drive/FolderGrantChip";
import { frozenNotice } from "@/app/lib/shared-drives/writeRefusal";
import { parseDriveRole } from "@/app/lib/shared-drives/roles";
import type { MyFolderGrantInfo } from "@/app/lib/tauri/sharedDrives";
import { buildFolderGrantActions } from "./sharedDriveRowActions";
import { folderGrantMemberCountTitle, folderGrantRowView } from "./sharedWithMeState";
import { makeFolderGrantLabel } from "@/app/lib/shared-drives/sharedDriveLabel";
import { useStars } from "@/app/lib/starred/useStars";
import { DriveStarMark } from "@/components/page-sections/drive/StarMark";

export default function SharedFolderGrantRow({
  grant,
  onOpen,
  onLeave,
}: {
  grant: MyFolderGrantInfo;
  onOpen?: () => void;
  onLeave: () => void;
}) {
  const view = folderGrantRowView(grant);
  const role = parseDriveRole(grant.role);
  const size = useFolderGrantStats(grant);
  // A star on a granted folder names that folder of the owner's drive: the
  // grant's own browse label resolves to it.
  const starLabel = makeFolderGrantLabel(grant);
  const { isDriveStarred, toggleDrive } = useStars([starLabel]);

  return (
    <DriveRow
      name={view.folderName}
      nameTitle={view.path}
      onThisComputer={false}
      dimmed={grant.frozen}
      onOpen={onOpen}
      marks={
        <>
          <DriveStarMark label={starLabel} />
          {/* Before the role, as on the console: what the row IS comes
              before what you may do in it. */}
          <FolderGrantChip />
          <DriveRoleChip role={role} />
          {grant.frozen && (
            <DriveRowPill title={frozenNotice(grant.frozenUntil)}>Frozen</DriveRowPill>
          )}
        </>
      }
      facts={
        size.kind === "loading" ? (
          <div
            role="status"
            aria-label="Loading folder size"
            className="mt-1 flex h-[18px] items-center"
          >
            <Skeleton width={96} height={12} className="rounded-full" />
          </div>
        ) : size.kind === "failed" ? (
          <DriveRowFacts size={{ text: "\u2014", title: "Couldn't read this folder's size" }} />
        ) : (
          <DriveRowFacts
            size={{
              text: `${size.stats.truncated ? "\u2265 " : ""}${formatBytes(size.stats.totalBytes)}`,
              title: size.stats.truncated
                ? "At least this much: the folder is too large to count in full"
                : undefined,
            }}
            files={{ text: fileCountLabel(size.stats.fileCount) }}
          />
        )
      }
      detail={
        <>
          <span className="shrink-0">Shared by</span>
          <AccountLabel ss58={grant.ownerSs58} name={grant.ownerName} />
          {/* Zero and absent both draw nothing — never fake "0 members"
              off a missing count, as on a whole-drive row. */}
          {grant.memberCount ? (
            <span
              className="shrink-0 whitespace-nowrap"
              title={folderGrantMemberCountTitle(grant.memberCount)}
            >
              · {grant.memberCount} {grant.memberCount === 1 ? "member" : "members"}
            </span>
          ) : null}
        </>
      }
      menuItems={buildFolderGrantActions({
        onOpen,
        onLeave,
        star: {
          starred: isDriveStarred(starLabel),
          onToggle: () => void toggleDrive(starLabel, view.folderName),
        },
      })}
    />
  );
}
