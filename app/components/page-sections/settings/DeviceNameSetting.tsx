"use client";

import { useEffect, useRef, useState } from "react";
import { Monitor } from "lucide-react";
import { toast } from "sonner";

import { Button, Input } from "@/components/ui";
import { useDeviceName } from "@/app/lib/hooks/useDeviceName";
import { SettingGroup, SettingLoadError, SettingRow, SettingRowsSkeleton } from "./SettingRow";

const TITLE = "Device name";

/**
 * This computer's name: the name and Edit, or a field with Cancel and Save
 * in their place, so editing does not move the row.
 */
export default function DeviceNameSetting() {
  const { name, status, saving, load, save } = useDeviceName();
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  // The field is gone once editing ends: the keyboard goes back to Edit.
  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);

  const trimmed = value.trim();

  const submit = async () => {
    if (saving) return;
    if (!trimmed) {
      toast.error("Device name cannot be empty");
      return;
    }
    if (trimmed === name || (await save(trimmed))) setEditing(false);
  };

  return (
    <SettingGroup label="This computer" icon={<Monitor aria-hidden strokeWidth={1.5} />}>
      {status === "loading" ? (
        <SettingRowsSkeleton label="Loading the device name" />
      ) : status === "failed" ? (
        <SettingLoadError onRetry={() => void load()}>Couldn&apos;t load this computer&apos;s name.</SettingLoadError>
      ) : (
        <SettingRow
          title={TITLE}
          description="Shown on your other devices and on files you upload here."
          control={
            editing ? (
              <form
                onSubmit={(event) => {
                  event.preventDefault();
                  void submit();
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && !saving) setEditing(false);
                  // Save is disabled while there is nothing to save, which
                  // would make Enter in the field do nothing at all.
                  if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
                    event.preventDefault();
                    void submit();
                  }
                }}
                className="flex min-w-0 flex-wrap items-center justify-end gap-2"
              >
                <Input
                  fieldSize="compact"
                  wrapperClassName="w-[220px]"
                  aria-label={TITLE}
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  autoFocus
                  maxLength={64}
                  placeholder="e.g. Work MacBook, Home PC"
                  disabled={saving}
                />
                <Button type="button" variant="secondary" size="xs" onClick={() => setEditing(false)} disabled={saving}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  variant="primary"
                  size="xs"
                  disabled={saving || trimmed === "" || trimmed === name}
                  loading={saving}
                >
                  {saving ? "Saving..." : "Save"}
                </Button>
              </form>
            ) : (
              <>
                <span title={name} className="max-w-[240px] truncate text-body-03 text-drive-text">
                  {name}
                </span>
                <Button
                  ref={editRef}
                  type="button"
                  variant="secondary"
                  size="xs"
                  aria-label="Edit device name"
                  onClick={() => {
                    setValue(name);
                    setEditing(true);
                  }}
                >
                  Edit
                </Button>
              </>
            )
          }
        />
      )}
    </SettingGroup>
  );
}
