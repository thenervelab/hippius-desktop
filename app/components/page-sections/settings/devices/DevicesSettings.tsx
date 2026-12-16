"use client";

// Settings › Devices: the phones and computers linked to the account, this
// computer first (with a "This device" pill and no Unlink: signing out is how
// this one is removed), then the most recently active. Rust lists, labels and
// orders them; this only draws the rows and runs one unlink at a time.

import React, { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Laptop, MonitorSmartphone, Smartphone } from "lucide-react";

import ConfirmationDialog from "@/app/components/ConfirmationDialog";
import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/ui/SkeletonLoader";
import { cn } from "@/lib/utils";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import {
  listAccountDevices,
  unlinkAccountDevice,
  type AccountDevice,
  type DeviceListing,
} from "@/app/lib/tauri/devices";
import { SETTING_ROW_CLASS, SettingGroup, SettingLoadError, SettingNote } from "../SettingRow";
import {
  DEVICES_EMPTY,
  DEVICES_LOAD_ERROR,
  DEVICES_UNAVAILABLE,
  THIS_DEVICE_PILL,
  UNLINK_BUTTON,
  deviceSubtitle,
  unlinkBody,
  unlinkFailedToast,
  unlinkTitle,
  unlinkedToast,
} from "./deviceCopy";

/** React-query key of the account's device list. */
export const ACCOUNT_DEVICES_QUERY_KEY = "accountDevices";

export function accountDevicesQueryKey(accountId: string | null | undefined) {
  return [ACCOUNT_DEVICES_QUERY_KEY, accountId ?? null] as const;
}

const SKELETON_ROWS = 3;

/** A settings row whose icon sits under the panel's own. */
const DEVICE_ROW_CLASS = cn(SETTING_ROW_CLASS, "pl-2.5");

function DeviceIcon({ kind }: { kind: AccountDevice["kind"] }) {
  const Icon = kind === "phone" ? Smartphone : kind === "computer" ? Laptop : MonitorSmartphone;
  return <Icon aria-hidden className="mt-px size-[18px] shrink-0 text-drive-accent-link" strokeWidth={1.5} />;
}

function DeviceRow({
  device,
  unlinking,
  unlinkDisabled,
  onUnlink,
}: {
  device: AccountDevice;
  unlinking: boolean;
  unlinkDisabled: boolean;
  onUnlink: (device: AccountDevice) => void;
}) {
  return (
    <li aria-label={device.label} data-testid="device-row" className={DEVICE_ROW_CLASS}>
      <div className="flex min-w-0 flex-1 basis-[240px] items-start gap-2">
        <DeviceIcon kind={device.kind} />
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex min-w-0 items-center gap-2">
            <p title={device.label} className="truncate text-body-03 text-drive-text">
              {device.label}
            </p>
            {device.isThisDevice && (
              <span className="shrink-0 inline-flex h-5 items-center rounded-full bg-drive-accent-soft px-[7px] text-[10px] font-semibold leading-none tracking-[-0.2px] text-drive-accent-link">
                {THIS_DEVICE_PILL}
              </span>
            )}
          </div>
          <p className="text-body-04 text-drive-text-muted">{deviceSubtitle(device)}</p>
        </div>
      </div>
      {!device.isThisDevice && (
        <Button
          type="button"
          variant="secondary"
          size="xs"
          onClick={() => onUnlink(device)}
          disabled={unlinkDisabled}
          loading={unlinking}
          aria-label={`${UNLINK_BUTTON} ${device.label}`}
        >
          {UNLINK_BUTTON}
        </Button>
      )}
    </li>
  );
}

function SkeletonRows() {
  return (
    <ul aria-busy="true" aria-label="Loading devices">
      {Array.from({ length: SKELETON_ROWS }, (_, i) => (
        <li key={i} data-testid="device-row-skeleton" className={DEVICE_ROW_CLASS}>
          <div className="flex items-start gap-2">
            <SkeletonBlock className="mt-px size-[18px]" />
            <div className="flex flex-col gap-2 py-1">
              <SkeletonBlock className="h-3.5 w-40" />
              <SkeletonBlock className="h-2.5 w-32" />
            </div>
          </div>
          <SkeletonBlock className="h-[30px] w-[66px]" />
        </li>
      ))}
    </ul>
  );
}

export default function DevicesSettings() {
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useQueryClient();
  const queryKey = accountDevicesQueryKey(polkadotAddress);
  const [confirming, setConfirming] = useState<AccountDevice | null>(null);
  const [unlinkingId, setUnlinkingId] = useState<string | null>(null);

  const query = useQuery({
    queryKey,
    queryFn: () => listAccountDevices(polkadotAddress as string),
    enabled: Boolean(polkadotAddress),
    retry: 1,
    refetchOnWindowFocus: false,
  });

  const unlink = async (device: AccountDevice) => {
    if (!polkadotAddress) return;
    setUnlinkingId(device.deviceId);
    try {
      await unlinkAccountDevice(polkadotAddress, device.deviceId);
      // Dropped from what is on screen rather than listed again: the server
      // stops listing it at once, and a refetch would only flash the rows.
      queryClient.setQueryData<DeviceListing>(queryKey, (prev) =>
        prev ? { ...prev, devices: prev.devices.filter((d) => d.deviceId !== device.deviceId) } : prev,
      );
      toast.success(unlinkedToast(device.label));
    } catch (error) {
      console.error("Failed to unlink device:", error);
      toast.error(unlinkFailedToast(device.label));
    } finally {
      setUnlinkingId(null);
    }
  };

  let body: React.ReactNode;
  if (query.isPending && Boolean(polkadotAddress)) {
    body = <SkeletonRows />;
  } else if (query.isError) {
    body = (
      <SettingLoadError onRetry={() => void query.refetch()} retrying={query.isFetching}>
        {DEVICES_LOAD_ERROR}
      </SettingLoadError>
    );
  } else if (query.data && !query.data.available) {
    body = <SettingNote role="status">{DEVICES_UNAVAILABLE}</SettingNote>;
  } else if (!query.data || query.data.devices.length === 0) {
    body = <SettingNote role="status">{DEVICES_EMPTY}</SettingNote>;
  } else {
    body = (
      <ul>
        {query.data.devices.map((device) => (
          <DeviceRow
            key={device.deviceId}
            device={device}
            unlinking={unlinkingId === device.deviceId}
            unlinkDisabled={unlinkingId !== null}
            onUnlink={setConfirming}
          />
        ))}
      </ul>
    );
  }

  const confirmBody = confirming ? unlinkBody(confirming.kind) : null;

  return (
    <>
      <SettingGroup label="Linked devices" icon={<MonitorSmartphone aria-hidden strokeWidth={1.5} />}>
        {body}
      </SettingGroup>

      <ConfirmationDialog
        open={confirming !== null}
        onClose={() => setConfirming(null)}
        onBack={() => setConfirming(null)}
        onConfirm={() => {
          const device = confirming;
          setConfirming(null);
          if (device) void unlink(device);
        }}
        heading={confirming ? unlinkTitle(confirming.label) : ""}
        // The dialog's text is a <p>, so the bullets are block spans, not a list.
        text={
          confirmBody && confirmBody.bullets.length > 0 ? (
            <span className="flex flex-col gap-1 text-left">
              {confirmBody.bullets.map((line) => (
                <span key={line} className="flex gap-2">
                  <span aria-hidden>•</span>
                  <span>{line}</span>
                </span>
              ))}
            </span>
          ) : (
            (confirmBody?.closing ?? "")
          )
        }
        helperText={confirmBody && confirmBody.bullets.length > 0 ? confirmBody.closing : null}
        button={UNLINK_BUTTON}
        cancelLabel="Cancel"
        confirmVariant="destructive"
        disableButton={unlinkingId !== null}
      />
    </>
  );
}
