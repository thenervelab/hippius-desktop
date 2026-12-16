import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { removeDescendantsFromSelection } from "@/app/contexts/fileSelectionLogic";
import { rangeBetween } from "@/app/lib/drive-move/moveLogic";

const itself = (key: string) => key;

/** The keys from the anchor to `target`, in the order they are on screen. */
export function keysBetween(order: readonly string[], anchor: string | null, target: string): string[] {
  return rangeBetween(order, itself, anchor, target);
}

/**
 * The key `step` places from `from`, stopping at both ends. With nothing to
 * step from, the first row for a step down and the last for one up.
 */
export function stepKey(order: readonly string[], from: string | null, step: number): string | null {
  if (order.length === 0) return null;
  const at = from === null ? -1 : order.indexOf(from);
  if (at < 0) return step > 0 ? order[0] : order[order.length - 1];
  return order[Math.min(order.length - 1, Math.max(0, at + step))];
}

/**
 * A folder stands for what is in it, so a range over an open folder and its
 * own files is the folder, once.
 */
export function withoutCovered(files: readonly FormattedUserFile[]): FormattedUserFile[] {
  return files.reduce<FormattedUserFile[]>(
    (kept, file) => (file.isFolder ? removeDescendantsFromSelection(kept, file) : kept),
    [...files],
  );
}

/**
 * Which row an arrow reaches in a grid of cards: the next one across, or the
 * one above or below, by where the cards are drawn.
 */
export function gridStep(key: string, columns: number): number {
  if (key === "ArrowRight") return 1;
  if (key === "ArrowLeft") return -1;
  if (key === "ArrowDown") return Math.max(1, columns);
  if (key === "ArrowUp") return -Math.max(1, columns);
  return 0;
}
