"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createColumnHelper,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type SortingState,
} from "@tanstack/react-table";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, MoreVertical, RotateCcw, Trash2 } from "lucide-react";
import { toast } from "sonner";

import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import { trashInfo } from "@/components/dashboard-title-wrapper/pageInfo";
import PageTop from "@/components/ui/page-top";
import { Button } from "@/components/ui/button";
import { FilterPillSelect } from "@/components/ui/filter-pill";
import { SearchInput } from "@/components/ui/search-input";
import ConfirmationDialog from "@/app/components/ConfirmationDialog";
import TableActionMenu, { type ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import * as TableModule from "@/app/components/ui/alt-table";
import MiddleTruncatedName from "@/components/ui/MiddleTruncatedName";
import FileCheckbox from "@/components/page-sections/drive/files-table/FileCheckbox";
import { FolderRowsSkeleton } from "@/components/page-sections/drive/files-table/FilesTableSkeleton";
import {
  FILE_TABLE_CELL_CLASS,
  FILE_TABLE_HEADER_CELL_CLASS,
  FILE_TABLE_META_TEXT_CLASS,
  FILE_TABLE_ROW_CLASS,
  FILE_TABLE_ROW_SELECTED_CLASS,
  SELECTION_COLUMN_WIDTH_PX,
} from "@/components/page-sections/drive/files-table/fileTableStyles";
import { macosNameCmp } from "@/app/lib/utils/fileSort";
import { rangeBetween } from "@/app/lib/drive-move/moveLogic";
import NameClashDialog from "@/components/page-sections/drive/move/NameClashDialog";
import type { Clash, ClashAnswers } from "@/app/lib/drive-move/runMove";
import { getFileIcon } from "@/lib/utils/fileTypeUtils";
import { getFileTypeFromExtension } from "@/app/lib/utils/getTileTypeFromExtension";
import { formatBytes } from "@/lib/utils/formatBytes";
import { cn } from "@/lib/utils";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { notifyFilesMutated } from "@/app/lib/utils/fileMutationEvents";
import { TRASH_QUERY_KEY } from "@/app/lib/trash/queryKeys";
import { driveFolderRoute } from "@/app/lib/routes";
import { useTrashShortcuts, isTypingTarget } from "@/app/lib/hooks/useTrashShortcuts";
import {
  deleteTrashItemsForever,
  emptyTrash,
  listTrash,
  newTrashJobId,
  onTrashProgress,
  restoreTrashItems,
  type RestoreChoice,
  type TrashProgress,
  type TrashRow,
} from "@/app/lib/tauri/trash";
import {
  DELETE_FOREVER_BUTTON,
  DELETE_FOREVER_TITLE,
  EMPTY_TRASH_BUTTON,
  EMPTY_TRASH_TITLE,
  deleteForeverText,
  daysUntilDeleted,
  deletedExact,
  deletedForeverIn,
  emptyTrashNote,
  emptyTrashText,
  itemCount,
  locationOf,
  progressMessage,
  restoredMessage,
  retentionDays,
  retentionNotice,
} from "@/app/lib/trash/copy";
import {
  clashDestinationName,
  restoreLabel,
  rowKey,
  rowStatus,
  sizeLabel,
  trashViewState,
  visibleTrashRows,
} from "./trashRows";
import TrashFolderRows from "./TrashFolderRows";

export { TRASH_QUERY_KEY };
const ALL_DRIVES = "__all__";
const NO_DELETE_REASON = "Only the drive's owner or a manager can delete forever.";

/**
 * Column widths in px. "Deleted forever" is sized so its header never wraps;
 * Name and Location share what is left, down to the 900px window.
 */
const COLUMN_PX: Record<string, number> = {
  selection: SELECTION_COLUMN_WIDTH_PX,
  deleted: 136,
  size: 96,
  actions: 40,
};
const COLUMN_ORDER = ["selection", "name", "location", "deleted", "size", "actions"] as const;
const columnHelper = createColumnHelper<TrashRow>();

export const TRASH_TITLE = "Trash";

/**
 * Drive Trash: every item deleted from this account's drives and the drives
 * shared with it. The server deletes each one forever after the retention
 * (`retentionDays`, 30 by default) unless it is restored or deleted forever
 * sooner; the app never purges. Rust lists,
 * restores and deletes (`src-tauri/src/sync/fileops/trash`); this page is
 * the list, the selection and the questions.
 */
export default function TrashView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { polkadotAddress } = useWalletAuth();
  const [drive, setDrive] = useState<string>(ALL_DRIVES);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<{ kind: "forever"; rows: TrashRow[] } | { kind: "empty" } | null>(null);
  const [clashes, setClashes] = useState<{ rows: TrashRow[]; request: { clashes: Clash[]; destinationName: string; noReplace: boolean } } | null>(null);
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  // Rows an action here has taken away, gone at once and back if it fails;
  // cleared when the list is read again after it.
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  // Folders opened to see what is in them.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());

  const query = useQuery({
    queryKey: [TRASH_QUERY_KEY, polkadotAddress],
    queryFn: () => listTrash(polkadotAddress as string),
    enabled: Boolean(polkadotAddress),
    refetchOnMount: "always",
    refetchOnWindowFocus: true,
  });
  // A list read before this page opened is never shown: Trash may have
  // changed since (a delete elsewhere), and its rows or its empty state
  // would be wrong. Until a fresh one lands the page shows loading rows.
  const fresh = query.isFetchedAfterMount;
  const listing = fresh ? query.data : undefined;

  // The drive filter shows only when Trash holds items from more than one.
  const drivesWithItems = useMemo(() => {
    const labels = new Set(listing?.items.map((r) => r.label) ?? []);
    return (listing?.drives ?? []).filter((d) => labels.has(d.label));
  }, [listing]);
  useEffect(() => {
    if (drive !== ALL_DRIVES && !drivesWithItems.some((d) => d.label === drive)) setDrive(ALL_DRIVES);
  }, [drive, drivesWithItems]);

  // Every row of the chosen drive, before the search.
  const driveRows = useMemo(
    () => visibleTrashRows(listing?.items ?? [], { drive, allDrives: ALL_DRIVES, search: "", leaving }),
    [listing, drive, leaving],
  );
  const rows = useMemo(
    () => visibleTrashRows(driveRows, { drive: ALL_DRIVES, allDrives: ALL_DRIVES, search, leaving }),
    [driveRows, search, leaving],
  );
  const selectedRows = useMemo(() => rows.filter((r) => selected.has(rowKey(r))), [rows, selected]);
  // A row that left the list (restored elsewhere, deleted) leaves the
  // selection and stops being open. A search only hides rows, so it keeps
  // both.
  useEffect(() => {
    const live = new Set(driveRows.map(rowKey));
    const prune = (prev: ReadonlySet<string>) => {
      const next = new Set([...prev].filter((k) => live.has(k)));
      return next.size === prev.size ? prev : next;
    };
    setSelected((prev) => prune(prev) as Set<string>);
    setExpanded(prune);
  }, [driveRows]);

  /** `leave`: take rows off the list now. `comeBack`: return them (a failure, or the list read again). */
  const leave = useCallback((keys: string[]) => setLeaving((prev) => new Set([...prev, ...keys])), []);
  const comeBack = useCallback(
    (keys: string[]) =>
      setLeaving((prev) => {
        if (keys.length === 0) return prev;
        const next = new Set(prev);
        for (const k of keys) next.delete(k);
        return next;
      }),
    [],
  );
  const toggleExpanded = useCallback((row: TrashRow) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      const key = rowKey(row);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  // Empty trash empties the chosen drive's Trash, whatever the search shows.
  const emptiable = driveRows.filter((r) => r.canDeleteForever);
  const retention = retentionDays(listing?.retentionDays);
  const allSelected = rows.length > 0 && selectedRows.length === rows.length;

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: [TRASH_QUERY_KEY] });
    if (polkadotAddress) await notifyFilesMutated(queryClient, polkadotAddress);
  }, [queryClient, polkadotAddress]);

  /** Run one Trash call with a loading toast that follows Rust's progress. */
  const withProgress = useCallback(
    async <T,>(
      action: TrashProgress["action"],
      count: number,
      run: (jobId: string) => Promise<T>,
    ): Promise<{ result: T; toastId: string | number }> => {
      const jobId = newTrashJobId();
      const toastId = toast.loading(progressMessage(action === "trash" ? "delete" : action, null, count));
      const stop = await onTrashProgress(jobId, (p) =>
        toast.loading(progressMessage(action === "trash" ? "delete" : action, p, count), { id: toastId }),
      ).catch(() => null);
      try {
        return { result: await run(jobId), toastId };
      } catch (err) {
        toast.error("Something went wrong", { id: toastId, description: errorMessage(err) });
        throw err;
      } finally {
        stop?.();
      }
    },
    [],
  );

  const restore = useCallback(
    async (targets: TrashRow[], answers?: Map<string, RestoreChoice>) => {
      if (!polkadotAddress || targets.length === 0 || busy) return;
      setBusy(true);
      const keys = targets.map(rowKey);
      leave(keys);
      try {
        const { result, toastId } = await withProgress("restore", targets.length, (jobId) =>
          restoreTrashItems(
            polkadotAddress,
            jobId,
            targets.map((r) => ({
              label: r.label,
              itemId: r.itemId,
              path: r.path,
              storedPath: r.storedPath,
              isFolder: r.isFolder,
              fileCount: r.fileCount,
              onClash: answers?.get(rowKey(r)) ?? "ask",
              // A restore under way finishes the way it started (Rust decides).
              restoreMode: r.restoreMode,
              restoreNewPath: r.restoreNewPath,
            })),
          ),
        );
        const byKey = new Map(targets.map((r) => [rowKey(r), r] as const));
        const restored = result.filter((r) => r.status === "restored");
        const clashed = result.filter((r) => r.status === "clash").map((r) => byKey.get(`${r.label}::${r.itemId}`)!).filter(Boolean);
        const failed = result.filter((r) => r.status === "failed" || r.status === "notFound");
        // What did not go back stays in Trash, on the list.
        const done = new Set(result.filter((r) => r.status === "restored").map((r) => `${r.label}::${r.itemId}`));
        comeBack(keys.filter((k) => !done.has(k)));
        setSelected(new Set());

        if (restored.length > 0) {
          const first = restored[0];
          const firstRow = byKey.get(`${first.label}::${first.itemId}`);
          const name = first.path.split("/").pop() ?? first.path;
          // "Show": the folder it went back to, with it pointed out.
          const canShow = restored.length === 1 && firstRow && !firstRow.label.startsWith("shared:");
          toast.success(restoredMessage([name], restored.length), {
            id: toastId,
            description: failed.length > 0 ? `${itemCount(failed.length)} couldn't be restored.` : undefined,
            action: canShow
              ? {
                  label: "Show",
                  onClick: () => {
                    const parent = first.path.includes("/") ? first.path.slice(0, first.path.lastIndexOf("/")) : undefined;
                    router.push(driveFolderRoute(firstRow.label, !firstRow.synced, parent, name));
                  },
                }
              : undefined,
          });
        } else if (failed.length > 0) {
          toast.error(failed.length === 1 ? "Couldn't restore it" : `Couldn't restore ${itemCount(failed.length)}`, {
            id: toastId,
            description: failed[0].error ?? undefined,
          });
        } else {
          toast.dismiss(toastId);
        }
        if (clashed.length > 0) {
          setClashes({
            rows: clashed,
            request: {
              clashes: clashed.map((r) => ({ item: { path: rowKey(r), name: r.name, isFolder: r.isFolder }, takenByFolder: false })),
              destinationName: clashDestinationName(clashed),
              noReplace: true,
            },
          });
        }
      } catch {
        // The toast already says what went wrong.
        comeBack(keys);
      } finally {
        setBusy(false);
        await refresh();
        comeBack(keys);
      }
    },
    [polkadotAddress, busy, withProgress, refresh, router, leave, comeBack],
  );

  const onClashAnswered = useCallback(
    (answers: ClashAnswers | null) => {
      const pending = clashes;
      setClashes(null);
      if (!pending || !answers) return;
      const choices = new Map<string, RestoreChoice>();
      for (const row of pending.rows) {
        const answer = answers.get(rowKey(row));
        choices.set(rowKey(row), answer === "keepBoth" ? "keepBoth" : "skip");
      }
      const again = pending.rows.filter((r) => choices.get(rowKey(r)) === "keepBoth");
      if (again.length > 0) void restore(again, choices);
    },
    [clashes, restore],
  );

  const deleteForever = useCallback(
    async (targets: TrashRow[]) => {
      if (!polkadotAddress || targets.length === 0) return;
      setBusy(true);
      const keys = targets.map(rowKey);
      leave(keys);
      try {
        const { result, toastId } = await withProgress("delete", targets.length, (jobId) =>
          deleteTrashItemsForever(
            polkadotAddress,
            jobId,
            targets.map((r) => ({ label: r.label, itemId: r.itemId })),
          ),
        );
        setSelected(new Set());
        // Rust does not say which failed: on any failure every row comes
        // back, and the list read below drops the ones that went.
        if (result.failed.length > 0) comeBack(keys);
        if (result.failed.length > 0 && result.deleted === 0) {
          toast.error("Couldn't delete them", { id: toastId, description: result.failed[0] });
        } else {
          toast.success(result.deleted === 1 && targets.length === 1 ? `Deleted “${targets[0].name}”` : `Deleted ${itemCount(result.deleted)}`, {
            id: toastId,
            description:
              result.failed.length > 0
                ? `${itemCount(result.failed.length)} couldn't be deleted. ${result.failed[0]}`
                : undefined,
          });
        }
      } catch {
        // Said by the toast.
        comeBack(keys);
      } finally {
        setBusy(false);
        await refresh();
        comeBack(keys);
      }
    },
    [polkadotAddress, withProgress, refresh, leave, comeBack],
  );

  const empty = useCallback(async () => {
    if (!polkadotAddress) return;
    const labels = [...new Set(emptiable.map((r) => r.label))];
    if (labels.length === 0) return;
    setBusy(true);
    const keys = emptiable.map(rowKey);
    leave(keys);
    try {
      const { result, toastId } = await withProgress("empty", emptiable.length, (jobId) => emptyTrash(polkadotAddress, jobId, labels));
      setSelected(new Set());
      if (result.failed.length > 0) comeBack(keys);
      if (result.failed.length > 0) toast.warning("Trash was partly emptied", { id: toastId, description: result.failed[0] });
      else toast.success("Trash emptied", { id: toastId });
    } catch {
      // Said by the toast.
      comeBack(keys);
    } finally {
      setBusy(false);
      await refresh();
      comeBack(keys);
    }
  }, [polkadotAddress, emptiable, withProgress, refresh, leave, comeBack]);

  const toggle = useCallback((row: TrashRow) => {
    setSelected((prev) => {
      const next = new Set(prev);
      const key = rowKey(row);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);

  const askDeleteForever = useCallback(
    (targets: TrashRow[]) => {
      if (targets.length === 0 || busy) return;
      if (targets.some((r) => !r.canDeleteForever)) {
        toast.error(NO_DELETE_REASON);
        return;
      }
      setConfirm({ kind: "forever", rows: targets });
    },
    [busy],
  );

  const toggleAll = useCallback(
    () => setSelected(allSelected ? new Set() : new Set(rows.map(rowKey))),
    [allSelected, rows],
  );
  const selectRange = useCallback((range: TrashRow[]) => setSelected(new Set(range.map(rowKey))), []);
  const restoreOne = useCallback((row: TrashRow) => void restore([row]), [restore]);
  const askDeleteForeverOne = useCallback((row: TrashRow) => askDeleteForever([row]), [askDeleteForever]);

  // Escape clears the selection; Cmd+A (Ctrl+A) selects every row; the
  // delete keys ask "Delete forever?" for the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTypingTarget(e.target) || confirm || clashes) return;
      if (e.key === "Escape" && selected.size > 0) {
        setSelected(new Set());
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "a" && rows.length > 0) {
        e.preventDefault();
        setSelected(new Set(rows.map(rowKey)));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [rows, selected.size, confirm, clashes]);
  useTrashShortcuts({
    enabled: selectedRows.length > 0 && !confirm && !clashes,
    onTrash: () => askDeleteForever(selectedRows),
    onForever: () => askDeleteForever(selectedRows),
  });

  const viewState = trashViewState({
    fresh: fresh || query.isError,
    isError: query.isError,
    total: driveRows.length,
    shown: rows.length,
  });

  const header = (
    <PageTop
      title={TRASH_TITLE}
      className="px-4"
      actions={
        <>
          <SearchInput
            value={search}
            onChange={setSearch}
            placeholder="Search Trash"
            className="w-36 sm:w-56"
          />
          {drivesWithItems.length > 1 && (
            <FilterPillSelect
              ariaLabel="Drive"
              value={drive}
              onValueChange={setDrive}
              options={[
                { value: ALL_DRIVES, label: "All drives" },
                ...drivesWithItems.map((d) => ({ value: d.label, label: d.name })),
              ]}
            />
          )}
          <Button
            variant="destructive"
            size="sm"
            className="h-8 whitespace-nowrap px-3 text-sm text-white"
            disabled={busy || emptiable.length === 0}
            onClick={() => setConfirm({ kind: "empty" })}
          >
            Empty trash
          </Button>
        </>
      }
    />
  );

  // The top bar names the page, as on My Drive and Starred; without it the
  // bar kept the default "Welcome to Hippius Drive".
  return (
    <DashboardTitleWrapper mainText={TRASH_TITLE} info={trashInfo(listing ? retention : null)}>
      <div className="flex min-w-0 flex-col">
        {header}
        <div className={cn("flex flex-col gap-3 px-4", selectedRows.length > 0 ? "pb-28" : "pb-8")}>
          {listing?.incomplete && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-grey-50 dark:text-grey-dark-600">
              <span>Some drives&apos; Trash couldn&apos;t be read.</span>
              <button
                type="button"
                onClick={() => void query.refetch()}
                className="rounded font-medium text-primary-50 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-50 dark:text-primary-brand-dark"
              >
                Try again
              </button>
            </div>
          )}

          {rows.length > 0 && <p className="text-sm text-grey-50 dark:text-grey-dark-600">{retentionNotice(retention)}</p>}

          {viewState === "loading" ? (
            <TrashSkeleton />
          ) : viewState === "error" ? (
            <StateCard
              title="Couldn't load Trash"
              action={
                <Button variant="raised" size="sm" className="h-8 px-3 text-sm" onClick={() => void query.refetch()}>
                  Try again
                </Button>
              }
            />
          ) : viewState === "empty" ? (
            <StateCard icon title="Trash is empty" note={emptyTrashNote(retention)} />
          ) : viewState === "no-matches" ? (
            <StateCard
              title="Nothing in Trash matches"
              action={
                <Button variant="raised" size="sm" className="h-8 px-3 text-sm" onClick={() => setSearch("")}>
                  Clear search
                </Button>
              }
            />
          ) : (
            <TrashTable
              accountId={polkadotAddress ?? ""}
              expanded={expanded}
              onToggleExpanded={toggleExpanded}
              rows={rows}
              retention={retention}
              selected={selected}
              busy={busy}
              onToggle={toggle}
              onToggleAll={toggleAll}
              onSelectRange={selectRange}
              onRestore={restoreOne}
              onDeleteForever={askDeleteForeverOne}
            />
          )}
        </div>

        {selectedRows.length > 0 && (
          <div className="fixed bottom-8 left-1/2 z-50 w-full max-w-lg -translate-x-1/2">
            <div
              role="toolbar"
              aria-label="Selected items"
              className="flex items-center justify-between gap-2 rounded-full bg-primary-50 px-4 py-2 text-grey-100 shadow-lg"
            >
              <span className="min-w-0 truncate text-sm font-medium">{selectedRows.length} selected</span>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="!text-grey-100 hover:!text-grey-90"
                  disabled={busy}
                  onClick={() => setSelected(new Set())}
                >
                  Cancel
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  className="flex items-center gap-1 whitespace-nowrap !text-grey-100 hover:!text-grey-90"
                  disabled={busy}
                  onClick={() => void restore(selectedRows)}
                  aria-label="Restore"
                >
                  <RotateCcw className="size-4" />
                  <span className="max-sm:hidden">Restore</span>
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  className="flex items-center gap-1 whitespace-nowrap !text-grey-100 hover:!text-error-70"
                  disabled={busy || selectedRows.some((r) => !r.canDeleteForever)}
                  title={selectedRows.some((r) => !r.canDeleteForever) ? NO_DELETE_REASON : undefined}
                  onClick={() => askDeleteForever(selectedRows)}
                  aria-label={DELETE_FOREVER_BUTTON}
                >
                  <Trash2 className="size-4" />
                  <span className="max-sm:hidden">{DELETE_FOREVER_BUTTON}</span>
                </Button>
              </div>
            </div>
          </div>
        )}

        <ConfirmationDialog
          open={confirm !== null}
          onClose={() => setConfirm(null)}
          onBack={() => setConfirm(null)}
          onConfirm={() => {
            const pending = confirm;
            setConfirm(null);
            if (pending?.kind === "forever") void deleteForever(pending.rows);
            else if (pending?.kind === "empty") void empty();
          }}
          heading={confirm?.kind === "empty" ? EMPTY_TRASH_TITLE : DELETE_FOREVER_TITLE}
          text={
            confirm?.kind === "empty"
              ? emptyTrashText(emptiable.length)
              : deleteForeverText(confirm?.kind === "forever" ? confirm.rows.map((r) => r.name) : [])
          }
          button={confirm?.kind === "empty" ? EMPTY_TRASH_BUTTON : DELETE_FOREVER_BUTTON}
          icon={<Trash2 className="size-[18px] text-white" strokeWidth={2.5} />}
          iconBgColor="bg-[#fc7d73]"
          confirmVariant="destructive"
          disableButton={busy}
        />

        <NameClashDialog request={clashes?.request ?? null} onDone={onClashAnswered} />
      </div>
    </DashboardTitleWrapper>
  );
}

type TrashTableProps = {
  accountId: string;
  /** Folders opened to see what they hold, by `rowKey`. */
  expanded: ReadonlySet<string>;
  onToggleExpanded: (row: TrashRow) => void;
  rows: TrashRow[];
  retention: number;
  selected: Set<string>;
  busy: boolean;
  onToggle: (row: TrashRow) => void;
  onToggleAll: () => void;
  /** Shift-click: the rows from the anchor to the clicked one become the selection. */
  onSelectRange: (rows: TrashRow[]) => void;
  onRestore: (row: TrashRow) => void;
  onDeleteForever: (row: TrashRow) => void;
};

/**
 * The Trash list, built from the same table parts as Drive's files table so
 * the two look the same. Unlike Drive, the checkbox column is always shown.
 */
function TrashTable({
  accountId,
  expanded,
  onToggleExpanded,
  rows,
  retention,
  selected,
  busy,
  onToggle,
  onToggleAll,
  onSelectRange,
  onRestore,
  onDeleteForever,
}: TrashTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);
  // Shift-click extends from the last row clicked on its own, over the rows
  // in the order they are shown, as on Drive.
  const anchorRef = useRef<string | null>(null);
  const toggleRow = useCallback(
    (row: TrashRow) => {
      anchorRef.current = rowKey(row);
      onToggle(row);
    },
    [onToggle],
  );
  const selectedCount = rows.filter((r) => selected.has(rowKey(r))).length;
  const allSelected = rows.length > 0 && selectedCount === rows.length;
  // Files keep a chevron-wide spacer only when a folder is shown, so their names line up with the folders'.
  const hasFolder = rows.some((r) => r.isFolder);

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: "selection",
        enableSorting: false,
        header: () => (
          <div className="flex h-full items-center justify-center">
            <FileCheckbox
              selected={allSelected}
              indeterminate={selectedCount > 0}
              onChange={onToggleAll}
              ariaLabel={allSelected ? "Clear selection" : "Select all"}
            />
          </div>
        ),
        cell: ({ row }) => (
          <div className="flex h-full items-center justify-center">
            <FileCheckbox
              selected={selected.has(rowKey(row.original))}
              onChange={() => toggleRow(row.original)}
              ariaLabel={`Select ${row.original.name}`}
            />
          </div>
        ),
      }),
      columnHelper.accessor("name", {
        id: "name",
        header: "Name",
        sortingFn: (a, b, id) => macosNameCmp(a.getValue<string>(id), b.getValue<string>(id)),
        cell: ({ row }) => (
          <TrashNameCell row={row.original} spacer={hasFolder} open={expanded.has(rowKey(row.original))} onToggleOpen={onToggleExpanded} />
        ),
      }),
      columnHelper.accessor((r) => locationOf(r.driveName, r.parentPath), {
        id: "location",
        header: "Location",
        sortingFn: (a, b, id) => macosNameCmp(a.getValue<string>(id), b.getValue<string>(id)),
        cell: ({ getValue }) => (
          <div className={FILE_TABLE_META_TEXT_CLASS} title={getValue()}>
            {getValue()}
          </div>
        ),
      }),
      // Sorted by when the server deletes it forever, soonest first.
      columnHelper.accessor((r) => r.purgeAt || r.trashedAt + retention * 86_400, {
        id: "deleted",
        header: "Deleted forever",
        sortDescFirst: false,
        cell: ({ row }) => {
          const status = rowStatus(row.original);
          const exact = `Moved to Trash ${deletedExact(row.original.trashedAt)}`;
          return (
            <div className={FILE_TABLE_META_TEXT_CLASS} title={status ? `${status}. ${exact}` : exact}>
              {status ?? deletedForeverIn(daysUntilDeleted(row.original, retention))}
            </div>
          );
        },
      }),
      columnHelper.accessor("totalBytes", {
        id: "size",
        header: "Size",
        cell: ({ row }) => <div className={FILE_TABLE_META_TEXT_CLASS}>{sizeLabel(row.original, formatBytes)}</div>,
      }),
      columnHelper.display({
        id: "actions",
        header: "",
        enableSorting: false,
        cell: ({ row }) => (
          <TrashRowMenu row={row.original} busy={busy} onRestore={onRestore} onDeleteForever={onDeleteForever} />
        ),
      }),
    ],
    [allSelected, selectedCount, selected, busy, retention, toggleRow, onToggleAll, onRestore, onDeleteForever, expanded, onToggleExpanded, hasFolder],
  );

  const table = useReactTable({
    columns,
    data: rows,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getRowId: rowKey,
  });

  return (
    <TrashTableFrame>
      <TableModule.THead className="!bg-transparent">
        {table.getHeaderGroups().map((group) => (
          <TableModule.Tr key={group.id} className="border-b-grey-dark-100 dark:border-b-black-300">
            {group.headers.map((header) => (
              <TableModule.Th
                key={header.id}
                header={header}
                align={header.id === "selection" ? "center" : "left"}
                disableUppercase
                disableResize
                className={FILE_TABLE_HEADER_CELL_CLASS}
              />
            ))}
          </TableModule.Tr>
        ))}
      </TableModule.THead>
      <TableModule.TBody>
        {table.getRowModel().rows.map((row) => {
          const isSelected = selected.has(row.id);
          const isOpen = row.original.isFolder && expanded.has(row.id);
          return (
            <React.Fragment key={row.id}>
            <TableModule.Tr
              rowHover
              transparent
              aria-selected={isSelected}
              // Keeps a Shift-click from selecting the rows' text.
              onMouseDown={(e) => {
                if (e.shiftKey) e.preventDefault();
              }}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest("button, [role='menu']")) return;
                if (e.shiftKey) {
                  const shown = table.getRowModel().rows.map((r) => r.original);
                  onSelectRange(rangeBetween(shown, rowKey, anchorRef.current, row.id));
                  return;
                }
                // A plain click and a Cmd/Ctrl-click both add or remove the row.
                toggleRow(row.original);
              }}
              className={cn(FILE_TABLE_ROW_CLASS, isSelected && FILE_TABLE_ROW_SELECTED_CLASS)}
            >
              {row.getVisibleCells().map((cell) => (
                <TableModule.Td
                  key={cell.id}
                  cell={cell}
                  className={cn(
                    FILE_TABLE_CELL_CLASS,
                    (cell.column.id === "selection" || cell.column.id === "actions") && "p-0",
                  )}
                />
              ))}
            </TableModule.Tr>
            {isOpen && <TrashFolderRows row={row.original} accountId={accountId} />}
            </React.Fragment>
          );
        })}
      </TableModule.TBody>
    </TrashTableFrame>
  );
}

/** Drive's card around a fixed-layout table with the Trash columns. */
function TrashTableFrame({ children, ...rest }: { children: React.ReactNode } & React.AriaAttributes) {
  return (
    <TableModule.TableWrapper className="rounded-[8px] border-grey-dark-100 bg-white dark:border-black-300 dark:bg-black-primary-bg">
      <TableModule.Table aria-label="Trash" className="w-full table-fixed border-collapse" style={{ borderSpacing: 0 }} {...rest}>
        <colgroup>
          {COLUMN_ORDER.map((id) => (
            <col key={id} style={COLUMN_PX[id] ? { width: `${COLUMN_PX[id]}px` } : undefined} />
          ))}
        </colgroup>
        {children}
      </TableModule.Table>
    </TableModule.TableWrapper>
  );
}

function TrashNameCell({ row, open, spacer, onToggleOpen }: { row: TrashRow; open: boolean; spacer: boolean; onToggleOpen: (row: TrashRow) => void }) {
  const type = row.isFolder ? undefined : getFileTypeFromExtension(row.name.includes(".") ? (row.name.split(".").pop() ?? null) : null);
  const { icon: Icon, color } = getFileIcon(type ?? undefined, row.isFolder);
  return (
    <div className="flex min-w-0 items-center">
      {/* A folder opens in place to show what it holds; files keep the same indent while a folder is in the list. */}
      {row.isFolder ? (
        <button
          type="button"
          onClick={() => onToggleOpen(row)}
          aria-expanded={open}
          aria-label={open ? `Close ${row.name}` : `Open ${row.name}`}
          className="mr-1 flex size-5 shrink-0 items-center justify-center rounded text-grey-60 transition-colors hover:text-grey-20 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-50 dark:text-grey-dark-700 dark:hover:text-grey-dark-200"
        >
          {open ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
        </button>
      ) : spacer ? (
        <span aria-hidden data-testid="trash-name-spacer" className="mr-1 size-5 shrink-0" />
      ) : null}
      <Icon className={cn("mr-2 size-5 shrink-0", color)} />
      <MiddleTruncatedName name={row.name} className="text-grey-20 dark:text-grey-light-100" />
    </div>
  );
}

function TrashRowMenu({
  row,
  busy,
  onRestore,
  onDeleteForever,
}: {
  row: TrashRow;
  busy: boolean;
  onRestore: (row: TrashRow) => void;
  onDeleteForever: (row: TrashRow) => void;
}) {
  const items: ActionItem[] = [
    {
      icon: <RotateCcw className="size-4" />,
      itemTitle: restoreLabel(row),
      disabled: busy,
      onItemClick: () => onRestore(row),
    },
    {
      icon: <Trash2 className="size-4" />,
      itemTitle: DELETE_FOREVER_BUTTON,
      variant: "destructive",
      disabled: busy || !row.canDeleteForever,
      tooltip: row.canDeleteForever ? undefined : NO_DELETE_REASON,
      onItemClick: () => onDeleteForever(row),
    },
  ];
  return (
    <div className="flex items-center justify-center">
      <TableActionMenu dropdownTitle="" items={items}>
        <Button variant="ghost" size="auto" aria-label={`More for ${row.name}`} className="h-6 w-6 p-0 text-grey-70">
          <MoreVertical className="size-4" />
        </Button>
      </TableActionMenu>
    </div>
  );
}

function TrashSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading Trash">
      <TrashTableFrame aria-hidden>
        <TableModule.TBody>
          <FolderRowsSkeleton rows={6} orderedColumnIds={[...COLUMN_ORDER]} nameIndentPx={8} />
        </TableModule.TBody>
      </TrashTableFrame>
    </div>
  );
}

function StateCard({ title, note, icon = false, action }: { title: string; note?: string; icon?: boolean; action?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-dashed border-grey-80 px-4 py-16 text-center dark:border-[#2c2c2c]">
      {icon && (
        <span className="flex size-12 items-center justify-center rounded-full bg-grey-90 text-grey-50 dark:bg-white/5 dark:text-grey-dark-600">
          <Trash2 className="size-5" strokeWidth={1.6} />
        </span>
      )}
      <p className="text-base font-medium text-grey-10 dark:text-grey-light-100">{title}</p>
      {note && <p className="-mt-2 text-sm text-grey-50 dark:text-grey-dark-600">{note}</p>}
      {action}
    </div>
  );
}
