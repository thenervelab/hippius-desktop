import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

/** Wire shape of `finder_extension_state`. */
type FinderExtensionState = { kind: "enabled" | "disabled" | "muted" | "unsupported" };

/**
 * "Share with Hippius" in Finder, for its switch in Settings.
 *
 * Rust owns the decision: `finder_extension_state` reports what macOS says
 * combined with the user's stored preference, and
 * `set_finder_extension_preference` both records the preference and acts on
 * it (elects the extension for `wanted`, switches it off for `unwanted`).
 *
 * `state` is null until Rust answers. An older backend or a failed call reads
 * as `unsupported`: no switch rather than a wrong one.
 */
export function useFinderExtension() {
  const [state, setState] = useState<FinderExtensionState["kind"] | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await invoke<FinderExtensionState>("finder_extension_state");
      setState(next.kind);
    } catch {
      setState("unsupported");
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setWanted = async (wanted: boolean) => {
    setBusy(true);
    try {
      // The switch is the one surface whose "off" means the extension itself,
      // so it is the one caller that asks Rust to run the off verb.
      const next = await invoke<FinderExtensionState>("set_finder_extension_preference", {
        preference: wanted ? "wanted" : "unwanted",
        switchOff: !wanted,
      });
      setState(next.kind);
      if (wanted && next.kind !== "enabled") {
        // Registered and elected but macOS does not read it as on yet: the
        // Enable path's own fallback copy names the pane to check.
        toast.warning("Hippius Drive could not turn the Finder extension on", {
          description:
            "Open System Settings › General › Login Items & Extensions › File Providers and turn on Hippius.",
        });
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      toast.error("Could not change the Finder extension", { description: message });
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return { state, busy, setWanted };
}
