"use client";

import { useCallback, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { SKELETON_CLASS } from "@/components/ui/SkeletonLoader";
import {
  acceleratorKeys,
  isMacPlatform,
  recorderKey,
  UNSUPPORTED_SHORTCUT_KEY,
} from "@/app/lib/capture/shortcutLabel";
import ShortcutKeys from "@/app/components/capture/ShortcutKeys";
import { SettingRow } from "./SettingRow";
import {
  addCaptureDesktopShortcut,
  configureCaptureShortcut,
  getCaptureShortcut,
  setCaptureShortcut,
  type CaptureShortcutKind,
  type CaptureShortcutSetting,
  type CaptureShortcutSupport,
} from "@/app/lib/tauri/capture";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { isLinuxPlatform } from "@/app/lib/utils/isMacPlatform";
import { cn } from "@/lib/utils";

const KBD =
  "rounded-md border border-drive-border bg-drive-muted px-2 py-1 font-geist text-body-03 text-drive-text";

/** The shortcut row's rarer actions (Reset, Turn off): text buttons, not filled ones. */
const QUIET = "text-drive-text-muted hover:text-drive-text";

/** Where the keys will be while they are read or the desktop is answering. */
const KEYS_PENDING = `h-7 w-24 rounded-md ${SKELETON_CLASS}`;

/** Each shortcut's row: its name and what it does, in the user's words. */
const COPY: Record<
  CaptureShortcutKind,
  { title: string; does: string; portal: string; commandTestId: string; /** In the Settings search. */ settingId: string }
> = {
  screenshot: {
    title: "Screenshot shortcut",
    does: "From any app, drag over an area to capture it and copy its link.",
    portal:
      "Takes a screenshot from any app and copies its link. Your desktop keeps this shortcut and may ask you to confirm it.",
    commandTestId: "capture-shortcut-command",
    settingId: "shortcut-screenshot",
  },
  record: {
    title: "Recording shortcut",
    does: "From any app, open the capture bar ready to record. Press again to stop.",
    portal: "",
    commandTestId: "record-shortcut-command",
    settingId: "shortcut-record",
  },
};

/**
 * One system-wide shortcut's row: the screenshot one or the Record one.
 * Rust validates, registers and stores each (`capture::shortcut`), refuses
 * one shortcut the other's keys, and says why in its own words; this only
 * records the keys and shows what Rust answered.
 *
 * The row follows Rust's route for that shortcut (`support.via`): the key
 * recorder where Hippius grabs the keys (`plugin`); the desktop's own
 * description and dialog where Wayland's shortcut portal binds it
 * (`portal`, the screenshot shortcut only); and where neither can, Rust's
 * line with the command to bind in the desktop's keyboard settings, which
 * Hippius adds itself on GNOME for the screenshot one (`desktopSettings`).
 */
export default function CaptureShortcutSetting({
  kind,
  support,
}: {
  kind: CaptureShortcutKind;
  /** Rust's route for this shortcut here; null until Rust has answered (the key recorder). */
  support: CaptureShortcutSupport | null;
}) {
  const copy = COPY[kind];
  // Rust's line where Hippius cannot set the shortcut itself (Wayland
  // without the shortcut portal, and the Record shortcut on any Wayland
  // desktop): it replaces the key recorder, which would save a shortcut
  // that never fires.
  const unavailable = support && !support.supported ? support.unavailableMessage : null;
  const desktopCommand = support && !support.supported ? (support.command ?? null) : null;
  const viaPortal = !!support && support.supported && support.via === "portal";
  const [setting, setSetting] = useState<CaptureShortcutSetting | null>(null);
  const [recording, setRecording] = useState(false);
  // The modifiers held so far while recording ("Shift+Command"), drawn live.
  const [held, setHeld] = useState("");
  const [error, setError] = useState<string | null>(null);
  const mac = isMacPlatform();

  const reload = useCallback(() => {
    getCaptureShortcut(kind)
      .then(setSetting)
      .catch(() => setSetting(null));
  }, [kind]);

  useEffect(() => {
    reload();
  }, [reload]);

  const save = useCallback(
    async (accelerator: string | null) => {
      setError(null);
      try {
        await setCaptureShortcut(accelerator, kind);
        reload();
      } catch (e) {
        setError(errorMessage(e));
      }
    },
    [kind, reload],
  );

  // While recording, the next key press with a modifier becomes the shortcut.
  // The modifiers show as they are pressed and released, and a key that
  // cannot be a shortcut says so instead of leaving "Waiting…" up.
  useEffect(() => {
    if (!recording) {
      setHeld("");
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape") {
        setRecording(false);
        return;
      }
      const press = recorderKey(e);
      if (press.kind === "modifiers") {
        setHeld(press.accelerator);
      } else if (press.kind === "unsupported") {
        setError(UNSUPPORTED_SHORTCUT_KEY);
      } else {
        setRecording(false);
        void save(press.accelerator);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      const press = recorderKey(e);
      if (press.kind === "modifiers") setHeld(press.accelerator);
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKeyUp, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKeyUp, true);
    };
  }, [recording, save]);

  // The portal binds in the background and the desktop may ask first: ask
  // Rust again until the desktop has answered (a trigger or a problem).
  const awaitingDesktop = viaPortal && !!setting?.accelerator && !setting.desktopTrigger && !setting.problem;
  useEffect(() => {
    if (!awaitingDesktop) return;
    const timer = window.setInterval(reload, 2000);
    const stop = window.setTimeout(() => window.clearInterval(timer), 60_000);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(stop);
    };
  }, [awaitingDesktop, reload]);

  const run = useCallback(
    async (action: () => Promise<unknown>) => {
      setError(null);
      try {
        await action();
        reload();
      } catch (e) {
        setError(errorMessage(e));
      }
    },
    [reload],
  );

  const alert = (text: string | null | undefined) =>
    text ? (
      <p role="alert" className="mt-1 text-body-03 text-drive-danger">
        {text}
      </p>
    ) : null;

  if (unavailable) {
    return (
      <SettingRow
        group
        settingId={copy.settingId}
        title={copy.title}
        description={unavailable}
        below={
          <>
            {desktopCommand && (
              <code data-testid={copy.commandTestId} className={cn(KBD, "mt-2 block select-all break-all font-mono text-body-04")}>
                {desktopCommand}
              </code>
            )}
            {setting?.addedToDesktop && (
              <p className="mt-2 text-body-03 text-drive-text-muted">
                Added to your desktop&apos;s keyboard shortcuts. Change the keys there.
              </p>
            )}
            {alert(error)}
          </>
        }
        control={
          desktopCommand && (
            <>
              {setting?.addedToDesktop === false && (
                <Button variant="secondary" size="xs" onClick={() => void run(addCaptureDesktopShortcut)}>
                  Add for me
                </Button>
              )}
              <Button
                variant="secondary"
                size="xs"
                onClick={() => void navigator.clipboard?.writeText(desktopCommand).catch(() => undefined)}
              >
                Copy command
              </Button>
            </>
          )
        }
      />
    );
  }

  if (viaPortal) {
    return (
      <SettingRow
        group
        settingId={copy.settingId}
        title={copy.title}
        description={copy.portal || copy.does}
        below={alert(error ?? setting?.problem)}
        control={
          <>
            {!setting ? (
              <span aria-hidden className={KEYS_PENDING} />
            ) : !setting.accelerator ? (
              <span className="text-body-03 text-drive-text-muted">Off</span>
            ) : setting.desktopTrigger ? (
              <span className={KBD}>{setting.desktopTrigger}</span>
            ) : awaitingDesktop ? (
              <span
                role="status"
                aria-label="Waiting for your desktop"
                className={KEYS_PENDING}
              />
            ) : null}
            {setting?.accelerator && setting.canChangeInDesktop && (
              <Button variant="secondary" size="xs" onClick={() => void run(configureCaptureShortcut)}>
                Change
              </Button>
            )}
            {setting && (
              <Button
                variant="ghost"
                size="xs"
                className={QUIET}
                onClick={() => void save(setting.accelerator ? null : setting.defaultAccelerator)}
              >
                {setting.accelerator ? "Turn off" : "Turn on"}
              </Button>
            )}
          </>
        }
      />
    );
  }

  const current = setting?.accelerator ? acceleratorKeys(setting.accelerator, mac) : null;
  // The saved shortcut did not register when the app started (Rust's words,
  // naming another copy of Hippius when that is what holds it). A refusal
  // from a change just made takes its place.
  const problem = recording ? null : (setting?.problem ?? null);
  const isDefault = setting ? setting.accelerator === setting.defaultAccelerator : true;

  const prompt = mac
    ? "Press the new shortcut, with Command, Control or Option. Esc cancels."
    : isLinuxPlatform()
      ? "Press the new shortcut, with Ctrl, Alt or Super. Esc cancels."
      : "Press the new shortcut, with Ctrl, Alt or the Windows key. Esc cancels.";
  const keysShown =
    recording && held ? (
      <span aria-live="polite">
        <ShortcutKeys keys={acceleratorKeys(held, mac)} size="md" />
      </span>
    ) : recording ? (
      <span aria-live="polite" className={`${KBD} animate-pulse motion-reduce:animate-none`}>
        Waiting…
      </span>
    ) : current ? (
      <ShortcutKeys keys={current} size="md" />
    ) : (
      <span className="text-body-03 text-drive-text-muted">Off</span>
    );

  // The keys, then Change at the edge, under each other from row to row; Reset
  // and Turn off stay quiet before them, since they are the rarer choices.
  return (
    <SettingRow
      group
      settingId={copy.settingId}
      title={copy.title}
      description={recording ? prompt : copy.does}
      below={alert(error ?? problem)}
      control={
        <>
          {!recording && !isDefault && (
            <Button variant="ghost" size="xs" className={QUIET} onClick={() => void save(setting?.defaultAccelerator ?? null)}>
              Reset
            </Button>
          )}
          {!recording && current && (
            <Button variant="ghost" size="xs" className={QUIET} onClick={() => void save(null)}>
              Turn off
            </Button>
          )}
          <span className="mx-1">{keysShown}</span>
          <Button
            variant="secondary"
            size="xs"
            onClick={() => {
              setError(null);
              setRecording((r) => !r);
            }}
          >
            {recording ? "Cancel" : "Change"}
          </Button>
        </>
      }
    />
  );
}
