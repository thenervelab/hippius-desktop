"use client";

import { useEffect, useRef } from "react";
import { DANGER_ACTION, SECONDARY_ACTION } from "./cardStyles";

/** What the card asks before an action that cannot be undone. */
export type Question = "discard" | "revoke";

const QUESTION: Record<Question, { text: string; keep: string; confirm: string }> = {
  // Discard is only offered on a capture that did not upload: its file
  // here is the only one.
  discard: {
    text: "Delete this capture? It didn't upload, so this is the only copy.",
    keep: "Keep",
    confirm: "Delete",
  },
  revoke: {
    text: "Turn off this link? Anyone who has it won't be able to open it.",
    keep: "Keep link",
    confirm: "Revoke",
  },
};

const TEXT_ID = "card-question";

/** The question itself, in the card's second line. */
export function QuestionText({ question }: { question: Question }) {
  return (
    <p id={TEXT_ID} className="line-clamp-2 text-[11.5px] leading-4 text-white/90" data-testid="capture-question">
      {QUESTION[question].text}
    </p>
  );
}

/** Its answers, in place of the card's actions: focus starts on the safe one, and Escape means no. */
export function QuestionAnswers({
  question,
  busy,
  onKeep,
  onConfirm,
}: {
  question: Question;
  busy: boolean;
  onKeep: () => void;
  onConfirm: () => void;
}) {
  const keep = useRef<HTMLButtonElement | null>(null);
  useEffect(() => keep.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      onKeep();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onKeep]);

  return (
    <div role="group" aria-labelledby={TEXT_ID} className="flex w-full gap-1.5">
      <button ref={keep} type="button" onClick={onKeep} className={SECONDARY_ACTION}>
        {QUESTION[question].keep}
      </button>
      <button type="button" disabled={busy} onClick={onConfirm} className={DANGER_ACTION}>
        {QUESTION[question].confirm}
      </button>
    </div>
  );
}
