"use client";

// "Share a drive" from Shared with Me: pick one of your own drives, then
// Continue opens the same Share dialog as "Share drive..." in that drive's
// menu. This dialog only chooses; everything about sharing stays in the
// Share dialog, and the host closes this one before opening that one, so
// there is never a dialog over a dialog.
//
// States besides loading:
// - drives, on a plan that shares: the list, and Continue, with New drive
//   above the list on the row the search field takes past six drives (so it
//   never scrolls out of view), dropping under the search at full width in
//   a narrow window;
// - drives, on Free or Starter (Rust's `canShareDrives`): the upgrade card
//   above the list, whose Upgrade plan takes the place of Continue;
// - no drives of your own: a line saying so, and New drive as the main
//   action on a plan that shares (the upgrade card otherwise).
//
// New drive is a second step in this same dialog, never a dialog on top of
// it: a name field, Back (or Escape) to the list, and Create drive, which
// makes the drive on Hippius with no folder on this computer and goes on to
// its Share dialog just as Continue does. Nobody is asked to sync a folder
// to share one; the drive can be synced from its menu later.

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowLeft, Plus } from "lucide-react";

import { cn } from "@/lib/utils";
import { Button, Icons, SearchInput, Skeleton } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";
import { Input } from "@/components/ui/input";
import type { DriveSharing } from "@/app/lib/hooks/useOwnedDriveSharing";
import { NotEntitledNotice } from "../share-dialog/SectionNoticeView";
import type { SharingGate } from "../share-dialog/shareDialogState";
import {
  PICKER_SEARCH_THRESHOLD,
  driveSharingMeta,
  filterDrives,
  selectedDrive,
  type ShareableDrive,
} from "./shareDrivePickerState";
import type { NewDriveStep } from "./useNewDriveStep";

export const SHARE_DRIVE_PICKER_TITLE = "Share a drive";
export const SHARE_DRIVE_PICKER_SUBTITLE = "Choose which of your drives to share";
export const NO_DRIVE_TITLE = "You don't have a drive yet";
export const NO_DRIVE_BODY = "Make one here, then choose who to share it with.";
export const NEW_DRIVE_LABEL = "New drive";
export const NEW_DRIVE_SUBTITLE = "Give it a name. You'll choose who to share it with next.";
export const NEW_DRIVE_NOTE =
  "It lives on Hippius, not on this computer. You can sync it to a folder later from its menu.";
export const CREATE_DRIVE_LABEL = "Create drive";

export interface ShareDrivePickerProps {
  /** This account's own drives. Never a drive shared with it. */
  drives: readonly ShareableDrive[];
  /** Whether each drive is shared, by label (`useOwnedDriveSharing`). */
  sharingByLabel: ReadonlyMap<string, DriveSharing>;
  /** The drive list has not come back yet. */
  loading: boolean;
  /** This account's plan, as the Share dialog reads it for its own drive. */
  gate: SharingGate;
  onClose: () => void;
  onContinue: (_drive: ShareableDrive) => void;
  onUpgrade: () => void;
  /** The New drive step (`useNewDriveStep`). Without it, no New drive. */
  newDrive?: NewDriveStep;
}

export default function ShareDrivePicker({
  drives,
  sharingByLabel,
  loading,
  gate,
  onClose,
  onContinue,
  onUpgrade,
  newDrive,
}: ShareDrivePickerProps) {
  const [query, setQuery] = useState("");
  const [pickedLabel, setPickedLabel] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const newDriveRef = useRef<HTMLButtonElement>(null);
  const nameId = useId();
  const nameErrorId = useId();
  const noteId = useId();

  const settling = loading || gate === "loading";
  const upgrade = gate === "upgrade";
  const empty = !settling && drives.length === 0;
  const searchable = drives.length > PICKER_SEARCH_THRESHOLD;
  // A drive made here goes straight on to its Share dialog, so it is offered
  // only on a plan that shares. With no drives at all it is the footer's
  // main action instead.
  const canCreate = Boolean(newDrive) && !upgrade && !settling;
  const naming = canCreate && Boolean(newDrive?.open);
  const busy = Boolean(newDrive?.busy);

  // Focus follows the step: the name field on the way in, New drive on the
  // way back, so the keyboard is never left on something that went away.
  const wasNaming = useRef(naming);
  useEffect(() => {
    if (naming) nameRef.current?.focus();
    else if (wasNaming.current) newDriveRef.current?.focus();
    wasNaming.current = naming;
  }, [naming]);

  const shown = useMemo(() => filterDrives(drives, query), [drives, query]);
  const selected = selectedDrive(shown, pickedLabel);

  // Arrow keys move the choice, as in any radio group; the chosen drive is
  // the one tab stop.
  const onListKeyDown = (e: React.KeyboardEvent) => {
    if (upgrade || shown.length === 0) return;
    const at = selected ? shown.indexOf(selected) : -1;
    let next = at;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") next = Math.min(shown.length - 1, at + 1);
    else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = Math.max(0, at - 1);
    else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = shown.length - 1;
    else return;
    e.preventDefault();
    setPickedLabel(shown[next].label);
    listRef.current?.querySelectorAll<HTMLElement>('[role="radio"]')[next]?.focus();
  };

  if (naming && newDrive) {
    const error = newDrive.error;
    return (
      <Dialog
        open
        // Nothing closes the dialog while the drive is being made: its Share
        // dialog is on the way.
        onClose={() => {
          if (!busy) onClose();
        }}
        // Escape is a step back to the list, not a way out of the dialog.
        onEscapeKeyDown={(e) => {
          e.preventDefault();
          if (!busy) newDrive.onBack();
        }}
        title={NEW_DRIVE_LABEL}
        subtitle={NEW_DRIVE_SUBTITLE}
      >
        <form
          noValidate
          className="flex min-w-0 shrink-0 flex-col gap-6"
          onSubmit={(e) => {
            e.preventDefault();
            newDrive.onSubmit();
          }}
        >
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={nameId} className="text-sm font-medium text-drive-text">
              Drive name
            </label>
            <Input
              ref={nameRef}
              id={nameId}
              type="text"
              value={newDrive.name}
              onChange={(e) => newDrive.onNameChange(e.target.value)}
              placeholder="e.g. Team projects"
              autoComplete="off"
              spellCheck={false}
              maxLength={200}
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? `${nameErrorId} ${noteId}` : noteId}
              wrapperClassName="min-h-11 py-2.5 sm:min-h-11"
            />
            {error ? (
              <p id={nameErrorId} role="alert" className="break-words text-xs leading-[18px] text-drive-danger">
                {error}
              </p>
            ) : null}
            <p id={noteId} className="text-xs leading-[18px] text-drive-text-muted">
              {NEW_DRIVE_NOTE}
            </p>
          </div>
          <div className="flex items-center justify-end gap-2.5">
            <Button
              type="button"
              variant="secondary"
              size="compact"
              disabled={busy}
              onClick={newDrive.onBack}
            >
              <ArrowLeft aria-hidden className="size-4" />
              Back
            </Button>
            <Button
              type="submit"
              variant="primary"
              size="compact"
              loading={busy}
              disabled={busy || !newDrive.name.trim()}
            >
              {busy ? "Creating drive" : CREATE_DRIVE_LABEL}
            </Button>
          </div>
        </form>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={SHARE_DRIVE_PICKER_TITLE}
      subtitle={SHARE_DRIVE_PICKER_SUBTITLE}
      size="lg"
      // The list's scrollbar lane reaches into the body's side padding.
      bodyClassName="overflow-x-hidden"
      footer={
        <>
          <Button type="button" variant="secondary" size="compact" onClick={onClose}>
            Cancel
          </Button>
          {empty ? (
            canCreate ? (
              <Button ref={newDriveRef} type="button" variant="primary" size="compact" onClick={newDrive?.onOpen}>
                <Plus aria-hidden className="size-4" />
                {NEW_DRIVE_LABEL}
              </Button>
            ) : null
          ) : upgrade ? null : (
            <Button
              type="button"
              variant="primary"
              size="compact"
              disabled={settling || !selected}
              onClick={() => selected && onContinue(selected)}
            >
              Continue
            </Button>
          )}
        </>
      }
    >
      <div className="flex min-w-0 shrink-0 flex-col gap-4">
        {settling ? (
          <div aria-busy="true" aria-label="Loading your drives" className="flex min-w-0 flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} height={44} className="w-full rounded-[8px]" />
            ))}
          </div>
        ) : empty ? (
          <>
            <div className="flex min-w-0 flex-col items-center gap-1 px-2 py-4 text-center">
              <p className="text-sm font-medium text-drive-text">{NO_DRIVE_TITLE}</p>
              {canCreate ? (
                <p className="max-w-[36ch] text-xs leading-[18px] text-drive-text-muted">
                  {NO_DRIVE_BODY}
                </p>
              ) : null}
            </div>
            {/* A drive made here would only stop at the same card, so a plan
                without sharing says so first. */}
            {upgrade ? <NotEntitledNotice onUpgrade={onUpgrade} /> : null}
          </>
        ) : (
          <>
            {upgrade ? <NotEntitledNotice onUpgrade={onUpgrade} /> : null}
            {searchable || canCreate ? (
              // Find one or make one, on one row above the list: the search
              // first, then New drive, then the drives, in tab order too.
              <div data-testid="picker-toolbar" className="flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center">
                {searchable ? (
                  <SearchInput
                    value={query}
                    onChange={setQuery}
                    placeholder="Search your drives"
                    className="min-w-0 sm:flex-1"
                  />
                ) : null}
                {canCreate ? (
                  <Button
                    type="button"
                    variant="accent"
                    size="auto"
                    // The search field's height, so the row reads as one.
                    ref={newDriveRef}
                    className={cn(
                      "h-8 w-full shrink-0 gap-1.5 px-3.5 text-sm font-medium sm:w-auto",
                      !searchable && "sm:ml-auto",
                    )}
                    onClick={newDrive?.onOpen}
                  >
                    <Plus aria-hidden className="size-4" />
                    {NEW_DRIVE_LABEL}
                  </Button>
                ) : null}
              </div>
            ) : null}
            <div
              ref={listRef}
              role="radiogroup"
              aria-label="Your drives"
              aria-disabled={upgrade || undefined}
              onKeyDown={onListKeyDown}
              // The scrollbar gets a lane of its own (`scroll-gutter`) that sits
              // in the dialog's side padding, so the rows line up with the
              // search field and never run under it, overlay or classic.
              // 38vh keeps Cancel and Continue on screen in the smallest
              // window the app allows (650px tall).
              className="scroll-gutter -ml-0.5 -mr-3.5 flex max-h-[min(320px,38vh)] min-w-0 flex-col gap-1.5 overflow-y-auto py-0.5 pl-0.5 pr-1.5"
            >
              {shown.map((drive) => {
                const meta = driveSharingMeta(sharingByLabel.get(drive.label));
                const on = !upgrade && drive.label === selected?.label;
                return (
                  <button
                    key={drive.label}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={upgrade}
                    tabIndex={on ? 0 : -1}
                    onClick={() => setPickedLabel(drive.label)}
                    className={cn(
                      "flex min-h-11 w-full min-w-0 items-center gap-2.5 rounded-[8px] border px-3 py-2 text-left transition-colors",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent/40 disabled:cursor-not-allowed",
                      on
                        ? "border-drive-accent bg-drive-accent/[0.06]"
                        : "border-drive-border bg-drive-surface hover:bg-drive-row-active",
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex size-4 shrink-0 items-center justify-center rounded-full border",
                        on ? "border-drive-accent" : "border-drive-border",
                      )}
                    >
                      {on ? <span className="size-2 rounded-full bg-drive-accent" /> : null}
                    </span>
                    <Icons.Folder aria-hidden className="size-4 shrink-0 text-drive-accent" />
                    <span
                      className="min-w-0 flex-1 truncate text-sm text-drive-text"
                      title={drive.path ?? drive.name}
                    >
                      {drive.name}
                      {drive.path ? (
                        <span className="ml-2 text-xs text-drive-text-muted">{drive.path}</span>
                      ) : null}
                    </span>
                    {meta ? (
                      <span className="shrink-0 whitespace-nowrap text-xs text-drive-text-muted">
                        {meta}
                      </span>
                    ) : null}
                  </button>
                );
              })}
            </div>
            {shown.length === 0 ? (
              <p role="status" className="text-center text-xs text-drive-text-muted">
                No drives match &ldquo;{query.trim()}&rdquo;.
              </p>
            ) : null}
          </>
        )}
      </div>
    </Dialog>
  );
}
