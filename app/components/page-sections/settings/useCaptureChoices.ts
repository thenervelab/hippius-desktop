"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import {
  getCaptureOptions,
  isNewerSave,
  saveCaptureOptions,
  type CaptureOptions,
  type CaptureSavedOptions,
} from "@/app/lib/tauri/capture";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";
import { errorMessage } from "@/app/lib/utils/errorUtils";

type Choices = Pick<
  CaptureOptions,
  | "copyLink"
  | "openLink"
  | "chatPreview"
  | "linkInsights"
  | "recordCountdownSecs"
  | "systemAudio"
  | "desktopCopy"
  | "desktopCopyRecordings"
  | "linkExpiry"
  | "defaultLinkExpiry"
>;

type ChoicesPatch = Partial<Omit<Choices, "defaultLinkExpiry">>;

/** The capture options as read from Rust, and the one way to change them. */
export interface CaptureChoices {
  /** Null until read, and when they could not be (`failed`). */
  options: Choices | null;
  failed: boolean;
  /** Reads them again, after a failure. */
  retry: () => void;
  /** Saves only `patch`; the default lifetime is Rust's and never sent. */
  change: (patch: ChoicesPatch) => Promise<void>;
}

/**
 * The capture bar's own options that carry over from one capture to the
 * next, offered in Settings as well: copying a share link after a capture,
 * opening it, how long links last, a preview in chats, tracking, a copy on
 * the Desktop, the recording countdown and the computer's sound. Rust keeps
 * them (`capture_get_options` / `capture_set_options`, the same device-wide
 * options the bar's Options menu saves) and snaps every value to what it
 * allows; this only reads and writes them. Read once for a whole section, so
 * its groups share one copy.
 *
 * Each change sends only what it changes; Rust keeps the rest as stored, so
 * a choice made on the bar meanwhile (a microphone, the camera) is kept.
 * Every save, here or on the bar, comes back as `capture_options_changed`;
 * the copy shown is the newest save (`isNewerSave`), whichever of a reply and
 * an event arrives last.
 */
export function useCaptureChoices(): CaptureChoices {
  const [options, setOptions] = useState<Choices | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  const shownSeq = useRef(0);

  const applySaved = useCallback((saved: CaptureSavedOptions) => {
    if (!isNewerSave(shownSeq.current, saved)) return;
    shownSeq.current = saved.seq;
    setOptions(saved.options);
  }, []);

  const load = useCallback(() => {
    setFailed(false);
    getCaptureOptions()
      // A save announced while this was read is newer than the read.
      .then((o) => alive.current && shownSeq.current === 0 && setOptions(o))
      .catch(() => alive.current && shownSeq.current === 0 && setFailed(true));
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    const stop = onTauriEvent<CaptureSavedOptions>("capture_options_changed", (e) => applySaved(e.payload));
    return () => {
      alive.current = false;
      stop();
    };
  }, [load, applySaved]);

  const change = async (patch: ChoicesPatch) => {
    const before = options;
    if (before) setOptions({ ...before, ...patch });
    try {
      applySaved(await saveCaptureOptions(patch));
    } catch (e) {
      setOptions(before);
      toast.error(errorMessage(e));
    }
  };

  return { options, failed, retry: load, change };
}
