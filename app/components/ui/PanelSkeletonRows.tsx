import Skeleton from "@/components/ui/skeleton";
import { PANEL_TABLE_CELL, PANEL_TABLE_ROW } from "@/components/ui/panelTable";

/**
 * Loading rows for a table in a `Panel` (`panelTable.ts`): the real rows'
 * height, stripes and column lines, with a bar in each column, but none in
 * the last where that holds a menu or a button (`barInLast` false). Goes in the table's own body, under its real
 * headings, so the rows never sit where the headings will be.
 */
export function PanelSkeletonRows({ rows, columns, barInLast = false }: { rows: number; columns: number; barInLast?: boolean }) {
  return (
    <>
      {Array.from({ length: rows }).map((_, r) => (
        <tr key={r} aria-hidden className={PANEL_TABLE_ROW}>
          {Array.from({ length: columns }).map((_, c) => (
            <td key={c} className={PANEL_TABLE_CELL}>
              {c === columns - 1 && !barInLast ? null : (
                <Skeleton
                  height="0.5rem"
                  width={c === 0 ? "55%" : "60%"}
                  className="animate-pulse rounded-full bg-drive-skeleton"
                />
              )}
            </td>
          ))}
        </tr>
      ))}
    </>
  );
}
