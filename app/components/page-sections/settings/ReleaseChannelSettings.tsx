"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";

import { CloudDownload } from "lucide-react";

import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  releaseChannelStatus,
  type ChannelStatus,
  type ReleaseChannel,
} from "@/lib/tauri/updates";
import { channelLabel } from "@/app/components/updater/releaseChannelCopy";
import { openChannelDialog } from "@/app/components/updater/releaseChannelStore";
import { updateDialogOpenAtom, updateStore } from "@/app/components/updater/updateStore";
import { SettingGroup, SettingLoadError, SettingRow } from "./SettingRow";

const CHANNEL_OPTIONS: ReadonlyArray<{ value: ReleaseChannel; label: string }> =
  [
    { value: "production", label: channelLabel("production") },
    { value: "beta", label: channelLabel("beta") },
  ];

/**
 * The line under the choice: what the channels are, or why it cannot change.
 *
 * Rust's `targetVersion` is what the OTHER channel publishes: the latest beta
 * on a stable build, the latest stable version on a beta build. So the line
 * names which one it is, instead of saying "Currently publishing" a stable
 * version under a sentence about beta.
 */
export function channelLine(status: ChannelStatus | null): string {
  if (!status) return "Choose which builds this computer receives.";
  if (status.blockedReason) return status.blockedReason;
  if (status.current === "staging") {
    return "This is an internal build. It does not update automatically. Install a new one by hand.";
  }
  const onBeta = status.current === "beta";
  const lead = onBeta
    ? "You get new features first, before they are fully stabilized."
    : "Beta gets new features first, before they are fully stabilized.";
  // Rust leaves the version empty rather than erroring when the manifest
  // cannot be read, so say that plainly instead of hiding the control.
  if (!status.targetVersion) return lead;
  return onBeta
    ? `${lead} The latest stable version is ${status.targetVersion}.`
    : `${lead} The latest beta is ${status.targetVersion}.`;
}

/**
 * Updates: this copy's version with Check for updates, then the release
 * channel.
 *
 * Check for updates opens the update dialog, the one "Update App" in the
 * account menu opens, which asks Rust and shows the answer. The internal lane
 * publishes nothing to find, so it has no button.
 *
 * The channel control does NOT switch on change: it opens the explainer
 * dialog, which is the only place a switch is confirmed. Two surfaces offering
 * the same action must agree on the warning; letting this one act directly
 * would give a user a one-click path onto unreleased builds that the address
 * menu deliberately gates.
 */
export default function ReleaseChannelSettings() {
  const [status, setStatus] = useState<ChannelStatus | null>(null);
  const [failed, setFailed] = useState(false);
  const [version, setVersion] = useState("");
  const alive = useRef(true);

  // Re-read when the section mounts. The running channel is compiled into the
  // binary and cannot change without a restart, but the TARGET's published
  // version can, and the row names it.
  const load = useCallback(() => {
    setFailed(false);
    releaseChannelStatus()
      .then((next) => alive.current && setStatus(next))
      .catch(() => alive.current && setFailed(true));
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  useEffect(() => {
    let mounted = true;
    getVersion()
      .then((v) => mounted && setVersion(v))
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, []);

  const current = status?.current ?? null;
  // The internal lane publishes no manifest, so there is nothing to install in
  // either direction: the control would be a button that cannot work.
  const switchable = current !== null && current !== "staging";

  return (
    <SettingGroup label="App updates" icon={<CloudDownload />}>
      <SettingRow
        settingId="app-version"
        title={version ? `Version ${version}` : "Version"}
        control={
          current !== "staging" && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => updateStore.set(updateDialogOpenAtom, true)}
            >
              Check for updates
            </Button>
          )
        }
      />
      {failed ? (
        <SettingLoadError onRetry={load}>Couldn&apos;t check this computer&apos;s release channel.</SettingLoadError>
      ) : (
        <SettingRow
          settingId="release-channel"
          title="Release channel"
          description={
            <>
              {channelLine(status)}
              {status && !status.blockedReason && status.current !== "staging" && !status.targetVersion ? (
                <span className="mt-1 flex flex-wrap items-center gap-x-2">
                  Couldn&apos;t check the channel.
                  <Button type="button" variant="link" size="mini" className="min-h-6" onClick={load}>
                    Try again
                  </Button>
                </span>
              ) : null}
            </>
          }
          control={
            <SegmentedControl<ReleaseChannel>
              size="compact"
              ariaLabel="Release channel"
              disabled={!switchable || status?.blockedReason !== null}
              // Selecting the lane already running is a no-op; selecting the
              // other one opens the dialog rather than switching here.
              onChange={(next) => {
                if (next !== current) openChannelDialog();
              }}
              options={CHANNEL_OPTIONS}
              value={switchable ? current : null}
            />
          }
        />
      )}
    </SettingGroup>
  );
}
