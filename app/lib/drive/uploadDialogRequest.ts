/**
 * Opens the "Upload File" dialog from anywhere in the main window, through
 * `TrayUploadDialogHost` and behind its gates (room to upload, a drive to
 * upload into). The gift's "Upload a file" uses it: an account's first
 * upload is what unlocks its Golden Hippo gift.
 */
export const OPEN_UPLOAD_DIALOG_EVENT = "hippius:open-upload-dialog";

/** Asks the mounted host to open the "Upload File" dialog. */
export function requestUploadDialog(): void {
  window.dispatchEvent(new CustomEvent(OPEN_UPLOAD_DIALOG_EVENT));
}
