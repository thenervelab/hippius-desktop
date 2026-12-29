"use client";

import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { useFinderExtension } from "@/app/lib/hooks/useFinderExtension";
import { SettingRow } from "./SettingRow";

/**
 * The switch for the Finder extension: the sync badges on files and "Share
 * with Hippius" in Finder's right-click menu, which turn off together. It renders Rust's answer
 * and relays the click (`useFinderExtension`). It is the way back for a user
 * who chose "Don't ask again" on the nudge, which is why it shows `muted` as
 * off rather than hiding.
 *
 * Renders nothing when the state is `unsupported`: no extension in this
 * build (a dev binary), a translocated launch, or a platform without Finder.
 * The parent already limits the mount to macOS; this is the second guard.
 */
export default function FinderExtensionSetting() {
  const { state, busy, setWanted } = useFinderExtension();

  if (state === null || state === "unsupported") return null;

  return (
    <SettingRow
      settingId="finder"
      title="Finder integration"
      description="Sync badges and right-click sharing."
      control={
        <ToggleSwitch
          ariaLabel="Finder integration"
          checked={state === "enabled"}
          disabled={busy}
          focusableWhenDisabled
          onChange={(on) => void setWanted(on)}
        />
      }
    />
  );
}
