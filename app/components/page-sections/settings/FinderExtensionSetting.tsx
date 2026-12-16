"use client";

import { FolderSymlink } from "lucide-react";

import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { useFinderExtension } from "@/app/lib/hooks/useFinderExtension";
import { SettingGroup, SettingRow } from "./SettingRow";

/**
 * The switch for "Share with Hippius" in Finder. It renders Rust's answer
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
    <SettingGroup label="Finder" icon={<FolderSymlink aria-hidden strokeWidth={1.5} />}>
      <SettingRow
        title={<>Show &ldquo;Share with Hippius&rdquo; in Finder</>}
        description="Right-click a file in your Hippius folder to share it."
        control={
          <ToggleSwitch
            ariaLabel="Show Share with Hippius in Finder"
            checked={state === "enabled"}
            disabled={busy}
            focusableWhenDisabled
            onChange={(on) => void setWanted(on)}
          />
        }
      />
    </SettingGroup>
  );
}
