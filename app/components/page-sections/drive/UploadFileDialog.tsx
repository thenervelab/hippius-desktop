import UploadFilesFlow from "./upload-files-flow";
import PrivacyBadge from "@/components/ui/PrivacyBadge";
import Dialog from "@/components/ui/Dialog";
import { UPLOAD_FILE_LABEL } from "./uploadActions";

export interface NestedUploadTarget {
  folderName: string;
  /** Path relative to the sync root, e.g. "Photos/2024". */
  subfolder?: string;
  /** Resolved sync-root absolute path for the active drive. */
  syncBasePath?: string;
  /** Fired after a successful upload so the parent can refresh listings. */
  onSuccess?: () => void;
  /**
   * The drive's label. A drive shared with this account is paid for by its
   * owner, so the upload gate asks about it rather than this account's plan.
   */
  driveLabel?: string | null;
}

/**
 * The "Upload File" dialog: the Private badge, the drop area and, at a
 * drive's root, the "Upload to folder" choice. The Drive and Recent Files
 * Upload buttons (`AddButton`) and the tray popover's Upload tile
 * (`TrayUploadDialogHost`) all open this one dialog, so a file is uploaded
 * the same way from either place. Opening it is the caller's job, with the
 * caller's gates (an upload allowance, a drive to upload to).
 */
export default function UploadFileDialog({
  open,
  onClose,
  initialPaths = null,
  defaultFolderLabel,
  nestedUpload,
}: {
  open: boolean;
  onClose: () => void;
  initialPaths?: string[] | null;
  defaultFolderLabel?: string | null;
  /**
   * When set, files go into this subfolder of the open drive
   * (`UploadFilesFlow`'s folder mode) instead of a drive's root.
   */
  nestedUpload?: NestedUploadTarget;
}) {
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={UPLOAD_FILE_LABEL}
      layer="gate"
      size="lg"
    >
      {/* The title already says what this is; the badge says it is private. */}
      <div className="flex justify-end">
        <PrivacyBadge variant="file" />
      </div>

      {nestedUpload ? (
        <p className="mb-3 text-sm text-drive-text-muted">
          Files go to {nestedUpload.subfolder?.split("/").filter(Boolean).pop() ?? nestedUpload.folderName}
        </p>
      ) : null}

      {nestedUpload ? (
        <UploadFilesFlow
          key="upload-file-nested"
          mode="folder"
          folderName={nestedUpload.folderName}
          subfolder={nestedUpload.subfolder}
          syncBasePath={nestedUpload.syncBasePath}
          driveLabel={nestedUpload.driveLabel}
          initialPaths={initialPaths}
          onSuccess={() => {
            nestedUpload.onSuccess?.();
            onClose();
          }}
          onCancel={onClose}
        />
      ) : (
        <UploadFilesFlow
          key="upload-file"
          reset={onClose}
          initialPaths={initialPaths}
          defaultFolderLabel={defaultFolderLabel}
        />
      )}
    </Dialog>
  );
}
