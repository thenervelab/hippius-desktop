"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { getCaptureOptions, setCaptureOptions, type CaptureOptions } from "@/app/lib/tauri/capture";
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

/** The capture options as read from Rust, and the one way to change them. */
export interface CaptureChoices {
  /** Null until read, and when they could not be (`failed`). */
  options: Choices | null;
  failed: boolean;
  /** Reads them again, after a failure. */
  retry: () => void;
  change: (patch: Partial<Choices>) => Promise<void>;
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
 * Each change reads the options fresh before writing them back, so a choice
 * made on the bar meanwhile (a microphone, the camera) is not overwritten.
 */
export function useCaptureChoices(): CaptureChoices {
  const [options, setOptions] = useState<Choices | null>(null);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);

  const load = useCallback(() => {
    setFailed(false);
    getCaptureOptions()
      .then((o) => alive.current && setOptions(o))
      .catch(() => alive.current && setFailed(true));
  }, []);

  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const change = async (patch: Partial<Choices>) => {
    const before = options;
    if (before) setOptions({ ...before, ...patch });
    try {
      const fresh = await getCaptureOptions();
      setOptions(await setCaptureOptions({ ...fresh, ...patch }));
    } catch (e) {
      setOptions(before);
      toast.error(errorMessage(e));
    }
  };

  return { options, failed, retry: load, change };
}
