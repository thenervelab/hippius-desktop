"use client";

import { useEffect, useRef, useState, type SyntheticEvent } from "react";
import { onTauriEvent } from "@/app/lib/utils/tauriListeners";
import "@/app/lib/capture/floating-window.css";
import {
  cancelCapture,
  getCaptureState,
  reportCameraStep,
  setCaptureCameras,
  setCaptureCameraSize,
  type CaptureCameraState,
} from "@/app/lib/tauri/capture";
import { useCaptureCamera } from "@/app/lib/capture/captureState";
import { nextRoundSize, type RoundSize } from "@/app/lib/capture/cameraSizes";
import { BubbleStrip } from "./BubbleStrip";
import {
  afterNoFrames,
  CAMERA_FRAME_LAYOUT,
  cameraFrameShape,
  camerasAreNamed,
  camerasFrom,
  exactCameraConstraints,
  MUTE_RECOVERY_MS,
  NO_FRAMES_MS,
  openedAnotherCamera,
  resolveCameraId,
  shouldReopenMuted,
  showsPlaceholder,
  stripShown,
  VIDEO_TAKES_NO_POINTER,
  videoConstraints,
} from "./cameraDevices";
import { HandedOverFace, ProblemFace, StartingFace } from "./CameraFaces";
import {
  describeConstraints,
  describeDevices,
  describeError,
  describeMediaSupport,
  describeTrack,
  describeVideo,
} from "./cameraReport";
import { problemFromAccess, problemFromError, type CameraProblem } from "./cameraProblem";

/**
 * The camera, Loom style: a round bubble over the screen (small or large), a
 * rounded 16:9 frame at full size, or with the screen turned off, a large
 * stage that is itself the recording. Rust opens, sizes and places the
 * window and says which shape, size and camera (`capture_camera_state`);
 * this page opens the camera, draws it, and offers the size strip.
 *
 * Not content-protected: the bubble is filmed with the screen on purpose.
 * Drag it anywhere; while choosing it sits above the dimmed overlay so it can
 * be placed before recording starts.
 *
 * The size strip exists only while choosing: this window is filmed, so a
 * strip that appeared under the pointer mid-recording was in the video.
 * Rust's camera state says when a recording is starting or running
 * (`recording`), so the page follows no phase of its own. Mid-recording the
 * bubble's controls (sizes, pause) are a window of their own over it
 * (`app/capture-bubble-controls`), which the recording leaves out; the pill
 * hides the bubble. At full size the strip's third button leaves full size
 * (as Escape does), back to the round size from before.
 *
 * The <video> is mirrored, so WebKit's own start-playback button (drawn over
 * a video that is paused or not playing yet) came out as a backwards
 * triangle on the bubble. CSS cannot remove WebKit's modern media controls,
 * so the video stays invisible until it is actually playing, and the page
 * starts playback itself. For the same reason the video never takes the
 * pointer: WebKit drew a pause button over a hovered picture, which did
 * nothing (the click began a window drag) and was filmed. The frame behind
 * it is the drag region; pause is the pill's and the bubble controls'. Until
 * the picture plays, and while the camera is muted, the bubble shows a
 * "starting" placeholder rather than black.
 *
 * This page must be the only one capturing: WebKit mutes every other page's
 * camera and microphone when one starts `getUserMedia`, and a muted camera
 * stays black until it is opened again. The bar's microphone meter is
 * therefore measured by Rust, and a camera muted anyway is opened again
 * after `MUTE_RECOVERY_MS` (`shouldReopenMuted`).
 *
 * Where Rust says the recorder has the camera (`recorderOwnsCamera`: camera
 * only on Wayland, where there is no window to film, so the recorder opens
 * the camera itself), this page closes its stream at once and shows a
 * placeholder: one owner per device. The stage is not filmed there, so the
 * placeholder may say in words what is happening.
 */

/**
 * One step of opening the camera, for the app log (`camera:` lines, Rust
 * throttles them). Never awaited: the camera does not wait on the log.
 */
function report(step: string, detail: string) {
  try {
    void reportCameraStep(step, detail).catch(() => undefined);
  } catch {
    // No IPC (tests without a handler): nothing to log to.
  }
}

/** Start the camera picture; WebKit may leave a new stream paused. */
function playVideo(video: HTMLVideoElement | null) {
  if (!video || !video.paused) return;
  try {
    void video.play()?.catch(() => undefined);
  } catch {
    // Not implemented (tests) or refused: the next stream or event tries again.
  }
}

/**
 * The chosen camera's stream, open while `live`, and the <video> it plays in:
 * found by name, opened again when the choice or the devices change, when it
 * stays muted or shows no frame, and let go of when `live` ends.
 */
function useCameraStream({
  live,
  deviceId,
  deviceName,
  cameraPresent,
}: {
  live: boolean;
  deviceId: string | null;
  deviceName: string | null;
  /** Whether the system sees a camera at all, when it said; it only words a failure. */
  cameraPresent: boolean | null | undefined;
}) {
  /** Why the camera is not showing, once opening it failed (null: no failure). */
  const [problem, setProblem] = useState<CameraProblem | null>(null);
  const failed = problem !== null;
  // Bumped when a camera is plugged in or out, to open the right one again.
  const [devicesSeen, setDevicesSeen] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  /** Which camera the open stream is for ("default" or a webview deviceId). */
  const openFor = useRef<string | null>(null);
  const run = useRef(0);
  /** Frames are flowing; until then the video (and WebKit's play button) is hidden. */
  const [playing, setPlaying] = useState(false);
  /** The open camera track is muted (it draws black until it is opened again). */
  const [muted, setMuted] = useState(false);
  /** Reopens in a row for a muted camera; reset when it unmutes. */
  const muteTries = useRef(0);
  /** Where the current open is, named in the log when no frame comes. */
  const stage = useRef("idle");
  /** The stream that has shown a frame (the no-frames watch leaves it alone). */
  const playedStream = useRef<MediaStream | null>(null);
  /** Reopens in a row for a stream that showed no frame (`afterNoFrames`). */
  const noFrameReopens = useRef(0);
  /** Open again even if the stream on screen looks right (it shows nothing). */
  const forceReopen = useRef(false);

  useEffect(() => {
    const media = navigator.mediaDevices;
    if (!media?.addEventListener) return;
    const onChange = () => setDevicesSeen((n) => n + 1);
    media.addEventListener("devicechange", onChange);
    return () => media.removeEventListener("devicechange", onChange);
  }, []);

  // Close the camera when the window is told to hide, so its light goes off.
  useEffect(() => {
    if (live) return;
    run.current += 1;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    openFor.current = null;
    noFrameReopens.current = 0;
    stage.current = "idle";
    setMuted(false);
  }, [live]);

  // The video is off the page while the camera is closed or a problem is shown
  // in its place, and WebKit sends no pause for it: the next one starts
  // hidden until its own first frame, as every new stream does.
  useEffect(() => {
    if (!live || failed) setPlaying(false);
  }, [live, failed]);

  useEffect(
    () => () => {
      run.current += 1;
      streamRef.current?.getTracks().forEach((t) => t.stop());
    },
    [],
  );

  // Open the chosen camera, found by name; again when the choice changes or
  // a camera comes or goes. The stream on screen is kept when it is still
  // the right one, so plugging in a keyboard does not flash the picture.
  useEffect(() => {
    if (!live) return;
    const media = navigator.mediaDevices;
    if (!media?.getUserMedia) {
      report("no-media-devices", describeMediaSupport(navigator, window.isSecureContext, window.location.origin));
      setProblem("unsupported");
      return;
    }
    const force = forceReopen.current;
    forceReopen.current = false;
    const mine = ++run.current;
    const stale = () => run.current !== mine;

    const install = (s: MediaStream, key: string) => {
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = s;
      openFor.current = key;
      if (videoRef.current) {
        videoRef.current.srcObject = s;
        playVideo(videoRef.current);
      }
      const track = s.getVideoTracks()[0];
      stage.current = "waiting for the first frame";
      report("opened", describeTrack(track));
      // An unplugged camera ends its track; look again.
      track?.addEventListener("ended", () => {
        report("track-ended", describeTrack(track));
        setDevicesSeen((n) => n + 1);
      });
      // Muted by WebKit (another page started capturing) or the system: the
      // picture is black until it unmutes or is opened again.
      setMuted(track?.muted ?? false);
      if (!track?.muted) muteTries.current = 0;
      track?.addEventListener("mute", () => {
        if (streamRef.current !== s) return;
        report("track-muted", describeTrack(track));
        setMuted(true);
      });
      track?.addEventListener("unmute", () => {
        if (streamRef.current !== s) return;
        muteTries.current = 0;
        setMuted(false);
      });
      setProblem(null);
    };

    const open = async () => {
      stage.current = "listing cameras";
      const before = await media.enumerateDevices();
      if (stale()) return;
      let wanted = resolveCameraId(before, deviceId, deviceName);
      const found = wanted ? "found by name or id" : deviceName ? "not found, opening the default" : "opening the default";
      report("devices", `${describeDevices(before)}; chosen ${deviceName ? `"${deviceName}"` : "none"}, ${found}`);
      const current = streamRef.current?.getVideoTracks()[0];
      // A muted track is not kept: opening the camera again is what unmutes
      // it. Nor is one that showed no frame (`force`).
      if (!force && current?.readyState === "live" && !current.muted && openFor.current === (wanted ?? "default")) {
        stage.current = playedStream.current === streamRef.current ? "playing" : "waiting for the first frame";
        return;
      }

      const asked = videoConstraints(wanted);
      stage.current = "waiting for getUserMedia";
      report("request", describeConstraints(asked));
      let s = await media.getUserMedia({ video: asked, audio: false });
      if (stale()) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      // Names are readable only once a camera is open: with none readable
      // before, the default was opened just to learn them. Switch to the
      // chosen camera now if it is another one.
      const after = await media.enumerateDevices();
      if (stale()) {
        s.getTracks().forEach((t) => t.stop());
        return;
      }
      if (wanted === null && deviceName && !camerasAreNamed(before)) {
        const named = resolveCameraId(after, deviceId, deviceName);
        const openedId = s.getVideoTracks()[0]?.getSettings().deviceId;
        if (named && named !== openedId) {
          s.getTracks().forEach((t) => t.stop());
          s = await media.getUserMedia({ video: videoConstraints(named), audio: false });
          if (stale()) {
            s.getTracks().forEach((t) => t.stop());
            return;
          }
        }
        wanted = named;
      }
      // Asked for by id, another camera opened: ask for that one exactly.
      // Refused (it went away meanwhile), the camera that opened is kept.
      if (wanted && openedAnotherCamera(wanted, s.getVideoTracks()[0]?.getSettings?.().deviceId)) {
        report("request", `another camera opened, asking exactly: ${describeConstraints(exactCameraConstraints(wanted))}`);
        const exact = await media.getUserMedia({ video: exactCameraConstraints(wanted), audio: false }).catch((e: unknown) => {
          report("exact-refused", `${describeError(e)}; keeping the camera that opened`);
          return null;
        });
        if (stale()) {
          exact?.getTracks().forEach((t) => t.stop());
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        if (exact) {
          s.getTracks().forEach((t) => t.stop());
          s = exact;
        }
      }
      install(s, wanted ?? "default");
      void setCaptureCameras(camerasFrom(after)).catch(() => undefined);
    };

    open().catch((e: unknown) => {
      if (stale()) return;
      report("error", `${describeError(e)} (while ${stage.current})`);
      stage.current = "failed";
      setProblem(problemFromError(e, cameraPresent));
    });
    // `cameraPresent` only words a failure; it never reopens the camera.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, deviceId, deviceName, devicesSeen]);

  // A camera that stays muted is opened again, a bounded number of times.
  useEffect(() => {
    if (!live || !muted) return;
    const t = window.setTimeout(() => {
      if (!shouldReopenMuted(true, muteTries.current)) return;
      muteTries.current += 1;
      setDevicesSeen((n) => n + 1);
    }, MUTE_RECOVERY_MS);
    return () => window.clearTimeout(t);
  }, [live, muted, devicesSeen]);

  // A stream that shows no frame (or a `getUserMedia` that never answers) is
  // opened again once, then the bubble says the camera is unavailable
  // instead of pulsing on its placeholder for ever. Each time the log says
  // where it stopped. Never after the stream's first frame.
  useEffect(() => {
    if (!live || playing || failed) return;
    const t = window.setTimeout(() => {
      const stream = streamRef.current;
      if (stream && playedStream.current === stream) return;
      const where = `${stage.current}; ${describeTrack(stream?.getVideoTracks()[0])}; ${describeVideo(videoRef.current)}`;
      report("no-frames", `no picture after ${NO_FRAMES_MS / 1000} s: ${where}`);
      if (afterNoFrames(noFrameReopens.current) === "reopen") {
        noFrameReopens.current += 1;
        forceReopen.current = true;
        setDevicesSeen((n) => n + 1);
        return;
      }
      report("gave-up", "showing the camera as unavailable");
      run.current += 1;
      stream?.getTracks().forEach((tr) => tr.stop());
      streamRef.current = null;
      openFor.current = null;
      stage.current = "gave up";
      setProblem("noPicture");
    }, NO_FRAMES_MS);
    return () => window.clearTimeout(t);
  }, [live, playing, failed, devicesSeen]);

  // A re-render can swap the <video> (failed, then recovered); keep it fed.
  useEffect(() => {
    if (videoRef.current && streamRef.current && videoRef.current.srcObject !== streamRef.current) {
      videoRef.current.srcObject = streamRef.current;
      playVideo(videoRef.current);
    }
  });

  const videoEvents = {
    onPlaying: (e: SyntheticEvent<HTMLVideoElement>) => {
      setPlaying(true);
      const stream = streamRef.current;
      if (stream && playedStream.current !== stream) {
        playedStream.current = stream;
        noFrameReopens.current = 0;
        stage.current = "playing";
        report("playing", `${describeTrack(stream.getVideoTracks()[0])}; ${describeVideo(e.currentTarget)}`);
      }
    },
    // WebKit pauses a video it cannot see; hide it (its play button would
    // show, mirrored) and start it again.
    onPause: (e: SyntheticEvent<HTMLVideoElement>) => {
      setPlaying(false);
      playVideo(e.currentTarget);
    },
    onEmptied: () => setPlaying(false),
  };

  return { videoRef, videoEvents, problem, playing, muted };
}

export default function CaptureCameraPage() {
  const camera = useCaptureCamera();
  // Rust reports the pointer over the window (a window that is not key does
  // not always get the webview's own hover on macOS); the webview's own
  // events cover everywhere else.
  const [hoverRust, setHoverRust] = useState(false);
  const [hoverDom, setHoverDom] = useState(false);
  useEffect(() => onTauriEvent<boolean>("capture_camera_hover", (e) => setHoverRust(e.payload)), []);

  // The recorder has the camera: this page must not hold it.
  const handedOver = !!camera?.recorderOwnsCamera;
  // Rust asks the system for the camera first (Linux): while the question is
  // up, or after a no, the page never calls getUserMedia.
  const accessProblem = problemFromAccess(camera?.access);
  const live = !!camera?.shape && !camera.hidden && !handedOver && accessProblem === null;
  const { videoRef, videoEvents, problem, playing, muted } = useCameraStream({
    live,
    deviceId: camera?.deviceId ?? null,
    deviceName: camera?.deviceName ?? null,
    cameraPresent: camera?.cameraPresent,
  });

  /** The round size before full size, for "Exit full size" and Escape. */
  const [lastRound, setLastRound] = useState<RoundSize>("small");
  /** The same two for the key listener, which is added once. */
  const lastRoundRef = useRef<RoundSize>("small");
  const cameraRef = useRef<CaptureCameraState | null>(null);
  useEffect(() => {
    cameraRef.current = camera;
    if (!camera) return;
    const round = nextRoundSize(camera.size, lastRoundRef.current);
    lastRoundRef.current = round;
    setLastRound(round);
  }, [camera]);

  // While choosing, a click on the camera takes focus from the overlay, so
  // Escape has to work here too: it leaves full size first, and otherwise
  // cancels. Never mid-recording: that would discard it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const now = cameraRef.current;
      if (now?.size === "full" && stripShown(now)) {
        e.preventDefault();
        void setCaptureCameraSize(lastRoundRef.current).catch(() => undefined);
        return;
      }
      void getCaptureState()
        .then((p) => (p.phase === "selecting" ? cancelCapture() : undefined))
        .catch(() => undefined);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!camera?.shape || camera.hidden) return null;
  if (handedOver) {
    return (
      <div className="fixed inset-0 p-1.5" data-testid="camera-window" data-tauri-drag-region>
        <HandedOverFace frame={cameraFrameShape(false)} />
      </div>
    );
  }
  const bubble = camera.shape === "bubble";
  const round = bubble && camera.size !== "full";
  const hovered = hoverRust || hoverDom;
  const placeholder = showsPlaceholder(playing, muted);
  const shownProblem = accessProblem ?? problem;
  // A small round bubble has room for the title only; the line saying what
  // to do shows on the larger shapes, and on the small one while pointed at.
  // The system's question is always explained: the user has to act on it.
  const showsHint = !round || camera.size === "large" || hovered || shownProblem === "asking";

  return (
    // Sized by the window, never by the video. <html> and <body> have no
    // height here, so an `h-full` root collapsed to the content, and the
    // content was the camera's own 16:9 picture: the round bubble came out
    // as a 16:9 pill inside its square window. The full-size frame and the
    // stage are 16:9 windows, which is why only the round sizes looked wrong.
    <div
      className={`fixed inset-0 p-1.5 ${CAMERA_FRAME_LAYOUT}`}
      data-testid="camera-window"
      data-tauri-drag-region
      onMouseEnter={() => setHoverDom(true)}
      onMouseLeave={() => setHoverDom(false)}
    >
      <div
        data-tauri-drag-region
        data-testid="camera-frame"
        className={`relative cursor-grab overflow-hidden bg-drive-overlay shadow-[0_10px_30px_rgba(0,0,0,0.45)] ring-2 ring-white/85 transition-[border-radius] duration-200 active:cursor-grabbing motion-reduce:transition-none ${cameraFrameShape(round)}`}
      >
        {shownProblem ? (
          <ProblemFace problem={shownProblem} place={camera.privacyPlace} hint={showsHint} />
        ) : (
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            disablePictureInPicture
            {...videoEvents}
            data-playing={playing}
            // Mirrored, as every camera preview is: moving left moves left.
            // Never under the pointer (`VIDEO_TAKES_NO_POINTER`): WebKit draws
            // its own pause button over a hovered video, which does nothing
            // and is filmed. The frame behind it is the drag region.
            className={`${VIDEO_TAKES_NO_POINTER} h-full w-full -scale-x-100 object-cover transition-opacity duration-150 motion-reduce:transition-none ${
              placeholder ? "opacity-0" : "opacity-100"
            }`}
          />
        )}
        {!shownProblem && placeholder && <StartingFace />}
        {stripShown(camera) && <BubbleStrip camera={camera} lastRound={lastRound} hovered={hovered} />}
      </div>
    </div>
  );
}
