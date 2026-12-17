/**
 * Starts an upload of files from anywhere in the main window, through
 * `TrayUploadDialogHost` and behind its plan check, which then opens the
 * upload picker (`requestUploadPicker`). The New menus, the empty states and
 * the gift's "Upload a file" use it: an account's first upload is what
 * unlocks its Golden Hippo gift.
 */
export const OPEN_UPLOAD_DIALOG_EVENT = "hippius:open-upload-dialog";

/** Asks the mounted host to start an upload of files. */
export function requestUploadDialog(): void {
  window.dispatchEvent(new CustomEvent(OPEN_UPLOAD_DIALOG_EVENT));
}

/**
 * Upload from outside a drive folder: the upload picker (`OsDropHost`), every
 * drive this account can add to, online or synced here, then a folder in it;
 * the files or the folder are chosen after that, in the system's own dialog.
 * Nothing needs a folder synced on this computer.
 */
export const OPEN_UPLOAD_PICKER_EVENT = "hippius:open-upload-picker";

export type UploadPickerKind = "files" | "folder";

/** Asks the mounted host to open the upload picker. The caller has run the plan check. */
export function requestUploadPicker(kind: UploadPickerKind): void {
  window.dispatchEvent(new CustomEvent<UploadPickerKind>(OPEN_UPLOAD_PICKER_EVENT, { detail: kind }));
}
