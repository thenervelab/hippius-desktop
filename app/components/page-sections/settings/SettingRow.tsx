import { isValidElement, type ComponentProps, type ReactNode } from "react";
import { RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/ui/SkeletonLoader";
import ToggleSwitch from "@/components/ui/ToggleSwitch";
import Panel from "@/components/ui/Panel";
import { cn } from "@/lib/utils";

/**
 * The pieces every Settings section is built from: the panel My Drive lists
 * its folders in, and a row in it, with the setting's name and one short line
 * on the left and its control on the right.
 */

/**
 * A Settings page: My Drive's 12px gutters and its full width, so the panels
 * end on the same right edge as the rest of the page (the banner, My Drive's
 * panels). A row's hover tint ties a far control to its words.
 */
export const SETTINGS_PAGE_CLASS = "flex w-full min-w-0 flex-col pb-8";

/** One group of settings: a panel with its icon and name, then its rows. */
export const SettingGroup = Panel;

/**
 * A row's box, for a list that draws its own rows (Devices). Words start and
 * controls end on the panel head's own 10px, whatever the control. The rows
 * are one height, with one line of words or two, and the one under the
 * pointer is tinted from edge to edge, which ties a far control to its words.
 */
export const SETTING_ROW_CLASS =
  "relative flex min-h-[58px] w-full min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-2 px-2.5 py-2.5 transition-colors hover:bg-drive-row-unread before:absolute before:inset-x-2.5 before:top-0 before:h-px before:bg-drive-border first:before:hidden";

/**
 * A setting: its name over one line of what it does, and its control at the
 * right edge, where every row's control lines up. A `sub` row belongs to the
 * row above it (it only means something while that one is on) and is indented
 * under it, dimmed with the reason while that one is off. A control that does not fit drops under the words.
 *
 * A row whose control is one switch is that switch's label, so a click
 * anywhere on it flips it. Not with something `below`, which holds text to
 * read and buttons of its own.
 */
export function SettingRow({
  title,
  description,
  descriptionId,
  control,
  below,
  sub = false,
  offReason,
  group = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** For a control whose name does not say enough (`aria-describedby`). */
  descriptionId?: string;
  control?: ReactNode;
  /** Under the words: an error, the upgrade prompt, a command to copy. */
  below?: ReactNode;
  sub?: boolean;
  /**
   * Why the row cannot be used right now (the setting it belongs to is off).
   * Said in place of the description, and the words are dimmed; the caller
   * passes the control disabled.
   */
  offReason?: string | null;
  /** Name the row as a group for assistive tech (and tests) by its title. */
  group?: boolean;
}) {
  const toggle =
    !group && !below && isValidElement<ComponentProps<typeof ToggleSwitch>>(control) && control.type === ToggleSwitch
      ? control
      : null;
  const Row = toggle ? "label" : "div";
  return (
    <Row
      role={group ? "group" : undefined}
      aria-label={group && typeof title === "string" ? title : undefined}
      data-setting-row={sub ? "sub" : "top"}
      className={cn(
        SETTING_ROW_CLASS,
        sub && "pl-[30px] before:left-[30px]",
        toggle && !toggle.props.disabled && "cursor-pointer",
      )}
    >
      <div className="flex min-w-0 flex-1 basis-[240px] flex-col">
        <p className={cn("break-words text-body-03", offReason ? "text-drive-text-subtle" : "text-drive-text")}>{title}</p>
        {(offReason ?? description) && (
          <div id={descriptionId} className="max-w-[640px] text-body-04 text-drive-text-muted">
            {offReason ?? description}
          </div>
        )}
        {below}
      </div>
      {control && (
        <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2 [&>[role=switch]]:-mr-px">{control}</div>
      )}
    </Row>
  );
}

/** Why a `sub` row is off: the setting it belongs to, by name. */
export function turnOnFirst(setting: string): string {
  return `Turn on \u201c${setting}\u201d first.`;
}

/** A quiet line inside a group: a note, an empty list. */
export function SettingNote({ role, children }: { role?: "status"; children: ReactNode }) {
  return (
    <p role={role} className="px-2.5 py-4 text-body-03 text-drive-text-muted">
      {children}
    </p>
  );
}

/** A group that could not be read: what failed, and Try again. */
export function SettingLoadError({
  children,
  onRetry,
  retrying = false,
}: {
  children: ReactNode;
  onRetry: () => void;
  retrying?: boolean;
}) {
  return (
    <div role="alert" className={SETTING_ROW_CLASS}>
      <p className="text-body-03 text-drive-text">{children}</p>
      <Button type="button" variant="secondary" size="xs" onClick={onRetry} disabled={retrying}>
        <RotateCw aria-hidden className={cn("size-3.5", retrying && "animate-spin motion-reduce:animate-none")} />
        Try again
      </Button>
    </div>
  );
}

/** What a row holds while it loads, at a row's own height. */
const rowBones = (
  <>
    <div className="flex min-w-0 flex-col gap-2 py-1">
      <SkeletonBlock className="h-3.5 w-44 max-w-full" />
      <SkeletonBlock className="h-2.5 w-64 max-w-full" />
    </div>
    <SkeletonBlock className="h-[19px] w-[22px]" />
  </>
);

/** One loading row among others that are already there. */
export function SettingRowSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={SETTING_ROW_CLASS}>
      {rowBones}
    </div>
  );
}

/** Where a group's rows will be while they load. */
export function SettingRowsSkeleton({ rows = 1, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={SETTING_ROW_CLASS}>
          {rowBones}
        </div>
      ))}
    </div>
  );
}
