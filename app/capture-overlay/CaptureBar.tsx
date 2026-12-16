"use client";

import { useState } from "react";
import { ChevronDown, LayoutGrid, X } from "lucide-react";
import {
  openCapturePrivacySettings,
  saveCaptureOptions,
  upgradeFromRecordingLimit,
  type CaptureDestination,
  type CaptureKind,
  type CaptureMode,
  type CaptureOptions,
  type CapturePrivacyDevice,
  type CaptureSavedOptions,
  type ShareTab,
} from "@/app/lib/tauri/capture";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { freePlanBarLine, useFreePlanNotice } from "@/app/lib/capture/freePlanNotice";
import { planAllowsCapture, useCapturePlan } from "@/app/lib/capture/capturePlan";
import { GLASS_BUTTON, GLASS_PRIMARY } from "@/app/lib/capture/glass";
import { useBarTooltip } from "@/app/components/capture/BarTooltip";
import { barClasses, type BarLayout } from "./barLayout";
import { barGroups, changedOptions, chooseLabel, confirmLabel, shareTabFor, type BarMode, type OfferedModes } from "./barText";
import ModeGroup from "./ModeGroup";
import OptionsMenu from "./OptionsMenu";
import PlanStatusLine, { PLAN_STATUS_ID } from "./PlanStatusLine";
import SourcesPanel from "./SourcesPanel";
import { useBarMenu } from "./useBarMenu";

/**
 * The capture bar: the macOS ⌘⇧5-style toolbar at the bottom of the display
 * the pointer was on. Six modes, an Options menu and the Capture / Record
 * button. It draws and reports; Rust decides what each choice means.
 *
 * Dark glass whatever the app's theme, as macOS draws its own: it sits over
 * other apps' windows, not over Hippius.
 *
 * Keyboard: the modes are two radio groups (arrows move and pick), and a
 * menu, while open, owns the keyboard (`useBarMenu`).
 */

/** No device blocked by the system's privacy settings (every system but Windows). */
const NOTHING_BLOCKED = { microphone: false, camera: false } as const;

interface Props {
  kind: CaptureKind;
  mode: CaptureMode;
  options: CaptureOptions;
  destination: CaptureDestination | null;
  recordingAvailable: boolean;
  /** Why the Record modes are shown disabled (`disabledRecordingNote`); null shows them normally or not at all. */
  recordingNote?: string | null;
  microphoneAvailable: boolean;
  /** Rust's line for why the microphone is off here (`microphoneUnavailableMessage`). */
  microphoneUnavailableMessage?: string | null;
  /** Rust's line for why the camera cannot open (`cameraUnavailableMessage`); none when left out. */
  cameraUnavailableMessage?: string | null;
  /** Devices Windows' privacy settings block (`privacyBlocked`); none when left out. */
  privacyBlocked?: { microphone: boolean; camera: boolean };
  /** Rust's iPhone checklist for the device menus (`continuityHint`); none when left out. */
  continuityHint?: string | null;
  showClicksAvailable: boolean;
  /** The modes each kind may offer (Rust's `modes`); every mode when left out. */
  modes?: OfferedModes;
  /** Whether the screenshot timer is offered (Rust's `screenshotTimer`); offered when left out. */
  screenshotTimer?: boolean;
  /** Whether the recording countdown is offered (Rust's `recordCountdown`); offered when left out. */
  recordCountdown?: boolean;
  /**
   * Whether "Choose window…" / "Choose screen…" is offered; offered when left
   * out. Not in the panel, where the desktop's own dialog is the list.
   */
  chooseAvailable?: boolean;
  /** Whether "Record system audio" is offered (Rust's `systemAudio`); offered when left out. */
  systemAudioAvailable?: boolean;
  /** On a full-screen overlay (left out) or alone in Wayland's fitted panel (`barLayout`). */
  layout?: BarLayout;
  /** Camera only (the Screen switch) can be recorded here. */
  cameraOnlyAvailable: boolean;
  /** Whether the camera, if on, is in the video for this mode. */
  cameraFilmed: boolean;
  hint: string;
  /** "Return" on a Mac, "Enter" elsewhere, for the hint and the tooltips. */
  enterKey?: string;
  /** Recording the camera alone: no area, window or screen to choose. */
  cameraOnly: boolean;
  onMode: (kind: CaptureKind, mode: CaptureMode) => void;
  /** Open "Choose what to share" on this tab. */
  onChoose: (tab: ShareTab) => void;
  onConfirm: () => void;
  onCancel: () => void;
  /** What Rust stored, with the countdown and whether the camera is filmed for the mode chosen now. */
  onOptionsSaved: (saved: CaptureSavedOptions) => void;
  /** Something the bar did failed: the line to show in place of the hint. Null takes an earlier one away. */
  onNotice: (line: string | null) => void;
}

const SAVE_FAILED = "Couldn't save that change. Try again.";

export default function CaptureBar(props: Props) {
  const { kind, mode, options, destination, hint } = props;
  const layout = props.layout ?? "overlay";
  const classes = barClasses(layout);
  // In the panel the bar's empty parts move the window, as its title bar would.
  const dragRegion = layout === "panel" ? { "data-tauri-drag-region": true } : {};
  const { menu, setMenu, menuRef, optionsTrigger, cameraTrigger, microphoneTrigger } = useBarMenu();
  const { tipProps, tooltip } = useBarTooltip();
  const freePlan = useFreePlanNotice();
  // Rust's plan read for this capture: until it says ready, nothing can be
  // captured, and a refusal says why with its way out.
  const plan = useCapturePlan();
  const planReady = planAllowsCapture(plan.status);
  // Why a disabled mode cannot be picked, shown in place of the hint once one is clicked.
  const [modeNote, setModeNote] = useState<string | null>(null);
  const fail = (line: string) => {
    setModeNote(null);
    props.onNotice(line);
  };

  // Sends only what the control changed: the bar's copy of the rest may be
  // older than a save made in Settings.
  const saveOptions = (next: CaptureOptions) => {
    props.onNotice(null);
    void saveCaptureOptions(changedOptions(options, next)).then(props.onOptionsSaved, () => fail(SAVE_FAILED));
  };
  const openSettings = (device: CapturePrivacyDevice) =>
    void openCapturePrivacySettings(device).catch((error) => fail(errorMessage(error)));
  const upgrade = () => void upgradeFromRecordingLimit().catch((error) => fail(errorMessage(error)));

  const groups = barGroups(props.recordingAvailable, props.recordingNote ?? null, props.modes);
  const isActive = (entry: BarMode) =>
    entry.kind === kind && entry.mode === mode && !(props.cameraOnly && entry.kind === "recording");
  const pickMode = (entry: BarMode) => {
    // A disabled Record mode puts its reason on the hint line, where it is
    // read out, instead of switching.
    if (entry.unavailable) {
      setModeNote(entry.unavailable);
      return;
    }
    setModeNote(null);
    // Picking what to record brings the screen back.
    if (props.cameraOnly && entry.kind === "recording") saveOptions({ ...options, screen: true });
    props.onMode(entry.kind, entry.mode);
  };

  const confirmTip = tipProps("confirm", { label: confirmLabel(kind), detail: `Press ${props.enterKey ?? "Return"}` });

  return (
    <div
      data-capture-bar
      className={classes.column}
      // The bar is a control, not part of the selection surface under it.
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onPointerMove={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
    >
      {/* Polite: a refusal ("Drag to choose an area first") replaces the
          hint, and a screen reader should hear it. */}
      <p {...dragRegion} role="status" aria-live="polite" className="rounded-full bg-black/70 px-3.5 py-1.5 text-[13px] text-white/90 shadow-lg">
        {modeNote ?? hint}
      </p>
      {kind === "recording" && (
        <SourcesPanel
          options={options}
          microphoneAvailable={props.microphoneAvailable}
          microphoneUnavailableMessage={props.microphoneUnavailableMessage ?? null}
          cameraUnavailableMessage={props.cameraUnavailableMessage ?? null}
          privacyBlocked={props.privacyBlocked ?? NOTHING_BLOCKED}
          classes={classes}
          continuityHint={props.continuityHint ?? null}
          cameraOnlyAvailable={props.cameraOnlyAvailable}
          cameraFilmed={props.cameraFilmed}
          menu={menu}
          cameraTrigger={cameraTrigger}
          microphoneTrigger={microphoneTrigger}
          menuRef={menuRef}
          onMenu={setMenu}
          onOptions={saveOptions}
          onOpenSettings={openSettings}
        />
      )}
      <div {...dragRegion} role="toolbar" aria-label="Capture" className={`flex items-center gap-1 rounded-[14px] p-1.5 ${classes.toolbar}`}>
        <button
          type="button"
          aria-label="Close"
          {...tipProps("close", { label: "Close", detail: "Press Esc" })}
          onClick={props.onCancel}
          className={`grid size-7 place-items-center rounded-full ${GLASS_BUTTON}`}
        >
          <X aria-hidden className="size-4" />
        </button>
        {groups.map((group) => (
          <div key={group[0].kind} className="flex items-center">
            <span aria-hidden className="mx-1.5 h-6 w-px bg-white/15" />
            <ModeGroup
              entries={group}
              label={group[0].kind === "recording" ? "Record" : "Screenshot"}
              isActive={isActive}
              onPick={pickMode}
              tipProps={tipProps}
            />
          </div>
        ))}
        <span aria-hidden className="mx-1.5 h-6 w-px bg-white/15" />
        {!props.cameraOnly && (props.chooseAvailable ?? true) && (
          <button
            type="button"
            aria-haspopup="dialog"
            {...tipProps("choose", { label: "Pick a window or screen from a list" })}
            onClick={() => {
              setMenu(null);
              props.onChoose(shareTabFor(mode));
            }}
            className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 text-[13px] ${GLASS_BUTTON}`}
          >
            <LayoutGrid aria-hidden className="size-3.5" />
            {chooseLabel(mode)}
          </button>
        )}
        <div className="relative">
          <button
            ref={optionsTrigger}
            type="button"
            aria-haspopup="menu"
            aria-expanded={menu === "options"}
            onClick={() => setMenu((m) => (m === "options" ? null : "options"))}
            className={`flex h-9 items-center gap-1 rounded-lg px-2.5 text-[13px] ${GLASS_BUTTON}`}
          >
            Options
            <ChevronDown aria-hidden className="size-3.5" />
          </button>
          {menu === "options" && (
            <OptionsMenu
              menuRef={menuRef}
              className={classes.optionsMenu}
              kind={kind}
              options={options}
              destination={destination}
              showClicksAvailable={props.showClicksAvailable}
              screenshotTimer={props.screenshotTimer ?? true}
              recordCountdown={props.recordCountdown ?? true}
              systemAudioAvailable={props.systemAudioAvailable ?? true}
              onOptions={saveOptions}
            />
          )}
        </div>
        <button
          type="button"
          onClick={props.onConfirm}
          disabled={!planReady}
          {...confirmTip}
          // While the plan is unknown the button is disabled (no hover), and
          // the line under the bar says why.
          aria-describedby={planReady ? confirmTip["aria-describedby"] : PLAN_STATUS_ID}
          className={`ml-1 h-9 rounded-[9px] px-4 text-[13px] shadow-[0_1px_0_rgba(255,255,255,0.15)_inset] ${GLASS_PRIMARY}`}
        >
          {confirmLabel(kind)}
        </button>
      </div>
      {!planReady && <PlanStatusLine plan={plan} dragRegion={dragRegion} className={classes.line} onUpgrade={upgrade} />}
      {/* Free plan only, said before anything is captured rather than found
          on the file afterwards. Rust decides who is on it. */}
      {planReady && freePlan && (
        <p
          {...dragRegion}
          data-testid="capture-free-plan"
          className={`${classes.line} rounded-field bg-black/60 px-3 py-1 text-center text-[12px] text-white/75 shadow-lg`}
        >
          {freePlanBarLine(freePlan, props.recordingAvailable)}
        </p>
      )}
      {tooltip}
    </div>
  );
}
