import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { toast } from "sonner";
import { errorMessage } from "@/lib/utils/errorUtils";

/** User-facing rewrite of low-level transport errors from the Rust side. */
export function rpcErrorText(error: string): string {
  if (
    error.includes("failed to lookup address information") ||
    error.includes("Failed to resolve IP addresses")
  ) {
    return "Unable to resolve hostname. Please check if the domain is correct.";
  }
  if (error.includes("connection refused")) {
    return "Connection refused. The server might be down or not accepting connections.";
  }
  if (error.includes("timed out")) {
    return "Connection timed out. The server might be too slow to respond or unreachable.";
  }
  if (error.includes("certificate") || error.includes("SSL")) {
    return "SSL/TLS certificate error. The connection is not secure or the certificate is invalid.";
  }
  if (error.includes("Invalid WSS endpoint format")) {
    return "Invalid endpoint format. The URL must start with ws:// or wss://.";
  }
  return error;
}

/**
 * The blockchain address this app connects to: read, tested and saved by
 * Rust. Saving restarts the app, so `save` is only called once the user has
 * confirmed it.
 */
export function useRpcEndpoint() {
  const [current, setCurrent] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [testing, setTesting] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      setCurrent(await invoke<string>("get_wss_endpoint"));
    } catch (err) {
      console.error("Failed to load RPC endpoint:", err);
      setFailed(true);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** Null when the endpoint answers, else what is wrong with it. */
  const test = async (endpoint: string): Promise<string | null> => {
    setTesting(true);
    try {
      await invoke("test_rpc_endpoint_command", { endpoint });
      return null;
    } catch (err) {
      return rpcErrorText(errorMessage(err));
    } finally {
      setTesting(false);
    }
  };

  /** Saves the endpoint and restarts the app; false when it was refused. */
  const save = async (endpoint: string): Promise<boolean> => {
    setSaving(true);
    try {
      await invoke("update_wss_endpoint_command", { endpoint });
      toast.success("RPC endpoint updated successfully", {
        description: "Application will restart now to apply changes...",
      });
      setTimeout(() => void relaunch(), 2000);
      return true;
    } catch (err) {
      toast.error("Failed to update RPC endpoint");
      console.error("Update failed:", err);
      setSaving(false);
      return false;
    }
  };

  return { current, failed, testing, saving, load, test, save };
}
