"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import DashboardTitleWrapper from "@/components/dashboard-title-wrapper";
import { trashInfo } from "@/components/dashboard-title-wrapper/pageInfo";
import Link from "next/link";
import FolderSearch from "@/components/page-sections/drive/FolderSearch";
import { SkeletonBlock } from "@/components/ui/SkeletonLoader";
import FilterPills from "@/components/page-sections/drive/FilterPills";
import FilesPanel from "@/components/page-sections/drive/FilesPanel";
import { SelectionToolbarProvider } from "@/components/page-sections/drive/SelectionToolbarSlot";
import { Button } from "@/components/ui/button";
import { FilterPillSelect } from "@/components/ui/filter-pill";
import ConfirmationDialog from "@/app/components/ConfirmationDialog";
import PointerMenu from "@/components/ui/context-menu/PointerMenu";
import type { ActionItem } from "@/app/components/ui/alt-table/TableActionMenu";
import { RotateCcw, Trash2 } from "lucide-react";
import NameClashDialog from "@/components/page-sections/drive/move/NameClashDialog";
import type { Clash, ClashAnswers } from "@/app/lib/drive-move/runMove";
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
  emptyTrashNote,
  emptyTrashText,
  itemCount,
  progressMessage,
  restoredMessage,
  retentionDays,
  retentionNotice,
} from "@/app/lib/trash/copy";
import {
  activeTrashFilterCount,
  clashDestinationName,
  matchesTrashFilters,
  restoreLabel,
  rowKey,
  trashViewState,
  visibleTrashRows,
  type TrashFilters,
} from "./trashRows";
import { NO_DELETE_REASON, StateCard, TrashSkeleton, TrashTable } from "./TrashTable";
import TrashSelectionToolbar from "./TrashSelectionToolbar";

export { TRASH_QUERY_KEY };
const ALL_DRIVES = "__all__";


export const TRASH_TITLE = "Trash";

/** What a Trash call that failed outright could not do, said per action. */
function failedMessage(action: TrashProgress["action"], count: number): string {
  const them = count === 1 ? "it" : "them";
  switch (action) {
    case "restore":
      return `Couldn't restore ${them}. Try again.`;
    case "empty":
      return "Couldn't empty Trash. Try again.";
    case "trash":
      return `Couldn't move ${them} to Trash. Try again.`;
    default:
      return `Couldn't delete ${them}. Try again.`;
  }
}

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
  // A row's right-click menu: where it opened and the rows it acts on.
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; rows: TrashRow[] } | null>(null);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<TrashFilters>({});
  const filterCount = activeTrashFilterCount(filters);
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
    () =>
      visibleTrashRows(driveRows, { drive: ALL_DRIVES, allDrives: ALL_DRIVES, search, leaving }).filter((r) =>
        matchesTrashFilters(r, filters),
      ),
    [driveRows, search, leaving, filters],
  );
  const selectedRows = useMemo(() => rows.filter((r) => selected.has(rowKey(r))), [rows, selected]);
  // A row that left the list (restored elsewhere, deleted) leaves the
  // selection and stops being open. A search or a filter only hides rows, so
  // it keeps both; an action acts only on the rows shown (`selectedRows`).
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
        toast.error(failedMessage(action, count), { id: toastId, description: errorMessage(err) });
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

  const select = useCallback((picked: TrashRow[]) => setSelected(new Set(picked.map(rowKey))), []);

  // Right-click acts on the selection when the row is in it, as in Finder;
  // on any other row it picks that row first.
  const openRowMenu = useCallback(
    (row: TrashRow, at: { x: number; y: number }) => {
      const key = rowKey(row);
      const targets = selected.has(key) ? selectedRows : [row];
      if (!selected.has(key)) setSelected(new Set([key]));
      setRowMenu({ ...at, rows: targets });
    },
    [selected, selectedRows],
  );
  const rowMenuItems = useMemo((): ActionItem[] => {
    const targets = rowMenu?.rows ?? [];
    const cannotDelete = targets.some((r) => !r.canDeleteForever);
    return [
      {
        icon: <RotateCcw className="size-4" />,
        itemTitle: targets.length === 1 ? restoreLabel(targets[0]) : "Restore",
        disabled: busy,
        onItemClick: () => void restore(targets),
      },
      {
        icon: <Trash2 className="size-4" />,
        itemTitle: DELETE_FOREVER_BUTTON,
        variant: "destructive",
        disabled: busy || cannotDelete,
        tooltip: cannotDelete ? NO_DELETE_REASON : undefined,
        onItemClick: () => askDeleteForever(targets),
      },
    ];
  }, [rowMenu, busy, restore, askDeleteForever]);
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

  // Drive web's toolbar: the drive, then the file type, size and date
  // filters, then Empty Trash.
  const controls = (
    <>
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
      {viewState !== "empty" && viewState !== "error" && (
        <FilterPills
          selectedFileExtension={filters.fileExtension}
          selectedFileSizes={filters.fileSizes ?? []}
          selectedDateRange={filters.deletedBetween}
          onFileExtensionChange={(fileExtension) => setFilters((f) => ({ ...f, fileExtension }))}
          onFileSizesChange={(fileSizes) => setFilters((f) => ({ ...f, fileSizes }))}
          onDateRangeChange={(deletedBetween) => setFilters((f) => ({ ...f, deletedBetween }))}
        />
      )}
      {filterCount > 0 && (
        <button
          type="button"
          onClick={() => setFilters({})}
          className="rounded text-body-03 text-drive-accent-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
        >
          Clear filters
        </button>
      )}
      {viewState !== "empty" && (
        <Button
          variant="destructiveSolid"
          size="compact"
          disabled={busy || emptiable.length === 0 || viewState === "loading"}
          onClick={() => setConfirm({ kind: "empty" })}
        >
          {EMPTY_TRASH_BUTTON}
        </Button>
      )}
    </>
  );

  // The top bar names the page; the panel starts with what happens here.
  return (
    <DashboardTitleWrapper mainText={TRASH_TITLE} info={trashInfo(listing ? retention : null)}>
      <div className="flex min-w-0 flex-col">
        <div className="flex w-full flex-col gap-3 px-3 pb-10">
          {listing?.incomplete && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body-03 text-drive-text-subtle">
              <span>Some drives&apos; Trash couldn&apos;t be read.</span>
              <button
                type="button"
                onClick={() => void query.refetch()}
                className="rounded font-medium text-drive-accent-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
              >
                Try again
              </button>
            </div>
          )}

          <SelectionToolbarProvider>
            <FilesPanel
              title={TRASH_TITLE}
              lead={
                <div className="flex min-w-0 items-center gap-2">
                  {/* While the list is read, bars where the retention line
                      and the search will be, so neither pops in after. */}
                  {viewState === "loading" && (
                    <div aria-hidden data-testid="trash-lead-loading" className="flex min-w-0 items-center gap-2">
                      <SkeletonBlock className="h-4 w-[360px] max-w-full" />
                      <SkeletonBlock className="size-7 shrink-0 rounded-md" />
                    </div>
                  )}
                  {driveRows.length > 0 && viewState !== "loading" && (
                    <p className="text-body-03 text-drive-text-muted">
                      {retentionNotice(retention)}{" "}
                      <Link
                        href="/settings?section=general"
                        className="rounded text-drive-accent-link hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-drive-accent"
                      >
                        Trash settings
                      </Link>
                    </p>
                  )}
                  {viewState !== "empty" && viewState !== "loading" && (
                    <FolderSearch value={search} onChange={setSearch} placeholder="Search Trash" />
                  )}
                </div>
              }
              controls={controls}
            >
              {viewState === "loading" ? (
                <TrashSkeleton />
              ) : viewState === "error" ? (
                <StateCard
                  title="Couldn't load Trash"
                  action={
                    <Button variant="secondary" size="xs" onClick={() => void query.refetch()}>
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
                    <Button
                      variant="secondary"
                      size="xs"
                      onClick={() => {
                        setSearch("");
                        setFilters({});
                      }}
                    >
                      {filterCount > 0 ? "Clear search and filters" : "Clear search"}
                    </Button>
                  }
                />
              ) : (
                // A click on the panel past the last row lets the selection go.
                <div
                  className="min-h-full"
                  onClick={(e) => {
                    if (!(e.target as HTMLElement).closest("tr, button, a, [role='menu']")) setSelected(new Set());
                  }}
                >
                  <TrashTable
                    accountId={polkadotAddress ?? ""}
                    expanded={expanded}
                    onToggleExpanded={toggleExpanded}
                    rows={rows}
                    retention={retention}
                    selected={selected}
                    busy={busy}
                    onSelect={select}
                    onToggle={toggle}
                    onRestore={restoreOne}
                    onDeleteForever={askDeleteForeverOne}
                    onRowMenu={openRowMenu}
                  />
                </div>
              )}
            </FilesPanel>
            <TrashSelectionToolbar
              rows={selectedRows}
              busy={busy}
              onClear={() => setSelected(new Set())}
              onRestore={(targets) => void restore(targets)}
              onDeleteForever={askDeleteForever}
            />
          </SelectionToolbarProvider>
        </div>

        {rowMenu && (
          <PointerMenu
            x={rowMenu.x}
            y={rowMenu.y}
            label={rowMenu.rows.length === 1 ? rowMenu.rows[0].name : itemCount(rowMenu.rows.length)}
            items={rowMenuItems}
            onClose={() => setRowMenu(null)}
          />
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
          confirmVariant="destructive"
          disableButton={busy}
        />

        <NameClashDialog request={clashes?.request ?? null} onDone={onClashAnswered} />
      </div>
    </DashboardTitleWrapper>
  );
}
