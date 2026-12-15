"use client";

import { useEffect, useState } from "react";
import { useAtomValue } from "jotai";
import { Camera } from "lucide-react";

import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { RecordGlyph } from "@/components/capture/CaptureButtons";
import ShortcutKeys from "@/components/capture/ShortcutKeys";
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

const ITEM_CLASS =
  "flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2 text-[14px] font-medium leading-[18px] tracking-[-0.28px] text-drive-text-menu outline-none transition-colors hover:bg-drive-method-hover focus:bg-drive-method-hover";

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
  const [shortcut, setShortcut] = useState<string[]>([]);

  const shortcutWorks = surfaces
    ? surfaces.shortcut.supported && surfaces.shortcut.via === "plugin"
    : true;

  useEffect(() => {
    if (!SCREEN_CAPTURE_ENABLED || !supported || !shortcutWorks) {
      setShortcut([]);
      return;
    }
    getCaptureShortcut()
      .then((s) =>
        setShortcut(s.accelerator ? acceleratorKeys(s.accelerator, isMacPlatform()) : []),
      )
      .catch(() => setShortcut([]));
  }, [supported, shortcutWorks]);

  if (!SCREEN_CAPTURE_ENABLED || !supported) return null;

  const recordDisabled = record.state === "disabled";

  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel>Capture</DropdownMenuLabel>
      {record.state !== "hidden" && (
        <DropdownMenuItem
          className={cn(ITEM_CLASS, recordDisabled && "cursor-not-allowed opacity-50 hover:bg-transparent")}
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
          <RecordGlyph className="size-4" />
          Record screen
        </DropdownMenuItem>
      )}
      <DropdownMenuItem className={ITEM_CLASS} onSelect={() => void startCapture("screenshot")}>
        <Camera aria-hidden className="size-4 shrink-0" strokeWidth={1.5} />
        <span className="flex-1">Take screenshot</span>
        <ShortcutKeys keys={shortcut} />
      </DropdownMenuItem>
    </>
  );
}
