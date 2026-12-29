"use client";

import React, { useEffect, useState } from "react";
import Dialog from "@/components/ui/Dialog";
import Checkbox from "@/components/ui/Checkbox";
import { Button } from "@/components/ui/button";
import type { Clash, ClashAnswers } from "@/app/lib/drive-move/runMove";

/**
 * Asks, one clash at a time, what to do with an item whose name is
 * already taken at the destination: Keep both, Replace (files only, never
 * over a folder, and never into another drive: `noReplace`) or Skip. With more than one clash, "Do this for all"
 * answers the rest with the same choice. Closing the dialog skips what is
 * left. Uploads ask here too, on the `gate` layer above their own dialogs.
 */
export default function NameClashDialog({
  request,
  onDone,
  layer,
}: {
  request: { clashes: Clash[]; destinationName: string; noReplace?: boolean } | null;
  onDone: (answers: ClashAnswers | null) => void;
  layer?: "dialog" | "gate";
}) {
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<ClashAnswers>(new Map());
  const [forAll, setForAll] = useState(false);

  useEffect(() => {
    setIndex(0);
    setAnswers(new Map());
    setForAll(false);
  }, [request]);

  const clash = request?.clashes[index] ?? null;
  const remaining = request ? request.clashes.length - index : 0;
  // A clash may also rule Replace out itself (`replaceable: false`): an
  // upload whose name differs from the one there only in capitals.
  const fitsReplace = (c: Clash) => !c.item.isFolder && !c.takenByFolder && c.replaceable !== false;
  const canReplace = clash && !request?.noReplace ? fitsReplace(clash) : false;

  const answer = (choice: "keepBoth" | "replace" | "skip") => {
    if (!request || !clash) return;
    const next = new Map(answers);
    const rest = forAll ? request.clashes.slice(index) : [clash];
    for (const c of rest) {
      // Replace never applies to a folder, so "for all" skips those.
      const fits = choice !== "replace" || fitsReplace(c);
      next.set(c.item.path, fits ? choice : "skip");
    }
    const nextIndex = forAll ? request.clashes.length : index + 1;
    if (nextIndex >= request.clashes.length) {
      onDone(next);
      return;
    }
    setAnswers(next);
    setIndex(nextIndex);
  };

  return (
    <Dialog
      open={Boolean(clash)}
      onClose={() => onDone(answers.size > 0 ? answers : null)}
      title="Name already used"
      size="md"
      layer={layer}
      footer={
        clash ? (
          <>
            <Button type="button" variant="secondary" size="xs" onClick={() => answer("skip")}>
              Skip
            </Button>
            {canReplace && (
              <Button type="button" variant="secondary" size="xs" onClick={() => answer("replace")}>
                Replace
              </Button>
            )}
            <Button type="button" variant="primary" size="xs" autoFocus onClick={() => answer("keepBoth")}>
              Keep both
            </Button>
          </>
        ) : null
      }
    >
      {clash ? (
        <>
          <p className="text-body-03 text-drive-text-muted">
            <span className="break-all text-drive-text">{clash.item.name}</span> is already in{" "}
            <span className="break-all text-drive-text">{request?.destinationName}</span>
          </p>
          {remaining > 1 && (
            // Our checkbox is not a form control, so a label alone would leave
            // a click on the words doing nothing. The box handles its own.
            <label
              className="flex cursor-pointer items-center gap-2 text-body-03 text-drive-text"
              onClick={() => setForAll((value) => !value)}
            >
              <Checkbox
                checked={forAll}
                onChange={() => setForAll((value) => !value)}
                ariaLabel={`Do this for all ${remaining}`}
                size="md"
              />
              Do this for all {remaining}
            </label>
          )}
        </>
      ) : null}
    </Dialog>
  );
}
