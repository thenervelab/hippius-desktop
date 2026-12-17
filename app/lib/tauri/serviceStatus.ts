import { invoke } from "@tauri-apps/api/core";

/** Whether Hippius services are up, in the Drive web app's four words. */
export type ServiceState = "operational" | "degraded" | "outage" | "unknown";

/**
 * The status page's overall state (Rust's `get_service_status`, which reads
 * status.hippius.com, the source the Drive web app's Help page uses). Rust
 * answers "unknown" for any failure rather than an error.
 */
export function getServiceStatus(): Promise<ServiceState> {
  return invoke<ServiceState>("get_service_status");
}
