import { useCallback, useEffect, useState } from "react";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";
import { getCaptureCameras, getCaptureMicrophones, type CaptureDevice } from "@/app/lib/tauri/capture";
import { answerOrder } from "./useRustState";

export type DeviceSource = "camera" | "microphone";

const LIST: Record<DeviceSource, { read: () => Promise<CaptureDevice[]>; event: string }> = {
  camera: { read: getCaptureCameras, event: "capture_cameras" },
  microphone: { read: getCaptureMicrophones, event: "capture_microphones" },
};

/**
 * The cameras or microphones a menu offers while `enabled`. Read once at
 * first (which also starts Rust's device watch), again on `refresh`, and
 * replaced by every list Rust sends while a device comes or goes; a read that
 * answers late never replaces a newer list. `devices` is null until the first
 * list, and `loading` while any read is out, so a menu can say more may come.
 */
export function useCaptureDevices(source: DeviceSource, enabled: boolean) {
  const { read, event } = LIST[source];
  const [devices, setDevices] = useState<CaptureDevice[] | null>(null);
  const [reads, setReads] = useState(0);
  const [ask] = useState(answerOrder);

  const show = useCallback((list: CaptureDevice[], isNewest: () => boolean) => {
    if (isNewest()) setDevices(list);
  }, []);

  const refresh = useCallback(() => {
    if (!enabled) return;
    const isNewest = ask();
    setReads((n) => n + 1);
    void read()
      .then((list) => show(list, isNewest))
      // A failed read leaves the list in hand, or an empty one, never placeholders for good.
      .catch(() => setDevices((prev) => prev ?? []))
      .finally(() => setReads((n) => n - 1));
  }, [read, enabled, ask, show]);

  useEffect(() => {
    if (!enabled) return;
    const unlisten = onTauriEvent<CaptureDevice[]>(event, (e) => show(e.payload, ask()));
    return () => {
      unlisten();
    };
  }, [event, enabled, ask, show]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  return { devices, loading: reads > 0, refresh };
}
