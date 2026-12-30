"use client";

import { useId } from "react";

import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { useOpenAtLogin } from "@/app/lib/hooks/useOpenAtLogin";
import { SettingRow } from "./SettingRow";

export const OPEN_AT_LOGIN_TITLE = "Open at login";
export const OPEN_AT_LOGIN_LINE = "Starts in the tray, so your files keep syncing after a restart.";
/** A Linux desktop with no tray: the app cannot live there with its window closed. */
export const OPEN_AT_LOGIN_NO_TRAY_LINE =
  "This desktop shows no tray icons, so Hippius opens with its window, and closing the window quits it.";

/**
 * "Open at login", in General, This computer. On by default (Rust turns it
 * on once per computer); the switch shows the system's own entry, so turning
 * it off in System Settings or Task Manager reads as off here too.
 *
 * Renders nothing when Rust says `unsupported` (a copy that cannot register
 * itself, such as one run from a disk image on macOS).
 */
export default function OpenAtLoginSetting() {
  const { state, busy, setEnabled } = useOpenAtLogin();
  const descriptionId = useId();

  if (state === null || state.kind === "unsupported") return null;

  return (
    <SettingRow
      settingId="open-at-login"
      title={OPEN_AT_LOGIN_TITLE}
      description={state.closeQuits ? OPEN_AT_LOGIN_NO_TRAY_LINE : OPEN_AT_LOGIN_LINE}
      descriptionId={descriptionId}
      control={
        <ToggleSwitch
          ariaLabel={OPEN_AT_LOGIN_TITLE}
          ariaDescribedBy={descriptionId}
          checked={state.kind === "on"}
          disabled={busy}
          focusableWhenDisabled
          onChange={(on) => void setEnabled(on)}
        />
      }
    />
  );
}
