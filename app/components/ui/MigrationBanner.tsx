"use client";

import { useAtomValue } from "jotai";
import { migrationProgressAtom } from "@/lib/global-atoms/migrationAtoms";
import Banner from "@/components/ui/Banner";
import { ProgressBar } from "@/components/ui";

function formatCount(n: number): string {
  return n.toLocaleString();
}

export default function MigrationBanner() {
  const progress = useAtomValue(migrationProgressAtom);

  if (!progress.active) return null;

  const percentage =
    progress.total > 0
      ? Math.round((progress.completed / progress.total) * 100)
      : 0;

  return (
    <Banner
      tone="info"
      busy
      className="mt-2"
      title={
        <span className="flex items-center justify-between gap-3">
          Moving your files...
          <span className="shrink-0 text-body-04 tabular-nums">
            {formatCount(progress.completed)} of {formatCount(progress.total)}
          </span>
        </span>
      }
    >
      <ProgressBar value={percentage} aria-label="Files moved" className="mt-1.5 h-1.5" />
    </Banner>
  );
}
