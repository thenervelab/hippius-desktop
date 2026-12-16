"use client";

import { useEffect, useId, useRef, useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Loader } from "lucide-react";
import type { SaveMode } from "@/app/lib/tauri/captureEditor";
import { FOCUS } from "./EditorToolbar";

const BUTTON = `flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-field px-4 text-[13px] font-medium disabled:opacity-50 ${FOCUS}`;
export const SECONDARY = `${BUTTON} border border-drive-border bg-drive-raised text-drive-text hover:bg-drive-row-active`;
export const PRIMARY = `${BUTTON} bg-drive-accent text-drive-on-accent hover:bg-drive-accent/90`;
// `color-scheme` too: the native radio and checkbox read it, not the class.
const PANEL =
  "dark [color-scheme:dark] fixed left-1/2 top-1/2 z-[1002] w-[min(26rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 rounded-card border border-drive-border bg-drive-overlay p-5 text-drive-text shadow-overlay focus:outline-none";
const SCRIM = "dark fixed inset-0 z-[1001] bg-drive-backdrop";

/**
 * "Save…": save a copy (the default, first) or replace the original, and
 * whether to stop asking. The descriptions are Rust's sentences, so the
 * warning about a public link is said only when the file has one. It opens
 * on `initialMode`: a copy from the main button, or the way the user picked
 * in the Save menu.
 */
export function SaveDialog({
  open,
  fileName,
  copyNote,
  replaceNote,
  busy,
  error,
  onCancel,
  onSave,
  initialMode = "copy",
}: {
  open: boolean;
  initialMode?: SaveMode;
  fileName: string;
  copyNote: string;
  replaceNote: string;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onSave: (mode: SaveMode, remember: boolean) => void;
}) {
  const [mode, setMode] = useState<SaveMode>("copy");
  const [remember, setRemember] = useState(false);
  const radios = useRef<Partial<Record<SaveMode, HTMLInputElement | null>>>({});
  // The file being saved describes the dialog to a screen reader.
  const fileNameId = useId();

  // Every opening starts on the choice it was opened for (the safe one
  // unless the user picked Replace), unremembered.
  useEffect(() => {
    if (open) {
      setMode(initialMode);
      setRemember(false);
    }
  }, [open, initialMode]);

  const option = (value: SaveMode, title: string, note: string) => (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-panel border p-3 transition-colors motion-reduce:transition-none ${
        mode === value ? "border-drive-accent bg-drive-accent/10" : "border-drive-border hover:bg-drive-raised"
      }`}
    >
      <input
        ref={(el) => {
          radios.current[value] = el;
        }}
        type="radio"
        name="editor-save-mode"
        value={value}
        checked={mode === value}
        onChange={() => setMode(value)}
        className="mt-0.5 size-4 shrink-0 accent-drive-accent"
      />
      <span className="min-w-0">
        <span className="block text-[14px] font-medium">{title}</span>
        <span className="mt-0.5 block break-words text-[12.5px] leading-snug text-drive-text-muted">{note}</span>
      </span>
    </label>
  );

  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className={SCRIM} />
        <Dialog.Content
          className={PANEL}
          aria-describedby={fileNameId}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            radios.current[initialMode]?.focus();
          }}
        >
          <Dialog.Title className="text-[16px] font-semibold">Save your edits</Dialog.Title>
          <p id={fileNameId} className="mt-1 truncate text-[13px] text-drive-text-muted" title={fileName}>
            {fileName}
          </p>
          <form
            className="mt-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!busy) onSave(mode, remember);
            }}
          >
            <fieldset className="flex flex-col gap-2">
              <legend className="sr-only">How to save</legend>
              {option("copy", "Save as a copy", copyNote)}
              {option("replace", "Replace the original", replaceNote)}
            </fieldset>
            <label className="mt-4 flex cursor-pointer items-center gap-2 text-[13px] text-drive-text-muted">
              <input
                type="checkbox"
                checked={remember}
                onChange={(e) => setRemember(e.target.checked)}
                className="size-4 accent-drive-accent"
              />
              Remember my choice
            </label>
            {remember && (
              <p className="mt-1 pl-6 text-[12px] text-drive-text-subtle">You can change this in Settings, under Screenshots &amp; Recording.</p>
            )}
            {error && (
              <p role="alert" className="mt-3 text-[13px] text-drive-danger">
                {error}
              </p>
            )}
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button type="button" onClick={onCancel} disabled={busy} className={SECONDARY}>
                Cancel
              </button>
              <button type="submit" disabled={busy} className={PRIMARY}>
                {busy && <Loader aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />}
                {mode === "copy" ? "Save copy" : "Replace"}
              </button>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/**
 * Leaving with edits: "Keep editing" is the default and has focus, so a
 * stray Return never throws the work away.
 */
export function DiscardDialog({ open, onKeep, onDiscard }: { open: boolean; onKeep: () => void; onDiscard: () => void }) {
  const keep = useRef<HTMLButtonElement | null>(null);
  return (
    <Dialog.Root open={open} onOpenChange={(next) => !next && onKeep()}>
      <Dialog.Portal>
        <Dialog.Overlay className={SCRIM} />
        <Dialog.Content
          role="alertdialog"
          className={PANEL}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            keep.current?.focus();
          }}
        >
          <Dialog.Title className="text-[16px] font-semibold">Discard changes?</Dialog.Title>
          <Dialog.Description className="mt-1 text-[13px] text-drive-text-muted">Your edits will be lost. The picture stays as it was.</Dialog.Description>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <button ref={keep} type="button" onClick={onKeep} className={SECONDARY}>
              Keep editing
            </button>
            <button type="button" onClick={onDiscard} className={`${BUTTON} bg-drive-danger-fill text-drive-text hover:bg-drive-danger-fill/90`}>
              Discard
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
