"use client";

import type { ReactNode } from "react";
import { useSetAtom } from "jotai";
import { ArrowLeft, X } from "lucide-react";

import { rightPanelAtom } from "@/components/chat/chat-ui-atoms";

interface PanelHeaderProps {
  title: ReactNode;
  subtitle?: ReactNode;
  /** Optional back action (e.g. member profile → details). */
  onBack?: () => void;
}

/** Shared header of the right column: title, optional back, close. */
export default function PanelHeader({ title, subtitle, onBack }: PanelHeaderProps) {
  const setRightPanel = useSetAtom(rightPanelAtom);
  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-drive-border px-3">
      {onBack ? (
        <button
          type="button"
          onClick={onBack}
          aria-label="Back"
          className="inline-flex size-7 items-center justify-center rounded-md text-drive-text-muted hover:bg-drive-row-active hover:text-drive-text"
        >
          <ArrowLeft className="size-4" aria-hidden />
        </button>
      ) : null}
      <div className="min-w-0 flex-1">
        <h2 className="truncate text-sm font-semibold text-drive-text">{title}</h2>
        {subtitle ? <p className="truncate text-xs text-drive-text-muted">{subtitle}</p> : null}
      </div>
      <button
        type="button"
        onClick={() => setRightPanel(null)}
        aria-label="Close panel"
        className="inline-flex size-7 items-center justify-center rounded-md text-drive-text-muted hover:bg-drive-row-active hover:text-drive-text"
      >
        <X className="size-4" aria-hidden />
      </button>
    </header>
  );
}
