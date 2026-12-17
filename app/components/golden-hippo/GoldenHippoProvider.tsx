"use client";

/**
 * Golden Hippo, the December gift campaign: reads the campaign state, owns
 * the dialog that holds the gift (a scratch card that reveals a hippo), and
 * tells the entry points (the sidebar card, the banner, the bell) what to
 * say. Ported from the Hippius Drive web app, whose rules it keeps.
 *
 * Built in only with `GOLDEN_HIPPO_ENABLED`: otherwise it renders its
 * children and nothing else, and makes no request. The dialog opens on a
 * click (straight to the card) or by itself once per sign-in while the
 * round's gift waits, as a small panel whose Unwrap brings the card.
 *
 * The server decides everything. This reads the state and opens the gift
 * (`golden_hippo_state`, `golden_hippo_unwrap`; the unwrap is idempotent, so
 * a double tap is harmless). Where the web apps link an email in their own
 * Settings, the desktop opens the Hippius Drive web app's Settings in the
 * browser and
 * reads the state again when that can have changed it. A locked gift (no
 * upload or no email yet) is read again after whatever can unlock it, so it
 * unlocks without a restart (`unlock-watch.ts`); a finished desktop upload
 * is one (`GoldenHippoUploadListener`).
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { requestUploadDialog } from "@/lib/drive/uploadDialogRequest";
import { GOLDEN_HIPPO_ENABLED } from "@/lib/featureFlags";
import { giftBellItem, isBellItemRead, markBellItemRead, type GiftBellItem } from "@/lib/golden-hippo/bell";
import {
  INITIAL_LOCAL_STATE,
  dialogView,
  entryView,
  hide,
  hideScope,
  isHidden,
  type DialogAction,
  type EntryView,
  type LocalCardState,
} from "@/lib/golden-hippo/card-view";
import { hidesOnFailure, unwrapErrorCode } from "@/lib/golden-hippo/client";
import type { GoldenHippoState } from "@/lib/golden-hippo/contract";
import {
  anotherDialogOpen,
  autoOpenPlan,
  markAutoOpened,
  shownInEarlierSignIn,
  wasAutoOpened,
} from "@/lib/golden-hippo/auto-open";
import {
  ENTRY_RECHECK_TIMEOUT_MS,
  UNLOCK_RECHECK_CADENCE,
  UPLOAD_COUNT_WINDOW_MS,
  createUnlockWatch,
  forgetUploaded,
  isLocked,
  markUploaded,
  onUnlockRecheck,
  uploadPhase,
  uploadedAt,
  within,
  type RecheckReason,
} from "@/lib/golden-hippo/unlock-watch";
import {
  goldenHippoKeys,
  useCachedDriveFileCount,
  useGoldenHippoAccount,
  useGoldenHippoClient,
  useGoldenHippoPlayer,
  useGoldenHippoSignIn,
  useGoldenHippoState,
} from "@/lib/golden-hippo/useGoldenHippo";
import { openExternalLink } from "@/lib/utils/tauri";

import { loadFoilCard3d } from "./foil-card-3d";
import GoldenHippoDialog from "./GoldenHippoDialog";
import { GH_SIGN_IN_METHODS_URL } from "./GoldenHippoAppUi";

/** Focus for after a dialog that opened by itself: the visible entry point, else the page's main content. */
function focusEntryPoint(): void {
  const visible = (el: HTMLElement | null) => !!el && el.getClientRects().length > 0;
  const buttons = document.querySelectorAll<HTMLElement>(
    '[data-testid="golden-hippo-banner"] button, [data-testid="golden-hippo-sidebar-card"] button',
  );
  // The entry's open button: the banner's first, the sidebar card's last.
  const opens = [...buttons].filter((b) => !b.hasAttribute("aria-label"));
  // The one on screen (the banner hides beside the sidebar card), else the first.
  const entry = opens.find(visible) ?? opens[0];
  if (entry) {
    entry.focus();
    return;
  }
  const main = document.querySelector<HTMLElement>("main, [role='main']");
  if (!main) return;
  if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
  main.focus();
}

/** Follows the system's reduced motion setting. */
export function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    let query: MediaQueryList;
    try {
      query = window.matchMedia("(prefers-reduced-motion: reduce)");
    } catch {
      return;
    }
    setReduced(query.matches);
    const onChange = () => setReduced(query.matches);
    query.addEventListener?.("change", onChange);
    return () => query.removeEventListener?.("change", onChange);
  }, []);
  return reduced;
}

export interface GoldenHippoContextValue {
  /** What the entry points say, or null when they show nothing. */
  entry: EntryView | null;
  openDialog: () => void;
  /** Starts an upload: the "Upload File" dialog (the entry's Upload for an account with no files). */
  upload: () => void;
  /** The entry's X: hides it for this visit or this round. */
  hideEntry: () => void;
  /** The bell's "This week's gift is ready", or null. */
  bellItem: GiftBellItem | null;
  /** The bell item was clicked: it is read for this round, and the dialog opens. */
  openFromBell: () => void;
  /** The bell's "Mark all as read": the gift item is read for this round too. */
  readBellItem: () => void;
}

const GoldenHippoContext = createContext<GoldenHippoContextValue | null>(null);

/** The campaign's entry point state, or null outside a provider or with the flag off. */
export function useGoldenHippo(): GoldenHippoContextValue | null {
  return useContext(GoldenHippoContext);
}

export interface GoldenHippoProviderProps {
  children?: ReactNode;
  /**
   * Open the dialog by itself, once per sign-in while the round's gift
   * waits (`auto-open.ts`). Set where the provider covers the signed-in pages.
   */
  autoOpen?: boolean;
}

/** How long the page settles after the state arrives before the dialog opens by itself. */
export const AUTO_OPEN_DELAY_MS = 800;

export default function GoldenHippoProvider({ children, autoOpen }: GoldenHippoProviderProps) {
  if (!GOLDEN_HIPPO_ENABLED) return <>{children}</>;
  return <GoldenHippoProviderLive autoOpen={autoOpen}>{children}</GoldenHippoProviderLive>;
}

/** The provider without the build flag check: for tests. */
export function GoldenHippoProviderLive({ children, autoOpen = false }: GoldenHippoProviderProps) {
  const client = useGoldenHippoClient();
  const account = useGoldenHippoAccount();
  const signIn = useGoldenHippoSignIn();
  const queryClient = useQueryClient();
  const { data: state, error, refetch, isFetching, isFetched } = useGoldenHippoState(client);
  const player = useGoldenHippoPlayer(!!state?.is_apple_relay);
  const stateKey = goldenHippoKeys.state(account, client?.isDemo ?? false);
  const reducedMotion = usePrefersReducedMotion();

  const [open, setOpen] = useState(false);
  const [wantsOpen, setWantsOpen] = useState(false);
  const [local, setLocal] = useState<LocalCardState>(INITIAL_LOCAL_STATE);
  const [hiddenTick, setHiddenTick] = useState(0);
  const [bellTick, setBellTick] = useState(0);
  const inFlight = useRef(false);
  // Rounds this page load already tried to open by itself (at most once each).
  const autoTried = useRef(new Set<number>());
  // The dialog was opened by itself, so closing it puts focus on the entry point.
  const openedByItself = useRef(false);

  // An upload the server has not counted yet. Only an upload this account
  // finished in this round says so (kept per account and round on this
  // computer, with its time, so a restart keeps it): for a few minutes the
  // gift says "unlocking", then that it is still locked. Files the Drive
  // already held do not: the server has seen those and still asks for an
  // upload, so the gift asks for a new file rather than claiming to count
  // one. Only the server unlocks it.
  const needsUpload = !!state && state.status === "active" && state.ineligible_reason === "needs_upload";
  const round = state?.current_round?.number ?? null;
  const [uploadedTick, setUploadedTick] = useState(0);
  const uploadTime = useMemo(
    () => (round === null ? null : uploadedAt(account, round)),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `uploadedTick` re-reads it after an upload
    [account, round, uploadedTick],
  );
  // Re-drawn when the counting window closes.
  const [clockTick, setClockTick] = useState(0);
  const phase = needsUpload ? uploadPhase(uploadTime, Date.now(), UPLOAD_COUNT_WINDOW_MS) : "none";
  useEffect(() => {
    if (phase !== "counting" || uploadTime === null) return;
    const timer = setTimeout(() => setClockTick((t) => t + 1), uploadTime + UPLOAD_COUNT_WINDOW_MS - Date.now() + 50);
    return () => clearTimeout(timer);
  }, [phase, uploadTime, clockTick]);
  const counting = phase !== "none";
  const slow = phase === "stuck";
  const hasFiles = useCachedDriveFileCount() > 0;
  useEffect(() => {
    if (state && round !== null && state.ineligible_reason !== "needs_upload" && uploadTime !== null) {
      forgetUploaded(account, round);
    }
  }, [state, round, uploadTime, account]);

  // A failed read offers a retry in the dialog, unless a retry cannot fix it.
  const loadFailed = !state && !!error && !hidesOnFailure(error);
  const view = dialogView(state, { ...local, loadFailed, counting, slow, hasFiles });

  useEffect(() => {
    if (!wantsOpen || (!isFetched && !error)) return;
    setWantsOpen(false);
    if (view) setOpen(true);
  }, [wantsOpen, isFetched, error, view]);

  // Shown once per sign-in while the gift waits: however it opened (by
  // itself or a click), it does not open by itself again until the next
  // sign-in, and not at all once the gift is opened.
  const plan = autoOpenPlan(state);
  const planRound = plan?.round ?? null;
  const planRoundRef = useRef(planRound);
  planRoundRef.current = planRound;
  useEffect(() => {
    if (open && planRound) markAutoOpened(account, planRound, signIn);
  }, [open, planRound, account, signIn]);

  // The card's 3D scene loads while the dialog opens (never in the main bundle).
  useEffect(() => {
    if (open) void loadFoilCard3d().catch(() => {});
  }, [open]);

  // An account with nothing in Drive is not shown the locked gift. Its first
  // upload makes it eligible; the gift then opens by itself as unlocked.
  const sawNeedsUpload = useRef(false);
  if (state?.ineligible_reason === "needs_upload") sawNeedsUpload.current = true;
  const unlocked = sawNeedsUpload.current && plan?.kind === "ready";

  // Opens by itself, once per sign-in, after the page settles, never over
  // another dialog: if one is open it waits for it to close and tries once
  // more, else gives up for this visit without counting it as shown.
  useEffect(() => {
    if (!autoOpen || open || wantsOpen || !planRound) return;
    if (autoTried.current.has(planRound) || wasAutoOpened(account, planRound, signIn)) return;
    autoTried.current.add(planRound);
    const opensUnlocked = unlocked;
    // Shown in an earlier sign-in and still not opened: it says so.
    const stillWaiting = !opensUnlocked && shownInEarlierSignIn(account, planRound, signIn);
    let observer: MutationObserver | null = null;
    let retry: ReturnType<typeof setTimeout> | null = null;
    const tryOpen = () => {
      if (planRoundRef.current !== planRound || anotherDialogOpen()) return;
      if (wasAutoOpened(account, planRound, signIn)) return;
      openedByItself.current = true;
      // By itself it invites first, in the small panel; its Unwrap brings the card.
      setLocal((s) => ({ ...s, intro: true, unlocked: opensUnlocked, waiting: stillWaiting }));
      setOpen(true);
    };
    const timer = setTimeout(() => {
      if (!anotherDialogOpen()) {
        tryOpen();
        return;
      }
      observer = new MutationObserver(() => {
        if (anotherDialogOpen()) return;
        observer?.disconnect();
        observer = null;
        retry = setTimeout(tryOpen, AUTO_OPEN_DELAY_MS);
      });
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["data-state", "aria-hidden", "hidden"],
      });
    }, AUTO_OPEN_DELAY_MS);
    return () => {
      clearTimeout(timer);
      if (retry) clearTimeout(retry);
      observer?.disconnect();
    };
  }, [autoOpen, open, wantsOpen, planRound, account, signIn, unlocked]);

  // The state moved on to nothing to show (the campaign was switched off).
  // Not while a failed read is being tried again: that has no state yet.
  useEffect(() => {
    if (open && !view && state) setOpen(false);
  }, [open, view, state]);

  const setState = (next: GoldenHippoState) => queryClient.setQueryData(stateKey, next);
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: goldenHippoKeys.all }), [queryClient]);

  // A locked gift unlocks on the page: after an upload, a linked email or an
  // unwrap refused as locked, the state is read again with a short backoff
  // until the server has counted it.
  const stateRef = useRef(state);
  stateRef.current = state;
  const refetchRef = useRef(refetch);
  refetchRef.current = refetch;
  const watch = useMemo(
    () =>
      createUnlockWatch({
        // One read at a time: a read already under way (a return to the window) is the one used.
        check: async () => (await refetchRef.current({ cancelRefetch: false })).data,
        cadence: UNLOCK_RECHECK_CADENCE,
      }),
    [],
  );
  // Stops on unmount, and for a new account or a sign-out (a new client).
  useEffect(() => () => watch.stop(), [watch, client, account]);
  const recheck = useCallback(
    (reason: RecheckReason) => {
      if (!client) return;
      const current = stateRef.current;
      const round = current?.current_round?.number ?? null;
      const earlier = round === null ? null : uploadedAt(account, round);
      if (reason === "upload" && current?.ineligible_reason === "needs_upload" && round !== null) {
        markUploaded(account, round);
        setUploadedTick((t) => t + 1);
      }
      // An earlier upload this round is long past counting: one more read,
      // not another stretch of reads on a timer for every file a busy drive
      // syncs.
      const stuck = uploadPhase(earlier, Date.now(), UPLOAD_COUNT_WINDOW_MS) === "stuck";
      if (isLocked(current) && !stuck) watch.start();
      else void refresh();
    },
    [client, account, watch, refresh],
  );
  useEffect(() => onUnlockRecheck(recheck), [recheck]);
  // Counting already when the page loads (a restart soon after the upload):
  // keep reading until the server has counted it. Past the window the gift
  // says it is still locked and is read again on a return to the app or a
  // click, not on a timer.
  const countingWatched = useRef(false);
  useEffect(() => {
    if (phase !== "counting" || countingWatched.current || watch.running) return;
    countingWatched.current = true;
    watch.start();
  }, [phase, watch]);

  // A prize email added in the browser: read the state again once the user
  // is back in the app, so the prize step goes away by itself.
  const refreshOnReturn = useRef<(() => void) | null>(null);
  useEffect(
    () => () => {
      if (refreshOnReturn.current) window.removeEventListener("focus", refreshOnReturn.current);
    },
    [],
  );
  const readAgainOnReturn = () => {
    if (refreshOnReturn.current) return;
    const onFocus = () => {
      window.removeEventListener("focus", onFocus);
      refreshOnReturn.current = null;
      void refresh();
    };
    refreshOnReturn.current = onFocus;
    window.addEventListener("focus", onFocus);
  };

  /**
   * A click on a locked entry reads the state first (briefly): when the gift
   * has unlocked meanwhile it opens to unwrap; otherwise `fallback` runs (the
   * upload, or the locked dialog).
   */
  const afterFreshRead = useCallback(
    async (fallback: () => void) => {
      if (!client || !isLocked(stateRef.current)) {
        fallback();
        return;
      }
      const fresh = await within(
        refetchRef.current({ cancelRefetch: false }).then((r) => r.data),
        ENTRY_RECHECK_TIMEOUT_MS,
      );
      if (fresh && !isLocked(fresh)) {
        // Unlocked meanwhile (or changed otherwise): the dialog shows what is there now.
        const ready = autoOpenPlan(fresh)?.kind === "ready";
        setLocal((s) => ({ ...s, intro: false, unlocked: ready }));
        setOpen(true);
        return;
      }
      // Still locked, or the read was slow (it still lands): carry on.
      fallback();
    },
    [client],
  );

  const unwrap = async () => {
    if (inFlight.current || !client) return;
    inFlight.current = true;
    setLocal((s) => ({ ...s, unwrapping: true, unwrapFailed: false }));
    try {
      const next = await client.unwrap();
      setState(next);
      if (!next.unwrap) setLocal((s) => ({ ...s, unwrapping: false }));
    } catch (failure) {
      const code = unwrapErrorCode(failure);
      if (code === "needs_upload" || code === "needs_email") {
        // Locked after all: read again, and keep reading while it stays
        // locked, so the dialog follows the server instead of sticking.
        setLocal((s) => ({ ...s, unwrapping: false }));
        watch.start();
      } else if (code) {
        // A refusal the contract names: the state changed under the card.
        setLocal((s) => ({ ...s, unwrapping: false }));
        await refresh();
      } else {
        // No answer or a server error: the foil grows back, with a retry.
        setLocal((s) => ({ ...s, unwrapping: false, unwrapFailed: true }));
      }
    } finally {
      inFlight.current = false;
    }
  };

  const onRevealed = () => {
    setLocal((s) => ({ ...s, unwrapping: false, revealed: true }));
  };

  const close = () => {
    setOpen(false);
    setLocal((s) => ({
      ...s,
      emailFlow: null,
      unlocked: false,
      intro: false,
      waiting: false,
      settled: s.revealed || s.settled,
    }));
  };

  const upload = useCallback(() => void afterFreshRead(() => requestUploadDialog()), [afterFreshRead]);

  const onAction = (action: DialogAction) => {
    switch (action) {
      case "unwrap":
        // From the small panel to the card.
        setLocal((s) => ({ ...s, intro: false }));
        return;
      case "retry-unwrap":
        if (!state?.unwrap) void unwrap();
        return;
      case "retry-load":
        void refetch();
        return;
      case "recheck":
        // Still counting? Read again; the dialog follows the answer.
        void refetchRef.current({ cancelRefetch: false }).then((r) => {
          if (autoOpenPlan(r.data)?.kind === "ready") setLocal((s) => ({ ...s, intro: false, unlocked: true }));
        });
        return;
      case "add-email":
        // Settings in the Drive web app, in the browser; the gift unlocks here once
        // the server counts the email (read again on a backoff and on return).
        close();
        void openExternalLink(GH_SIGN_IN_METHODS_URL);
        watch.start();
        return;
      case "upload":
        close();
        requestUploadDialog();
        return;
      case "prize-email":
        void openExternalLink(GH_SIGN_IN_METHODS_URL);
        readAgainOnReturn();
        return;
      case "done":
        close();
        return;
    }
  };

  const rawEntry = entryView(state, { counting, slow, hasFiles });
  const scope = state && rawEntry ? hideScope(state, rawEntry.kind) : null;
  // `hiddenTick` re-reads the stored hide after the X.
  const entry = useMemo(
    () => (rawEntry && scope && isHidden(account, scope, rawEntry.hideFor) ? null : rawEntry),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- rawEntry is rebuilt each render from `state`
    [state, scope, account, hiddenTick, counting, slow, hasFiles],
  );

  const hideEntry = useCallback(() => {
    if (!rawEntry || !scope) return;
    hide(account, scope, rawEntry.hideFor);
    setHiddenTick((t) => t + 1);
  }, [account, rawEntry, scope]);

  const openDialog = useCallback(() => {
    if (view && isLocked(state)) void afterFreshRead(() => setOpen(true));
    else if (view) setOpen(true);
    else if (!state && error) {
      void refetch();
      setWantsOpen(true);
    }
  }, [view, state, error, refetch, afterFreshRead]);

  // The bell's item does not follow the X: hiding the card is not reading the note.
  const bellRound = state?.current_round?.number ?? null;
  const bellItem = useMemo(
    () =>
      giftBellItem(state, {
        counting,
        slow,
        hasFiles,
        read: bellRound !== null && isBellItemRead(account, bellRound),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `bellTick` re-reads the stored read mark
    [state, counting, slow, hasFiles, account, bellRound, bellTick],
  );
  const readBellItem = useCallback(() => {
    if (!bellItem?.unread) return;
    markBellItemRead(account, bellItem.round);
    setBellTick((t) => t + 1);
  }, [account, bellItem]);
  const openFromBell = useCallback(() => {
    readBellItem();
    openDialog();
  }, [readBellItem, openDialog]);

  const value = useMemo<GoldenHippoContextValue>(
    () => ({ entry, openDialog, upload, hideEntry, bellItem, openFromBell, readBellItem }),
    [entry, openDialog, upload, hideEntry, bellItem, openFromBell, readBellItem],
  );

  // The card remounts when a gift opened elsewhere arrives (it shows revealed, at rest).
  const stageKey = view ? (view.face === "revealed" && !local.revealed ? "opened" : "live") : "none";

  return (
    <GoldenHippoContext.Provider value={value}>
      {children}
      {view ? (
        <GoldenHippoDialog
          open={open}
          onOpenChange={(next) => (next ? setOpen(true) : close())}
          onCloseAutoFocus={(event) => {
            if (!openedByItself.current) return;
            // Nothing to give focus back to: put it on the way back in, or the page.
            openedByItself.current = false;
            event.preventDefault();
            focusEntryPoint();
          }}
          view={view}
          busy={(view.primary === "retry-load" || view.primary === "recheck") && isFetching}
          reducedMotion={reducedMotion}
          player={player}
          stageKey={stageKey}
          onAction={onAction}
          onUnwrap={() => {
            if (!state?.unwrap) void unwrap();
          }}
          onRevealed={onRevealed}
        />
      ) : null}
    </GoldenHippoContext.Provider>
  );
}
