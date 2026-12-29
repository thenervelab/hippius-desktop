"use client";

import { useState } from "react";
import { Network } from "lucide-react";

import { Button } from "@/components/ui";
import Dialog from "@/components/ui/Dialog";
import { useRpcEndpoint } from "@/app/lib/hooks/useRpcEndpoint";
import EditableValue from "./EditableValue";
import { SettingGroup, SettingLoadError, SettingRow, SettingRowsSkeleton } from "./SettingRow";

const TITLE = "RPC endpoint";

/**
 * The address the app ships with: Rust's `blockchain::client::WSS_ENDPOINT`,
 * pinned to it by `CustomizeRPC.test.tsx`. Reset tests and confirms it like
 * any other address.
 */
export const DEFAULT_RPC_ENDPOINT = "wss://rpc.hippius.network";

/**
 * Network: the blockchain address this app connects to. A new one is tested
 * first, then confirmed in a dialog, because saving it restarts the app.
 */
export default function CustomizeRPC() {
  const { current, failed, testing, saving, load, test, save } = useRpcEndpoint();
  const [error, setError] = useState<string | null>(null);
  // The tested address waiting for a yes; the field stays open under the dialog.
  const [confirming, setConfirming] = useState<string | null>(null);

  const submit = async (endpoint: string) => {
    if (!endpoint) {
      setError("Enter an RPC endpoint.");
      return false;
    }
    setError(null);
    const problem = await test(endpoint);
    if (problem) setError(problem);
    else setConfirming(endpoint);
    return false;
  };

  const confirm = async () => {
    // Saved: the dialog stays up until the app restarts.
    if (confirming && !(await save(confirming))) setConfirming(null);
  };

  return (
    <SettingGroup label="Blockchain" icon={<Network />}>
      {failed ? (
        <SettingLoadError onRetry={() => void load()}>Couldn&apos;t load your RPC endpoint.</SettingLoadError>
      ) : current === null ? (
        <SettingRowsSkeleton label="Loading your RPC endpoint" />
      ) : (
        <SettingRow
          settingId="rpc-endpoint"
          title={TITLE}
          description="The address Hippius uses to reach the blockchain. Changing it restarts the app."
          control={
            <>
              {current !== DEFAULT_RPC_ENDPOINT ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  aria-label="Reset RPC endpoint to the default"
                  disabled={testing || saving}
                  onClick={() => void submit(DEFAULT_RPC_ENDPOINT)}
                >
                  Reset
                </Button>
              ) : null}
              <EditableValue
                label={TITLE}
                editLabel="Edit RPC endpoint"
                value={current}
                placeholder={DEFAULT_RPC_ENDPOINT}
                saveLabel="Save changes"
                busyLabel={testing ? "Verifying..." : saving ? "Saving..." : null}
                error={error}
                onTyping={() => setError(null)}
                onSave={submit}
              />
            </>
          }
        />
      )}

      <Dialog
        open={confirming !== null}
        onClose={() => {
          if (!saving) setConfirming(null);
        }}
        title="Confirm RPC endpoint"
        description="Changing the RPC endpoint will affect your connection to the blockchain. The application will need to restart for changes to take effect."
        footer={
          <>
            <Button type="button" variant="secondary" size="compact" onClick={() => setConfirming(null)} disabled={saving}>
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
            <dd className="min-w-0 break-all text-right text-drive-text">{confirming}</dd>
          </div>
        </dl>
      </Dialog>
    </SettingGroup>
  );
}
