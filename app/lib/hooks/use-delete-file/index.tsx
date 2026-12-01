import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/app/lib/hooks/api/useDriveStorageStats";
import { SHARES_QUERY_KEY } from "@/app/lib/hooks/useSharedFiles";
import { notifyFilesMutated } from "@/app/lib/utils/fileMutationEvents";
import { useMutation, type QueryClient } from "@tanstack/react-query";
import { useWalletAuth } from "@/lib/wallet-auth-context";
import { queryClientAtom } from "jotai-tanstack-query";
import { useAtomValue } from "jotai";
import { invoke } from "@tauri-apps/api/core";
import { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import { toast } from "sonner";
import { useRef } from "react";
import { deleteFilesForever, moveToTrash, newTrashJobId, onTrashProgress, type MoveToTrashResult } from "@/app/lib/tauri/trash";
import { movingToTrashMessage, progressMessage } from "@/app/lib/trash/copy";
import { showMovedToTrashToast } from "@/app/lib/trash/trashToast";
import type { DeleteMode } from "@/app/lib/trash/deleteMode";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { driveRelativePathFor } from "@/app/lib/utils/driveRelativePath";
import { REMOTE_SOURCE_PREFIX } from "@/app/lib/hooks/use-nested-folder-listing";
import { removalOf, usePendingRemovals } from "@/app/lib/drive/pendingRemovals";

export type FileToDelete = FormattedUserFile;

/** What a delete is asked to do besides deleting. */
export interface DeleteFilesOptions {
  /**
   * "Also turn off its links": the links to turn off once each file is
   * deleted. Rust turns them off only after the delete succeeds.
   */
  turnOffLinks?: Map<FormattedUserFile, string[]>;
  /**
   * `trash`: Move to Trash, with Undo. `forever` (only offered while the
   * server has Trash): Rust's `delete_files_forever`, since the sync engine
   * would send a plain local delete to Trash. `legacy`: today's delete.
   */
  mode?: DeleteMode;
}

/** `delete_files`'s answer, or `move_to_trash`'s under `trash`. */
interface DeleteFilesResult {
  deleted: number;
  failed: Array<{ name: string; error: string }>;
  linksTurnedOff?: number;
  linksFailed?: number;
  trash?: MoveToTrashResult;
}

/**
 * What the toast adds about the links: how many were turned off, or, when
 * some could not be, where to turn them off by hand.
 */
export function linksOutcomeNote(turnedOff: number, failed: number): string | null {
  if (failed > 0) {
    return failed === 1
      ? "1 link couldn't be turned off: open Shared Links to turn it off."
      : `${failed} links couldn't be turned off: open Shared Links to turn them off.`;
  }
  if (turnedOff > 0) return turnedOff === 1 ? "Its link is turned off." : `${turnedOff} links are turned off.`;
  return null;
}

/**
 * How Rust names a row to delete. A row with a copy here is named as
 * always (its local path, or its name). A row with none (browsed from the
 * server, or not downloaded here) is named by its path in the drive, since
 * Rust finds it on Hippius by that path; a folder row carries only its
 * name, so the path is rebuilt from where it was listed.
 */
export function deleteRequestPath(f: FileToDelete): { name: string; source: string | null } {
    if (!isCloudOnlyRow(f)) return { name: f.actualFileName || f.name, source: f.source ?? null };
    const source = f.source && !f.source.startsWith(REMOTE_SOURCE_PREFIX) ? f.source : null;
    return { name: driveRelativePathFor(f), source };
}

/**
 * The id Rust can look a file row up by on Hippius: the server row's
 * `fileId`. Without it Rust lists the row's whole folder to find it, which
 * for a drive root of tens of thousands of photos takes minutes. A folder
 * has none.
 */
export function deleteRequestFileId(f: FileToDelete): string | null {
    return !f.isFolder && f.fileId ? f.fileId : null;
}

/** Where a row sits, as the list hides it while it is being deleted. */
export function deletePlace(f: FileToDelete) {
    return removalOf(f.label, driveRelativePathFor(f));
}

/**
 * Pure: which rows of a delete that partly failed leave the list and which
 * come back. Rust names each failure by the name the row was sent under;
 * when every failure names exactly one row, those come back and the rest
 * stay gone. Anything less certain brings every row back, and the listing,
 * read again right after, drops the ones that did go: a row is never
 * hidden while its file is still there.
 */
export function splitByFailures(
    files: FileToDelete[],
    failedNames: string[],
): { gone: FileToDelete[]; back: FileToDelete[] } {
    if (failedNames.length === 0) return { gone: files, back: [] };
    const back = files.filter((f) => failedNames.includes(deleteRequestPath(f).name));
    if (back.length !== failedNames.length) return { gone: [], back: files };
    return { gone: files.filter((f) => !back.includes(f)), back };
}

/** A delete that failed after some rows were dealt with: the list is already right. */
class SettledDeleteError extends Error {}

function names(files: FileToDelete[]): string[] {
    return files.map((f) => f.actualFileName?.split("/").pop() || f.name);
}

/** What every delete refreshes: listings, storage figures. */
async function refreshAfterDelete(queryClient: QueryClient, address: string) {
    await Promise.all([
        notifyFilesMutated(queryClient, address),
        queryClient.invalidateQueries({ queryKey: [DRIVE_STORAGE_STATS_QUERY_KEY] }),
    ]);
}

export const useDeleteFile = ({
    files,
}: {
    files: FileToDelete[],
}) => {
    const { polkadotAddress } = useWalletAuth();
    const queryClient = useAtomValue(queryClientAtom);
    // The rows leave the list the moment the delete starts, and come back
    // if it fails.
    const removals = usePendingRemovals();
    const settleRows = (failedNames: string[]) => {
        const { gone, back } = splitByFailures(files, failedNames);
        removals.settle(gone.map(deletePlace));
        removals.restore(back.map(deletePlace));
    };

    // Track toast for proper cleanup
    const loadingToastRef = useRef<string | number | null>(null);

    return useMutation<DeleteFilesResult, Error, DeleteFilesOptions | void, { places: ReturnType<typeof deletePlace>[] }>({
        mutationKey: ["delete-files", files.map(f => f.actualFileName || f.name).join(',')],
        onMutate: (options) => {
            // The places as they were when the delete started: the hook can
            // re-render with other rows (a cleared selection) before it ends.
            const places = files.map(deletePlace);
            removals.hide(places);
            if (options && options.mode === "trash") {
                loadingToastRef.current = toast.loading(movingToTrashMessage(names(files)));
                return { places };
            }
            const fileCount = files.length;
            const isMultiple = fileCount > 1;
            const firstFileName = files[0]?.actualFileName || files[0]?.name || "file";

            const loadingMessage = isMultiple
                ? `Deleting ${fileCount} files...`
                : `Deleting "${firstFileName}"...`;

            loadingToastRef.current = toast.loading(loadingMessage);
            return { places };
        },
        onSuccess: (result, _options, context) => {
            if (result.trash && polkadotAddress) {
                // The loading toast becomes the result, with Undo.
                const toastId = loadingToastRef.current ?? undefined;
                loadingToastRef.current = null;
                showMovedToTrashToast({
                    toastId,
                    names: names(files),
                    result: result.trash,
                    accountId: polkadotAddress,
                    // Undo: the rows come back at once, then the lists are read again.
                    onChanged: () => {
                        removals.restore(context?.places ?? []);
                        return refreshAfterDelete(queryClient, polkadotAddress);
                    },
                });
                return;
            }
            if (loadingToastRef.current) {
                toast.dismiss(loadingToastRef.current);
                loadingToastRef.current = null;
            }

            const fileCount = files.length;
            const isMultiple = fileCount > 1;
            const firstFileName = files[0]?.actualFileName || files[0]?.name || "file";

            const successMessage = isMultiple
                ? `Successfully deleted ${fileCount} files`
                : `Successfully deleted "${firstFileName}"`;

            const linksFailed = result?.linksFailed ?? 0;
            const links = linksOutcomeNote(result?.linksTurnedOff ?? 0, linksFailed);
            if (linksFailed > 0) {
                // The files are gone; only some links are still on.
                toast.warning(`Deleted. ${links}`);
            } else {
                toast.success(links ? `${successMessage}. ${links}` : successMessage);
            }
        },
        onError: (error: Error, options, context) => {
            if (!(error instanceof SettledDeleteError)) removals.restore(context?.places ?? []);
            if (loadingToastRef.current) {
                toast.dismiss(loadingToastRef.current);
                loadingToastRef.current = null;
            }

            const fileCount = files.length;
            const isMultiple = fileCount > 1;
            const firstFileName = files[0]?.actualFileName || files[0]?.name || "file";

            if (options && options.mode === "trash") {
                toast.error(
                    isMultiple ? "Couldn't move these items to Trash" : `Couldn't move “${names(files)[0]}” to Trash`,
                    { description: error.message },
                );
                return;
            }

            const errorMessage = isMultiple
                ? `Failed to delete ${fileCount} files: ${error.message}`
                : `Failed to delete "${firstFileName}": ${error.message}`;

            toast.error(errorMessage);
        },
        onSettled: () => {
            if (loadingToastRef.current) {
                toast.dismiss(loadingToastRef.current);
                loadingToastRef.current = null;
            }
        },
        mutationFn: async (options) => {
            if (files.length === 0) throw new Error("No files to delete");
            if (!polkadotAddress) throw new Error("Wallet not connected");

            if (options && options.mode === "trash") {
                const jobId = newTrashJobId();
                const loadingId = loadingToastRef.current;
                const stop = await onTrashProgress(jobId, (progress) => {
                    if (loadingId !== null) toast.loading(movingToTrashMessage(names(files), progress), { id: loadingId });
                }).catch(() => null);
                let trash: MoveToTrashResult;
                try {
                    trash = await moveToTrash(polkadotAddress, jobId, files.map((f) => ({
                        ...deleteRequestPath(f),
                        label: f.label ?? null,
                        fileId: deleteRequestFileId(f),
                    })));
                } finally {
                    stop?.();
                }
                if (trash.trashed === 0) {
                    const reasons = trash.failed.map((f) => f.error).join(" ");
                    throw new Error(reasons || "Nothing was moved to Trash.");
                }
                settleRows(trash.failed.map((f) => f.name));
                window.dispatchEvent(new CustomEvent("sync_progress_update"));
                // The items are in Trash once Rust answers: the toast says so
                // now. Refreshing every list (the whole drive listing among
                // them) can take a long while, and awaiting it here kept the
                // "Moving..." spinner up after the move had finished.
                void refreshAfterDelete(queryClient, polkadotAddress).catch(() => undefined);
                return { deleted: trash.trashed, failed: [], trash };
            }

            // Single Rust call handles path resolution, deletion, and sync trigger
            const turnOffLinks = options ? options.turnOffLinks : undefined;
            const requests = files.map((f) => ({
                ...deleteRequestPath(f),
                label: f.label ?? null,
                size: f.size ?? 0,
                turnOffLinks: turnOffLinks?.get(f) ?? [],
                fileId: deleteRequestFileId(f),
            }));
            let result: DeleteFilesResult;
            if (options && options.mode === "forever") {
                const jobId = newTrashJobId();
                const loadingId = loadingToastRef.current;
                const stop = await onTrashProgress(jobId, (progress) => {
                    if (loadingId !== null) toast.loading(progressMessage("delete", progress, files.length), { id: loadingId });
                }).catch(() => null);
                try {
                    result = await deleteFilesForever(polkadotAddress, jobId, requests);
                } finally {
                    stop?.();
                }
            } else {
                result = await invoke<DeleteFilesResult>("delete_files", { accountId: polkadotAddress, files: requests });
            }

            settleRows(result.failed.map((f) => f.name));
            if (result.failed.length > 0) {
                const errorMessages = result.failed.map((f) => `${f.name}: ${f.error}`).join("; ");
                // Some did go: read the lists again so they leave too.
                if (result.deleted > 0) void refreshAfterDelete(queryClient, polkadotAddress).catch(() => undefined);
                throw new SettledDeleteError(`Failed to delete some files: ${errorMessages}`);
            }

            // Notify sync progress system so the widget refreshes immediately
            window.dispatchEvent(new CustomEvent("sync_progress_update"));

            // Refresh every file audience: the TanStack-cached lists AND the
            // non-cached nested folder listings. The latter is what makes a
            // delete inside a subfolder visible without navigating away —
            // see `notifyFilesMutated`.
            await Promise.all([
                notifyFilesMutated(queryClient, polkadotAddress),
                queryClient.invalidateQueries({
                    queryKey: [DRIVE_STORAGE_STATS_QUERY_KEY],
                }),
                // Links turned off leave Shared Links and every Insights button.
                (result.linksTurnedOff ?? 0) > 0
                    ? queryClient.invalidateQueries({ queryKey: [SHARES_QUERY_KEY] })
                    : Promise.resolve(),
            ]);
            return result;
        },
    });
};

export default useDeleteFile;
