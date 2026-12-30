"use client";

import { openUrl } from "@tauri-apps/plugin-opener";

import Dialog from "@/components/ui/Dialog";
import { Button } from "@/components/ui";
import { NewPasswordFields, useNewPassword } from "@/components/recovery/_shared";
import { HCFS_CONFIG } from "@/app/lib/config";

const ENCRYPTION_DOCS_URL =
  "https://docs.hippius.com/use/desktop/drive#encryption";

interface HcfsSetupDialogProps {
  open: boolean;
  onClose: () => void;
  onComplete: (result: { serverUrl: string; password: string }) => void;
  loading?: boolean;
}

/**
 * Asks for the drive password once. Mounted only while it is open, so nothing
 * that was typed, nor that it was shown, is kept after it closes.
 *
 * The rule is the unlock password's: at least 10 characters and a Strong
 * score from Rust, shown on the same meter. The two end up as one password
 * (setting an unlock password later rewrites this one), so a weaker rule
 * here would be the easy way round the stronger one. Rust checks it again.
 */
export function HcfsSetupDialog({ open, ...props }: HcfsSetupDialogProps) {
  return open ? <OpenHcfsSetupDialog {...props} /> : null;
}

function OpenHcfsSetupDialog({
  onClose,
  onComplete,
  loading = false,
}: Omit<HcfsSetupDialogProps, "open">) {
  const newPassword = useNewPassword();
  const canSubmit = !loading && newPassword.ready;

  const handleSubmit = () => {
    if (!canSubmit) return;
    onComplete({ serverUrl: HCFS_CONFIG.defaultServerUrl, password: newPassword.password });
  };

  const handleClose = () => {
    if (loading) return;
    onClose();
  };

  return (
    <Dialog
      open
      onClose={handleClose}
      title="Set up sync"
      layer="gate"
      description="Your files are encrypted on this computer before they are uploaded. Choose the password that protects them."
      footer={
        <>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={onClose}
            disabled={loading}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="xs"
            onClick={handleSubmit}
            disabled={!canSubmit}
            loading={loading}
          >
            {loading ? "Setting up..." : "Set up sync"}
          </Button>
        </>
      }
    >
      <NewPasswordFields
        value={newPassword}
        label="Password"
        placeholder="Enter a strong password"
        onSubmit={handleSubmit}
        readOnly={loading}
      />
      <p className="text-body-04 text-drive-text-muted">
        We can&apos;t recover this password. If you forget it, you need your
        recovery seed or access key to open your files.{" "}
        <button
          type="button"
          onClick={() => openUrl(ENCRYPTION_DOCS_URL)}
          className="text-drive-accent-link hover:underline focus-visible:underline focus-visible:outline-none"
        >
          How encryption works
        </button>
      </p>
    </Dialog>
  );
}
