import { invoke } from "@tauri-apps/api/core";
import { errorMessage } from "@/lib/utils/errorUtils";
import type { HostedBy } from "@/app/lib/types/sync-folder";

export interface SyncPathResult {
    path: string;
    label: string;
    isPublic: boolean;
    isPaused: boolean;
}

export async function getPrivateSyncPath(accountId?: string): Promise<SyncPathResult | null> {
    try {
        return await invoke<SyncPathResult>("get_sync_path", {
            params: { isPublic: false, accountId },
        });
    } catch (error) {
        const msg = errorMessage(error);
        if (msg.includes("not set yet")) {
            return null;
        }
        console.error("Error fetching sync path:", error);
        throw new Error(msg);
    }
}

export async function removeSyncPath(
    accountId: string,
    label: string,
): Promise<void> {
    await invoke("remove_sync_path", { accountId, label });
}

/**
 * Why Finder integration will not work as expected on `path`, or null for
 * a folder Hippius would own outright. Rust decides (`sync::root_host`);
 * the add-folder dialog asks the moment a folder is picked. A failed call
 * reads as "not hosted": the note is a courtesy, never a gate.
 */
export async function resolveHostedBy(path: string): Promise<HostedBy | null> {
    try {
        return (await invoke<HostedBy | null>("sync_root_host", { path })) ?? null;
    } catch (error) {
        console.warn("Could not classify the sync root:", error);
        return null;
    }
}
