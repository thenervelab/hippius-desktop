import { cn } from "@/lib/utils";
import React, { ReactNode } from "react";

export const TableWrapper: React.FC<{ children: ReactNode; className?: string }> = ({
  children,
  className,
}) => (
  <div
    className={cn(
      "relative flex overflow-x-auto overflow-y-auto rounded-panel",
      "border border-drive-border bg-drive-surface",
      "custom-scrollbar-thin",
      className,
    )}
  >
    <div className="w-0 grow">{children}</div>
  </div>
);
