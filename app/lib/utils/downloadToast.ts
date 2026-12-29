import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";
import { fileManagerLabel } from "@/app/lib/utils/isMacPlatform";

/**
 * Options for the toast that ends a download: it replaces the "Downloading"
 * toast in place (`id`) and offers to show the saved copy.
 *
 * The path is the one the user picked in the Save dialog, so it is usually
 * outside the synced folders; the opener plugin reveals it (the app's own
 * `reveal_path_in_file_manager` only reaches synced folders, by design).
 */
export function downloadedToastOptions(savedPath: string, id?: string | number) {
  return {
    id,
    action: {
      label: `Show in ${fileManagerLabel()}`,
      onClick: () => {
        void revealItemInDir(savedPath).catch(() => {
          toast.error("Couldn't show the download", { description: savedPath });
        });
      },
    },
  };
}
