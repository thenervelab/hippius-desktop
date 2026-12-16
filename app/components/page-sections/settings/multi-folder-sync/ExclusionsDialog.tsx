"use client";

import React from "react";
import { X } from "lucide-react";

import Dialog from "@/components/ui/Dialog";
import IconButton from "@/components/ui/IconButton";
import { Skeleton } from "@/components/ui";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { useDriveExclusions } from "./useDriveExclusions";

interface ExclusionsDialogProps {
  open: boolean;
  /** Drive label — the key every exclusion IPC is scoped by. */
  label: string | undefined;
  onClose: () => void;
}

/**
 * Per-drive exclusion editor.
 *
 * Presentation only: every rule about what a pattern may be lives in Rust
 * (`sync::selective::validate_pattern`), and this dialog surfaces whatever it
 * refuses. Deliberately no client-side mirror of those rules — a second copy
 * would drift, and the failure mode of a wrong mirror here is either blocking
 * a legal pattern or letting through one that silently stops the drive.
 */
export default function ExclusionsDialog({
  open,
  label,
  onClose,
}: ExclusionsDialogProps) {
  const { patterns, draft, setDraft, loading, busy, add, remove } = useDriveExclusions(open, label);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="Excluded from Sync"
      description={
        <>
          Files and folders matching these patterns are never uploaded. A
          trailing <code>/</code> excludes a folder and everything inside it.
        </>
      }
    >
      <div className="flex items-center gap-2">
        <Input
          type="text"
          fieldSize="compact"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void add();
            }
          }}
          aria-label="Pattern to exclude"
          placeholder="e.g. node_modules/ or *.tmp"
          disabled={busy}
          wrapperClassName="flex-1"
        />
        <Button
          type="button"
          variant="primary"
          size="compact"
          onClick={() => void add()}
          disabled={busy || !draft.trim()}
        >
          Add
        </Button>
      </div>

      <div className="max-h-[280px] overflow-y-auto">
        {loading ? (
          <div aria-busy="true" aria-label="Loading exclusions" className="flex flex-col gap-1.5">
            <Skeleton height={36} className="rounded-lg" />
            <Skeleton height={36} className="rounded-lg" />
          </div>
        ) : patterns.length === 0 ? (
          <p className="py-6 text-center text-body-03 text-drive-text-muted">
            Nothing is excluded. Every file in this folder syncs.
          </p>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {patterns.map(({ pattern, display }) => (
              <li
                key={pattern}
                className="flex items-center justify-between gap-3 rounded-lg bg-drive-method py-1 pl-3 pr-1"
              >
                <code className="min-w-0 truncate text-[13px] text-drive-text" title={display}>
                  {display}
                </code>
                <IconButton
                  label={`Remove ${display}`}
                  size="xs"
                  disabled={busy}
                  onClick={() => void remove(pattern)}
                >
                  <X />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Dialog>
  );
}
