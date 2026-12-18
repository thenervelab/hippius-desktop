import { useQuery } from "@tanstack/react-query";

import { getServiceStatus, type ServiceState } from "@/app/lib/tauri/serviceStatus";

const STATES: readonly ServiceState[] = ["operational", "degraded", "outage", "unknown"];

/**
 * The Help page's System status, asked again every two minutes while the page
 * is open, as the Drive web app does. `null` until the first answer; anything
 * that goes wrong reads as "unknown", never as an error on the page.
 */
export function useServiceStatus(): ServiceState | null {
  const { data } = useQuery<ServiceState>({
    queryKey: ["service-status"],
    queryFn: async () => {
      try {
        const state = await getServiceStatus();
        return STATES.includes(state) ? state : "unknown";
      } catch {
        return "unknown";
      }
    },
    staleTime: 60_000,
    refetchInterval: 120_000,
  });
  return data ?? null;
}
