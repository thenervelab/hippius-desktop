import type { ReactNode } from "react";
import { RotateCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/ui/SkeletonLoader";
import { cn } from "@/lib/utils";
import { SettingIcon } from "./SettingIcon";

/**
 * The pieces every Settings section is built from, after the web Drive's
 * Settings: groups ruled off from each other across the page, each a small
 * label over its rows; and a row, with the setting's name and one short line
 * on the left and its control on the right.
 */

/**
 * The widest a group's rows get. On a wide window the rule runs across the
 * page but a switch stays near its own words.
 */
export const SETTINGS_COLUMN_CLASS = "w-full max-w-[720px]";

/** One group: its label, then rows divided by hairlines. */
export function SettingGroup({
  label,
  icon,
  hideLabel = false,
  children,
}: {
  label: string;
  /** Drawn before the label, 18px. */
  icon?: ReactNode;
  /** For a section with one group, where the page's heading already says it. */
  hideLabel?: boolean;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={label}
      className="flex w-full min-w-0 flex-col gap-2.5 border-t border-drive-border px-4 py-5"
    >
      {!hideLabel && (
        <div className="flex items-center gap-2 text-drive-accent-link [&_svg]:size-[18px] [&_svg]:shrink-0">
          {icon}
          <h2 className="font-mono text-mono-label uppercase">{label}</h2>
        </div>
      )}
      <div className={cn(SETTINGS_COLUMN_CLASS, "divide-y divide-drive-border")}>{children}</div>
    </section>
  );
}

/** A row's box, for a list that draws its own rows (Devices). */
export const SETTING_ROW_CLASS =
  "flex w-full min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 py-3.5 first:pt-0 last:pb-0";

/**
 * A setting: its name over one line of what it does, and its control at the
 * right edge, where every row's control lines up. A `sub` row belongs to the
 * row above it (it only means something while that one is on) and is indented
 * under it. A control that does not fit drops under the words.
 */
export function SettingRow({
  icon,
  tone = "brand",
  title,
  description,
  descriptionId,
  control,
  below,
  sub = false,
  group = false,
}: {
  icon?: ReactNode;
  tone?: "brand" | "record" | "muted";
  title: ReactNode;
  description?: ReactNode;
  /** For a control whose name does not say enough (`aria-describedby`). */
  descriptionId?: string;
  control?: ReactNode;
  /** Under the words: an error, the upgrade prompt, a command to copy. */
  below?: ReactNode;
  sub?: boolean;
  /** Name the row as a group for assistive tech (and tests) by its title. */
  group?: boolean;
  /** @deprecated Every control drops under the words when it does not fit. */
  wide?: boolean;
}) {
  return (
    <div
      role={group ? "group" : undefined}
      aria-label={group && typeof title === "string" ? title : undefined}
      data-setting-row={sub ? "sub" : "top"}
      className={cn(SETTING_ROW_CLASS, sub && "pl-6")}
    >
      <div className="flex min-w-0 flex-1 basis-[240px] items-start gap-3">
        {icon && <SettingIcon tone={tone}>{icon}</SettingIcon>}
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="break-words text-body-02 text-drive-text">{title}</p>
          {description && (
            <div id={descriptionId} className="text-body-03 text-drive-text-muted">
              {description}
            </div>
          )}
          {below}
        </div>
      </div>
      {control && (
        <div className="flex max-w-full shrink-0 flex-wrap items-center justify-end gap-2">{control}</div>
      )}
    </div>
  );
}

/** A quiet line inside a group: a note, an empty list. */
export function SettingNote({ role, children }: { role?: "status"; children: ReactNode }) {
  return (
    <p role={role} className="py-3.5 text-body-03 text-drive-text-muted first:pt-0 last:pb-0">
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

/** Where rows will be while they load, at a row's own height. */
export function SettingRowsSkeleton({ rows = 1, label = "Loading" }: { rows?: number; label?: string }) {
  return (
    <div role="status" aria-busy="true" aria-label={label} className="divide-y divide-drive-border">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={SETTING_ROW_CLASS}>
          <div className="flex min-w-0 flex-col gap-2 py-1">
            <SkeletonBlock className="h-4 w-44 max-w-full" />
            <SkeletonBlock className="h-3 w-64 max-w-full" />
          </div>
          <SkeletonBlock className="h-5 w-9" />
        </div>
      ))}
    </div>
  );
}
