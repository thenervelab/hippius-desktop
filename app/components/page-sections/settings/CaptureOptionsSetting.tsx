"use client";

import { useEffect, useState } from "react";
import { useAtomValue } from "jotai";
import { useRouter } from "next/navigation";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { RECORD_COUNTDOWN_OPTIONS } from "@/app/capture-overlay/barText";
import { SettingRow, turnOnFirst } from "./SettingRow";
import { useCaptureChoices, type CaptureChoices } from "./useCaptureChoices";
import { shareInsightsEnabledAtom } from "@/app/lib/global-atoms/sharesAtoms";
import { getSwitchesInPlan } from "@/app/lib/tauri/shareInsights";
import { BILLING_ROUTE } from "@/app/lib/routes";
import { SwitchesUpgradeNotice } from "@/app/components/page-sections/drive/LinkEngagementSwitches";

const COUNTDOWN_OPTIONS = RECORD_COUNTDOWN_OPTIONS.map((t) => ({ value: String(t.secs), label: t.label }));

const TRACK_TITLE = "Track views, comments and reactions";
/**
 * What tracking shows the owner: how many people viewed and for how long,
 * and a name only for someone who comments under one. Never "who viewed":
 * viewers are not identified.
 */
const TRACK_DESCRIPTION =
  "See how many people view a link and for how long, and let them comment and react.";
/** The tracking card's line on the free plan, where Rust gives new links none of the three. */
export const TRACK_LOCKED_DESCRIPTION =
  "Links to your screenshots and recordings count how many people view them and for how long, and let viewers comment and react. On paid Drive plans.";

/**
 * Saving: a copy on the Desktop, with recordings as a choice of its own
 * under it (videos are large), switched off while no copies go there.
 */
export function DesktopCopyOptions({ choices, recording }: { choices: CaptureChoices; recording: boolean }) {
  const { options, change } = choices;
  if (!options) return null;
  return (
    <>
      <SettingRow
        settingId="desktop-copy"
        title="Also save a copy to the Desktop"
        description="As well as the one in your drive."
        control={
          <ToggleSwitch
            ariaLabel="Also save a copy to the Desktop"
            checked={options.desktopCopy === true}
            onChange={(desktopCopy) => void change({ desktopCopy })}
          />
        }
      />
      {recording && (
        <SettingRow
          sub
          settingId="desktop-copy-recordings"
          title="Include recordings"
          description="Recordings can be large."
          offReason={options.desktopCopy === true ? null : turnOnFirst("Also save a copy to the Desktop")}
          control={
            <ToggleSwitch
              ariaLabel="Save a copy of recordings to the Desktop"
              checked={options.desktopCopy === true && options.desktopCopyRecordings === true}
              disabled={options.desktopCopy !== true}
              onChange={(desktopCopyRecordings) => void change({ desktopCopyRecordings })}
            />
          }
        />
      )}
    </>
  );
}

/**
 * Sharing: the link made after a capture, what it opens, and what it shows.
 * How long links last is in General (`LinkExpirySetting`): the same choice
 * covers links made without a capture.
 */
export function SharingOptions({ choices }: { choices: CaptureChoices }) {
  const { options, change } = choices;
  // Shown once the server has link Insights; until then the choice would
  // change nothing a user could see.
  const insightsAvailable = useAtomValue(shareInsightsEnabledAtom);
  // Rust's plan answer: `false` (the free plan) shows tracking as a paid
  // feature, since new links get none of the three there; `null` (unread)
  // keeps the plain switch.
  const [switchesInPlan, setSwitchesInPlan] = useState<boolean | null>(null);
  useEffect(() => {
    if (!insightsAvailable) return;
    let alive = true;
    getSwitchesInPlan()
      .then((plan) => alive && setSwitchesInPlan(plan ?? null))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [insightsAvailable]);

  if (!options) return null;
  return (
    <>
      <SettingRow
        settingId="copy-link"
        title="Copy a share link after capture"
        description="Anyone with the link can view it."
        control={
          <ToggleSwitch
            ariaLabel="Copy a share link after capture"
            checked={options.copyLink}
            onChange={(copyLink) => void change({ copyLink })}
          />
        }
      />

      {/* It opens the link it just copied, so it only means something while links are made. */}
      <SettingRow
        sub
        settingId="open-link"
        title="Open the link in your browser"
        description="As soon as it's ready."
        offReason={options.copyLink ? null : turnOnFirst("Copy a share link after capture")}
        control={
          <ToggleSwitch
            ariaLabel="Open the link in your browser"
            checked={options.copyLink && options.openLink}
            disabled={!options.copyLink}
            onChange={(openLink) => void change({ openLink })}
          />
        }
      />

      {/* Always shown: besides the links made after a capture, it is where
          the share dialog's preview switch starts for a capture. */}
      <SettingRow
        settingId="chat-preview"
        title="Show a preview in chats"
        description="A pasted link shows the picture. The preview picture and file name aren't encrypted."
        control={
          <ToggleSwitch
            ariaLabel="Show a preview in chats"
            checked={options.chatPreview}
            onChange={(chatPreview) => void change({ chatPreview })}
          />
        }
      />

      {insightsAvailable && switchesInPlan === false && <LockedTrackingRow />}

      {insightsAvailable && switchesInPlan !== false && (
        <SettingRow
          settingId="track-views"
          title={TRACK_TITLE}
          description={TRACK_DESCRIPTION}
          control={
            <ToggleSwitch
              ariaLabel={TRACK_TITLE}
              checked={options.linkInsights}
              onChange={(linkInsights) => void change({ linkInsights })}
            />
          }
        />
      )}
    </>
  );
}

/** Recording: the countdown before it starts and the computer's own sound. */
export function RecordingOptions({
  choices,
  recordCountdown,
  systemAudio,
}: {
  choices: CaptureChoices;
  /** Rust's `recordCountdown` surface. */
  recordCountdown: boolean;
  /** Rust's `systemAudio` surface: a recording here can carry the computer's sound. */
  systemAudio: boolean;
}) {
  const { options, change } = choices;
  if (!options) return null;
  return (
    <>
      {recordCountdown && (
        <SettingRow
          settingId="countdown"
          title="Countdown"
          description="Time to get ready after you press Record."
          control={
            <SegmentedControl
              size="compact"
              ariaLabel="Recording countdown"
              options={COUNTDOWN_OPTIONS}
              value={String(options.recordCountdownSecs)}
              onChange={(secs) => void change({ recordCountdownSecs: Number(secs) })}
            />
          }
        />
      )}
      {systemAudio && (
        <SettingRow
          settingId="system-audio"
          title="Record system audio"
          description="What your computer plays. Use headphones so your voice isn't recorded twice."
          control={
            <ToggleSwitch
              ariaLabel="Record system audio"
              checked={options.systemAudio}
              onChange={(on) => void change({ systemAudio: on })}
            />
          }
        />
      )}
    </>
  );
}

/**
 * Every capture option in one list, for a surface without the tab's
 * groups (the e2e settings scene).
 */
export default function CaptureOptionsSetting({
  recording,
  recordCountdown,
  systemAudio,
}: {
  /** Whether this computer records: the recording rows only show where it does. */
  recording: boolean;
  recordCountdown: boolean;
  systemAudio: boolean;
}) {
  const choices = useCaptureChoices();
  return (
    <div>
      <SharingOptions choices={choices} />
      <DesktopCopyOptions choices={choices} recording={recording} />
      {recording && <RecordingOptions choices={choices} recordCountdown={recordCountdown} systemAudio={systemAudio} />}
    </div>
  );
}

/**
 * "Track views, comments and reactions" on the free plan: a paid feature.
 * The switch shows off, because Rust gives new links none of the three there
 * whatever the stored choice, and turning it on shows the upgrade prompt
 * instead of saving anything.
 */
function LockedTrackingRow() {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  return (
    <SettingRow
      settingId="track-views"
      title={TRACK_TITLE}
      description={TRACK_LOCKED_DESCRIPTION}
      below={
        <div aria-live="polite">
          {asking && <SwitchesUpgradeNotice onUpgrade={() => router.push(BILLING_ROUTE)} className="mt-3" />}
        </div>
      }
      control={<ToggleSwitch ariaLabel={TRACK_TITLE} checked={false} onChange={(on) => on && setAsking(true)} />}
    />
  );
}
