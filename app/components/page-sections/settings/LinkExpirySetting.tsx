"use client";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
import type { ShareTtl } from "@/app/lib/tauri/shares";
import { SettingLoadError, SettingRow, SettingRowSkeleton } from "./SettingRow";
import { useCaptureChoices } from "./useCaptureChoices";

const TITLE = "Links expire after";

/** The lifetimes a quick link can be given, in the share dialog's order. */
const LINK_EXPIRY_OPTIONS: { value: ShareTtl; label: string }[] = [
  { value: "24h", label: "1 day" },
  { value: "7d", label: "7 days" },
  { value: "30d", label: "30 days" },
  { value: "never", label: "Never" },
];

/**
 * How long the links Hippius makes in one click last: the tray's Copy link,
 * Insights' Create link, and the link made after a capture. Shown on every
 * computer, whether or not this one captures. With no choice made, the one
 * Rust gives such a link is shown as picked; Rust decides what a link gets.
 *
 * Older backends send no default and take no choice: nothing is shown then.
 */
export default function LinkExpirySetting() {
  const { options, failed, retry, change } = useCaptureChoices();
  if (options && !options.defaultLinkExpiry) return null;
  if (options) {
    return (
      <SettingRow
        settingId="link-expiry"
        title={TITLE}
        description="For links made with Copy link or after a capture."
        control={
          <SegmentedControl
            size="compact"
            ariaLabel={TITLE}
            options={LINK_EXPIRY_OPTIONS}
            value={options.linkExpiry ?? options.defaultLinkExpiry ?? null}
            onChange={(linkExpiry) => void change({ linkExpiry })}
          />
        }
      />
    );
  }
  if (failed) return <SettingLoadError onRetry={retry}>Couldn&apos;t load how long links last.</SettingLoadError>;
  return <SettingRowSkeleton label="Loading how long links last" />;
}
