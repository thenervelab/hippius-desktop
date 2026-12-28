"use client";

import { toast } from "sonner";

import { useDeviceName } from "@/app/lib/hooks/useDeviceName";
import EditableValue from "./EditableValue";
import { SettingLoadError, SettingRow, SettingRowSkeleton } from "./SettingRow";

const TITLE = "Device name";

/** This computer's name, changed in place. */
export default function DeviceNameSetting() {
  const { name, status, saving, load, save } = useDeviceName();

  if (status === "loading") return <SettingRowSkeleton label="Loading the device name" />;
  if (status === "failed") {
    return <SettingLoadError onRetry={() => void load()}>Couldn&apos;t load this computer&apos;s name.</SettingLoadError>;
  }
  return (
    <SettingRow
      settingId="device-name"
      title={TITLE}
      description="Shown on your other devices and on files you upload here."
      control={
        <EditableValue
          label={TITLE}
          editLabel="Edit device name"
          value={name}
          placeholder="e.g. Work MacBook, Home PC"
          maxLength={64}
          busyLabel={saving ? "Saving..." : null}
          onSave={async (next) => {
            if (!next) {
              toast.error("Device name cannot be empty");
              return false;
            }
            return save(next);
          }}
        />
      }
    />
  );
}
