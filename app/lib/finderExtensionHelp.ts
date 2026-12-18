import { invoke } from "@tauri-apps/api/core";
import { revealItemInDir } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

/** Wire shape of `finder_extension_help`. */
export type FinderExtensionHelp = {
  /** Other installed copies of Hippius that embed the Finder extension. */
  otherCopies: string[];
  /** Where the switch lives on this macOS; null where there is none (15.0, 15.1). */
  settingsPath: string | null;
};

/** Where the switch lives on current macOS, for when Rust cannot be asked. */
const NEWEST_SETTINGS_PATH = "System Settings › General › Login Items & Extensions › File Providers";

/**
 * Ask Rust why the Finder extension is still off. Null when it cannot say
 * (an older backend, a failed call), so callers fall back to the plain advice.
 */
export async function loadFinderExtensionHelp(): Promise<FinderExtensionHelp | null> {
  try {
    const help = await invoke<FinderExtensionHelp | undefined>("finder_extension_help");
    return help && Array.isArray(help.otherCopies) ? help : null;
  } catch {
    return null;
  }
}

/**
 * macOS gives the Finder extension to one installed copy of an app. When
 * another copy holds it, no switch in this copy can turn it on, so say which
 * copy and offer to show it.
 */
export function showOtherCopyNotice(otherCopy: string) {
  toast.warning("Another copy of Hippius has the Finder extension", {
    description: `macOS lets only one copy use it. Quit Hippius, move the other copy to the Trash, then open this one and turn it on again. Other copy: ${otherCopy}`,
    duration: Infinity,
    action: {
      label: "Show copy",
      onClick: () => {
        void revealItemInDir(otherCopy).catch(() => {
          toast.error("Could not show the other copy", { description: otherCopy });
        });
      },
    },
  });
}

/**
 * Explain an Enable that did not take, with the one button that helps next:
 * show the other copy, or open the System Settings pane that holds the switch
 * (Apple's own `showExtensionManagementInterface`, which opens the right pane
 * on every macOS version). The pane is named in the text as well, for when it
 * will not open.
 */
export async function explainFinderExtensionOff() {
  const help = await loadFinderExtensionHelp();

  const otherCopy = help?.otherCopies[0];
  if (otherCopy) {
    showOtherCopyNotice(otherCopy);
    return;
  }

  const title = "Hippius Drive could not turn the Finder extension on";
  if (help && help.settingsPath === null) {
    toast.warning(title, {
      description: "This version of macOS has no switch for it. Update macOS, then try again.",
    });
    return;
  }

  toast.warning(title, {
    description: `Turn on Hippius in ${help?.settingsPath ?? NEWEST_SETTINGS_PATH}.`,
    duration: Infinity,
    action: {
      label: "Open Settings",
      onClick: () => {
        void invoke("open_finder_extension_settings").catch(() => {
          toast.error("Could not open System Settings", {
            description: `Open ${help?.settingsPath ?? NEWEST_SETTINGS_PATH} and turn on Hippius.`,
          });
        });
      },
    },
  });
}
