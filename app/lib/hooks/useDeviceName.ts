import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

/**
 * This computer's name, read from and saved by Rust (`get_device_name`,
 * `set_device_name`). `save` says how it went in a toast and answers whether
 * the name is now saved.
 */
export function useDeviceName() {
  const [name, setName] = useState("");
  const [status, setStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setStatus("loading");
    try {
      setName(await invoke<string>("get_device_name"));
      setStatus("ready");
    } catch (error) {
      console.error("Failed to load device name:", error);
      setStatus("failed");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (next: string): Promise<boolean> => {
    setSaving(true);
    try {
      await invoke("set_device_name", { name: next });
      setName(next);
      toast.success("Device name updated");
      return true;
    } catch (error) {
      console.error("Failed to save device name:", error);
      toast.error("Failed to save device name");
      return false;
    } finally {
      setSaving(false);
    }
  };

  return { name, status, saving, load, save };
}
