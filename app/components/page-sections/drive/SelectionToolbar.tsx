"use client";

import type { ReactNode } from "react";

import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { formatBytesFromBigInt } from "@/lib/utils/formatBytes";

/**
 * The selection's size, or `null` when any item does not say its own: a sum
 * missing a folder would read as the whole.
 */
export function selectionSize(files: readonly Pick<FormattedUserFile, "size">[]): string | null {
  let total = 0;
  for (const { size } of files) {
    if (size === undefined) return null;
    total += size;
  }
  return total > 0 ? formatBytesFromBigInt(BigInt(total)) : null;
}

/**
 * What is selected and what can be done with it, drawn on the files
 * toolbar's line while rows are picked: "3 selected 12.48 GB", then the
 * actions.
 */
export default function SelectionToolbar({
  files,
  children,
}: {
  files: readonly FormattedUserFile[];
  children: ReactNode;
}) {
  const size = selectionSize(files);
  return (
    <div
      role="toolbar"
      aria-label="Selection"
      className="flex h-full min-w-0 items-center gap-3 pl-[19px] pr-[9px]"
    >
      <div role="status" className="flex min-w-0 items-center gap-2.5 whitespace-nowrap">
        <span className="text-[18px] font-medium leading-8 text-drive-text">
          {files.length} selected
        </span>
        {size ? <span className="truncate text-body-03 text-drive-text-subtle">{size}</span> : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-3">{children}</div>
    </div>
  );
}

/**
 * One action. Its words give way to the icon where the line is too short for
 * them all; the label stays its name either way. The reason it is unavailable
 * is on a wrapper, since a disabled button takes no hover.
 */
export function SelectionToolbarButton({
  icon,
  label,
  onClick,
  disabled = false,
  title,
  destructive = false,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  /** A delete that cannot be undone: red words and icon, as in the menus. */
  destructive?: boolean;
}) {
  return (
    <span title={title ?? label} className="inline-flex shrink-0">
      <Button
        type="button"
        variant="secondary"
        size="auto"
        aria-label={label}
        onClick={onClick}
        disabled={disabled}
        className={cn(
          "h-[29px] gap-1.5 rounded-chip border-drive-chip-border px-2 text-[13px] leading-[17px] tracking-[-0.26px] text-drive-text-menu shadow-raised @[48rem]:pr-2.5",
          destructive && "text-drive-danger hover:text-drive-danger",
        )}
      >
        {icon}
        <span className="hidden @[48rem]:inline">{label}</span>
      </Button>
    </span>
  );
}
