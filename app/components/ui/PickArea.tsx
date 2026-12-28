"use client";

import { X, type LucideIcon } from "lucide-react";

import IconButton from "@/components/ui/IconButton";
import { cn } from "@/lib/utils";

interface PickAreaProps {
  icon: LucideIcon;
  /** What a click does and what can be dropped: "Choose files, or drop them here". */
  label: string;
  onPick: () => void;
  /** Something is being dragged over the window. */
  dragging?: boolean;
  disabled?: boolean;
  /** What was chosen. Drawn in the area instead of the invitation. */
  path?: string | null;
  onClear?: () => void;
  clearLabel?: string;
}

/**
 * The dashed area of a dialog that takes files or a folder: a click opens the
 * system's picker. The caller listens for the drop itself.
 */
export default function PickArea({
  icon: Icon,
  label,
  onPick,
  dragging = false,
  disabled = false,
  path,
  onClear,
  clearLabel = "Clear selected folder",
}: PickAreaProps) {
  return (
    <div
      className={cn(
        "rounded-lg border border-dashed transition-colors",
        dragging ? "border-drive-accent bg-drive-accent/5" : "border-drive-border-strong bg-drive-surface",
        disabled && "opacity-60",
      )}
    >
      {path ? (
        <div className="flex min-h-[52px] items-center gap-1 py-2 pl-3 pr-2">
          <button
            type="button"
            onClick={onPick}
            disabled={disabled}
            title="Choose another folder"
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed"
          >
            <Icon aria-hidden className="size-[18px] shrink-0 text-drive-accent-link" strokeWidth={1.75} />
            <span className="min-w-0 break-all text-body-03 text-drive-text">{path}</span>
          </button>
          {onClear ? (
            <IconButton label={clearLabel} size="xs" onClick={onClear} disabled={disabled}>
              <X />
            </IconButton>
          ) : null}
        </div>
      ) : (
        <button
          type="button"
          onClick={onPick}
          disabled={disabled}
          className="flex w-full flex-col items-center gap-2 rounded-lg px-4 py-8 text-center transition-colors hover:bg-drive-row-unread focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed"
        >
          <Icon aria-hidden className="size-6 text-drive-accent-link" strokeWidth={1.5} />
          <span className="text-body-03 text-drive-text">{label}</span>
        </button>
      )}
    </div>
  );
}
