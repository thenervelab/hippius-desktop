import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { errorMessage } from "@/app/lib/utils/errorUtils";

/** Wire shape of `open_at_login_state` and `set_open_at_login`. */
export type OpenAtLoginState = {
  kind: "on" | "off" | "unsupported";
  /** Closing the window quits on this desktop (Linux with no tray). */
  closeQuits: boolean;
};

/**
 * "Open at login", for its switch in Settings, General.
 *
 * Rust owns it: `open_at_login_state` reads the system's own entry (so a
 * change made in System Settings or Task Manager shows here), and
 * `set_open_at_login` changes that entry. `state` is null until Rust
 * answers; a failed call or an older backend reads as `unsupported`, which
 * shows no switch rather than a wrong one.
 */
export function useOpenAtLogin() {
  const [state, setState] = useState<OpenAtLoginState | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      setState(await invoke<OpenAtLoginState>("open_at_login_state"));
    } catch {
      setState({ kind: "unsupported", closeQuits: false });
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setEnabled = async (enabled: boolean) => {
    setBusy(true);
    try {
      setState(await invoke<OpenAtLoginState>("set_open_at_login", { enabled }));
    } catch (error) {
      toast.error(errorMessage(error) || "Couldn't change Open at login.");
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  return { state, busy, setEnabled };
}
