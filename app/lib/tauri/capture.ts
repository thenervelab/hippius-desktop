import { invoke } from "@tauri-apps/api/core";
import { isNotReady } from "@/app/lib/utils/dispatchTauriError";
import type { ShareTtl } from "./shares";

/**
 * Screen capture IPCs. Every decision — whether a capture may start, where it
 * goes, what the notification says — is Rust's (`src-tauri/src/capture/`);
 * these wrappers only name the commands and their shapes.
 */

export type CaptureKind = "screenshot" | "recording";
export type CaptureMode = "area" | "window" | "screen";

/**
 * Mirrors Rust's `CapturePhase`. The session ends when the file exists (the
 * preview card owns the upload), so a new capture can start while the last
 * one uploads.
 */
export type CapturePhase =
  | { phase: "idle" }
  | { phase: "selecting"; kind: CaptureKind; mode: CaptureMode }
  | { phase: "capturing"; kind: CaptureKind }
  | { phase: "recording"; elapsedSecs: number; microphone: boolean; remainingSecs?: number }
  | { phase: "paused"; elapsedSecs: number; microphone: boolean; remainingSecs?: number }
  | { phase: "finalizing" };

/**
 * `capture_state_changed` and `capture_state`: the phase plus `seq`, a number
 * that only goes up. A surface seeded from `capture_state` drops any event
 * whose `seq` is not newer than what it holds. Mirrors Rust's `PhaseEvent`.
 *
 * `remainingSecs` (recording and paused only): the seconds left before a Free
 * plan recording stops on its own, present only in its last minute (Rust's
 * `allowance::remaining_to_show`).
 */
export type CapturePhaseEvent = CapturePhase & { seq: number };

/** A selection rectangle in the overlay's own CSS pixels (logical points). */
export interface LogicalRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** What the overlay reports; mirrors Rust's `Selection`. */
export type CaptureSelection =
  | { target: "area"; displayId: number; rect: LogicalRect }
  | { target: "window"; windowId: number }
  | { target: "screen"; displayId: number };

/** A window the overlay can highlight, in its display's local CSS pixels. */
export interface CaptureWindowTarget extends LogicalRect {
  id: number;
  appName: string;
  title: string;
}

/** What the capture bar remembers, on this device. Mirrors Rust's `CaptureOptions`. */
export interface CaptureOptions {
  /** Screenshot timer: 0, 5 or 10 seconds. */
  timerSecs: number;
  microphone: boolean;
  /** Which microphone (the helper's id); null = the system default. */
  microphoneDevice: string | null;
  /** Record the screen. Off = camera only (Rust turns the camera on). */
  screen: boolean;
  /** Show the camera in recordings: a bubble, or the whole video when the screen is off. */
  camera: boolean;
  /** Which camera (a system id, or an older build's webview `deviceId`); null = the default one. */
  cameraDevice: string | null;
  /** How big the camera bubble is. */
  cameraSize: CameraSize;
  showClicks: boolean;
  /** Record what the computer plays, mixed with the microphone (default off: speakers would echo the voice). */
  systemAudio: boolean;
  /** Rust keeps these from `capture_start` / `capture_set_mode`; the bar's copy is ignored on save. */
  lastKind: CaptureKind;
  lastMode: CaptureMode;
  /** Mint a public link after upload and copy it (default true). Off = filed only; the card can still make one. */
  copyLink: boolean;
  /** Open that link in the browser too, as Zight does (default true). Only when a link was made. */
  openLink: boolean;
  /**
   * Upload a picture with each capture's link so chat apps show the
   * screenshot, or the recording's first frame, instead of a generic card
   * (default true). Also where the share dialog's preview switch starts for
   * a capture.
   */
  chatPreview: boolean;
  /**
   * "Track views, comments and reactions": a capture's link gets Insights,
   * Comments and Reactions (where the server has them), and the share
   * dialog's switches start on for a capture. On by default.
   */
  linkInsights: boolean;
  /** Recording countdown: 0, 3 or 5 seconds (default 3; anything else reads as 3). */
  recordCountdownSecs: number;
  /**
   * "Also save a copy to the Desktop": every new screenshot is copied there
   * as soon as it is saved (default off). Absent from an older backend = off.
   */
  desktopCopy?: boolean;
  /** Recordings too, under `desktopCopy` (default off). */
  desktopCopyRecordings?: boolean;
  /**
   * "Links expire after": how long capture links and quick links (the tray's
   * Copy link, Insights' Create link) last. `null` = no choice made, which
   * Rust reads as `defaultLinkExpiry`. Absent from an older backend.
   */
  linkExpiry?: ShareTtl | null;
  /** What a link gets with no choice made (Rust's, 30 days); shown as selected then. */
  defaultLinkExpiry?: ShareTtl;
}

/** `capture_set_options` (via `saveCaptureOptions`). Mirrors Rust's `SavedOptions`. */
export interface CaptureSavedOptions {
  /** What Rust stored (timers snapped, camera only turned back into screen where unsupported). */
  options: CaptureOptions;
  /** Seconds to count down for the capture being chosen now. */
  countdownSecs: number;
  /** Whether the camera, if on, is in the video for the mode chosen now. */
  cameraFilmed: boolean;
  /**
   * The save's place among this run's saves. A page keeps the copy with the
   * largest (`isNewerSave`): a command's reply and `capture_options_changed`
   * can arrive in either order.
   */
  seq: number;
}

/**
 * Whether `saved` is newer than the save a page shows (`shownSeq`, 0 for
 * none yet). Rust numbers every save under its options lock, so the largest
 * is what is stored now.
 */
export function isNewerSave(shownSeq: number, saved: Pick<CaptureSavedOptions, "seq">): boolean {
  return saved.seq > shownSeq;
}

/** How what to capture is chosen: Hippius's overlay, or the desktop's own picker (Wayland). Mirrors Rust's `SelectionUi`. */
export type CaptureSelectionUi = "overlay" | "systemPicker";

/** How the capture shortcut is registered on this platform. Mirrors Rust's `ShortcutVia`. */
export type CaptureShortcutVia = "plugin" | "portal" | "desktopSettings";

/**
 * How one shortcut works here. Mirrors Rust's `ShortcutSupport`.
 * `unavailableMessage`: where Hippius cannot set the shortcut itself, Rust's line for what to do instead.
 * `command`: with `desktopSettings`, the command a shortcut in the desktop's own keyboard settings runs.
 */
export interface CaptureShortcutSupport {
  supported: boolean;
  via: CaptureShortcutVia;
  unavailableMessage: string | null;
  command?: string | null;
}

/** Which system-wide shortcut. Mirrors Rust's `ShortcutKind`. */
export type CaptureShortcutKind = "screenshot" | "record";

/**
 * What this platform's capture surfaces may offer (Rust's `support::Surfaces`),
 * flattened into `capture_support` and the overlay context. Rust decides; the
 * frontend never checks the platform.
 */
export interface CaptureSurfaces {
  selection: CaptureSelectionUi;
  /** The modes each kind may offer; Record's are also subject to `recordingUnavailable`. */
  modes: { screenshot: CaptureMode[]; recording: CaptureMode[] };
  /** Whether the screenshot timer is offered. */
  screenshotTimer: boolean;
  /** Whether the recording countdown is offered. */
  recordCountdown: boolean;
  /** It counts in the pill once the desktop's dialog is answered (the system picker), not on the overlay. */
  countdownAfterPicker?: boolean;
  /** Whether a recording can carry the system's sound (the user still turns it on in `CaptureOptions.systemAudio`). */
  systemAudio: boolean;
  /** Rust's line for why the microphone cannot be recorded; null when it can. */
  microphoneUnavailableMessage: string | null;
  /** What to check when an iPhone is not in the camera or microphone menu (macOS); null elsewhere. */
  continuityHint: string | null;
  /**
   * `unavailableMessage`: where Hippius cannot set the shortcut itself, Rust's line for what to do instead.
   * `command`: with `desktopSettings`, the command a shortcut in the desktop's own keyboard settings runs.
   */
  shortcut: CaptureShortcutSupport;
  /**
   * The Record shortcut's route: the screenshot one's, except on Wayland, where it is always a
   * shortcut the user adds in the desktop's keyboard settings (`<app> --record`). Absent from an
   * older backend, which has no Record shortcut.
   */
  recordShortcut?: CaptureShortcutSupport;
  /** With the system picker, Rust's line saying the desktop's own tool chooses what is captured. */
  systemPickerNote: string | null;
  /** Which Linux session this is; null off Linux. */
  linuxSession: "x11" | "wayland" | null;
}

/** Which devices Windows' privacy settings keep from Hippius (Rust's `privacy::DevicePrivacy`). */
export interface CaptureDevicePrivacy {
  /** A blocked device's row offers "Open Settings" (`openCapturePrivacySettings`). */
  privacyBlocked: { microphone: boolean; camera: boolean };
  /** Rust's line for why the camera cannot be used; null when it can. */
  cameraUnavailableMessage: string | null;
}

/** A device whose privacy switch the bar can open in the system's Settings. */
export type CapturePrivacyDevice = "camera" | "microphone";

export interface CaptureOverlayContext extends RecordingAvailability, CaptureSurfaces, Partial<CaptureDevicePrivacy> {
  mode: CaptureMode;
  displayId: number;
  kind: CaptureKind;
  /** Front first; empty outside window mode. */
  windows: CaptureWindowTarget[];
  /** Whether this overlay draws the capture bar (one display does). */
  hostsBar: boolean;
  options: CaptureOptions;
  /** Seconds to count down once Capture / Record is pressed. */
  countdownSecs: number;
  recordingAvailable: boolean;
  microphoneAvailable: boolean;
  showClicksAvailable: boolean;
  /** Camera only (screen off) can be recorded here (macOS with recording). */
  cameraOnlyAvailable: boolean;
  /** Whether the camera, if on, is in the video: false for a bubble over a window recording. */
  cameraFilmed: boolean;
  destination: CaptureDestination | null;
  /** The area already drawn, on this display or another; at start, the last area drawn on the bar's display. */
  pending: CaptureSelection | null;
  /**
   * The shortcut's one-step area screenshot (Rust's `capture::instant`): no
   * bar and nothing drawn in advance; releasing the drag takes the shot.
   */
  instant: boolean;
  /** This window is Wayland's recording panel (the bar alone; the desktop's dialog chooses). */
  panel: boolean;
  /**
   * The overlay is drawn over a still of the desktop (a Wayland screenshot):
   * `getCaptureOverlayBackdrop` gives this display's picture.
   */
  frozen: boolean;
}

/** `capture_pending_changed`. `rect` is the held area (null when cleared), so every overlay mirrors Rust. */
export interface CapturePendingChanged {
  displayId: number | null;
  rect: LogicalRect | null;
}

/** How the camera shows. Mirrors Rust's `CameraShape`. */
export type CameraShape = "bubble" | "stage";

/** The bubble's size. Mirrors Rust's `CameraSize`; "full" is the stage's frame, filmed with the screen. */
export type CameraSize = "small" | "large" | "full";

/** `capture_camera_state`, for the camera window and the pill. Mirrors Rust's `camera::CameraState`. */
export interface CaptureCameraState {
  /** Null when no camera window is up. */
  shape: CameraShape | null;
  /** The bubble was hidden from the pill mid-recording. */
  hidden: boolean;
  deviceId: string | null;
  /** The chosen camera's name: how the webview finds a system-listed camera. */
  deviceName: string | null;
  size: CameraSize;
  /** A recording is starting or running: the page hides its size strip (it would be filmed). */
  recording: boolean;
  /** Whether the camera is in the video (false for a bubble over a window recording). */
  cameraFilmed: boolean;
  /**
   * The recorder has the camera (camera only on Wayland, from Record on):
   * the page closes its own stream and shows a placeholder, so the device
   * has one owner.
   */
  recorderOwnsCamera: boolean;
  /** The pill offers the camera menu mid-recording (Rust's `live_controls::camera_controls`). */
  switchFromPill: boolean;
  /** The pill offers the bubble's sizes mid-recording. */
  resizeFromPill: boolean;
  /**
   * What the system said about the camera (Rust's `camera_access`; Linux
   * asks before the bubble opens it): the page waits while `asking` and
   * says why after a no. Absent or `unknown`: open it and see.
   */
  access?: CaptureCameraAccess;
  /** Whether the system sees a camera at all, when it said. */
  cameraPresent?: boolean | null;
  /** Where this system's camera switch is, for the "allow it in" line. */
  privacyPlace?: string;
}

/** Rust's `CameraAccess`. */
export type CaptureCameraAccess = "unknown" | "asking" | "granted" | "denied" | "turnedOff";

/**
 * `capture_microphone_state`: the live recording's microphone, for the pill.
 * Mirrors Rust's `live_controls::MicrophoneState`; Rust decides what may be offered.
 */
export interface CaptureMicrophoneState {
  /** The recording records a microphone at all. */
  recorded: boolean;
  /** Muted: the file carries silence in its place until unmuted. */
  muted: boolean;
  /** The microphone recorded now (the helper's id); null = the system default. */
  deviceId: string | null;
  /** The pill shows the mute button. */
  canMute: boolean;
  /** The pill shows the microphone menu. */
  canSwitch: boolean;
}

/** To the pill: the recording's microphone changed. */
export const MICROPHONE_STATE_EVENT = "capture_microphone_state";

/** A camera or microphone the bar's pickers offer. Mirrors Rust's `recording::MediaDevice`. */
export interface CaptureDevice {
  id: string;
  name: string;
  /** The system's default device of its kind (listed first). */
  isDefault?: boolean;
  /** An iPhone's camera or microphone, reached through Continuity. */
  continuity?: boolean;
}

/** The share picker's tabs. Mirrors Rust's `share::ShareTab`. */
export type ShareTab = "window" | "screen";

/** A window the share picker offers. Mirrors Rust's `share::ShareWindow`. */
export interface ShareWindow {
  id: number;
  appName: string;
  title: string;
  displayId: number;
  /** On-screen size in points, for the tile's shape before its picture arrives. */
  width: number;
  height: number;
  thumbnail: string | null;
  icon: string | null;
}

/** A display the share picker offers. Mirrors Rust's `share::ShareDisplay`. */
export interface ShareDisplay {
  id: number;
  name: string;
  isPrimary: boolean;
  width: number;
  height: number;
  thumbnail: string | null;
}

/** `capture_share_targets`. Mirrors Rust's `share::ShareTargets`. */
export interface ShareTargets {
  /** Tags this picker's pictures; `capture_share_art` batches with another token are stale. */
  token: number;
  windows: ShareWindow[];
  displays: ShareDisplay[];
  /** More pictures are on their way as `capture_share_art` batches. */
  pending: boolean;
}

/** One picture for one item. Mirrors Rust's `share::ShareArtItem`. */
export interface ShareArtItem {
  tab: ShareTab;
  id: number;
  thumbnail?: string;
  icon?: string;
}

/** `capture_share_art`. Mirrors Rust's `share::ShareArt`. */
export interface ShareArt {
  token: number;
  items: ShareArtItem[];
}

/** Why an upload failed, for the card's next step. Mirrors Rust's `FailureReason`. */
export type CaptureFailureReason = "offline" | "storageFull" | "needsFolder" | "other";

/**
 * Where a capture's upload is, on its preview card. Mirrors Rust's `PreviewStatus`.
 * Rust moves `syncing` to `uploaded` / `failed` itself by following the sync
 * engine's row by path; the card only draws the percent.
 */
export type CapturePreviewStatus =
  | { state: "uploading" }
  /** In the synced folder; the sync engine is uploading it. */
  | { state: "syncing"; linkCopied: boolean; linkError?: string }
  | { state: "uploaded"; linkCopied: boolean; linkError?: string }
  /** `message` is Rust's sentence; `retryable` = Retry applies (false when the sync queue retries it). */
  | { state: "failed"; message: string; reason: CaptureFailureReason; retryable: boolean };

/** What the card says about the link. Mirrors Rust's `LinkState`. */
export type CaptureLinkState =
  | { state: "none" }
  | { state: "public"; copied: boolean }
  | { state: "failed"; message: string }
  | { state: "revoked" }
  | { state: "creating" }
  /** Out (copied when `copied`) while its file still uploads; opens once the upload finishes. */
  | { state: "uploading"; copied: boolean }
  /** Copied while uploading, then the upload failed: the link was revoked and never opens. */
  | { state: "broken"; message: string };

/** Which buttons the card offers now; Rust decides. Mirrors Rust's `CardActions`. */
export interface CapturePreviewActions {
  retry: boolean;
  discard: boolean;
  copyLink: boolean;
  /** "Create link". */
  mintLink: boolean;
  revokeLink: boolean;
  /** Open this link in Shared Links, to change who can open it. Absent from an older backend = no. */
  manageLink?: boolean;
  /** Reveal in Finder / Show in Explorer. */
  reveal: boolean;
  /** Put a copy on the Desktop. Absent from an older backend = no. */
  saveToDesktop?: boolean;
  /** Open the storage plans: the upload failed because the plan is full. */
  upgrade: boolean;
  /** Open the screenshot in the editor. Absent from an older backend = no. */
  edit?: boolean;
  /** Drag the picture into another app as the file. Absent from an older backend = no. */
  dragOut?: boolean;
}

/** The preview card in the corner. Mirrors Rust's `PreviewCard`. */
export interface CapturePreviewCard {
  id: number;
  kind: CaptureKind;
  fileName: string;
  driveLabel: string;
  driveName: string;
  remote: boolean;
  thumbnail?: string;
  status: CapturePreviewStatus;
  /** The file's path in the drive (`Captures/<fileName>` by default): the sync engine's row path, to join the percent on. */
  relPath: string;
  link: CaptureLinkState;
  /** Rust's line about the link ("Public link copied"); absent = say nothing. */
  linkText?: string;
  /** Rust's line on who can open the link and until when ("Anyone with the link can view. Expires in 30 days."); absent = none. */
  linkNote?: string;
  /**
   * Rust's words for the info icon beside the status line while a
   * recording's link is being made (its own encrypted copy, and the backup
   * to Drive that follows in the upload list); absent = no icon.
   */
  linkInfo?: string;
  /**
   * While the link is being made: how much of its upload is done, 0 to 100,
   * for the card's bar. Absent while it is still being prepared, and once it
   * has settled.
   */
  linkPercent?: number;
  actions: CapturePreviewActions;
  /**
   * In the drive with its link settled (Rust's `settled`): only then does the
   * card slide away on its own. Absent from an older backend = settled once
   * uploaded.
   */
  settled?: boolean;
  /** Rust's line about the capture itself (a Free plan recording stopped at its limit); absent = none. */
  notice?: string;
}

/** `capture_show_in_folder`: where to show the capture. */
export interface CaptureShowInFolder {
  label: string;
  remote: boolean;
  /** With `capturesDrive`, relative to the Captures page's root; else from the drive's root. */
  subfolder: string;
  fileName: string;
  /** Where captures go now (their own drive, or a folder inside another): the Captures page shows it, not Drive. */
  capturesDrive?: boolean;
}

export interface CaptureShortcutSetting {
  /** The active shortcut, or null when turned off. */
  accelerator: string | null;
  defaultAccelerator: string;
  /** Why the saved shortcut is not working now (Rust's sentence); absent when it is. */
  problem?: string;
  /** Wayland's shortcut portal: the desktop's own description of the shortcut it bound; null while none is. */
  desktopTrigger?: string | null;
  /** The desktop's own dialog can change the shortcut (`configureCaptureShortcut`). */
  canChangeInDesktop?: boolean;
  /** Where the shortcut lives in the desktop's keyboard settings: whether Hippius's entry is there; null where Hippius cannot add one. */
  addedToDesktop?: boolean | null;
}

/** The drive captures are filed in. Owner + hash only for a shared drive. */
export interface CaptureDestination {
  label: string;
  displayName: string;
  ownerSs58?: string;
  folderHash?: string;
  /** The folder in the drive, from its root; empty for the captures drive, which keeps them at its root. */
  folder?: string;
}

/** The folder captures are, or would be, saved in. Mirrors Rust's `setup::Location`. */
export interface CaptureDriveLocation {
  path: string;
  /** "Documents › hippius-captures", or the whole path outside the home folder. */
  place: string;
  /** What macOS will ask first, in Rust's words; absent when it will not ask. */
  permissionNote?: string | null;
}

/** Where the account's captures drive stands. Mirrors Rust's `CaptureDriveStatus`. */
export type CaptureDriveStatus =
  | {
      state: "ready";
      label: string;
      name: string;
      /**
       * The folder in the drive captures go to, from its root: empty for a
       * captures drive of their own, set when the user picked a folder inside
       * one of their drives (their main drive, say).
       */
      folder?: string;
      remote: boolean;
      location?: CaptureDriveLocation | null;
    }
  /** Nothing chosen yet; `waiting` captures are kept on this computer until then. */
  | { state: "needsSetup"; suggested: CaptureDriveLocation; waiting: number }
  /** A folder was chosen but its drive could not be added yet; `message` is Rust's. */
  | { state: "pending"; location: CaptureDriveLocation; message: string };

/** Rust asks the main window where captures go (a capture is waiting). */
export const CAPTURE_DRIVE_SETUP_NEEDED_EVENT = "capture_drive_setup_needed";
/** The captures drive was set up, moved, or its folder chosen. */
export const CAPTURE_DRIVE_CHANGED_EVENT = "capture_drive_changed";

export interface CaptureDelivered {
  fileName: string;
  driveName: string;
  shareUrl: string | null;
  linkError?: string;
  /** Moved into a synced folder; the sync engine uploads it. */
  viaSync: boolean;
}

/**
 * Why recording is unavailable (Rust's `RecordingUnavailable`). Every reason
 * but `unsupportedPlatform` shows the Record modes disabled with Rust's line
 * (a missing helper, an old OS, a missing codec or portal); a platform with
 * no recorder hides them (`disabledRecordingNote`).
 */
export type RecordingUnavailable =
  | "helperMissing"
  | "osTooOld"
  | "unsupportedPlatform"
  | "codecsMissing"
  | "portalMissing"
  | "mediaFeaturePackMissing";

/** Flattened into `capture_support` and the overlay context. */
export interface RecordingAvailability {
  recordingUnavailable: RecordingUnavailable | null;
  /** Rust's line for the reason; null when recording works. */
  recordingUnavailableMessage: string | null;
}

export interface CaptureSupport extends RecordingAvailability, CaptureSurfaces {
  supported: boolean;
  recording: boolean;
  /** Camera only (screen off) may be offered. */
  cameraOnly: boolean;
  screenRecordingPermission: boolean;
  /** System Settings' name for the pane on this Mac; null off macOS. */
  permissionPane: string | null;
}

/** What the permission dialog's button did. Mirrors Rust's `PermissionRequest`. */
export type CapturePermissionRequest = "granted" | "prompted" | "openedSettings";

/** Where Screen Recording stands for this build. Mirrors Rust's `PermissionState`. */
export type CapturePermissionState = "granted" | "notAsked" | "asked" | "stale";

/** `capture_permission_status`. Mirrors Rust's `PermissionStatus`. */
export interface CapturePermissionStatus {
  state: CapturePermissionState;
  /** Signed ad hoc: macOS treats every rebuild as a new app and forgets the grant. */
  adHocSigned: boolean;
}

/** `capture_failed`. `cardShowing`: the card already shows it, so skip the toast. */
export interface CaptureFailed {
  message: string;
  cardShowing: boolean;
}

// Events (listened for by name at each call site, so the IPC contract test
// checks them against Rust): `capture_state_changed` → `CapturePhaseEvent`,
// `capture_delivered` → `CaptureDelivered`, `capture_failed` → `CaptureFailed`,
// `capture_pending_changed` → `CapturePendingChanged`,
// `capture_preview_changed` → `CapturePreviewCard | null`,
// `capture_show_in_folder` → `CaptureShowInFolder`,
// `capture_open_plans` → nothing (the card's Upgrade),
// `capture_manage_link` → `CaptureManageLink` (the card's Manage link),
// `capture_shortcut_pressed` → `CaptureShortcutStart`,
// `capture_camera_state` → `CaptureCameraState`,
// `capture_cameras` → `CaptureDevice[]`,
// `capture_mic_level` → `number` (the bar's microphone meter, 0 to 1),
// `capture_options_changed` → `CaptureSavedOptions` (every options save),
// `capture_share_art` → `ShareArt` (the bar's overlay only),
// `capture_camera_hover` → `boolean` (the camera window only).

/**
 * `capture_shortcut_pressed`: what the shortcut starts, passed on to `startCapture` as is:
 * the instant screenshot, or (the Record shortcut) the bar on `kind`.
 */
export interface CaptureShortcutStart {
  instant: boolean;
  kind?: CaptureKind;
}

/**
 * Open the capture bar. `kind` and `mode` preselect it (a menu item); left
 * out, it opens on what was used last. `instant` (the shortcut) is the
 * one-step area screenshot instead; Rust decides what that is here.
 */
export function startCapture(kind?: CaptureKind, mode?: CaptureMode, instant?: boolean): Promise<void> {
  if (instant) return invoke("capture_start", { kind: null, mode: null, instant: true });
  return invoke("capture_start", { kind: kind ?? null, mode: mode ?? null });
}

export function setCaptureMode(kind: CaptureKind, mode: CaptureMode): Promise<void> {
  return invoke("capture_set_mode", { kind, mode });
}

/** Hold (or clear) the area drawn on this display for the Capture button. */
export function setCapturePending(selection: CaptureSelection | null): Promise<void> {
  return invoke("capture_set_pending", { selection });
}

/** The capture bar's Capture / Record button, pressed on `displayId`. */
export function confirmCapture(displayId: number): Promise<void> {
  return invoke("capture_confirm", { displayId });
}

export function getCaptureOptions(): Promise<CaptureOptions> {
  return invoke("capture_get_options");
}

/**
 * A save: only the options the caller changed. Rust keeps every field left
 * out as stored, so a page's stale copy never undoes what another page
 * saved meanwhile (`bar::CaptureOptionsPatch`). `null` clears a nullable
 * field (default device, no link lifetime chosen). The kind, mode and
 * default lifetime are Rust's and are not sent.
 */
export type CaptureOptionsPatch = Partial<Omit<CaptureOptions, "lastKind" | "lastMode" | "defaultLinkExpiry">>;

/** Save a change; resolves to what Rust stored plus what the bar shows next. */
export function saveCaptureOptions(patch: CaptureOptionsPatch): Promise<CaptureSavedOptions> {
  return invoke("capture_set_options", { options: patch });
}

export function getCapturePreview(): Promise<CapturePreviewCard | null> {
  return invoke("capture_preview_context");
}

/**
 * The pointer over the card's window, in CSS pixels from its top left, or
 * null. macOS sends no hover to the card's window, which is never key.
 */
export function getCapturePreviewPointer(): Promise<[number, number] | null> {
  return invoke("capture_preview_pointer");
}

/**
 * The card's picture is being dragged: Rust starts the system's file drag of
 * the capture's own file, so the drop is the PNG or MP4, not the picture's
 * `data:` URL. Rust emits `capture_preview_drag_ended` once it is over.
 */
export function startCapturePreviewDrag(): Promise<void> {
  return invoke("capture_preview_start_drag");
}

export function copyCapturePreviewLink(): Promise<void> {
  return invoke("capture_preview_copy_link");
}

export function showCapturePreviewInFolder(): Promise<void> {
  return invoke("capture_preview_show_in_folder");
}

export function dismissCapturePreview(id: number): Promise<void> {
  return invoke("capture_preview_dismiss", { id });
}

export function retryCapturePreview(): Promise<void> {
  return invoke("capture_preview_retry");
}

/** "Create link": mint and copy a link for a capture in the drive without one. Rejects with Rust's sentence. */
export function mintCapturePreviewLink(): Promise<void> {
  return invoke("capture_preview_mint_link");
}

/** Revoke the public link this capture made. */
export function revokeCapturePreviewLink(): Promise<void> {
  return invoke("capture_preview_revoke_link");
}

/** "Manage link": the main window opens Shared Links at this capture's link. */
export function manageCapturePreviewLink(): Promise<void> {
  return invoke("capture_preview_manage_link");
}

/** The card's Insights: the main window opens this capture's link's Insights. */
export function openCapturePreviewInsights(): Promise<void> {
  return invoke("capture_preview_open_insights");
}

/** `capture_manage_link`: the share whose row Shared Links points out. */
export interface CaptureManageLink {
  shareToken: string;
}

/** Reveal the capture's file in Finder / Explorer (a drive synced here). */
export function revealCapturePreview(): Promise<void> {
  return invoke("capture_preview_reveal");
}

/** The card's Save to Desktop: Rust copies the capture there and says where, in its own words. */
export function saveCapturePreviewToDesktop(): Promise<string> {
  return invoke<string>("capture_preview_save_to_desktop");
}

/** Throw away a capture that could not be uploaded (its file is deleted). */
export function discardCapturePreview(): Promise<void> {
  return invoke("capture_preview_discard");
}

/** Upgrade (a full plan): the main window comes forward on the storage plans. */
export function upgradeFromCapturePreview(): Promise<void> {
  return invoke("capture_preview_upgrade");
}

/** Edit on the card: the main window comes forward with the screenshot open in its editor. */
export function editCapturePreview(): Promise<void> {
  return invoke("capture_preview_edit");
}

/** Register both saved system-wide shortcuts (called when the app mounts). */
export function syncCaptureShortcut(): Promise<void> {
  return invoke("capture_sync_shortcut");
}

/** The screenshot shortcut (`kind` left out, as Rust reads it), or the Record one. */
export function getCaptureShortcut(kind: CaptureShortcutKind = "screenshot"): Promise<CaptureShortcutSetting> {
  return kind === "screenshot" ? invoke("capture_get_shortcut") : invoke("capture_get_shortcut", { kind });
}

/**
 * Change a shortcut; `null` turns it off. Refused (Rust's sentence) if another app holds it,
 * or if the other shortcut already has those keys.
 */
export function setCaptureShortcut(accelerator: string | null, kind: CaptureShortcutKind = "screenshot"): Promise<void> {
  return kind === "screenshot"
    ? invoke("capture_set_shortcut", { accelerator })
    : invoke("capture_set_shortcut", { accelerator, kind });
}

/** What the pill needs besides the phase. Mirrors Rust's `ControlsContext`. */
export interface CaptureControlsContext {
  /** The pill is filmed with the screen here (Linux): it stays small until pointed at. */
  compact: boolean;
  /** The first time ever, Rust's line saying it is filmed; null afterwards. */
  filmedNote: string | null;
  /**
   * The room the page keeps above and below the pill for a menu, in points
   * (Rust's `live_controls::fixed_menu_room`). Above 0 (macOS) the page is
   * laid out once at that height and the window shows the slice around the
   * pill; at 0 the page is the window's own size and grows with it.
   */
  menuRoom: number;
  /**
   * Whether the pill shows tooltips (Rust's `pill_hover::supported`): false
   * where the pill is filmed (Linux), since a tooltip would be filmed too.
   */
  tips?: boolean;
  /** The shortcut that stops the recording (a Tauri accelerator), for Stop's tooltip. */
  stopShortcut?: string | null;
}

export function getCaptureControlsContext(): Promise<CaptureControlsContext> {
  return invoke("capture_controls_context");
}

/**
 * A point in a window from Rust's pointer watch, in points from the top left
 * of what it is measured against (the pill's row; the bubble controls'
 * window). Mirrors Rust's `pill_hover::WindowPoint`. These windows are never
 * key, so their webview gets no hover of its own on macOS.
 */
export interface CaptureWindowPoint {
  x: number;
  y: number;
}

/** To the pill: where the pointer is on its row, or null once it left. */
export const PILL_POINTER_EVENT = "capture_pill_pointer";

/** To the bubble's controls: where the pointer is on their window, or null. */
export const BUBBLE_CONTROLS_POINTER_EVENT = "capture_bubble_controls_pointer";

/** A box in a window's CSS pixels. Mirrors Rust's `pill_hover::TipBox`. */
export interface CaptureTipBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The pill's tooltip as the pill asks for it. Mirrors Rust's `pill_hover::TipRequest`. */
export interface CapturePillTipRequest {
  label: string;
  detail?: string;
  /** The button's box, relative to the pill's row. */
  anchor: CaptureTipBox;
  /** From the pointer (shown only while it is on the pill) or from keyboard focus. */
  fromPointer: boolean;
}

/** Name the pill button under the pointer or focus (null: none); Rust shows it over the pill. */
export function setCapturePillTip(tip: CapturePillTipRequest | null): Promise<void> {
  return invoke("capture_pill_tip", { tip });
}

/** What the pill's tooltip window draws. Mirrors Rust's `pill_hover::TipShown`. */
export interface CapturePillTipShown {
  seq: number;
  tip: { label: string; detail: string | null; anchor: CaptureTipBox } | null;
}

/** To the pill's tooltip window: what to show now. */
export const PILL_TIP_EVENT = "capture_pill_tip";

/** What the pill's tooltip window shows now, for its page to start from. */
export function getCapturePillTipNow(): Promise<CapturePillTipShown> {
  return invoke("capture_pill_tip_now");
}

/**
 * The bar's overlay holds the bar on its display (`held` true) or lets it
 * follow the pointer to another display again. Held while a countdown, a
 * capture, a drag or the share picker would be lost if the bar moved.
 */
export function holdCaptureBar(held: boolean): Promise<void> {
  return invoke("capture_hold_bar", { held });
}

/** The pill's "Start now" while it counts down after the desktop's dialog. */
export function skipCaptureCountdown(): Promise<void> {
  return invoke("capture_skip_countdown");
}

/** The Wayland area window's picture: the chosen monitor's first frame. Mirrors Rust's `AreaContext`. */
export interface CaptureAreaContext {
  /** A JPEG data URL. */
  picture: string;
  /** The stream's own size in pixels (what the area is recorded in). */
  streamWidth: number;
  streamHeight: number;
  /**
   * The area to show already drawn, as fractions (0..1) of the picture:
   * the last area recorded, else a centred half of the screen (Rust's
   * `area_pick::initial_area`). The page only scales it onto the picture.
   */
  initialArea?: LogicalRect | null;
}

export function getCaptureAreaContext(): Promise<CaptureAreaContext> {
  return invoke("capture_area_context");
}

/**
 * The area drawn on the picture, in this page's CSS pixels, with where the
 * page shows the picture. Rust maps it onto the stream's pixels and starts
 * the recording; a rectangle with nothing of the picture in it is refused
 * with Rust's line.
 */
export function chooseCaptureArea(drawn: LogicalRect, shown: LogicalRect): Promise<void> {
  return invoke("capture_area_choose", { drawn, shown });
}

/** To the pill: seconds left before the recording begins (after the desktop's dialog), or null once it has. */
export const PILL_COUNTDOWN_EVENT = "capture_pill_countdown";

/** Open the desktop's own dialog to change the shortcut (Wayland's shortcut portal). */
export function configureCaptureShortcut(): Promise<void> {
  return invoke("capture_configure_shortcut");
}

/** Add the shortcut to the desktop's own keyboard settings (GNOME without the shortcut portal). */
export function addCaptureDesktopShortcut(): Promise<void> {
  return invoke("capture_add_desktop_shortcut");
}

export function getCaptureCameraContext(): Promise<CaptureCameraState> {
  return invoke("capture_camera_context");
}

/**
 * One step of the camera page opening the camera, for the app log (Rust
 * logs it as a `camera:` line, throttled). Diagnostics only: nothing
 * depends on the answer.
 */
export function reportCameraStep(step: string, detail: string): Promise<void> {
  return invoke("capture_camera_report", { step, detail });
}

/** The camera window reports the cameras it can open, for the bar's picker. */
export function setCaptureCameras(cameras: CaptureDevice[]): Promise<void> {
  return invoke("capture_set_cameras", { cameras });
}

export function getCaptureCameras(): Promise<CaptureDevice[]> {
  return invoke("capture_cameras");
}

export function getCaptureMicrophones(): Promise<CaptureDevice[]> {
  return invoke("capture_microphones");
}

/**
 * Start the capture bar's microphone meter on `device` (the id the bar
 * lists; null = the system default). Levels arrive as `capture_mic_level`
 * (0 to 1). Resolves to the meter's generation for `stopCaptureMicMeter`, or
 * null where there is no meter. Rust measures it in the recording helper:
 * a webview microphone would black out the camera bubble (WebKit lets one
 * page capture at a time).
 */
export function startCaptureMicMeter(device: string | null): Promise<number | null> {
  return invoke("capture_mic_meter_start", { device });
}

/** Stop the meter `startCaptureMicMeter` answered `generation` for. */
export function stopCaptureMicMeter(generation: number): Promise<void> {
  return invoke("capture_mic_meter_stop", { generation });
}

/** The microphone meter's level, 0 (silence) to 1. */
export const MIC_LEVEL_EVENT = "capture_mic_level";

/** Open the system's Settings page that holds `device`'s privacy switch (Windows). */
export function openCapturePrivacySettings(device: CapturePrivacyDevice): Promise<void> {
  return invoke("capture_open_privacy_settings", { device });
}

/** A sound source went away mid-recording and the recording goes on without it. */
export const DEVICE_LOST_EVENT = "capture_device_lost";

/** What `DEVICE_LOST_EVENT` carries: the source, and Rust's line for the pill. */
export interface CaptureDeviceLost {
  /** `microphone` or `systemAudio`. */
  device: string;
  message: string;
}

/** Hide or show the camera bubble mid-recording; resolves to whether it shows now. */
export function toggleCaptureCamera(): Promise<boolean> {
  return invoke("capture_camera_toggle");
}

/** The pill's first read of the recording's microphone. */
export function getCaptureMicrophoneState(): Promise<CaptureMicrophoneState> {
  return invoke("capture_microphone_state");
}

/** Mute (true) or unmute the microphone mid-recording; the file keeps one continuous audio track. */
export function muteCaptureMicrophone(muted: boolean): Promise<CaptureMicrophoneState> {
  return invoke("capture_microphone_mute", { muted });
}

/** Record another microphone (null = the system default) from now on, without stopping. */
export function switchCaptureMicrophone(device: string | null): Promise<CaptureMicrophoneState> {
  return invoke("capture_microphone_switch", { device });
}

/** Show another camera (null = the default) mid-recording; the camera window opens it. */
export function switchCaptureCamera(device: string | null): Promise<void> {
  return invoke("capture_camera_switch", { device });
}

/** Where a pill menu opens. Mirrors Rust's `PillMenu`. */
export interface CapturePillMenu {
  /** Above the pill (it grew upward), else below it. */
  above: boolean;
}

/** A pill menu opens or closes: Rust grows the pill's window to hold it, and shrinks it back. */
export function setCaptureControlsMenu(open: boolean): Promise<CapturePillMenu> {
  return invoke("capture_controls_menu", { open });
}

/** Wayland's recording panel: size its window to the bar and any open menu, in CSS pixels. */
export function fitCapturePanel(width: number, height: number): Promise<void> {
  return invoke("capture_panel_fit", { width, height });
}

/** Where a pill menu would open, with nothing moved yet: the side to anchor the pill to first. */
export function getCaptureControlsMenuSide(): Promise<CapturePillMenu> {
  return invoke("capture_controls_menu_side");
}

/** The bubble's size strip: Rust saves it and glides the window to its new frame. */
export function setCaptureCameraSize(size: CameraSize): Promise<CameraSize> {
  return invoke("capture_camera_set_size", { size });
}

/** The × on the bubble: camera off while choosing, bubble hidden mid-recording. */
export function dismissCaptureCamera(): Promise<void> {
  return invoke("capture_camera_dismiss");
}

/** Open "Choose what to share": the list now, pictures as `capture_share_art` batches. */
export function getCaptureShareTargets(first: ShareTab): Promise<ShareTargets> {
  return invoke("capture_share_targets", { first });
}

/** The picker closed: stop taking its pictures. */
export function finishCaptureShare(token: number): Promise<void> {
  return invoke("capture_share_done", { token });
}

export function getCaptureOverlayContext(displayId: number): Promise<CaptureOverlayContext> {
  return invoke("capture_overlay_context", { displayId });
}

/** The still this display's overlay is drawn over (a JPEG data URL), or null without one. */
export function getCaptureOverlayBackdrop(displayId: number): Promise<string | null> {
  return invoke("capture_overlay_backdrop", { displayId });
}

export function selectCapture(selection: CaptureSelection): Promise<void> {
  return invoke("capture_select", { selection });
}

/** Window mode: the pickable windows on this display again (for live hover). */
export function refreshCaptureWindows(displayId: number): Promise<CaptureWindowTarget[]> {
  return invoke("capture_refresh_windows", { displayId });
}

/** Throw the recording away and start again on the same selection. */
export function restartCapture(): Promise<void> {
  return invoke("capture_restart");
}

export function pauseCapture(): Promise<void> {
  return invoke("capture_pause");
}

export function resumeCapture(): Promise<void> {
  return invoke("capture_resume");
}

export function stopCapture(): Promise<void> {
  return invoke("capture_stop");
}

export function cancelCapture(): Promise<void> {
  return invoke("capture_cancel");
}

export function getCaptureState(): Promise<CapturePhaseEvent> {
  return invoke("capture_state");
}

export function getCaptureSupport(): Promise<CaptureSupport> {
  return invoke("capture_support");
}

export function openScreenRecordingSettings(): Promise<void> {
  return invoke("capture_open_permission_settings");
}

/** The permission dialog's button: macOS's prompt the first time, System Settings after. */
export function requestScreenRecordingPermission(): Promise<CapturePermissionRequest> {
  return invoke("capture_request_permission");
}

/** Where the permission stands for the dialog (Rust decides, including a stale entry). */
export function getScreenRecordingPermissionStatus(): Promise<CapturePermissionStatus> {
  return invoke("capture_permission_status");
}

/** Clear Hippius's own Screen Recording entry and ask macOS again (the stale-entry fix). */
export function resetScreenRecordingPermission(): Promise<CapturePermissionRequest> {
  return invoke("capture_reset_permission");
}

/** Relaunch so macOS applies the grant; Rust remembers it to spot a stale entry after. */
export function relaunchForScreenRecording(): Promise<void> {
  return invoke("capture_relaunch_for_permission");
}

/** Where the captures drive stands (`setup::capture_drive_status`). */
export function getCaptureDriveStatus(): Promise<CaptureDriveStatus> {
  return invoke("capture_drive_status");
}

/** Where the captures drive would go for a folder picked in the system's picker, checked by Rust. */
export function getCaptureDriveLocation(folder: string): Promise<CaptureDriveLocation> {
  return invoke("capture_drive_location", { folder });
}

/**
 * Make the captures drive in `folder` (as picked; null = Rust's suggested
 * place), or move it there. Rust sends what was waiting for it and answers
 * the new status; a folder it cannot use is refused with its sentence.
 */
export function createCaptureDrive(folder: string | null): Promise<CaptureDriveStatus> {
  return invoke("capture_drive_create", { folder });
}

/** `capture_start` refused because macOS has not granted Screen Recording. */
export function isScreenRecordingPermissionMissing(error: unknown): boolean {
  return isNotReady(error, "SCREEN_RECORDING_PERMISSION");
}

/** A recording was refused before it started: the free plan's recordings are used up. */
export function isRecordingLimitReached(error: unknown): boolean {
  return isNotReady(error, "RECORDING_LIMIT_REACHED");
}

/**
 * Ask Rust's recording gate whether a recording may start now, before the
 * bar counts down; refuses with `RECORDING_LIMIT_REACHED`. Record asks it
 * again, so this only spares the countdown.
 */
export function checkRecordingStart(): Promise<void> {
  return invoke("capture_check_recording_start");
}

/** Rust's `recording_allowance::FreePlanNotice`: only ever sent for a known free plan. */
export interface FreePlanNotice {
  /** Recordings counted so far, capped at `limit`; null when the count cannot be read. */
  used: number | null;
  limit: number;
  maxRecordingMins: number;
}

/** The free plan's notice, or null for a paid plan or one that cannot be read. */
export function getFreePlanNotice(): Promise<FreePlanNotice | null> {
  return invoke("capture_free_plan_notice");
}

/** Run the `--capture` / `--record` that started the app, once; Rust decides whether one is due. */
export function takeCaptureLaunchShortcut(): Promise<void> {
  return invoke("capture_launch_shortcut");
}

/** The limit dialog's Upgrade from the capture bar: Rust closes the bar and the main window opens the plans. */
export function upgradeFromRecordingLimit(): Promise<void> {
  return invoke("capture_limit_upgrade");
}

/** Rust's `PLAN_CHANGED_EVENT`: where the capture session's plan read is. */
export const CAPTURE_PLAN_CHANGED_EVENT = "capture_plan_changed";

/**
 * Rust's `allowance::CapturePlanStatus`: the bar's view of the plan read.
 * `checking` means nothing can start yet; `refused` comes with Rust's words
 * and the way out (`retry` reads the plan again, `upgrade` opens the plans).
 */
export interface CapturePlanStatus {
  state: "checking" | "ready" | "refused";
  message: string | null;
  action: "retry" | "upgrade" | null;
}

/** Where this capture's plan read is; starts one if the session has none. */
export function getCapturePlanStatus(): Promise<CapturePlanStatus> {
  return invoke("capture_plan_status");
}

/** The bar's Retry after the plan could not be read: Rust reads it again. */
export function retryCapturePlan(): Promise<CapturePlanStatus> {
  return invoke("capture_plan_retry");
}

/**
 * The way out of a capture refused on the plan, from Rust's structured
 * refusal: `retry` when the plan or the recording count could not be read,
 * `upgrade` when the account has no Drive storage; null for any other error.
 */
export function planRefusalAction(error: unknown): "retry" | "upgrade" | null {
  if (isNotReady(error, "CAPTURE_PLAN_UNAVAILABLE") || isNotReady(error, "RECORDING_COUNT_UNAVAILABLE")) return "retry";
  if (isNotReady(error, "CAPTURE_NO_DRIVE_PLAN")) return "upgrade";
  return null;
}
