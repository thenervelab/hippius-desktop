"use client";

import React, { useCallback, useEffect, useId, useRef, useState } from "react";

const SPLIT_TEXT =
  "Files over 8 MB are split into 8 MB parts. Each part is encrypted, broken into shards and spread across many storage nodes, so no single node holds your file.";
const PARTS_TEXT =
  "Each part has its own Arion Hash you can look up on the File Tracker.";
const SINGLE_TEXT =
  "Your file is encrypted, broken into shards and spread across many storage nodes. Its Arion Hash lets you look it up on the File Tracker.";

/** How long the explanation waits after the pointer leaves, so it can move onto it. */
export const INFO_CLOSE_DELAY_MS = 150;

/**
 * The "i" beside the Arion Hash label: how the file is stored.
 *
 * Opens on hover and on keyboard focus, and closes shortly after the pointer
 * leaves both the icon and the explanation. A click pins it open (a second
 * click unpins and closes); Escape and a click outside always close it.
 */
const ArionHashInfo: React.FC<{ inParts: boolean }> = ({ inParts }) => {
  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Escape hands focus back to the icon; that focus must not reopen it.
  const refocusing = useRef(false);
  const panelId = useId();

  const cancelClose = useCallback(() => {
    if (closeTimer.current) {
      clearTimeout(closeTimer.current);
      closeTimer.current = null;
    }
  }, []);

  const close = useCallback(() => {
    cancelClose();
    setOpen(false);
    setPinned(false);
  }, [cancelClose]);

  const show = useCallback(() => {
    cancelClose();
    setOpen(true);
  }, [cancelClose]);

  const closeSoon = useCallback(() => {
    if (pinned) return;
    cancelClose();
    closeTimer.current = setTimeout(() => {
      closeTimer.current = null;
      setOpen(false);
    }, INFO_CLOSE_DELAY_MS);
  }, [pinned, cancelClose]);

  useEffect(() => cancelClose, [cancelClose]);

  useEffect(() => {
    if (!open) return;
    // Capture phase on the window, so this Escape closes only the
    // explanation and not the dialog around it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      close();
      refocusing.current = true;
      buttonRef.current?.focus();
      refocusing.current = false;
    };
    const onPointer = (e: MouseEvent | TouchEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) close();
    };
    window.addEventListener("keydown", onKey, true);
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("touchstart", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("touchstart", onPointer);
    };
  }, [open, close]);

  const onClick = () => {
    if (pinned) {
      close();
    } else {
      cancelClose();
      setPinned(true);
      setOpen(true);
    }
  };

  const onBlur = (e: React.FocusEvent) => {
    if (pinned) return;
    if (wrapRef.current?.contains(e.relatedTarget as Node)) return;
    closeSoon();
  };

  return (
    // Not `relative`: the explanation is placed against the Arion Hash
    // block, above it, so it spans its width and is never cut off by the dialog's end.
    <span
      ref={wrapRef}
      className="inline-flex"
      onMouseEnter={show}
      onMouseLeave={closeSoon}
    >
      <button
        ref={buttonRef}
        type="button"
        aria-label="How your file is stored"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onClick}
        onFocus={() => {
          if (!refocusing.current) show();
        }}
        onBlur={onBlur}
        className="relative flex size-[14px] items-center justify-center rounded-full border border-drive-text-subtle text-[9px] font-semibold leading-none text-drive-text-muted before:absolute before:-inset-[6px] before:content-[''] hover:border-drive-accent hover:text-drive-accent focus-visible:border-drive-accent focus-visible:text-drive-accent focus-visible:outline-none"
      >
        i
      </button>
      {open ? (
        <span
          id={panelId}
          role="dialog"
          aria-label="How your file is stored"
          onMouseEnter={show}
          onMouseLeave={closeSoon}
          className="absolute bottom-full left-0 right-0 mb-1 z-20 flex flex-col gap-2 rounded-lg border border-drive-border bg-drive-overlay px-3 py-2.5 text-body-04 normal-case text-drive-text-muted shadow-overlay"
        >
          {inParts ? (
            <>
              <span>{SPLIT_TEXT}</span>
              <span>{PARTS_TEXT}</span>
            </>
          ) : (
            <span>{SINGLE_TEXT}</span>
          )}
        </span>
      ) : null}
    </span>
  );
};

export default ArionHashInfo;
