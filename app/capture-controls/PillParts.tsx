"use client";

import type { ReactNode, RefObject } from "react";
import { Mic, MicOff } from "lucide-react";
import type { CaptureDeviceLost, CaptureMicrophoneState } from "@/app/lib/tauri/capture";
import { GLASS_BUTTON } from "@/app/lib/capture/glass";
import { mmss } from "@/app/lib/capture/time";
import type { usePillTips } from "./pillTips";

/**
 * Lit while Rust says the pointer is on it (`usePillTips`): `:hover` never
 * happens in a window that is not key.
 */
const POINTED = "data-[hover=true]:bg-white/10 data-[hover=true]:text-white";
export const ICON_BUTTON = `grid size-7 place-items-center rounded-full ${GLASS_BUTTON} ${POINTED}`;
/** The small button beside the microphone and the camera that opens their menu. */
export const MENU_BUTTON = `grid h-7 w-4 place-items-center rounded-full ${GLASS_BUTTON} ${POINTED}`;

export type PillTipProps = ReturnType<typeof usePillTips>["tipProps"];

/**
 * The time recorded. In a Free plan recording's last minute Rust sends the
 * time left, shown in its place.
 */
export function RecordingClock({ elapsedSecs, remainingSecs, paused }: { elapsedSecs: number; remainingSecs?: number; paused: boolean }) {
  const recorded = `Recording time ${mmss(elapsedSecs)}`;
  const state = paused ? ", paused" : "";
  if (remainingSecs === undefined) {
    return (
      <span
        data-tauri-drag-region
        className="min-w-[3.25rem] font-mono text-sm tabular-nums tracking-tight"
        role="timer"
        aria-label={`${recorded}${state}`}
      >
        {mmss(elapsedSecs)}
      </span>
    );
  }
  return (
    <span
      data-tauri-drag-region
      className="min-w-[3.25rem] whitespace-nowrap font-mono text-sm tabular-nums tracking-tight text-amber-300"
      role="timer"
      aria-label={`${recorded}, ${mmss(remainingSecs)} left${state}`}
    >
      {mmss(remainingSecs)}
      {/* Small, so the pill keeps to its window's width. */}
      <span className="ml-1 font-sans text-[11px] tracking-normal">left</span>
    </span>
  );
}

/**
 * The recording's microphone: a mute button and its menu's where Rust offers
 * them (`mic`), else a status, and Rust's line once it was lost.
 */
export function MicControls({
  mic,
  lost,
  collapsed,
  busy,
  menuOpen,
  menuIcon,
  menuButton,
  tipProps,
  onMute,
  onMenu,
}: {
  mic: CaptureMicrophoneState | null;
  /** The microphone went away mid-recording. */
  lost: CaptureDeviceLost | null;
  /** The pill is folded to its dot and time: a status only. */
  collapsed: boolean;
  busy: boolean;
  menuOpen: boolean;
  /** The chevron for the side the menu opens on. */
  menuIcon: ReactNode;
  menuButton: RefObject<HTMLButtonElement | null>;
  tipProps: PillTipProps;
  onMute: (muted: boolean) => void;
  onMenu: () => void;
}) {
  if (lost) {
    return (
      <MicOff className="size-3.5 text-amber-400" role="img" aria-label={lost.message} {...tipProps("mic-lost", { label: lost.message })} />
    );
  }
  const muted = !!mic?.muted;
  if (mic?.canMute && !collapsed) {
    const label = muted ? "Unmute microphone" : "Mute microphone";
    return (
      <span className="flex items-center">
        <button
          type="button"
          disabled={busy}
          aria-label={label}
          aria-pressed={muted}
          {...tipProps("mute", { label })}
          className={ICON_BUTTON}
          onClick={() => onMute(!muted)}
        >
          {muted ? <MicOff className="size-4 text-drive-danger-solid" /> : <Mic className="size-4" />}
        </button>
        {mic.canSwitch && (
          <button
            ref={menuButton}
            type="button"
            disabled={busy}
            aria-label="Choose a microphone"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            {...tipProps("mic-menu", { label: "Choose a microphone" })}
            className={MENU_BUTTON}
            onClick={onMenu}
          >
            {menuIcon}
          </button>
        )}
      </span>
    );
  }
  const status = muted ? "Microphone muted" : "Recording the microphone";
  const Icon = muted ? MicOff : Mic;
  return (
    <Icon
      className={`size-3.5 ${muted ? "text-drive-danger-solid" : "text-white/60"}`}
      role="img"
      aria-label={status}
      {...tipProps("mic", { label: status })}
    />
  );
}
