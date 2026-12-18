"use client";

import { useState } from "react";
import { BarChart3, Lock } from "lucide-react";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import ToggleSwitch from "@/components/ui/ToggleSwitch";
import type { LinkSettings, OfferedSwitches } from "@/app/lib/tauri/shareInsights";
import {
  DOWNLOAD_LOCKED_PROMPT,
  DOWNLOAD_UPGRADE_BODY,
  LOCKED_ACTION,
  LOCKED_PROMPT,
  SWITCH_UPGRADE_BODY,
  WATERMARK_LOCKED_PROMPT,
  WATERMARK_UPGRADE_BODY,
} from "@/components/page-sections/shares/insights/insightsView";
import SettingRow from "./share-link/SettingRow";

/**
 * The words for each switch, in the order they are shown. `locked` is the
 * line while the plan does not include it.
 */
export const LINK_SWITCHES: ReadonlyArray<{
  key: keyof LinkSettings;
  label: string;
  description: string;
  locked: string;
}> = [
  {
    key: "insights",
    label: "Insights",
    description: "Count views and watch time. Viewers see a short note.",
    locked: "Count views and watch time. On paid Drive plans.",
  },
  {
    key: "comments",
    label: "Comments",
    description: "Let viewers comment on this link.",
    locked: "Let viewers comment on this link. On paid Drive plans.",
  },
  {
    key: "reactions",
    label: "Reactions",
    description: "Let viewers react with emoji.",
    locked: "Let viewers react with emoji. On paid Drive plans.",
  },
];

/**
 * Under the switches on the free plan while one is on: turning it off is
 * allowed, turning it back on is not.
 */
export const FREE_OFF_NOTE = "On the free plan, a switch you turn off can't be turned back on unless you upgrade.";

/** The one line under the share dialog's switches, where the rows carry none. */
export const SWITCHES_NOTE = "Insights count views and watch time. Viewers see a short note.";
/** The same on the free plan. */
export const SWITCHES_NOTE_LOCKED = "Insights count views and watch time. Paid plans only.";
/** Beside each of those switches on the free plan. */
export const PAID = "Paid";

/** The Insights switch's line while the plan does not include it. */
export const INSIGHTS_LOCKED_DESCRIPTION = LINK_SWITCHES[0].locked;

/**
 * The Allow download switch. Its plan rule runs the other way: turning it
 * off is what the free plan does not include.
 */
export const DOWNLOAD_SWITCH = {
  label: "Allow download",
  // The console's words: with downloads off its share page watermarks a PDF
  // with who is looking, which discourages copying but can't prevent it.
  description: "Show a download button. When off, PDFs get a watermark, which discourages copying but can't prevent it.",
  locked: "Show a download button. Only paid Drive plans can turn it off.",
  /** Where the watermark is a setting of its own, downloads no longer decide it. */
  ownWatermark: "Show a download button.",
} as const;

/** The watermark switch, on a PDF link where the server has it. */
export const WATERMARK_SWITCH = {
  label: "Watermark",
  description: "Show each viewer's email and the date on every page.",
  locked: "Show each viewer's email and the date on every page. On paid Drive plans.",
} as const;

/** The upgrade card's accessible name for the watermark. */
export const WATERMARK_UPGRADE_LABEL = "Upgrade to turn on the watermark";

/** The upgrade card's accessible name for Allow download. */
export const DOWNLOAD_UPGRADE_LABEL = "Upgrade to turn off downloads";

/**
 * A link's Insights, Comments and Reactions switches, in the share dialog,
 * on the finished link and in the Insights sheet. Only the switches Rust says
 * this server takes (`offered`) are drawn; with none, nothing is.
 *
 * `switchesInPlan` is Rust's answer (`false` on the free plan). On the free
 * plan, turning any switch on shows the upgrade prompt instead of turning it
 * on; a link that already has one on keeps it and can still turn it off. A
 * plan that could not be read (`null`) locks nothing: the switches work, and
 * Rust still starts a new link's switches off.
 *
 * `download` adds Allow download under them, for a link that has the switch
 * (Rust sends it only on a server that takes it). On the free plan turning
 * it off shows the upgrade prompt instead, and so does `downloadRefused`,
 * set when the server refused it for the plan.
 */
export default function LinkEngagementSwitches({
  offered,
  value,
  disabled = false,
  switchesInPlan = null,
  onChange,
  onUpgrade,
  layout = "stack",
  download = null,
  onDownloadChange,
  downloadRefused = false,
  ownWatermark = false,
  watermark = null,
  onWatermarkChange,
  watermarkRefused = false,
}: {
  /**
   * `stack` (the share dialog): plain rows, name left and switch right,
   * with one line under them all. `list` (the Insights
   * sheet's "On this link"): a bordered list, one row per switch. `row`:
   * the list's rows without its border, for a row in someone else's list
   * (a short rule drawn inline in Link settings).
   */
  layout?: "stack" | "list" | "row";
  offered: OfferedSwitches;
  value: LinkSettings;
  disabled?: boolean;
  switchesInPlan?: boolean | null;
  onChange: (next: LinkSettings) => void;
  /** Opens the plans page (and closes whatever this sits in). */
  onUpgrade: () => void;
  /** Allow download as the link has it; `null` draws no such switch. */
  download?: boolean | null;
  onDownloadChange?: (on: boolean) => void;
  /** The server refused turning downloads off for the plan. */
  downloadRefused?: boolean;
  /** The watermark is a setting of its own, so Allow download no longer mentions it. */
  ownWatermark?: boolean;
  /** The watermark switch as the link has it; `null` draws no such switch. */
  watermark?: boolean | null;
  onWatermarkChange?: (on: boolean) => void;
  /** The server refused turning the watermark on for the plan. */
  watermarkRefused?: boolean;
}) {
  const [asking, setAsking] = useState<"switches" | "download" | "watermark" | null>(null);
  const shown = LINK_SWITCHES.filter((s) => offered[s.key]);
  const downloadShown = download !== null && onDownloadChange !== undefined;
  const watermarkShown = watermark !== null && onWatermarkChange !== undefined;
  if (shown.length === 0 && !downloadShown && !watermarkShown) return null;
  const locked = switchesInPlan === false;
  const list = layout !== "stack";
  const row = layout === "row";
  const notice = row ? "mb-3" : list ? "mt-3" : "my-2";
  return (
    <div className="flex flex-col" role="group" aria-label="Viewer activity">
      <div
        className={cn(
          "flex flex-col",
          list && "divide-y divide-drive-border",
          list && !row && "rounded-panel border border-drive-border",
        )}
      >
        {shown.map(({ key, label, description, locked: lockedDescription }) => (
          <SwitchRow
            key={key}
            list={list}
            label={label}
            description={locked ? lockedDescription : description}
            paid={locked}
            checked={value[key]}
            disabled={disabled}
            onChange={(on) => {
              if (on && locked) {
                setAsking("switches");
                return;
              }
              onChange({ ...value, [key]: on });
            }}
          />
        ))}
        {downloadShown && (
          <SwitchRow
            list={list}
            label={DOWNLOAD_SWITCH.label}
            description={
              locked ? DOWNLOAD_SWITCH.locked : ownWatermark ? DOWNLOAD_SWITCH.ownWatermark : DOWNLOAD_SWITCH.description
            }
            paid={locked}
            checked={download === true}
            disabled={disabled}
            onChange={(on) => {
              if (!on && locked) {
                setAsking("download");
                return;
              }
              onDownloadChange?.(on);
            }}
          />
        )}
        {watermarkShown && (
          <SwitchRow
            list={list}
            label={WATERMARK_SWITCH.label}
            description={locked ? WATERMARK_SWITCH.locked : WATERMARK_SWITCH.description}
            paid={locked}
            checked={watermark === true}
            disabled={disabled}
            onChange={(on) => {
              if (on && locked) {
                setAsking("watermark");
                return;
              }
              onWatermarkChange?.(on);
            }}
          />
        )}
      </div>
      {!list && offered.insights && (
        <p className="pt-0.5 text-body-04 text-drive-text-subtle">{locked ? SWITCHES_NOTE_LOCKED : SWITCHES_NOTE}</p>
      )}
      {/* On the free plan an older link can keep a switch it has on, but one
          turned off cannot come back without upgrading: say so before it is. */}
      {locked && shown.some(({ key }) => value[key]) && (
        <p className={cn("text-body-04 text-drive-text-muted", list ? "mt-2.5" : "pt-1")}>{FREE_OFF_NOTE}</p>
      )}
      <div aria-live="polite" className={row ? "px-3" : undefined}>
        {asking === "switches" && locked && (
          <SwitchesUpgradeNotice onUpgrade={onUpgrade} className={notice} />
        )}
        {downloadShown && (downloadRefused || (asking === "download" && locked)) && (
          <SwitchesUpgradeNotice
            onUpgrade={onUpgrade}
            className={notice}
            label={DOWNLOAD_UPGRADE_LABEL}
            prompt={DOWNLOAD_LOCKED_PROMPT}
            body={DOWNLOAD_UPGRADE_BODY}
          />
        )}
        {watermarkShown && (watermarkRefused || (asking === "watermark" && locked)) && (
          <SwitchesUpgradeNotice
            onUpgrade={onUpgrade}
            className={notice}
            label={WATERMARK_UPGRADE_LABEL}
            prompt={WATERMARK_LOCKED_PROMPT}
            body={WATERMARK_UPGRADE_BODY}
          />
        )}
      </div>
    </div>
  );
}

/**
 * One switch. In a list it carries its own line; in the share dialog it is
 * its name alone, marked as paid on the free plan, with the line for all of
 * them below.
 */
function SwitchRow({
  list,
  label,
  description,
  paid,
  checked,
  disabled,
  onChange,
}: {
  list: boolean;
  label: string;
  description: string;
  paid: boolean;
  checked: boolean;
  disabled: boolean;
  onChange: (on: boolean) => void;
}) {
  const toggle = <ToggleSwitch ariaLabel={label} checked={checked} disabled={disabled} onChange={onChange} />;
  if (list) {
    return (
      <div className="flex items-center justify-between gap-3 px-3 py-2.5">
        <div className="min-w-0">
          <p className="text-[13px] font-medium text-drive-text">{label}</p>
          <p className="text-xs text-drive-text-muted">{description}</p>
        </div>
        {toggle}
      </div>
    );
  }
  return (
    <SettingRow
      label={
        <span className="flex items-center gap-1.5">
          {label}
          {paid && (
            <span className="inline-flex h-5 shrink-0 items-center gap-1 rounded-full bg-drive-muted px-2 text-[11px] font-semibold text-drive-text-body">
              <Lock aria-hidden className="size-2.5" strokeWidth={2.5} />
              {PAID}
            </span>
          )}
        </span>
      }
    >
      {toggle}
    </SettingRow>
  );
}

/** The upgrade card's accessible name. */
export const UPGRADE_NOTICE_LABEL = "Upgrade for Insights, comments and reactions";

/**
 * The upgrade card for the link switches on the free plan, in the Insights
 * sheet's locked words (`insightsView`, the same as the web app's): in the
 * share dialog, on the finished link, in the Insights sheet and in Settings.
 * A card, not a warning: nothing is wrong, the plan just does not include
 * them. Stacks on a narrow container, one row on a wide one.
 */
export function SwitchesUpgradeNotice({
  onUpgrade,
  className,
  label = UPGRADE_NOTICE_LABEL,
  prompt = LOCKED_PROMPT,
  body = SWITCH_UPGRADE_BODY,
}: {
  onUpgrade: () => void;
  className?: string;
  /** Another feature's words (Allow download); the switches' by default. */
  label?: string;
  prompt?: string;
  body?: string;
}) {
  return (
    <div className={cn("@container", className)}>
      <div
        role="region"
        aria-label={label}
        className="flex flex-col gap-3 rounded-lg border border-drive-accent/30 bg-drive-accent/5 p-3 @md:flex-row @md:items-center"
      >
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-drive-accent/10 text-drive-accent-link"
          >
            <BarChart3 className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="break-words text-[13px] font-medium leading-5 text-drive-text">
              {prompt}
            </p>
            <p className="mt-0.5 break-words text-xs leading-5 text-drive-text-body">
              {body}
            </p>
          </div>
        </div>
        <Button
          type="button"
          variant="primary"
          size="xs"
          onClick={onUpgrade}
          className="w-full shrink-0 @md:w-auto"
        >
          {LOCKED_ACTION}
        </Button>
      </div>
    </div>
  );
}
