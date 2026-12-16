import type { SourceSummary } from "@/app/lib/hooks/api/useDriveSummaries";

export type UploadSourceKey = "desktop" | "console" | "mobile" | "other";

/** One app's part of everything uploaded. */
export interface UploadSource {
  key: UploadSourceKey;
  files: number;
  bytes: number;
  /** Its part of the whole, 0 to 1: of the bytes, or of the files when no size is known. */
  share: number;
}

const APPS: UploadSourceKey[] = ["desktop", "console", "mobile"];

/**
 * The apps files came from, the largest first and "other" always last. An app
 * nothing came from is left out.
 */
export function uploadSources(summary: SourceSummary | undefined): UploadSource[] {
  if (!summary) return [];
  const read = (key: UploadSourceKey) => ({
    key,
    files: summary[key] ?? 0,
    bytes: summary[`${key}_bytes`] ?? 0,
  });
  const all = [...APPS.map(read), read("other")].filter((s) => s.files > 0);
  const bytes = all.reduce((sum, s) => sum + s.bytes, 0);
  const files = all.reduce((sum, s) => sum + s.files, 0);
  return all
    .map((s) => ({ ...s, share: bytes > 0 ? s.bytes / bytes : s.files / files }))
    .sort((a, b) => Number(a.key === "other") - Number(b.key === "other") || b.share - a.share);
}

/** "72%", and "<1%" for a part that is there but rounds to nothing. */
export function shareLabel(share: number): string {
  const percent = Math.round(share * 100);
  return percent === 0 && share > 0 ? "<1%" : `${percent}%`;
}

/** How many of a tile's bars are filled: at least one for anything uploaded. */
export function filledBars(share: number, bars: number): number {
  if (share <= 0) return 0;
  return Math.min(bars, Math.max(1, Math.round(share * bars)));
}
