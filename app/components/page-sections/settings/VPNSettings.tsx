"use client";

import { Shield } from "lucide-react";

import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { useVpnAutoconnect } from "@/app/lib/hooks/useVpnAutoconnect";
import { SettingGroup, SettingLoadError, SettingRow, SettingRowsSkeleton } from "./SettingRow";

const TITLE = "Autoconnect on startup";

/** VPN: whether it connects by itself. */
export default function VPNSettings() {
  const { enabled, failed, saving, load, toggle } = useVpnAutoconnect();

  return (
    <SettingGroup label="Connection" icon={<Shield />}>
      {failed ? (
        <SettingLoadError onRetry={() => void load()}>Couldn&apos;t load your VPN settings.</SettingLoadError>
      ) : enabled === null ? (
        <SettingRowsSkeleton label="Loading your VPN settings" />
      ) : (
        <SettingRow
          settingId="vpn-autoconnect"
          title={TITLE}
          description="Connect to the VPN when Hippius starts."
          control={
            <ToggleSwitch
              ariaLabel={TITLE}
              checked={enabled}
              onChange={() => void toggle()}
              disabled={saving}
              focusableWhenDisabled
            />
          }
        />
      )}
    </SettingGroup>
  );
}
