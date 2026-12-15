"use client";

import React, { useEffect, useRef, useState } from "react";
import { useAtom } from "jotai";

import Dialog from "@/components/ui/Dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { renameModalFileAtom } from "@/app/lib/global-atoms/renameAtoms";
import useRenameFile from "@/app/lib/hooks/use-rename-file";
import {
  basenameOf,
  getRenameValidationError,
  isUnchangedName,
  wouldChangeExtension,
} from "./renameValidation";

/**
 * Global rename dialog, mounted once in `app/(pages)/layout.tsx` (same
 * pattern as `ShareFileModal`). Every action surface opens it by setting
 * `renameModalFileAtom`; the actual rename is one Rust IPC
 * (`rename_entry`) that renames on disk and triggers a sync cycle — the
 * engine propagates it to the server as a true rename.
 */
export default function RenameDialog() {
  const [file, setFile] = useAtom(renameModalFileAtom);
  const [newName, setNewName] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const { mutate: renameFile } = useRenameFile();

  const open = file !== null;
  const isFolder = Boolean(file?.isFolder);
  const currentBasename = file ? basenameOf(file.actualFileName || file.name) : "";

  // Prefill with the current basename and select the stem (Finder-style:
  // extension stays selected-out so typing replaces only the name part).
  // Latched synchronously by `confirm`, cleared when the dialog reopens.
  // `open` only flips on the next render, so keyboard autorepeat on Enter
  // could otherwise fire two renames from one dialog — the second failing
  // post-rename with a confusing "no longer available" toast.
  const submittedRef = useRef(false);

  useEffect(() => {
    if (!file) return;
    submittedRef.current = false;
    const base = basenameOf(file.actualFileName || file.name);
    setNewName(base);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const dot = file.isFolder ? -1 : base.lastIndexOf(".");
      el.setSelectionRange(0, dot > 0 ? dot : base.length);
    });
  }, [file]);

  const validationError = getRenameValidationError(newName);
  const unchanged = isUnchangedName(newName, currentBasename);
  const extensionChanges = !validationError && !unchanged && wouldChangeExtension(newName, currentBasename, isFolder);
  const canConfirm = open && !validationError && !unchanged;

  const close = () => setFile(null);

  /**
   * Fire the rename and close, in that order and without waiting.
   *
   * The dialog used to stay up until the mutation resolved, so it sat on
   * "Renaming…" and then vanished at the same moment the toast arrived —
   * which reads as the dialog being stuck until the toast dismisses it.
   * A rename inside a browsed remote drive made that seconds long: it
   * walks the folder, moves every record under it and rewrites its
   * directory rows.
   *
   * Nothing is lost by closing early. The outcome is a toast either way
   * (`useRenameFile` opens a pending one here and replaces it in place),
   * and the listings refresh from the same place they always did. The
   * dialog no longer reads `isPending` at all, which also means a second
   * rename can be started while the first is still in flight rather than
   * finding the button disabled with no explanation.
   */
  const confirm = () => {
    if (!file || !canConfirm || submittedRef.current) return;
    submittedRef.current = true;
    renameFile({ file, newName: newName.trim() });
    setFile(null);
  };

  return (
    <Dialog
      header="band"
      size="panel"
      open={open}
      onClose={close}
      title="Rename"
      // The name is focused and selected up to its extension above.
      onOpenAutoFocus={(event) => event.preventDefault()}
      footer={
        <>
          <Button type="button" variant="secondary" size="xs" onClick={close}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="xs"
            onClick={confirm}
            disabled={!canConfirm}
          >
            Save
          </Button>
        </>
      }
    >
      <Input
        ref={inputRef}
        fieldSize="compact"
        value={newName}
        onChange={(e) => setNewName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            confirm();
          }
        }}
        spellCheck={false}
        autoComplete="off"
        aria-label={isFolder ? "Folder name" : "File name"}
        error={validationError && newName.length > 0 ? validationError : undefined}
      />
      {!validationError && extensionChanges ? (
        <p className="text-body-04 text-drive-text-muted">
          Changing the extension may make this file open in a different app.
        </p>
      ) : null}
    </Dialog>
  );
}
