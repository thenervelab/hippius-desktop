"use client";

// The Share via link dialog's state machine, from either entry point (the
// app's menus through `shareModalFileAtom`, the macOS Finder right-click
// through `finderShareAtom`) to the finished link. The dialog and its bodies
// only draw what this returns. The two atoms are views of one open share, so
// at most one of them is set and everything below is about that item.
//
// Progress: `createShare` opens a `tauri::ipc::Channel<ShareProgress>`
// and forwards each backend update into the `running` state, so the bar
// is determinate (encrypting → uploading → finalizing) once the first
// update arrives. Before that, and for the single-shot path that reports
// phase edges only, `progress` is undefined and the bar falls back to
// the honest indeterminate sweep; we never fake a percentage.
// `createFolderShare` has no progress channel at all.

import { useCallback, useEffect, useRef, useState } from "react";
import { useAtom, useAtomValue, useSetAtom, useStore } from "jotai";
import { useRouter } from "next/navigation";
import { openUrl } from "@tauri-apps/plugin-opener";
import { toast } from "sonner";

import { insufficientCreditsDialogOpenAtom } from "@/app/components/page-sections/drive/atoms/query-atoms";
import {
  finderShareAtom,
  insightsSheetAtom,
  shareInsightsEnabledAtom,
  shareModalFileAtom,
} from "@/app/lib/global-atoms/sharesAtoms";
import { BILLING_ROUTE } from "@/app/lib/routes";
import {
  cancelFinderShare,
  confirmFinderShare,
  createFolderShare,
  createRemoteShare,
  createShare,
  revokeFolderShare,
  revokeShare,
  type ShareChoice,
  type ShareProgress,
} from "@/app/lib/tauri/shares";
import { isCloudOnlyRow } from "@/app/lib/utils/cloudOnly";
import { isNotReady } from "@/app/lib/utils/dispatchTauriError";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { isCaptureMedia } from "@/app/lib/utils/fileLinks";
import { fileShareRowId, sharesPageHref } from "@/app/lib/utils/sharesPageLink";
import { captureLinkSource } from "../useCaptureInsightsItem";
import { useCopyExistingLink } from "../useCopyExistingLink";
import { useExistingLinks } from "../useExistingLinks";
import {
  copyLinkFailed,
  LINK_COPIED,
  LINK_REVOKED,
  linkMadeAfterClose,
  openLinkFailed,
  revokeFailed,
  shareReplaced,
  VIEW_LINK,
} from "./copy";
import {
  engagementOf,
  folderKindOf,
  sessionKeyOf,
  type ExpiryEdit,
  type ModalState,
  type PreviewSubject,
  type SwitchSource,
} from "./shareFlow";

/**
 * What the dialog shows before a link is made: a placeholder while the item's
 * own links are looked up, the link it already has, or the create form.
 */
type ChoosingView = "checking" | "existing" | "form";

/**
 * Where this dialog's toasts show: the top, since the bottom is where the
 * finished link's Revoke and Done sit, and a toast there covers them.
 */
const ABOVE_DIALOG = { position: "top-center" } as const;

export function useShareFlow() {
  const [target, setTarget] = useAtom(shareModalFileAtom);
  // The entry being shared, or `null` for a Finder-initiated share (which has
  // no row — the backend holds the resolved path).
  const file = target?.file ?? null;
  // A share from the macOS Finder right-click opens the in-app chooser (see
  // `FinderShareListener`): the atom carries only the `choosing` state, and this
  // modal then owns the `confirmFinderShare` → running → done/error lifecycle,
  // symmetric with the file-driven `createShare` flow.
  const [finderShare, setFinderShare] = useAtom(finderShareAtom);
  // Identity of the share session currently open, `null` while closed.
  //
  // A STRING, not the file object: the atom may hand back a fresh object for
  // the same file on re-render, which would restart the session mid-upload.
  const sessionKey = sessionKeyOf(finderShare, target);
  const finderId = finderShare?.id ?? null;
  // This component is mounted permanently by the pages layout, so `state`
  // outlives any single share. See the reset below for why that matters.
  const [state, setState] = useState<ModalState>({ kind: "choosing" });
  // Sharing is gated on the plan allowance like every other Drive action,
  // so an over-allowance account is refused here. Route that to the plan
  // dialog rather than showing the raw message inline: the way out is a
  // bigger plan, and the modal has nowhere to send them.
  const setInsufficient = useSetAtom(insufficientCreditsDialogOpenAtom);
  // Remembered so "Try again" after a failure re-mints with the same choice
  // instead of silently falling back to a default the user never picked.
  const lastChoiceRef = useRef<ShareChoice | null>(null);
  // Which switches that choice was made from, for the done view.
  const lastOfferedRef = useRef<SwitchSource | null>(null);
  // Auto-copy fires once per `done` transition. Reopening the dialog
  // without closing must not double-copy a stale URL.
  const autoCopiedRef = useRef(false);
  // The Finder request whose confirm is in flight, or `null`. A newer request
  // from either entry point ends the session while that confirm still runs;
  // the upload is then cancelled rather than left running unseen, and the
  // name is kept for the toast that tells the user the old share stopped.
  const runningFinderRef = useRef<{ id: string; name: string } | null>(null);
  // The Finder request the dialog is open on, released once it no longer is.
  const openFinderRef = useRef<string | null>(null);
  // Counts the sessions that ended. An in-app share runs on after its dialog
  // is closed (there is no cancel for it), so every result is checked against
  // the session that asked for it before it is shown or copied.
  const sessionRef = useRef(0);
  const store = useStore();
  // An in-app share of something that already has a live link leads with
  // that link (`ExistingLinkBody`); "Create a new link" sets this and shows
  // the create form. Reset with every session.
  const [createAnother, setCreateAnother] = useState(false);

  // Reset on every session transition, close included.
  //
  // The modal never unmounts, so without this a finished share's `done` state
  // survives into the next one and the user is shown the PREVIOUS file's link.
  // Resetting on close (`sessionKey` back to `null`) rather than only on open
  // is what makes re-sharing the same file twice work: the null in between
  // changes the key. It also covers a request arriving while the modal is
  // still open on a previous result.
  //
  // While rendering, not in an effect: the new item's name is never drawn over
  // the previous item's step, not even for one frame.
  //
  // Deliberately not driven off `close()`: any caller that sets the atoms
  // directly (`FinderShareListener`, the tray) would bypass it, and the
  // failure mode is showing someone the wrong share link.
  const [stateKey, setStateKey] = useState(sessionKey);
  if (stateKey !== sessionKey) {
    setStateKey(sessionKey);
    setState({ kind: "choosing" });
    setCreateAnother(false);
  }

  const { linkFor, isLoadingFor } = useExistingLinks();
  const copyExistingLink = useCopyExistingLink();
  const existingLink = target ? linkFor(target.file, target.relativePath) : null;
  const existingLinkLoading = target ? isLoadingFor(target.file) : false;
  const insightsEnabled = useAtomValue(shareInsightsEnabledAtom);
  const openInsights = useSetAtom(insightsSheetAtom);

  // The Finder flow has no `FormattedUserFile`, so fall back to the name the
  // backend sent with the choosing event for the label shown in every state.
  const finderName = finderShare?.kind === "choosing" ? finderShare.name : "";
  // For a FOLDER show the drive-relative path, not the basename: it is the only
  // confirmation of WHICH entry is about to be published, and two folders with
  // the same name in different places would otherwise look identical here.
  const filename =
    (target?.file.isFolder ? target.relativePath : file?.actualFileName) ||
    file?.name ||
    finderName;
  const folderLabel = file?.label;
  // What Rust decides the "Show a preview in chats" switch from: the file's
  // own name (never the folder path shown above), its drive and whether it
  // is a folder.
  const previewSubject: PreviewSubject = {
    folderLabel: folderLabel ?? null,
    fileName: file ? file.actualFileName || file.name : finderName,
    isFolder: target?.file.isFolder ?? (finderShare?.kind === "choosing" && finderShare.isFolder),
  };

  // The Finder flow carries a freshly-stat'd size; the in-app flow already has
  // one on the listing row. Show whichever is available, so the confirmation
  // reads the same at both entry points — a share is the last moment either
  // one can be checked by eye, and Finder is merely where that bit us first
  // (a half-downloaded zip minted a truncated link on 2026-08-31).
  //
  // An in-drive folder reports no size: nothing is uploaded when its live link
  // is minted. A Finder folder outside every drive does carry one, because
  // its copy is uploaded.
  const sourceSizeBytes = target?.file.isFolder
    ? null
    : finderShare?.kind === "choosing"
      ? finderShare.sizeBytes
      : (file?.size ?? null);
  // Finder-only: the mtime age comes from the backend's stat of the clicked
  // path, and the in-app listing carries no equivalent.
  const sourceModifiedSecsAgo =
    finderShare?.kind === "choosing" ? finderShare.modifiedSecsAgo : null;
  // What kind of folder share this is, as Rust decided it; `null` for a
  // file. A live link (in a drive, from either entry point) gets the
  // live-link notice and the minting spinner; a copy gets neither (it is a
  // snapshot, and its upload has real progress); an unknown one promises
  // nothing either way.
  const folderKind = folderKindOf(target?.file.isFolder ?? false, finderShare);
  const isLiveFolder = folderKind === "live";
  // Finder folder copies only: Rust measures the folder after the chooser
  // opens, and may find the share would refuse it.
  const sizePending =
    finderShare?.kind === "choosing" && finderShare.sizePending;
  const refusal =
    finderShare?.kind === "choosing" ? (finderShare.refusal?.message ?? null) : null;

  const close = useCallback(() => {
    // The user closed it, so the session change below has nothing to tell them.
    // It also releases the Finder request.
    runningFinderRef.current = null;
    sessionRef.current += 1;
    setTarget(null);
    setFinderShare(null);
  }, [setTarget, setFinderShare]);

  // The Insights upgrade prompt's Upgrade: the plans page, with this closed.
  const router = useRouter();
  const upgrade = useCallback(() => {
    close();
    router.push(BILLING_ROUTE);
  }, [close, router]);

  // Whether the session on screen when this is called is still the open one.
  // The atoms are read directly too: they change before the session change
  // below has run, and a result can land in between.
  const sessionNow = useCallback(() => {
    const session = sessionRef.current;
    const openKey = () => sessionKeyOf(store.get(finderShareAtom), store.get(shareModalFileAtom));
    return { session, isOpen: () => sessionRef.current === session && openKey() === sessionKey };
  }, [store, sessionKey]);

  // The dialog that asked for this link is gone. It is never shown or copied
  // then, but it exists, so say so, by the name of what it opens.
  const tellLinkMade = useCallback(
    (name: string, rowId: string | null) => {
      toast.success(linkMadeAfterClose(name), {
        action: {
          label: VIEW_LINK,
          onClick: () => router.push(sharesPageHref(rowId ? [rowId] : [])),
        },
      });
    },
    [router],
  );

  const startShare = useCallback(
    async (choice: ShareChoice, offered: SwitchSource | null) => {
    if (!target || !folderLabel) return;
    const { session, isOpen } = sessionNow();
    lastChoiceRef.current = choice;
    lastOfferedRef.current = offered;
    setState({ kind: "running" });
    autoCopiedRef.current = false;
    try {
      // The path was resolved by whichever surface opened the modal — see
      // `ShareModalTarget`. Apply progress only while still running: channel
      // messages are delivered asynchronously, so a trailing `finalizing`
      // update can land after the IPC promise resolves and must not clobber
      // the `done`/`error` state we transition to below.
      const onProgress = (progress: ShareProgress) => {
        if (!isOpen()) return;
        setState((prev) =>
          prev.kind === "running" ? { kind: "running", progress } : prev,
        );
      };
      // A folder mints a live browsable link (one metadata POST, no upload,
      // no progress channel); the file command rejects a directory outright,
      // so the two are not interchangeable. A cloud-only file (remote-drive
      // row, cloud search hit, or a pending not-yet-downloaded file — the
      // shared isCloudOnlyRow discriminant) shares console-style: Rust
      // downloads + decrypts it to a temp copy and runs the same
      // re-encrypt-under-a-fresh-key pipeline.
      const link = target.file.isFolder
        ? await createFolderShare(folderLabel, target.relativePath, choice)
        : isCloudOnlyRow(target.file) && target.file.fileId
          ? await createRemoteShare(
              folderLabel,
              target.relativePath,
              target.file.fileId,
              choice,
              onProgress,
            )
          : await createShare(folderLabel, target.relativePath, choice, onProgress);
      if (!isOpen()) {
        tellLinkMade(filename, target.file.isFolder ? null : fileShareRowId(link.shareToken));
        return;
      }
      setState({
        kind: "done",
        session,
        link,
        isFolder: target.file.isFolder ?? false,
        chatPreview: choice.chatPreview === true,
        engagement: target.file.isFolder ? null : engagementOf(choice, offered),
        expiry: { ttl: choice.ttl, by: target.file.isFolder ? "folder" : "file" },
      });
    } catch (err) {
      // Nothing was made, and another item's dialog may be open by now.
      if (!isOpen()) return;
      if (isNotReady(err, "STORAGE_LIMIT_REACHED")) {
        setTarget(null);
        setInsufficient("sharing");
        return;
      }
      setState({ kind: "error", message: errorMessage(err) });
    }
    },
    [target, folderLabel, filename, setTarget, setInsufficient, sessionNow, tellLinkMade],
  );

  // Confirm a Finder share once the user picks visibility in the chooser: mint
  // via `confirmFinderShare` (backend holds the resolved path — we send only the
  // id + choice), streaming progress into `running`, then land on `done`/`error`.
  const confirmFinder = useCallback(
    async (choice: ShareChoice, offered: SwitchSource | null) => {
      if (finderShare?.kind !== "choosing") return;
      const { id, name, isFolder } = finderShare;
      const { session, isOpen } = sessionNow();
      const expiryBy: ExpiryEdit["by"] = !isFolder
        ? "file"
        : finderShare.isFolderCopy === false
          ? "folder"
          : null;
      lastChoiceRef.current = choice;
      runningFinderRef.current = { id, name };
      setState({ kind: "running" });
      autoCopiedRef.current = false;
      // Nothing is left to cancel once it has settled.
      const settled = () => {
        if (runningFinderRef.current?.id === id) runningFinderRef.current = null;
      };
      try {
        const created = await confirmFinderShare(id, choice, (progress) => {
          if (!isOpen()) return;
          setState((prev) =>
            prev.kind === "running" ? { kind: "running", progress } : prev,
          );
        });
        settled();
        if (!isOpen()) {
          // Cancelled too late: the link was already made.
          tellLinkMade(name, isFolder ? null : fileShareRowId(created.shareToken));
          return;
        }
        setState({
          kind: "done",
          session,
          link: created,
          isFolder,
          chatPreview: choice.chatPreview === true,
          engagement: engagementOf(choice, offered),
          expiry: { ttl: choice.ttl, by: expiryBy },
        });
      } catch (err) {
        settled();
        if (!isOpen()) return;
        if (isNotReady(err, "STORAGE_LIMIT_REACHED")) {
          setFinderShare(null);
          setInsufficient("sharing");
          return;
        }
        setState({ kind: "error", message: errorMessage(err) });
      }
    },
    [finderShare, setFinderShare, setInsufficient, sessionNow, tellLinkMade],
  );

  // One confirm handler for both entry points — the chooser does not care which
  // opened it, and routing here keeps the two flows from drifting apart.
  const onConfirmChoice = useCallback(
    (choice: ShareChoice, offered: SwitchSource | null) => {
      if (finderShare?.kind === "choosing") void confirmFinder(choice, offered);
      else void startShare(choice, offered);
    },
    [finderShare, confirmFinder, startShare],
  );

  // Re-run the last confirmed choice after a failure. Finder requests are
  // single-use server-side (the parked path is consumed on confirm), so only
  // the in-app flow can retry.
  const onRetry = useCallback(() => {
    const choice = lastChoiceRef.current;
    if (file && choice) void startShare(choice, lastOfferedRef.current);
  }, [file, startShare]);

  // What else ends with a session: the Finder request it was open on, and the
  // results still on their way to it.
  useEffect(() => {
    sessionRef.current += 1;
    // Release the Finder request that was closed or replaced, parked or
    // running. Idempotent in Rust: one already taken by its confirm, or
    // dropped for a newer click, is a harmless no-op.
    const left = openFinderRef.current;
    openFinderRef.current = finderId;
    if (left !== null && left !== finderId) void cancelFinderShare(left);
    // A Finder confirm that was still running has just been cancelled. Its
    // modal is gone, so a toast is the only word the user gets that the
    // share stopped (a folder copy may have been uploading for minutes).
    const running = runningFinderRef.current;
    if (running !== null && running.id !== finderId) {
      runningFinderRef.current = null;
      toast.error(shareReplaced(running.name));
    }
    autoCopiedRef.current = false;
    lastChoiceRef.current = null;
    lastOfferedRef.current = null;
  }, [sessionKey, finderId]);

  // Auto-copy once we reach `done`. The URL is still rendered in a
  // selectable textbox so the user can re-copy if focus rules block
  // the auto-copy (Safari) or if they just want to verify the value.
  useEffect(() => {
    if (state.kind !== "done") return;
    if (autoCopiedRef.current) return;
    // A link that landed just as its dialog was replaced.
    if (state.session !== sessionRef.current) return;
    autoCopiedRef.current = true;
    navigator.clipboard
      .writeText(state.link.shareUrl)
      .then(() => toast.success(LINK_COPIED, ABOVE_DIALOG))
      .catch((err: unknown) => {
        // Auto-copy is best-effort; clipboard rejection (Safari focus
        // rules, etc.) shouldn't break the modal.
        console.warn("[ShareFileModal] auto-copy failed:", err);
      });
  }, [state]);

  /** Whether the link reached the clipboard: the button's tick says only that. */
  const onCopy = async (): Promise<boolean> => {
    if (state.kind !== "done") return false;
    try {
      await navigator.clipboard.writeText(state.link.shareUrl);
      toast.success(LINK_COPIED, ABOVE_DIALOG);
      return true;
    } catch (err) {
      toast.error(copyLinkFailed(errorMessage(err)));
      return false;
    }
  };

  const onOpenInBrowser = async () => {
    if (state.kind !== "done") return;
    try {
      await openUrl(state.link.shareUrl);
    } catch (err) {
      toast.error(openLinkFailed(errorMessage(err)));
    }
  };

  const onRevoke = async () => {
    if (state.kind !== "done") return;
    const { link, isFolder } = state;
    const { isOpen } = sessionNow();
    try {
      // Folder links, live or an uploaded copy, have their own command; the
      // file one refuses them and leaves the link working.
      if (isFolder) await revokeFolderShare(link.shareToken);
      else await revokeShare(link.shareToken);
      toast.success(LINK_REVOKED);
      // Another item's dialog may be open by now; it must not close.
      if (isOpen()) close();
    } catch (err) {
      toast.error(revokeFailed(errorMessage(err)));
    }
  };

  // An in-app share leads with the item's live link when it has one, and a
  // placeholder while that is looked up; everything else is the create form.
  const leadsWithLink = target !== null && !createAnother;
  const choosing: ChoosingView | null =
    state.kind !== "choosing"
      ? null
      : leadsWithLink && existingLinkLoading
        ? "checking"
        : leadsWithLink && existingLink
          ? "existing"
          : "form";

  const existing =
    choosing === "existing" && target && existingLink
      ? {
          link: existingLink,
          onCopy: () => {
            // An unlock opens its own dialog, so this one steps aside.
            if (existingLink.state === "locked") close();
            return copyExistingLink(existingLink, target);
          },
          onManage: () => {
            close();
            router.push(sharesPageHref(existingLink.manageRowIds));
          },
          onInsights:
            insightsEnabled &&
            existingLink.shareToken &&
            !target.file.isFolder &&
            isCaptureMedia(target.relativePath)
              ? () => {
                  close();
                  openInsights({
                    shareToken: existingLink.shareToken,
                    fileName: target.file.actualFileName || target.file.name,
                    file: target.file,
                    capture: captureLinkSource(target.file, target.relativePath),
                  });
                }
              : undefined,
          onCreateAnother: () => setCreateAnother(true),
        }
      : null;

  return {
    /** Whether a share is open; the dialog draws nothing otherwise. */
    open: Boolean(file || finderShare),
    state,
    choosing,
    existing,
    filename,
    /** What the create form shows about the item, from the entry point that opened it. */
    source: {
      /** A new session (another file, a new Finder click) starts the form afresh. */
      sessionKey: sessionKey ?? "closed",
      previewSubject,
      folderKind,
      sizeBytes: sourceSizeBytes,
      sizePending,
      refusal,
      modifiedSecsAgo: sourceModifiedSecsAgo,
    },
    isLiveFolder,
    close,
    upgrade,
    onConfirmChoice,
    // A Finder request is consumed by its confirm, so only the in-app
    // flow can re-mint.
    onRetry: file ? onRetry : undefined,
    onCopy,
    onOpenInBrowser,
    onRevoke,
  };
}
