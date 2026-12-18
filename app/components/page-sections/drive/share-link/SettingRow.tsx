import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * One line of the Share link dialog: the setting's name on the left, its
 * control on the right. A long name wraps beside a small control; with
 * `wide`, a control that cannot share the line (the expiry segment in a
 * narrow window) drops under the name instead of squeezing it.
 */
export default function SettingRow({
  label,
  children,
  testId,
  wide = false,
}: {
  label: ReactNode;
  children: ReactNode;
  testId?: string;
  wide?: boolean;
}) {
  return (
    <div
      className={cn("flex min-h-[34px] items-center justify-between gap-x-3 gap-y-2 py-[5px]", wide && "flex-wrap")}
      data-testid={testId}
    >
      <div className={cn("text-body-03 text-drive-text-menu", wide ? "shrink-0" : "min-w-0 flex-1")}>{label}</div>
      {children}
    </div>
  );
}
