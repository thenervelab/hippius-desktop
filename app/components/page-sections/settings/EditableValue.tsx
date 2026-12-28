"use client";

import { useEffect, useRef, useState } from "react";

import { Button, Input } from "@/components/ui";

/**
 * A text setting's control: what is saved and Edit, or a field with Cancel
 * and Save in their place, so editing does not move the row.
 */
export default function EditableValue({
  label,
  editLabel,
  value,
  placeholder,
  maxLength,
  saveLabel = "Save",
  busyLabel,
  error,
  onTyping,
  onSave,
}: {
  /** The field's name. */
  label: string;
  /** Edit's full name, for a screen reader. */
  editLabel: string;
  value: string;
  placeholder?: string;
  maxLength?: number;
  saveLabel?: string;
  /** Set while a save is under way; shown on the button in place of its name. */
  busyLabel?: string | null;
  error?: string | null;
  /** The text changed or the edit was cancelled: an error about it is old. */
  onTyping?: () => void;
  /** Given the trimmed text, empty included. Answers whether the edit is done. */
  onSave: (text: string) => Promise<boolean>;
}) {
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState("");
  const editRef = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  // The field is gone once editing ends: the keyboard goes back to Edit.
  useEffect(() => {
    if (wasEditing.current && !editing) editRef.current?.focus({ preventScroll: true });
    wasEditing.current = editing;
  }, [editing]);

  const busy = !!busyLabel;
  const text = typed.trim();

  const submit = async () => {
    if (busy) return;
    if (text === value || (await onSave(text))) setEditing(false);
  };
  const cancel = () => {
    onTyping?.();
    setEditing(false);
  };

  if (!editing) {
    return (
      <>
        <span title={value} className="max-w-[320px] truncate text-body-03 text-drive-text-muted">
          {value}
        </span>
        <Button
          ref={editRef}
          type="button"
          variant="secondary"
          size="xs"
          aria-label={editLabel}
          onClick={() => {
            setTyped(value);
            setEditing(true);
          }}
        >
          Edit
        </Button>
      </>
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) cancel();
        // Save is disabled while there is nothing to save, which would make
        // Enter in the field do nothing at all.
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          void submit();
        }
      }}
      className="flex min-w-0 flex-wrap items-start justify-end gap-2"
    >
      <div className="w-[280px] max-w-full">
        <Input
          fieldSize="compact"
          wrapperClassName="h-[30px]"
          aria-label={label}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            onTyping?.();
          }}
          error={error}
          autoFocus
          maxLength={maxLength}
          placeholder={placeholder}
          disabled={busy}
        />
      </div>
      <Button type="button" variant="secondary" size="xs" onClick={cancel} disabled={busy}>
        Cancel
      </Button>
      <Button type="submit" variant="primary" size="xs" disabled={busy || text === "" || text === value} loading={busy}>
        {busyLabel ?? saveLabel}
      </Button>
    </form>
  );
}
