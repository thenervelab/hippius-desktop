import type { ReactNode } from "react";

/**
 * What a list of files says when it has none to show: a line, what to do about
 * it, and a button where there is something to press. On the card's own ground,
 * with no frame of its own.
 */
export default function PlainState({
  title,
  note,
  action,
}: {
  title: string;
  note?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex min-h-[260px] flex-col items-center justify-center gap-4 px-4 py-16 text-center">
      <div className="flex max-w-md flex-col gap-1">
        <p className="text-body-02 text-drive-text">{title}</p>
        {note && <p className="text-body-03 text-drive-text-subtle">{note}</p>}
      </div>
      {action}
    </div>
  );
}
