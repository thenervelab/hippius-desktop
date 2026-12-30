import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";
import {
  type SyncSnapshot,
  EMPTY_SNAPSHOT,
} from "@/app/lib/types/syncSnapshot";
import {
  mergeUploadFeed,
  type UploadFeedItem,
} from "@/app/lib/upload-feed/mergeUploadFeed";
import { useRetainedCompletedUploads } from "@/app/lib/upload-feed/useRetainedCompletedUploads";
import { storedUnclearDrives, withClearDrives } from "@/app/lib/drive/unclearDrive";
import { singleFlight } from "@/app/lib/utils/singleFlight";
import { SYNC_STATE_CHANGED, type SyncStateReport } from "@/app/lib/sync/syncState";
import {
  applyRemoteUpload,
  mergeRemoteUploads,
  type RemoteUploadProgress,
} from "@/app/lib/remote-upload/remoteUploadFeed";

/** Mirrors Rust's `RecentCaptures` (`get_recent_captures`). */
export interface RecentCaptures {
  /** The drive captures are filed in; null before one is chosen. */
  label: string | null;
  files: FormattedUserFile[];
}

const NO_CAPTURES: RecentCaptures = { label: null, files: [] };

/**
 * Account / credits summary for the tray popover header + footer.
 * Mirrors the Rust `TrayMenuData` returned by `get_tray_menu_data`.
 */
export interface TrayMenuData {
  loggedIn: boolean;
  credits: number | null;
  /** The balance as the billing API's exact decimal string (dollars). The
   *  header formats this, not `credits`, which is a rounded `f64`. */
  balance: string | null;
  /** How an OAuth account signs in (email, or `@handle` for GitHub),
   *  resolved in Rust; `null` for an access-key account. */
  accountLabel: string | null;
  substrateAddress: string | null;
  /** Whether the in-memory backend session is hydrated for `substrateAddress`.
   *  `loggedIn` flips true from the persisted session row at boot, but the
   *  account-scoped IPC calls below authorize against in-memory auth state that
   *  only `restore_session` populates. Gating on this flag (not just an address)
   *  keeps the prewarmed popover from polling them during that boot gap. */
  sessionReady: boolean;
}

/** Max upload-feed rows the popover shows, the same as the sync widget and
 *  Recent Files. */
const FEED_LIMIT = 10;

/** Background refresh cadence for the server-backed slices (credits, recent
 *  uploads, unread). Live upload progress is event-driven, not polled. */
const REFRESH_INTERVAL_MS = 5000;

/** How many consecutive logged-in-but-not-`sessionReady` refreshes to keep the
 *  boot-gap skeleton before giving up and showing the empty state. One grace
 *  poll covers the normal restore_session hydration gap; beyond that the
 *  session is effectively stuck (e.g. a slow/blocked keychain restore) and an
 *  infinite skeleton is worse than an empty state. */
const MAX_NOT_READY_POLLS = 2;

/**
 * Data feed for the tray popover.
 *
 * The popover webview mounts no app providers (see `AppShell`), so it cannot
 * use react-query or Jotai — it talks to the backend only through raw `invoke`
 * / `listen`. It assembles the SAME upload feed the main window's Recent Files
 * section shows: the account-wide "last uploads" (`get_recent_uploads`)
 * overlaid with this device's live sync progress (`sp_get_snapshot` +
 * `sync_progress_snapshot` events), joined by the pure `mergeUploadFeed`.
 *
 * Server slices refresh on mount, on a light interval, and whenever the
 * popover regains focus (each re-show). The live snapshot updates from its
 * event stream, so uploading rows animate without polling.
 *
 * @param capturesEnabled capture is on for this computer (the capture flag
 *   AND Rust's `capture_support`; `useTrayCaptureView` is `ready`). The
 *   Captures list is fetched only then: the flag is on everywhere, and Rust
 *   decides per platform and lane (`capture::rollout`).
 */
export function useTrayPanelData(capturesEnabled: boolean) {
  const [menu, setMenu] = useState<TrayMenuData | null>(null);
  const [recentUploads, setRecentUploads] = useState<FormattedUserFile[]>([]);
  // The Captures tab: the account's newest screenshots and recordings, as
  // Rust decides them (the capture folder; `get_recent_captures`).
  const [recentCaptures, setRecentCaptures] = useState<RecentCaptures>(NO_CAPTURES);
  const [snapshot, setSnapshot] = useState<SyncSnapshot>(EMPTY_SNAPSHOT);
  // Rust's one sync state (`get_sync_state`, `sync_state_changed`): what the
  // sync line says. Followed only while shown, like the snapshot.
  const [syncState, setSyncState] = useState<SyncStateReport | null>(null);
  // Uploads that go straight to the server (a capture, a file dropped on a
  // drive not synced here): outside the engine's snapshot, so folded in the
  // same way the main window's sync widget folds them.
  const [remoteUploads, setRemoteUploads] = useState<Record<string, RemoteUploadProgress>>({});
  // Unread notification count for the header bell badge — same DB-backed value
  // the main window's top-bar bell shows (`get_unread_count`).
  const [unreadCount, setUnreadCount] = useState(0);
  // Chat attention count (unread DMs + mentions) — the number Rust puts on
  // the dock badge and in the window title (`chat::notify`). Seeded from
  // `chat_get_unread_count`, then follows the `chat_unread_changed`
  // broadcast (reaches every window). Zero while chat is disabled or
  // signed out, which is what hides the popover's chat button.
  const [chatUnread, setChatUnread] = useState(0);
  // The version an update is available for, when Rust has found one this run
  // (`update_available_version`). Read each time the popover opens.
  const [updateVersion, setUpdateVersion] = useState<string | null>(null);
  // First-load gate for the upload list. True until the first authoritative
  // fetch (one that ran with a hydrated session) resolves, so the popover shows
  // a loading skeleton instead of the empty state before any data has arrived.
  // The window is prewarmed/reused, so a boot-gap fetch (no session yet) keeps
  // this true and the skeleton shows on the first open instead of "no uploads".
  const [loading, setLoading] = useState(true);
  // Read by `refresh` (stable, polled) rather than closed over.
  const capturesEnabledRef = useRef(capturesEnabled);
  // Tracks the snapshot's last completion state so we refresh the server list
  // only on the rising edge (session finishes), not on every snapshot tick.
  const prevCompletedRef = useRef(false);
  // Whether the popover is currently on-screen. The window is prewarmed hidden
  // at boot and reused across opens, so this hook lives for the whole app
  // session; without this guard the interval below would poll `get_tray_menu_data`
  // — which makes a billing API call — every few seconds for a window nobody is
  // looking at. The popover hides on blur (`on_panel_blur`), so focus tracks
  // visibility 1:1.
  const isShownRef = useRef(false);
  // Consecutive refreshes that ran logged-in but without a hydrated session.
  // Caps the boot-gap skeleton so a stuck session can't hang it forever.
  const notReadyPollsRef = useRef(0);
  // Whose lists are on screen.
  const shownAddressRef = useRef<string | null>(null);

  // One refresh at a time: the 5 s poll, the focus and the shown signal all
  // call it, and a slow or stopped backend must not collect a new round of
  // calls on every tick while the previous round is still waiting.
  const refresh = useMemo(() => singleFlight(async () => {
    try {
      const menuData = await invoke<TrayMenuData>("get_tray_menu_data");
      setMenu(menuData);

      const address = menuData.substrateAddress;
      // Only the in-memory session can authorize the account-scoped calls below.
      // At boot the persisted session reports an address before `restore_session`
      // hydrates that in-memory state; firing during the gap rejects with
      // `AppError::Auth`. `sessionReady` is the backend's "those calls will
      // authorize now" signal, so we defer until it flips true (the next poll).
      if (address && menuData.sessionReady) {
        // A call that fails keeps what is shown, unless that is another
        // account's: a poll every 5 s must not blank the popover on one miss.
        const sameAccount = shownAddressRef.current === address;
        shownAddressRef.current = address;
        const keep = <T,>(fallback: T) => (shown: T) => (sameAccount ? shown : fallback);
        const unclear = storedUnclearDrives();
        // Recent uploads + unread are keyed by the active account address.
        const [uploads, captures, count] = await Promise.all([
          invoke<FormattedUserFile[]>("get_recent_uploads", {
            accountId: address,
            limit: FEED_LIMIT,
          }).then((files) => withClearDrives(files, unclear)).catch((error) => {
            console.error("[TrayPanel] Failed to load recent uploads:", error);
            return keep<FormattedUserFile[]>([]);
          }),
          // Off for this computer: there is no Captures tab to fill.
          capturesEnabledRef.current
            ? invoke<RecentCaptures>("get_recent_captures", {
                accountId: address,
                limit: FEED_LIMIT,
              }).then((recent) => recent && { ...recent, files: withClearDrives(recent.files, unclear) }).catch((error) => {
                console.error("[TrayPanel] Failed to load recent captures:", error);
                return keep<RecentCaptures>(NO_CAPTURES);
              })
            : Promise.resolve(NO_CAPTURES),
          invoke<number>("get_unread_count", { userAddress: address }).catch(
            (error) => {
              console.error("[TrayPanel] Failed to load unread count:", error);
              return keep(0);
            },
          ),
        ]);
        setRecentUploads(uploads);
        setRecentCaptures(captures ?? NO_CAPTURES);
        setUnreadCount(count);
        // We now have authoritative data for this session — drop the skeleton.
        // Deferred until the session-ready branch so the boot gap (address known
        // but session not yet hydrated) keeps showing the skeleton, not "empty".
        notReadyPollsRef.current = 0;
        setLoading(false);
      } else {
        shownAddressRef.current = null;
        setRecentUploads([]);
        setRecentCaptures(NO_CAPTURES);
        setUnreadCount(0);
        // Session not hydrated yet. Keep the skeleton for the boot-gap grace
        // poll, but once a logged-in user has waited past that, stop withholding
        // the resolved state so the popover shows the empty state rather than an
        // infinite skeleton (the never-flips-`sessionReady` hang, F-3).
        if (menuData.loggedIn) {
          notReadyPollsRef.current += 1;
          if (notReadyPollsRef.current >= MAX_NOT_READY_POLLS) {
            setLoading(false);
          }
        } else {
          // Logged out: nothing to load, so never hold the skeleton. The popover
          // is gated to signed-in today, but keep the state self-consistent.
          setLoading(false);
        }
      }
    } catch (error) {
      console.error("[TrayPanel] Failed to load data:", error);
    }
  }), []);

  // Rust answers `capture_support` after the first refresh has run, so fetch
  // the Captures list as soon as capture turns out to be on here, and drop
  // it if it turns off. Only on a change: the mount effect below does the
  // first refresh.
  useEffect(() => {
    if (capturesEnabledRef.current === capturesEnabled) return;
    capturesEnabledRef.current = capturesEnabled;
    if (capturesEnabled) void refresh();
    else setRecentCaptures(NO_CAPTURES);
  }, [capturesEnabled, refresh]);

  useEffect(() => {
    void refresh();
    // Seed the live snapshot once; subsequent updates arrive via the event.
    void invoke<SyncSnapshot>("sp_get_snapshot")
      .then(setSnapshot)
      .catch((error) =>
        console.error("[TrayPanel] Failed to seed snapshot:", error),
      );
    // The sync state too, so the line is right the first time the popover
    // shows; a newer answer from `attachLive` or an event is never replaced.
    void invoke<SyncStateReport | null>("get_sync_state")
      .then((report) => {
        if (report) setSyncState((current) => current ?? report);
      })
      .catch((error) => console.error("[TrayPanel] Failed to seed sync state:", error));

    // Live feeds: sync progress and direct uploads. Listened to only while
    // the popover is on screen. This webview lives for the whole app
    // session, and on Windows every distinct event a webview receives leaves
    // its script behind in WebView2 for good. The chain block (every ~6 s)
    // is not listened to at all: nothing here shows it. Hidden, it listens to none of them;
    // shown, it re-reads each one's current value and follows it until it
    // hides again (`attachLive` / `detachLive`).
    let liveUnlisteners: Array<() => void> = [];
    let liveGeneration = 0;
    let liveAttached = false;
    const detachLive = () => {
      liveAttached = false;
      liveGeneration += 1;
      const current = liveUnlisteners;
      liveUnlisteners = [];
      for (const un of current) un();
      // Hidden, the popover misses the rest of a direct upload, so its last
      // row would read "43%" forever on the next open. Rust sends the next
      // step of one still running, and the server list has a finished one.
      setRemoteUploads({});
    };
    const keep = (generation: number, un: () => void) => {
      // A hide that landed while `listen` was still registering: drop it.
      if (generation !== liveGeneration) un();
      else liveUnlisteners.push(un);
    };
    const attachLive = () => {
      if (liveAttached) return;
      liveAttached = true;
      const generation = liveGeneration;

      void invoke<SyncSnapshot>("sp_get_snapshot")
        .then((next) => {
          if (generation === liveGeneration) setSnapshot(next);
        })
        .catch((error) => console.error("[TrayPanel] Failed to read snapshot:", error));
      // An event heard while the first read is on its way is newer than
      // that read's answer.
      let heardSyncState = false;
      void listen<SyncStateReport>(SYNC_STATE_CHANGED, (event) => {
        heardSyncState = true;
        setSyncState(event.payload);
      })
        .then((un) => {
          keep(generation, un);
          return invoke<SyncStateReport>("get_sync_state");
        })
        .then((report) => {
          if (generation === liveGeneration && !heardSyncState && report) setSyncState(report);
        })
        .catch((error) => console.error("[TrayPanel] sync state failed:", error));
      void invoke<string | null>("update_available_version")
        .then((version) => {
          if (generation === liveGeneration) setUpdateVersion(version ?? null);
        })
        .catch(() => undefined);

      // Refresh the server-backed recent uploads on the rising edge of the
      // snapshot's completion (a session finishing). The main window's
      // `sync_files_completed_changed` DOM event is window-local, so it can't
      // reach this popover.
      void listen<SyncSnapshot>("sync_progress_snapshot", (event) => {
        const completed = event.payload.effectiveCompleted;
        if (completed && !prevCompletedRef.current) {
          void refresh();
        }
        prevCompletedRef.current = completed;
        setSnapshot(event.payload);
      })
        .then((un) => keep(generation, un))
        .catch((error) => console.error("[TrayPanel] snapshot listener failed:", error));

      void listen<RemoteUploadProgress>("remote_upload_progress", (event) => {
        setRemoteUploads((current) => applyRemoteUpload(current, event.payload));
        // A finished upload is in the server list now; pull it in.
        if (event.payload.status === "completed") void refresh();
      })
        .then((un) => keep(generation, un))
        .catch((error) => console.error("[TrayPanel] remote upload listener failed:", error));
    };

    // Only poll while the popover is actually shown. The seed `refresh()` above
    // and the on-show refresh below keep it fresh; this interval just keeps a
    // *visible* popover live. Polling a hidden window would hit the billing API
    // (`get_tray_menu_data`) every tick for the app's whole lifetime.
    const interval = window.setInterval(() => {
      if (isShownRef.current) void refresh();
    }, REFRESH_INTERVAL_MS);

    // Re-fetch each time the popover is shown (it regains focus on show); track
    // shown/hidden so the interval above stays idle while it's dismissed.
    let unlistenFocus: (() => void) | undefined;
    void getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        isShownRef.current = focused;
        if (focused) {
          void refresh();
          attachLive();
        } else {
          detachLive();
        }
      })
      .then((un) => {
        unlistenFocus = un;
      })
      .catch((error) =>
        console.error("[TrayPanel] focus listener failed:", error),
      );

    // Explicit "the popover is now visible" signal from Rust's
    // `toggle_tray_panel` (fires on every show). The webview's own focus event
    // is unreliable across re-shows of this reused/prewarmed window — when it
    // doesn't fire, the popover keeps the stale boot-gap menu (credits "—",
    // endless skeleton). This guarantees a fresh fetch on every open. It also
    // marks the popover shown so the background poll resumes even if the focus
    // event was missed.
    let unlistenShown: (() => void) | undefined;
    void listen("hippius:tray-panel-shown", () => {
      isShownRef.current = true;
      void refresh();
      attachLive();
    })
      .then((un) => {
        unlistenShown = un;
      })
      .catch((error) =>
        console.error("[TrayPanel] shown listener failed:", error),
      );

    // Chat unread: seed once (the popover is prewarmed before any message
    // arrives, and a count set before this webview listened would be missed),
    // then mirror the broadcast.
    void invoke<number>("chat_get_unread_count")
      .then((count) => setChatUnread(count))
      .catch((error) =>
        console.error("[TrayPanel] chat unread seed failed:", error),
      );
    let unlistenChatUnread: (() => void) | undefined;
    void listen<{ count: number }>("chat_unread_changed", (event) => {
      setChatUnread(event.payload.count);
    })
      .then((un) => {
        unlistenChatUnread = un;
      })
      .catch((error) =>
        console.error("[TrayPanel] chat unread listener failed:", error),
      );

    return () => {
      window.clearInterval(interval);
      unlistenFocus?.();
      unlistenShown?.();
      unlistenChatUnread?.();
      detachLive();
    };
  }, [refresh]);

  const liveSnapshot = useMemo(
    () => mergeRemoteUploads(snapshot, remoteUploads),
    [snapshot, remoteUploads],
  );

  const retainedCompleted = useRetainedCompletedUploads(
    liveSnapshot.files,
    recentUploads,
  );

  const feed: UploadFeedItem[] = useMemo(
    () =>
      mergeUploadFeed({
        recentUploads,
        snapshotFiles: liveSnapshot.files,
        retainedCompleted,
        limit: FEED_LIMIT,
      }),
    [recentUploads, liveSnapshot.files, retainedCompleted],
  );

  // Completed captures only: a capture still on its way is in `feed` and in
  // the sync line, and joins this list when Rust lists it (a finished upload
  // refreshes both).
  const captures: UploadFeedItem[] = useMemo(
    () =>
      mergeUploadFeed({
        recentUploads: recentCaptures.files,
        snapshotFiles: [],
        limit: FEED_LIMIT,
      }),
    [recentCaptures.files],
  );

  return {
    menu,
    feed,
    captures,
    snapshot: liveSnapshot,
    syncState,
    unreadCount,
    chatUnread,
    updateVersion,
    loading,
    refresh,
  };
}
