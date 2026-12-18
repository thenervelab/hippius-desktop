"use client";

import { useEffect } from "react";
import { ChevronDown, Mic, MicOff, Monitor, MonitorOff, Video, VideoOff } from "lucide-react";
import type { CaptureDevice, CaptureOptions, CapturePrivacyDevice } from "@/app/lib/tauri/capture";
import { isDeviceInUse } from "@/app/lib/capture/devices";
import { GLASS_FOCUS, GLASS_LINK, GLASS_MUTED } from "@/app/lib/capture/glass";
import { useCaptureDevices, type DeviceSource } from "@/app/lib/capture/useCaptureDevices";
import { GlassMenuRow } from "@/app/components/capture/GlassMenu";
import type { BarClasses } from "./barLayout";
import { CAMERA_NOT_FILMED, pickCamera, pickMicrophone, sourceLabel, toggleScreen } from "./barText";
import MicMeter from "./MicMeter";
import type { OpenMenu } from "./useBarMenu";

/**
 * An on/off switch, macOS style, on the right of a source row. The track is
 * 18 pt tall; the button around it is 24 pt so it is easy to hit.
 */
function Switch({ on, label, disabled, onToggle }: { on: boolean; label: string; disabled?: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={onToggle}
      className={`grid h-6 w-9 shrink-0 place-items-center rounded-full disabled:cursor-not-allowed disabled:opacity-45 ${GLASS_FOCUS}`}
    >
      <span
        aria-hidden
        className={`relative h-[18px] w-[30px] rounded-full transition-colors motion-reduce:transition-none ${
          on ? "bg-drive-success" : "bg-white/20"
        }`}
      >
        <span
          className={`absolute top-[2px] size-[14px] rounded-full bg-white shadow transition-[left] motion-reduce:transition-none ${
            on ? "left-[14px]" : "left-[2px]"
          }`}
        />
      </span>
    </button>
  );
}

/**
 * One source row, Loom style: an icon, what is in use (a device menu for the
 * camera and microphone), and a switch. The switch is the on/off; the menu
 * only chooses which device, and picking one turns the source on. A caption
 * under the row says what an off or unavailable source means.
 */
function SourceRow({
  icon: Icon,
  label,
  switchLabel,
  on,
  caption,
  menuLabel,
  devices,
  loading,
  hint,
  chosen,
  open,
  disabled,
  extra,
  captionAction,
  triggerRef,
  menuRef,
  menuClassName,
  onOpen,
  onPick,
  onToggle,
}: {
  icon: typeof Monitor;
  label: string;
  /** The switch's name; the row's own name when left out. */
  switchLabel?: string;
  on: boolean;
  caption?: string | null;
  /** A button after the caption that fixes what it says (Windows' privacy settings). */
  captionAction?: { label: string; onAction: () => void } | null;
  /** The device menu's name; no menu for a row without devices (Screen). */
  menuLabel?: string;
  /** Null until the first list arrives (the menu shows placeholders). */
  devices?: CaptureDevice[] | null;
  /** A list is being read: a placeholder row says more may arrive. */
  loading?: boolean;
  /** Rust's line on bringing an iPhone in, shown when no listed device is one. */
  hint?: string | null;
  chosen?: string | null;
  open?: boolean;
  disabled?: boolean;
  extra?: React.ReactNode;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
  menuRef?: React.RefObject<HTMLDivElement | null>;
  /** Where and how the device menu is drawn (`barClasses`). */
  menuClassName?: string;
  onOpen?: () => void;
  onPick?: (deviceId: string) => void;
  onToggle: () => void;
}) {
  const hasMenu = !!menuLabel && !!onOpen;
  const noun = (menuLabel ?? label).toLowerCase();
  const lit = on && !disabled;
  return (
    <div className="relative px-2.5 py-1">
      <div className="flex items-center gap-2.5">
        <Icon aria-hidden className={`size-4 shrink-0 ${lit ? "text-white" : "text-white/45"}`} />
        {hasMenu ? (
          <button
            ref={triggerRef}
            type="button"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-label={`${menuLabel}: ${label}`}
            disabled={disabled}
            onClick={onOpen}
            className={`flex min-h-6 min-w-0 flex-1 items-center gap-1 rounded-md px-1 py-0.5 text-left text-[12.5px] hover:bg-white/10 disabled:cursor-not-allowed disabled:hover:bg-transparent ${GLASS_FOCUS} ${
              lit ? "text-white" : "text-white/60"
            }`}
          >
            <span className="min-w-0 truncate">{label}</span>
            <ChevronDown aria-hidden className="size-3 shrink-0 opacity-70" />
          </button>
        ) : (
          <span className={`min-w-0 flex-1 truncate px-1 text-[12.5px] ${lit ? "text-white" : "text-white/60"}`}>{label}</span>
        )}
        {extra}
        <Switch on={lit} label={switchLabel ?? menuLabel ?? label} disabled={disabled} onToggle={onToggle} />
      </div>
      {caption && (
        <p className={`pb-0.5 pl-[26px] text-[11.5px] leading-snug ${GLASS_MUTED}`}>
          {caption}
          {captionAction && (
            <>
              {" "}
              <button
                type="button"
                onClick={captionAction.onAction}
                className={GLASS_LINK}
              >
                {captionAction.label}
              </button>
            </>
          )}
        </p>
      )}
      {open && devices !== undefined && onPick && (
        <div
          ref={menuRef}
          role="menu"
          aria-label={`Choose a ${noun}`}
          aria-busy={loading || devices === null}
          className={`overflow-y-auto rounded-panel p-1.5 ${menuClassName ?? ""}`}
        >
          {devices === null ? (
            <>
              <DeviceSkeleton />
              <DeviceSkeleton short />
            </>
          ) : devices.length === 0 && !loading ? (
            <p className={`px-2.5 py-1.5 text-[13px] ${GLASS_MUTED}`}>Only the default {noun} was found</p>
          ) : (
            devices.map((d) => (
              <GlassMenuRow
                key={d.id}
                role="menuitemradio"
                checked={on && isDeviceInUse(d, chosen ?? null, devices)}
                onSelect={() => onPick(d.id)}
              >
                {d.name}
                {d.isDefault && <span className={`ml-1.5 ${GLASS_MUTED}`}>Default</span>}
              </GlassMenuRow>
            ))
          )}
          {devices !== null && loading && <DeviceSkeleton short />}
          <span role="status" className="sr-only">
            {loading || devices === null ? `Looking for ${noun}s` : ""}
          </span>
          {hint && devices !== null && !devices.some((d) => d.continuity) && (
            <p className={`mt-1 border-t border-white/10 px-2.5 pb-1 pt-2 text-[11.5px] leading-snug ${GLASS_MUTED}`}>
              {hint}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** A device row still being looked for: a placeholder bar, never a spinner. */
function DeviceSkeleton({ short = false }: { short?: boolean }) {
  return (
    <div aria-hidden data-device-skeleton className="flex min-h-8 items-center px-2.5">
      <span
        className={`h-2.5 rounded-full bg-white/15 animate-pulse motion-reduce:animate-none ${short ? "w-2/5" : "w-3/5"}`}
      />
    </div>
  );
}

/**
 * The recording sources above the bar, Loom style: one row each for the
 * screen, the camera and the microphone, with a switch to turn each on or
 * off and a menu to pick the device. Each change is saved at once, so the
 * camera appears as soon as it is turned on and can be placed before
 * recording. The lists are read again whenever a menu opens, so a device
 * plugged in since shows up.
 */
export default function SourcesPanel({
  options,
  microphoneAvailable,
  microphoneUnavailableMessage,
  cameraUnavailableMessage,
  privacyBlocked,
  continuityHint,
  cameraOnlyAvailable,
  cameraFilmed,
  menu,
  cameraTrigger,
  microphoneTrigger,
  menuRef,
  classes,
  onMenu,
  onOptions,
  onOpenSettings,
}: {
  options: CaptureOptions;
  classes: BarClasses;
  microphoneAvailable: boolean;
  /** Rust's line for why the microphone is off here; shown under the dimmed row. */
  microphoneUnavailableMessage: string | null;
  /** Rust's line for why the camera cannot open (Windows' privacy settings); null when it can. */
  cameraUnavailableMessage: string | null;
  /** Devices Windows' privacy settings block: their rows offer "Open Settings". */
  privacyBlocked: { microphone: boolean; camera: boolean };
  /** Rust's iPhone checklist, under a device menu that lists no iPhone; null where it does not apply. */
  continuityHint: string | null;
  /** The Screen switch (off = camera only) is offered only where Rust can record the camera alone. */
  cameraOnlyAvailable: boolean;
  /** Whether the camera would be in the video for the mode chosen now (Rust's answer). */
  cameraFilmed: boolean;
  menu: OpenMenu | null;
  cameraTrigger: React.RefObject<HTMLButtonElement | null>;
  microphoneTrigger: React.RefObject<HTMLButtonElement | null>;
  menuRef: React.RefObject<HTMLDivElement | null>;
  onMenu: (next: OpenMenu | null) => void;
  onOptions: (next: CaptureOptions) => void;
  /** Open the system's privacy page for a device it blocks. */
  onOpenSettings: (device: CapturePrivacyDevice) => void;
}) {
  const camerasList = useCaptureDevices("camera", true);
  const microphonesList = useCaptureDevices("microphone", microphoneAvailable);
  const readCameras = camerasList.refresh;
  const readMicrophones = microphonesList.refresh;
  const cameras = camerasList.devices ?? [];
  const microphones = microphonesList.devices ?? [];

  // The webview's own signal, where it sends one (WebKit does so only once
  // the page holds a capture grant): read both lists again.
  useEffect(() => {
    const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
    if (!media?.addEventListener) return;
    const onChange = () => {
      readCameras();
      readMicrophones();
    };
    media.addEventListener("devicechange", onChange);
    return () => media.removeEventListener("devicechange", onChange);
  }, [readCameras, readMicrophones]);

  const toggleMenu = (which: DeviceSource) => {
    onMenu(menu === which ? null : which);
    if (which === "camera") readCameras();
    else readMicrophones();
  };

  const pick = (next: CaptureOptions) => {
    onMenu(null);
    onOptions(next);
  };

  const micOn = options.microphone && microphoneAvailable;
  const openSettings = (device: CapturePrivacyDevice) => ({
    label: "Open Settings",
    onAction: () => onOpenSettings(device),
  });

  return (
    <div role="group" aria-label="Recording sources" className={`rounded-[14px] p-1 ${classes.sources}`}>
      {cameraOnlyAvailable && (
        <SourceRow
          icon={options.screen ? Monitor : MonitorOff}
          label="Screen"
          on={options.screen}
          caption={options.screen ? null : "Recording the camera only"}
          onToggle={() => pick(toggleScreen(options))}
        />
      )}
      <SourceRow
        icon={options.camera ? Video : VideoOff}
        label={sourceLabel(options.camera, options.cameraDevice, cameras, "camera")}
        menuLabel="Camera"
        on={options.camera}
        caption={cameraUnavailableMessage ?? (cameraFilmed ? null : CAMERA_NOT_FILMED)}
        captionAction={privacyBlocked.camera ? openSettings("camera") : null}
        devices={camerasList.devices}
        loading={camerasList.loading}
        hint={continuityHint}
        chosen={options.cameraDevice}
        open={menu === "camera"}
        triggerRef={cameraTrigger}
        menuRef={menuRef}
        menuClassName={classes.deviceMenu}
        onOpen={() => toggleMenu("camera")}
        onPick={(id) => pick(pickCamera(options, id))}
        onToggle={() => pick(pickCamera(options, options.camera ? null : (options.cameraDevice ?? "default")))}
      />
      <SourceRow
        icon={micOn ? Mic : MicOff}
        label={sourceLabel(micOn, options.microphoneDevice, microphones, "microphone")}
        menuLabel="Microphone"
        on={options.microphone}
        caption={microphoneAvailable ? null : microphoneUnavailableMessage}
        captionAction={privacyBlocked.microphone ? openSettings("microphone") : null}
        devices={microphonesList.devices}
        loading={microphonesList.loading}
        hint={continuityHint}
        chosen={options.microphoneDevice}
        open={menu === "microphone"}
        disabled={!microphoneAvailable}
        triggerRef={microphoneTrigger}
        menuRef={menuRef}
        menuClassName={classes.deviceMenu}
        extra={micOn ? <MicMeter deviceId={options.microphoneDevice} /> : null}
        onOpen={() => toggleMenu("microphone")}
        onPick={(id) => pick(pickMicrophone(options, id))}
        onToggle={() =>
          pick(pickMicrophone(options, options.microphone ? null : (options.microphoneDevice ?? "default")))
        }
      />
    </div>
  );
}
