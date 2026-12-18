"use client";

import { useEffect, useRef, useState } from "react";
import {
  setCaptureCameraSize,
  switchCaptureCamera,
  switchCaptureMicrophone,
  type CameraSize,
  type CaptureCameraState,
  type CaptureMicrophoneState,
} from "@/app/lib/tauri/capture";
import { GLASS_FOCUS, GLASS_MUTED, GLASS_PANEL } from "@/app/lib/capture/glass";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { isDeviceInUse } from "@/app/lib/capture/devices";
import { stepIndex } from "@/app/lib/capture/keyNav";
import { useCaptureDevices, type DeviceSource } from "@/app/lib/capture/useCaptureDevices";
import { GlassMenuHeading, GlassMenuRow } from "@/app/components/capture/GlassMenu";

/** Which of the pill's menus is open. */
export type PillMenuKind = DeviceSource;

/** The bubble's sizes, as the bar and the bubble's own strip name them. */
const SIZES: { size: CameraSize; label: string }[] = [
  { size: "small", label: "Small" },
  { size: "large", label: "Large" },
  { size: "full", label: "Full size" },
];

const ITEMS = '[role="menuitemradio"]';

/**
 * The pill's menu mid-recording: the microphones, or the camera's sizes
 * and cameras. Every choice is Rust's to apply (`capture_microphone_switch`,
 * `capture_camera_set_size`, `capture_camera_switch`); the menu stays open
 * until Rust has answered, says Rust's line when a choice is refused (a
 * microphone that went away), and closes on success. Arrow keys move, Escape
 * closes and gives focus back to the button that opened it.
 */
export function PillMenu({
  kind,
  microphone,
  camera,
  onMicrophone,
  onClose,
}: {
  kind: PillMenuKind;
  microphone: CaptureMicrophoneState | null;
  camera: CaptureCameraState | null;
  onMicrophone: (state: CaptureMicrophoneState) => void;
  onClose: (refocus?: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);
  const switches =
    kind === "microphone" ? !!microphone?.canSwitch : !!camera?.switchFromPill;
  const sizes = kind === "camera" && !!camera?.resizeFromPill;
  const { devices, loading } = useCaptureDevices(kind, switches);
  const chosen =
    kind === "microphone"
      ? (microphone?.deviceId ?? null)
      : (camera?.deviceId ?? null);
  const noun = kind === "microphone" ? "microphone" : "camera";

  // Focus starts on the menu's checked item, as a menu opened from a button
  // (again once the list has arrived).
  const listed = devices !== null;
  useEffect(() => {
    const items = ref.current?.querySelectorAll<HTMLElement>(ITEMS);
    const checked = ref.current?.querySelector<HTMLElement>(
      `${ITEMS}[aria-checked="true"]`,
    );
    (checked ?? items?.[0] ?? ref.current)?.focus();
  }, [listed]);

  const choose = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setRefusal(null);
    try {
      await action();
      onClose(true);
    } catch (e) {
      setRefusal(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose(true);
      return;
    }
    const items = Array.from(
      ref.current?.querySelectorAll<HTMLElement>(ITEMS) ?? [],
    );
    const at = items.findIndex((el) => el === document.activeElement);
    const next = stepIndex(e.key, at, items.length, "vertical");
    if (next === null) return;
    e.preventDefault();
    items[next]?.focus();
  };

  return (
    <div className="flex w-full justify-center px-2 py-1">
      <div
        className={`max-h-[288px] w-72 overflow-y-auto rounded-panel p-1.5 ${GLASS_PANEL}`}
      >
        <div
          ref={ref}
          role="menu"
          tabIndex={-1}
          aria-label={
            kind === "microphone" ? "Choose a microphone" : "Camera options"
          }
          aria-busy={busy || (switches && devices === null)}
          onKeyDown={onKeyDown}
          className={`rounded-lg ${GLASS_FOCUS}`}
        >
          {sizes && camera && (
            <>
              <GlassMenuHeading>Size</GlassMenuHeading>
              {SIZES.map(({ size, label }) => (
                <GlassMenuRow
                  key={size}
                  checked={camera.size === size}
                  disabled={busy}
                  onSelect={() => void choose(() => setCaptureCameraSize(size))}
                >
                  {label}
                </GlassMenuRow>
              ))}
            </>
          )}
          {switches && (
            <>
              <GlassMenuHeading>
                {kind === "microphone" ? "Microphone" : "Camera"}
              </GlassMenuHeading>
              {devices === null ? (
                <p className={`px-2.5 py-1.5 text-[13px] ${GLASS_MUTED}`}>
                  Looking for {noun}s…
                </p>
              ) : devices.length === 0 ? (
                <p className={`px-2.5 py-1.5 text-[13px] ${GLASS_MUTED}`}>
                  Only the default {noun} was found
                </p>
              ) : (
                devices.map((d) => (
                  <GlassMenuRow
                    key={d.id}
                    checked={isDeviceInUse(d, chosen, devices)}
                    disabled={busy}
                    onSelect={() =>
                      void choose(() =>
                        kind === "microphone"
                          ? switchCaptureMicrophone(d.id).then(onMicrophone)
                          : switchCaptureCamera(d.id),
                      )
                    }
                  >
                    {d.name}
                    {d.isDefault && (
                      <span className={`ml-1.5 ${GLASS_MUTED}`}>Default</span>
                    )}
                  </GlassMenuRow>
                ))
              )}
            </>
          )}
        </div>
        <p
          role="status"
          className={
            refusal
              ? "px-2.5 pb-1 pt-2 text-[11.5px] leading-snug text-amber-300"
              : "sr-only"
          }
        >
          {refusal ??
            (loading && devices !== null ? `Looking for more ${noun}s` : "")}
        </p>
      </div>
    </div>
  );
}
