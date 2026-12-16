import { type ReactNode, useId } from "react";

import { cn } from "@/lib/utils";

import { MUTED, STRONG } from "./panelStyles";

/** A titled part of a tab, with a fact on the right of its title. */
export default function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section aria-labelledby={id}>
      <div className="mb-2 flex items-baseline justify-between gap-3">
        <h3 id={id} className={cn("text-[13px] font-semibold", STRONG)}>
          {title}
        </h3>
        {aside !== undefined && aside !== null && <span className={cn("text-right text-xs", MUTED)}>{aside}</span>}
      </div>
      {children}
    </section>
  );
}
