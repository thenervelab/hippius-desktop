"use client";

import { useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import ToggleSwitch from "@/components/ui/ToggleSwitch";
import { useVpnAutoconnect } from "@/app/lib/hooks/useVpnAutoconnect";
import { SettingGroup, SettingLoadError, SettingRow, SettingRowsSkeleton } from "./SettingRow";

const TITLE = "Autoconnect on startup";

/** VPN: whether it connects by itself. The switch is saved with Save changes. */
export default function VPNSettings() {
  const { enabled, failed, saving, load, toggle } = useVpnAutoconnect();
  const [wanted, setWanted] = useState(false);

  useEffect(() => {
    if (enabled !== null) setWanted(enabled);
  }, [enabled]);

  const changed = enabled !== null && wanted !== enabled;

  const save = async () => {
    if (!changed) return;
    const saved = await toggle();
    setWanted(saved ?? enabled ?? false);
  };

  return (
    <SettingGroup label="VPN" hideLabel>
      {failed ? (
        <SettingLoadError onRetry={() => void load()}>Couldn&apos;t load your VPN settings.</SettingLoadError>
      ) : enabled === null ? (
        <SettingRowsSkeleton label="Loading your VPN settings" />
      ) : (
        <SettingRow
          title={TITLE}
          description="Connect to the VPN when Hippius starts."
          below={
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => setWanted(enabled)}
                disabled={saving || !changed}
              >
                Cancel
              </Button>
              <Button
                type="button"
                variant="primary"
                size="xs"
                onClick={() => void save()}
                disabled={saving || !changed}
                loading={saving}
              >
                {saving ? "Saving..." : "Save changes"}
              </Button>
            </div>
          }
          control={<ToggleSwitch ariaLabel={TITLE} checked={wanted} onChange={setWanted} disabled={saving} />}
        />
      )}
    </SettingGroup>
  );
}
