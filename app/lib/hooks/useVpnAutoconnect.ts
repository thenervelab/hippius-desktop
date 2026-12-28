import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";
import { errorMessage } from "@/lib/utils/errorUtils";

interface AutoconnectStatus {
  is_enabled: boolean;
}

/** Whether the VPN connects when the app starts, read and flipped by Rust. */
export function useVpnAutoconnect() {
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const status = await invoke<AutoconnectStatus>("get_autoconnect_status");
      setEnabled(status.is_enabled);
    } catch (err) {
      console.error("Failed to load autoconnect status:", err);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Flips the saved choice. Answers what is saved now, null when it failed. */
  const toggle = async (): Promise<boolean | null> => {
    setSaving(true);
    try {
      const next = await invoke<AutoconnectStatus>("toggle_autoconnect_status");
      setEnabled(next.is_enabled);
      toast.success(
        next.is_enabled ? "VPN will now connect automatically on app start" : "VPN autoconnect disabled",
      );
      return next.is_enabled;
    } catch (err) {
      toast.error(errorMessage(err) || "Failed to update autoconnect setting");
      return null;
    } finally {
      setSaving(false);
    }
  };

  return { enabled, failed, saving, load, toggle };
}
