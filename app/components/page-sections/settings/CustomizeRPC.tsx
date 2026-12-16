"use client";

import { useState } from "react";
import { toast } from "sonner";

import { Button, Input } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";
import { useRpcEndpoint } from "@/app/lib/hooks/useRpcEndpoint";
import { SettingGroup, SettingLoadError, SettingRow, SettingRowsSkeleton } from "./SettingRow";

const TITLE = "RPC endpoint";

/**
 * Network: the blockchain address this app connects to. A new one is tested
 * first, then confirmed in a dialog, because saving it restarts the app.
 */
export default function CustomizeRPC() {
  const { current, failed, testing, saving, load, test, save } = useRpcEndpoint();
  // What was typed; null while the field shows the saved one, so it is never
  // drawn empty first.
  const [typed, setTyped] = useState<string | null>(null);
  const endpoint = typed ?? current ?? "";
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);

  const changed = endpoint !== current && endpoint.trim() !== "";
  const busy = saving || testing;

  const submit = async () => {
    if (busy) return;
    if (!endpoint) {
      setError("Please enter an RPC endpoint");
      return;
    }
    if (endpoint === current) {
      toast.info("No changes detected - endpoint is already set");
      return;
    }
    setError(null);
    const problem = await test(endpoint);
    if (problem) setError(problem);
    else setConfirming(true);
  };

  const confirm = async () => {
    // Saved: the dialog stays up until the app restarts.
    if (!(await save(endpoint))) setConfirming(false);
  };

  return (
    <SettingGroup label="Network" hideLabel>
      {failed ? (
        <SettingLoadError onRetry={() => void load()}>Couldn&apos;t load your RPC endpoint.</SettingLoadError>
      ) : current === null ? (
        <SettingRowsSkeleton label="Loading your RPC endpoint" />
      ) : (
        <SettingRow
          title={TITLE}
          description="The address Hippius uses to reach the blockchain. Changing it restarts the app."
          below={
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void submit();
              }}
              className="mt-3 flex flex-col gap-3"
            >
              <Input
                id="rpc-endpoint"
                fieldSize="gate"
                type="text"
                aria-label={TITLE}
                value={endpoint}
                onChange={(event) => {
                  setTyped(event.target.value);
                  setError(null);
                }}
                error={error}
                placeholder="wss://rpc.hippius.network"
                disabled={busy}
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setTyped(null);
                    setError(null);
                  }}
                  disabled={busy || !changed}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="primary" size="xs" disabled={busy || !changed} loading={busy}>
                  {testing ? "Verifying..." : saving ? "Saving..." : "Save changes"}
                </Button>
              </div>
            </form>
          }
        />
      )}

      <Dialog
        open={confirming}
        onClose={() => {
          if (!saving) setConfirming(false);
        }}
        title="Confirm RPC endpoint"
        description="Changing the RPC endpoint will affect your connection to the blockchain. The application will need to restart for changes to take effect."
        footer={
          <>
            <Button type="button" variant="secondary" size="compact" onClick={() => setConfirming(false)} disabled={saving}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="compact"
              onClick={() => void confirm()}
              disabled={saving}
              loading={saving}
            >
              {saving ? "Updating..." : "Update & Restart"}
            </Button>
          </>
        }
      >
        <dl className="flex flex-col gap-2 rounded-lg border border-drive-border bg-drive-muted p-3 text-body-03">
          <div className="flex items-start justify-between gap-4">
            <dt className="shrink-0 text-drive-text-muted">Current</dt>
            <dd className="min-w-0 break-all text-right text-drive-text">{current}</dd>
          </div>
          <div className="flex items-start justify-between gap-4">
            <dt className="shrink-0 text-drive-text-muted">New</dt>
            <dd className="min-w-0 break-all text-right text-drive-text">{endpoint}</dd>
          </div>
        </dl>
      </Dialog>
    </SettingGroup>
  );
}
