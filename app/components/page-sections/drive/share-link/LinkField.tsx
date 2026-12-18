import type { ReactNode } from "react";

import { Check, Copy } from "lucide-react";

import IconButton from "@/components/ui/IconButton";

import { COPIED } from "./copy";

/**
 * A value to copy (the link, its password) in the dialog's white field, with
 * its buttons on the right.
 */
export default function LinkField({
  children,
  actions,
  leading,
  testId,
}: {
  /** The value, or what stands in for it while it is hidden. */
  children: ReactNode;
  actions?: ReactNode;
  /** A small icon before the value (a lock while the link is hidden). */
  leading?: ReactNode;
  testId?: string;
}) {
  return (
    <div
      className="flex min-h-[42px] min-w-0 items-center gap-1.5 rounded-panel border border-drive-border bg-drive-surface py-1.5 pl-2 pr-1.5 shadow-bevel"
      data-testid={testId}
    >
      {leading}
      {children}
      {actions ? <div className="flex shrink-0 items-center">{actions}</div> : null}
    </div>
  );
}

/** The field's copy button: a tick for a moment once copied. */
export function CopyButton({ label, copied, onCopy }: { label: string; copied: boolean; onCopy: () => void }) {
  return (
    <IconButton label={label} title={copied ? COPIED : label} size="xs" onClick={onCopy}>
      {copied ? <Check className="text-drive-success" /> : <Copy />}
    </IconButton>
  );
}
