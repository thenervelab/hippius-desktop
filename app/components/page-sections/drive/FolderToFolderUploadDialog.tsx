"use client";

import React, { useEffect, useState } from "react";
import { errorMessage } from "@/lib/utils/errorUtils";
import { UPLOAD_FOLDER_LABEL } from "./uploadActions";
import { AlertCircle, FolderIcon } from "lucide-react";
import { toast } from "sonner";
import { open as openSelection } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { useAtomValue, useSetAtom } from "jotai";
import { queryClientAtom } from "jotai-tanstack-query";

import { Button, Input } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";
import PrivacyBadge from "@/components/ui/PrivacyBadge";

import { useWalletAuth } from "@/app/lib/wallet-auth-context";
import { getPrivateSyncPath } from "@/lib/utils/syncPathUtils";
import { getFullPath } from "@/app/utils/folderPathUtils";
import { DRIVE_STORAGE_STATS_QUERY_KEY } from "@/app/lib/hooks/api/useDriveStorageStats";
import { hasConfiguredDrivesAtom } from "@/app/lib/global-atoms/unpinAtoms";
import {
    getLastBrowseDirectory,
    saveLastBrowseDirectory,
} from "@/lib/utils/userPreferencesDb";
import { useCreditCheck } from "@/lib/hooks/useCreditCheck";
import { isNotReady } from "@/app/lib/utils/dispatchTauriError";
import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";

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
    mainFolderActualName,
    subFolderPath,
    syncBasePath,
    initialFolderPath,
    driveLabel,
}: Props) {
    const { polkadotAddress } = useWalletAuth();
    const queryClient = useAtomValue(queryClientAtom);
    const hasConfiguredDrives = useAtomValue(hasConfiguredDrivesAtom);
    const { checkEligibility } = useCreditCheck();
    const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);

    const [folderPath, setFolderPath] = useState<string>("");
    const [folderError, setFolderError] = useState<string | null>(null);

    // A drop opens the dialog with the dropped folder already chosen, the
    // way the drive root's FolderUploadDialog does.
    useEffect(() => {
        if (open && initialFolderPath) {
            setFolderPath(initialFolderPath);
            setFolderError(null);
        }
    }, [open, initialFolderPath]);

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
                setFolderError(null);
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

        if (!folderPath) {
            setFolderError("Please select a folder");
            return;
        }

        if (!(await checkEligibility("folder-upload", driveLabel))) {
            handleClose();
            return;
        }

        if (!hasConfiguredDrives) {
            toast.warning(
                "Set up a sync folder in Settings → Synced folders before uploading."
            );
            return;
        }

        handleClose();

        try {
            const baseSyncPath =
                syncBasePath ||
                ((await getPrivateSyncPath(polkadotAddress ?? undefined))?.path ?? "");
            const subfolder = getFullPath(mainFolderActualName, subFolderPath);

            const result = await invoke<{ name: string; skippedHidden: number }>(
                "add_folder",
                {
                    syncPath: baseSyncPath,
                    folderPath,
                    subfolder: subfolder || null,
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
        setFolderError(null);
        onClose();
    };

    return (
        <Dialog
            open={open}
            onClose={handleClose}
            title={UPLOAD_FOLDER_LABEL}
            layer="gate"
            size="lg"
        >
            {/* Section label row — matches New File dialog layout */}
            <div className="flex items-center justify-between gap-2">
                <span className="text-body-03 text-drive-text-muted">
                    Folder Location
                </span>
                <PrivacyBadge variant="folder" />
            </div>

            <form onSubmit={handleSubmit} className="flex flex-col gap-3">
                <div className="flex flex-col gap-2">
                    <Input
                        id="folderPath"
                        placeholder="Select folder location"
                        value={folderPath}
                        readOnly
                        onClick={handleSelectFolder}
                        startAdornment={<FolderIcon className="size-5" />}
                        endAdornment={
                            <button
                                type="button"
                                onClick={handleSelectFolder}
                                className="text-body-03 text-drive-accent-link hover:underline"
                            >
                                Browse
                            </button>
                        }
                        wrapperClassName="cursor-pointer"
                        className="cursor-pointer truncate"
                    />
                    {folderError && (
                        <div className="flex items-center gap-2 text-sm font-medium text-error-70">
                            <AlertCircle className="size-4 !relative" />
                            <span>{folderError}</span>
                        </div>
                    )}
                </div>

                <div className="flex items-center justify-end gap-2.5">
                    <Button
                        type="button"
                        variant="plain"
                        size="compact"
                        onClick={handleClose}
                    >
                        Cancel
                    </Button>
                    <Button type="submit" variant="primary" size="compact">
                        Upload Folder
                    </Button>
                </div>
            </form>
        </Dialog>
    );
}
