import { isValidElement, useId, type ComponentProps, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/ui/SkeletonLoader";
import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { cn } from "@/lib/utils";

/**
 * The pieces every Settings section is built from, the same as Settings on
 * drive.hippius.com (`components/settings/settings-ui.tsx` there): open
 * bands across the page, each over one hairline, with a blue mono label over
 * its rows. A row is a title and one short line, with its control close
 * beside them rather than across the window.
 */

/** A Settings page: its head band, then the section's bands, edge to edge. */
export const SETTINGS_PAGE_CLASS = "flex w-full min-w-0 flex-col pb-8";

/**
 * A band's box: 20px in, a hairline and its bevel under it. Exported for a
 * band that is not a `SettingGroup` (the page head, search results).
 */
export const SETTINGS_BAND_CLASS =
  "flex w-full min-w-0 scroll-mt-4 flex-col gap-4 border-b border-drive-border px-5 py-5 shadow-bevel";

/** The page head: the section's name, Drive's 61px band. */
export const SETTINGS_HEAD_CLASS =
  "flex h-[61px] w-full min-w-0 shrink-0 items-center justify-between gap-3 border-b border-drive-border px-5 py-2 shadow-bevel";

/**
 * How wide a row grows: the control stays near its words on a wide window
 * instead of 800px away at the far edge.
 */
export const SETTING_ROW_MAX_CLASS = "max-w-[640px]";

/**
 * How a row a search opened is lit up (`data-search-hit`, set for a moment by
 * `spotlightSetting`): the accent's soft tint, spread 8px past the row so the
 * words do not touch its edge, fading out as it goes.
 */
export const SEARCH_HIT_CLASS =
  "outline-none transition-[background-color,box-shadow] duration-700 ease-out data-[search-hit]:bg-drive-accent-soft data-[search-hit]:shadow-[0_0_0_8px_var(--drive-accent-soft)]";

/**
 * A row's box, for a list that draws its own rows (Devices): the words on
 * the left, the control at the right end, dropping under the words when they
 * need the room.
 */
export const SETTING_ROW_CLASS = cn(
  "relative flex w-full min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-md",
  SETTING_ROW_MAX_CLASS,
  SEARCH_HIT_CLASS,
);

/** A band a search opened: tinted for a moment, edge to edge. */
const BAND_HIT_CLASS =
  "outline-none transition-colors duration-700 ease-out data-[search-hit]:bg-[rgba(49,103,221,0.08)]";

/** The blue mono label over a group, with its 18px icon: FILES AND LINKS. */
export function SettingLabel({ id, icon, children }: { id?: string; icon?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-w-0 items-center gap-2 text-drive-accent-link [&_svg]:size-[18px] [&_svg]:shrink-0 [&_svg]:[stroke-width:1.75]">
      {icon && <span aria-hidden className="inline-flex">{icon}</span>}
      <h2 id={id} className="truncate font-mono text-mono-label uppercase">
        {children}
      </h2>
    </div>
  );
}

/**
 * One group of settings: a band with its label, then its rows 16px apart.
 * `action` sits at the right of the label's line (Sync a folder).
 */
export function SettingGroup({
  label,
  icon,
  action,
  settingId,
  children,
  className,
}: {
  label: string;
  icon?: ReactNode;
  action?: ReactNode;
  /** For a band that is one setting in the search (a list: Devices, Synced folders). */
  settingId?: string;
  children: ReactNode;
  className?: string;
}) {
  const labelId = useId();
  return (
    <section
      aria-labelledby={labelId}
      data-setting-id={settingId}
      className={cn(SETTINGS_BAND_CLASS, settingId && BAND_HIT_CLASS, className)}
    >
      {action ? (
        <div className={cn("flex flex-wrap items-center justify-between gap-3", SETTING_ROW_MAX_CLASS)}>
          <SettingLabel id={labelId} icon={icon}>
            {label}
          </SettingLabel>
          <div className="flex shrink-0 items-center gap-2">{action}</div>
        </div>
      ) : (
        <SettingLabel id={labelId} icon={icon}>
          {label}
        </SettingLabel>
      )}
      {children}
    </section>
  );
}

/**
 * A setting: its name over one line of what it does, and its control beside
 * them. A `sub` row belongs to the row above it (it only means something
 * while that one is on) and is indented under it, dimmed with the reason
 * while that one is off. A control that does not fit drops under the words.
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
  settingId,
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
  /** Its id in the Settings search (`settingsSearch.ts`): a result scrolls to it. */
  settingId?: string;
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
      data-setting-id={settingId}
      className={cn(SETTING_ROW_CLASS, sub && "pl-6", toggle && !toggle.props.disabled && "cursor-pointer")}
    >
      <div className="flex min-w-0 flex-1 basis-[240px] flex-col">
        <p className={cn("break-words text-body-02", offReason ? "text-drive-text-subtle" : "text-drive-text")}>
          {title}
        </p>
        {(offReason ?? description) && (
          <div id={descriptionId} className="text-body-03 text-drive-text-muted">
            {offReason ?? description}
          </div>
        )}
        {below}
      </div>
      {control && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{control}</div>}
    </Row>
  );
}

/** Why a `sub` row is off: the setting it belongs to, by name. */
export function turnOnFirst(setting: string): string {
  return `Turn on “${setting}” first.`;
}

/** A quiet line inside a group: a note, an empty list. */
export function SettingNote({
  role,
  className,
  children,
}: {
  role?: "status";
  className?: string;
  children: ReactNode;
}) {
  return (
    <p role={role} className={cn("text-body-03 text-drive-text-muted", SETTING_ROW_MAX_CLASS, className)}>
      {children}
    </p>
  );
}

/** A group that could not be read: what failed, and Try again beside it. */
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
    <div role="alert" className={cn("flex flex-wrap items-center gap-x-3 gap-y-1", SETTING_ROW_MAX_CLASS)}>
      <p className="text-body-03 text-drive-text-muted">{children}</p>
      <Button type="button" variant="link" size="compact" onClick={onRetry} loading={retrying}>
        Try again
      </Button>
    </div>
  );
}

/**
 * Where a row's words will be while it loads: a title bar over a line's, or
 * with `titleOnly` the title alone, in a box as tall as a row with no line
 * (its switch sets the height), so the group does not shrink when it loads.
 */
function RowBones({ titleOnly = false }: { titleOnly?: boolean }) {
  if (titleOnly) {
    return (
      <div className="flex h-6 items-center">
        <SkeletonBlock className="h-5 w-56 max-w-full" />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1.5">
      <SkeletonBlock className="h-5 w-56 max-w-full" />
      <SkeletonBlock className="h-4 w-72 max-w-full" />
    </div>
  );
}

/** One loading row among others that are already there. */
export function SettingRowSkeleton({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className={SETTING_ROW_CLASS}>
      <RowBones />
    </div>
  );
}

/**
 * Where a group's rows will be while they load. `titleOnly` for a group whose
 * rows have no line under the title (the emails), so the bones are as tall
 * as the rows that replace them.
 */
export function SettingRowsSkeleton({
  rows = 1,
  label = "Loading",
  titleOnly = false,
}: {
  rows?: number;
  label?: string;
  titleOnly?: boolean;
}) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="flex flex-col gap-4">
      {Array.from({ length: rows }, (_, i) => (
        <RowBones key={i} titleOnly={titleOnly} />
      ))}
    </div>
  );
}
