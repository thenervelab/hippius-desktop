"use client";

import type { CaptureDestination, CaptureKind, CaptureOptions } from "@/app/lib/tauri/capture";
import { GLASS_MUTED } from "@/app/lib/capture/glass";
import { GlassMenuHeading, GlassMenuRow } from "@/app/components/capture/GlassMenu";
import { RECORD_COUNTDOWN_OPTIONS, TIMER_OPTIONS } from "./barText";

/** Under "Show a preview in chats" while it is on. */
const CHAT_PREVIEW_NOTE = "Sends a readable preview and the file name with the link.";

/** The bar's Options menu: where captures go, and what each kind of capture does. */
export default function OptionsMenu({
  menuRef,
  kind,
  options,
  destination,
  showClicksAvailable,
  screenshotTimer,
  recordCountdown,
  systemAudioAvailable,
  className,
  onOptions,
}: {
  menuRef: React.RefObject<HTMLDivElement | null>;
  /** Where and how it is drawn (`barClasses`). */
  className: string;
  kind: CaptureKind;
  options: CaptureOptions;
  destination: CaptureDestination | null;
  showClicksAvailable: boolean;
  /** Whether this platform offers the screenshot timer (Rust's `screenshotTimer`). */
  screenshotTimer: boolean;
  /** Whether the recording countdown is offered (Rust's `recordCountdown`). */
  recordCountdown: boolean;
  /** Whether a recording here can carry the computer's sound (Rust's `systemAudio`). */
  systemAudioAvailable: boolean;
  onOptions: (next: CaptureOptions) => void;
}) {
  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label="Capture options"
      className={`overflow-y-auto rounded-panel p-1.5 ${className}`}
    >
      {/* Captures have a drive of their own; where it is changes in Hippius
          (Settings, the Captures page), not per capture here. */}
      <GlassMenuHeading>Save to</GlassMenuHeading>
      <p data-testid="capture-save-to" className={`truncate px-2.5 py-1.5 text-[13px] ${GLASS_MUTED}`}>
        {destination?.displayName ?? "Hippius Captures"}
      </p>

      {kind === "screenshot" ? (
        screenshotTimer && (
          <>
            <GlassMenuHeading>Timer</GlassMenuHeading>
            {TIMER_OPTIONS.map((t) => (
              <GlassMenuRow
                key={t.secs}
                role="menuitemradio"
                checked={options.timerSecs === t.secs}
                onSelect={() => onOptions({ ...options, timerSecs: t.secs })}
              >
                {t.label}
              </GlassMenuRow>
            ))}
          </>
        )
      ) : (
        <>
          {recordCountdown && (
            <>
              <GlassMenuHeading>Recording countdown</GlassMenuHeading>
              {RECORD_COUNTDOWN_OPTIONS.map((t) => (
                <GlassMenuRow
                  key={t.secs}
                  role="menuitemradio"
                  checked={options.recordCountdownSecs === t.secs}
                  onSelect={() => onOptions({ ...options, recordCountdownSecs: t.secs })}
                >
                  {t.label}
                </GlassMenuRow>
              ))}
            </>
          )}
          <GlassMenuHeading>Recording</GlassMenuHeading>
          {/* Off by default, as in Loom: with speakers it records the voice twice. */}
          {systemAudioAvailable && (
            <GlassMenuRow
              role="menuitemcheckbox"
              checked={options.systemAudio}
              onSelect={() => onOptions({ ...options, systemAudio: !options.systemAudio })}
            >
              Record system audio
            </GlassMenuRow>
          )}
          {showClicksAvailable && (
            <GlassMenuRow
              role="menuitemcheckbox"
              checked={options.showClicks}
              onSelect={() => onOptions({ ...options, showClicks: !options.showClicks })}
            >
              Show mouse clicks
            </GlassMenuRow>
          )}
        </>
      )}

      <GlassMenuHeading>After capture</GlassMenuHeading>
      <GlassMenuRow
        role="menuitemcheckbox"
        checked={options.copyLink}
        onSelect={() => onOptions({ ...options, copyLink: !options.copyLink })}
      >
        Copy a share link after capture
      </GlassMenuRow>
      {/* Opens the link it just copied, so only offered while links are made. */}
      {options.copyLink && (
        <GlassMenuRow
          role="menuitemcheckbox"
          checked={options.openLink}
          onSelect={() => onOptions({ ...options, openLink: !options.openLink })}
        >
          Open the link in your browser
        </GlassMenuRow>
      )}
      {/* The same stored choice as Settings' "Show a preview in chats". */}
      <GlassMenuRow
        role="menuitemcheckbox"
        checked={options.chatPreview}
        onSelect={() => onOptions({ ...options, chatPreview: !options.chatPreview })}
      >
        Show a preview in chats
      </GlassMenuRow>
      {/* The preview is the one part of a capture's link that is not
          end-to-end encrypted, so it is said where it is switched on. */}
      {options.chatPreview && (
        <p data-testid="chat-preview-note" className={`pb-1 pl-[34px] pr-2.5 text-[11.5px] leading-snug ${GLASS_MUTED}`}>
          {CHAT_PREVIEW_NOTE}
        </p>
      )}
    </div>
  );
}
