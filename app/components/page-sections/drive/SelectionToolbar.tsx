"use client";

import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react";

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
 * A paged level: how many rows the page on screen holds and how many the
 * whole level has. Given only while the level is cut into pages.
 */
export interface SelectionScope {
  pageRows: number;
  total: number;
}

/** The paged level the selection is taken from (`DriveView`), else null. */
export const SelectionScopeContext = createContext<SelectionScope | null>(null);

/**
 * "20 selected" on a page of a 3,214-file folder reads as the whole folder,
 * and an action on it quietly reaches a fraction. With the page all picked,
 * say what of the folder that is: "20 of 3,214 selected".
 */
export function selectionCountLabel(count: number, scope: SelectionScope | null): string {
  if (scope && scope.total > count && count >= scope.pageRows && scope.pageRows > 0) {
    return `${count.toLocaleString("en-US")} of ${scope.total.toLocaleString("en-US")} selected`;
  }
  return `${count.toLocaleString("en-US")} selected`;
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
  const scope = useContext(SelectionScopeContext);
  return (
    <div
      role="toolbar"
      aria-label="Selection"
      className="flex h-full min-w-0 items-center gap-3 pl-[19px] pr-[9px]"
    >
      <div role="status" className="flex min-w-0 items-center gap-2.5 whitespace-nowrap">
        <span className="text-[18px] font-medium leading-8 text-drive-text">
          {selectionCountLabel(files.length, scope)}
        </span>
        {size ? <span className="truncate text-body-03 text-drive-text-subtle">{size}</span> : null}
      </div>
      <div className="ml-auto flex shrink-0 items-center gap-3">{children}</div>
    </div>
  );
}

/**
 * Whether the element is drawn with a width: false once a container query
 * hides it. Watches its parent, whose width changes when it hides or shows.
 */
function useIsShown<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(true);
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const update = () => setShown(el.offsetWidth > 0);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(parent);
    return () => observer.disconnect();
  }, []);
  return [ref, shown] as const;
}

/**
 * One action. Its words give way to the icon where the line is too short for
 * them all; the label stays its name either way. The reason it is unavailable
 * is on a wrapper, since a disabled button takes no hover. The name shows as
 * a tooltip only while the words are hidden: "Delete" over "Delete" says
 * nothing.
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
  const [labelRef, labelShown] = useIsShown<HTMLSpanElement>();
  return (
    <span title={title ?? (labelShown ? undefined : label)} className="inline-flex shrink-0">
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
        <span ref={labelRef} className="hidden @[48rem]:inline">{label}</span>
      </Button>
    </span>
  );
}
