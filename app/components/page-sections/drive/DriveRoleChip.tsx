"use client";

import React from "react";
import { cva } from "class-variance-authority";

import {
  driveRoleDescription,
  driveRoleLabel,
  type DriveRole,
} from "@/app/lib/shared-drives/roles";
import { cn } from "@/lib/utils";

/**
 * What the viewer may do in a drive somebody else owns.
 *
 * The shape of the other pills in a drive's row (`DriveRowPill`), in the
 * role's colour. The colours mean the same in the Drive web app.
 *
 * Colour carries the same ordering the roles themselves have, so a list of
 * drives can be read for access at a glance instead of word by word:
 *
 *   Manager: green, the one role that can also hand out access.
 *   Editor:  blue, the console's own colour for "you can act here".
 *   Viewer:  neutral, because read-only is the absence of power and a
 *            colour would be claiming something it does not have.
 *
 * Editor is deliberately NOT amber. Amber is already spoken for by the
 * frozen/warning treatments, and two amber pills side by side read as one
 * state split in two. Amber also says "caution" about a role that is
 * perfectly ordinary.
 */
const ROLE_TONES: Record<DriveRole, string> = {
  manager: "bg-drive-success/10 text-drive-success",
  writer: "bg-drive-accent/10 text-drive-accent-link",
  reader: "bg-drive-method text-drive-text-account",
};

/**
 * The pill every chip on a shared row is drawn with: the role chip here and
 * `FolderGrantChip` beside it, so the two sit on one line at one height.
 * `neutral` is the Viewer tone, for a chip that states a shape rather than a
 * power.
 */
export const driveChipVariants = cva(
  "inline-flex h-[19px] shrink-0 items-center whitespace-nowrap rounded-full px-[7px] text-[10px] font-semibold leading-none tracking-[-0.2px]",
  {
    variants: {
      tone: { ...ROLE_TONES, neutral: ROLE_TONES.reader },
    },
  },
);

export default function DriveRoleChip({
  role,
  className,
}: {
  role: DriveRole;
  className?: string;
}) {
  return (
    <span
      // The word says what the role is called, not what it lets you do.
      // Hovering answers the second question, rather than a legend nobody
      // reads.
      title={driveRoleDescription(role)}
      className={cn(driveChipVariants({ tone: role }), className)}
    >
      {driveRoleLabel(role)}
    </span>
  );
}
