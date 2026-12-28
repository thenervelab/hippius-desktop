"use client";

import { useEffect, useState } from "react";
import { useAtomValue } from "jotai";
import { Camera } from "lucide-react";

import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { RecordGlyph } from "@/app/components/capture/CaptureButtons";
import { SCREEN_CAPTURE_ENABLED } from "@/app/lib/featureFlags";
import {
  captureSupportedAtom,
  captureSurfacesAtom,
} from "@/app/lib/capture/captureFlow";
import { useRecordAvailability } from "@/app/lib/capture/recordAvailability";
import { acceleratorKeys, isMacPlatform } from "@/app/lib/capture/shortcutLabel";
import { useStartCapture } from "@/app/lib/capture/useStartCapture";
import { getCaptureShortcut } from "@/app/lib/tauri/capture";
import { cn } from "@/app/lib/utils";

interface Shortcuts {
  screenshot: string[];
  recording: string[];
}
const NO_SHORTCUTS: Shortcuts = { screenshot: [], recording: [] };

/**
 * The keys at the end of a row. In the system's own font: Geist draws ⇧ ⌘ ⌥ ⌃
 * too small and thin to read.
 */
function Shortcut({ keys }: { keys: string[] }) {
  if (keys.length === 0) return null;
  return (
    <kbd
      aria-label={`Shortcut ${keys.join(" ")}`}
      className="font-[system-ui,-apple-system,'Segoe_UI',sans-serif] text-[12px] font-medium tracking-[1px] text-drive-text-subtle"
    >
      {keys.join("")}
    </kbd>
  );
}

/**
 * The CAPTURE group of the sidebar's New menu: Record screen and Take
 * screenshot. Renders nothing (not even its divider) where this platform
 * cannot capture, the same gate the Drive toolbar's capture buttons use, and
 * both items open the capture bar on their kind through `useStartCapture`.
 *
 * Record follows `useRecordAvailability`: absent where recording does not
 * exist, dimmed with Rust's reason where it exists but is unavailable. The
 * screenshot shortcut's keys show only where Hippius itself holds them.
 */
export default function NewMenuCapture() {
  const supported = useAtomValue(captureSupportedAtom);
  const surfaces = useAtomValue(captureSurfacesAtom);
  const record = useRecordAvailability();
  const startCapture = useStartCapture();
  const [shortcuts, setShortcuts] = useState<Shortcuts>(NO_SHORTCUTS);

  // Shown only where Hippius itself holds the keys.
  const works = (setting: { supported: boolean; via: string | null } | undefined) =>
    surfaces ? Boolean(setting?.supported && setting.via === "plugin") : true;
  const screenshotWorks = works(surfaces?.shortcut);
  const recordWorks = works(surfaces?.recordShortcut);

  useEffect(() => {
    if (!SCREEN_CAPTURE_ENABLED || !supported) {
      setShortcuts(NO_SHORTCUTS);
      return;
    }
    let cancelled = false;
    const read = async (kind: "record" | "screenshot", shown: boolean): Promise<string[]> => {
      if (!shown) return [];
      try {
        const { accelerator } = await getCaptureShortcut(kind);
        return accelerator ? acceleratorKeys(accelerator, isMacPlatform()) : [];
      } catch {
        return [];
      }
    };
    void Promise.all([read("screenshot", screenshotWorks), read("record", recordWorks)]).then(
      ([screenshot, recording]) => {
        if (!cancelled) setShortcuts({ screenshot, recording });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [supported, screenshotWorks, recordWorks]);

  if (!SCREEN_CAPTURE_ENABLED || !supported) return null;

  const recordDisabled = record.state === "disabled";

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Capture</DropdownMenuLabel>
      {record.state !== "hidden" && (
        <DropdownMenuItem
          className={cn(recordDisabled && "cursor-not-allowed opacity-50")}
          aria-disabled={recordDisabled || undefined}
          title={record.state === "disabled" ? record.reason : undefined}
          onSelect={(event) => {
            if (recordDisabled) {
              event.preventDefault();
              return;
            }
            void startCapture("recording");
          }}
        >
          {/* The same record mark as the toolbar's Record button. */}
          <RecordGlyph className="size-4" />
          <span className="flex-1">Record screen</span>
          <Shortcut keys={shortcuts.recording} />
        </DropdownMenuItem>
      )}
      <DropdownMenuItem onSelect={() => void startCapture("screenshot")}>
        <Camera aria-hidden className="size-4 shrink-0" />
        <span className="flex-1">Take screenshot</span>
        <Shortcut keys={shortcuts.screenshot} />
      </DropdownMenuItem>
    </>
  );
}
