"use client";

import React, { useEffect, useState } from "react";
import { errorMessage } from "@/lib/utils/errorUtils";
import { UPLOAD_FOLDER_LABEL, uploadDescription } from "./uploadActions";
import { Folder, FolderPlus } from "lucide-react";
import { toast } from "sonner";
import { open as openSelection } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { useAtomValue, useSetAtom } from "jotai";
import { queryClientAtom } from "jotai-tanstack-query";

import { Button } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";
import PickArea from "@/components/ui/PickArea";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { getPrivateSyncPath } from "@/lib/utils/syncPathUtils";
import { getFullPath } from "@/app/utils/folderPathUtils";
import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/app/lib/hooks/api/useDriveStorageStats";
import {
    getLastBrowseDirectory,
    saveLastBrowseDirectory,
} from "@/lib/utils/userPreferencesDb";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";
import { isNotReady } from "@/app/lib/utils/dispatchTauriError";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import { useClaimOsDrops } from "@/app/lib/drive/useOsDropTarget";
import { useDroppedFolder } from "@/app/lib/drive/useDroppedFolder";
import { folderDisplayName, resolveUploadClashes } from "@/app/lib/tauri/uploadClashes";

type Props = {
    open: boolean;
    onClose: () => void;
    onSuccess?: (folderCid: string) => void;
    onRefresh?: () => void;
    parentFolderName: string;
    mainFolderActualName?: string;
    subFolderPath?: string;
    /** Resolved sync root path (avoids incorrect getPrivateSyncPath in multi-drive). */
    syncBasePath?: string;
    /** A folder dropped on the window, filled in when the dialog opens. */
    initialFolderPath?: string;
    /** The open drive's label, so a shared drive is gated on its owner's room. */
    driveLabel?: string | null;
};

export default function FolderToFolderUploadDialog({
    open,
    onClose,
    onSuccess,
    onRefresh,
    parentFolderName,
    mainFolderActualName,
    subFolderPath,
    syncBasePath,
    initialFolderPath,
    driveLabel,
}: Props) {
    const { polkadotAddress } = useWalletAuth();
    const queryClient = useAtomValue(queryClientAtom);
    const { checkEligibility } = useCreditCheck();
    const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);

    const [folderPath, setFolderPath] = useState<string>("");

    // A drop opens the dialog with the dropped folder already chosen, the
    // way the drive root's FolderUploadDialog does.
    useEffect(() => {
        if (open && initialFolderPath) {
            setFolderPath(initialFolderPath);
        }
    }, [open, initialFolderPath]);

    // While open, a folder dropped on the window lands here, as in the
    // drive root's dialog, and not as a second upload by the page behind it.
    useClaimOsDrops(open);
    const isDragging = useDroppedFolder(open, (path) => {
        setFolderPath(path);
        saveLastBrowseDirectory(path);
    });

    const handleSelectFolder = async () => {
        try {
            const defaultPath = await getLastBrowseDirectory();
            const selectedFolder = (await openSelection({
                directory: true,
                multiple: false,
                defaultPath,
            })) as string | null;

            if (selectedFolder && typeof selectedFolder === "string") {
                setFolderPath(selectedFolder.trim());
                saveLastBrowseDirectory(selectedFolder.trim());
            }
        } catch (error) {
            console.error("Error selecting folder:", error);
            toast.error(
                `Failed to select folder: ${errorMessage(error)}`
            );
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();

        if (!folderPath) return;

        if (!(await checkEligibility("folder-upload", driveLabel))) {
            handleClose();
            return;
        }

        handleClose();

        try {
            const baseSyncPath =
                syncBasePath ||
                ((await getPrivateSyncPath(polkadotAddress ?? undefined))?.path ?? "");
            const subfolder = getFullPath(mainFolderActualName, subFolderPath);

            // A folder of the same name already in this one: Keep both or Skip.
            const resolved = await resolveUploadClashes(
                polkadotAddress,
                { kind: "local", syncPath: baseSyncPath, subfolder: subfolder || null },
                [folderPath],
                folderDisplayName(subfolder, parentFolderName || "this folder"),
            );
            if (!resolved) return;

            const result = await invoke<{ name: string; skippedHidden: number }>(
                "add_folder",
                {
                    syncPath: baseSyncPath,
                    folderPath,
                    subfolder: subfolder || null,
                    onClash: resolved.onClash[folderPath] ?? null,
                },
            );
            const name = result.name;
            // Only now: Rust can still refuse the folder.
            toast.success("Folder added. Your sync will start soon.", {
                duration: 4000,
                closeButton: true,
            });
            if (result.skippedHidden > 0) {
                // One unit per skipped NAME (Rust does not descend a hidden
                // directory to size it), so `.git` counts 1 — "items".
                toast.warning(
                    result.skippedHidden === 1
                        ? "1 hidden item was not synced."
                        : `${result.skippedHidden} hidden items were not synced.`,
                );
            }

            queryClient.invalidateQueries({ queryKey: [DRIVE_STORAGE_STATS_QUERY_KEY] });
            if (onRefresh) {
                onRefresh();
            }

            if (onSuccess) {
                onSuccess(name);
            }
        } catch (error) {
            console.error("Error uploading folder:", error);
            // The proactive check can pass and the write still be refused
            // (bytes landed in between), so the reactive path needs the same
            // plan dialog — a bare toast leaves the user with no way out.
            if (isNotReady(error, "STORAGE_LIMIT_REACHED")) {
                setInsufficient("folder-upload");
            } else {
                toast.error(
                    `Failed to upload folder: ${errorMessage(error)}`
                );
            }
        }
    };

    const handleClose = () => {
        setFolderPath("");
        onClose();
    };

    return (
        <Dialog
            open={open}
            onClose={handleClose}
            title={UPLOAD_FOLDER_LABEL}
            layer="gate"
            description={uploadDescription(getFullPath(mainFolderActualName, subFolderPath)?.split("/").filter(Boolean).pop() ?? null)}
        >
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                <PickArea
                    icon={folderPath ? Folder : FolderPlus}
                    label="Choose a folder, or drop one here"
                    path={folderPath}
                    onPick={handleSelectFolder}
                    onClear={() => setFolderPath("")}
                    dragging={isDragging}
                />

                <div className="mt-2 flex items-center justify-end gap-2.5">
                    <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        onClick={handleClose}
                    >
                        Cancel
                    </Button>
                    <Button type="submit" variant="primary" size="xs" disabled={!folderPath}>
                        Upload
                    </Button>
                </div>
            </form>
        </Dialog>
    );
}
