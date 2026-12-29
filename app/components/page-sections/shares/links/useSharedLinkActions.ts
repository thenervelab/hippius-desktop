"use client";

import React from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";

import { FOLDER_SHARES_QUERY_KEY } from "@/app/lib/hooks/useFolderShares";
import { clearShareHistory, removeShareHistory } from "@/app/lib/tauri/shareHistory";
import {
  reshareFolderLink,
  revokeFolderShare,
  revokeFolderShareByHash,
  revokeShare,
  updateFolderShareExpiry,
  updateFolderShareExpiryByHash,
  updateShareExpiry,
  type FolderShareSummary,
  type ReshareOutcome,
  type ShareTtl,
} from "@/app/lib/tauri/shares";
import { LINK_COPIED, linkCopiedToast } from "@/components/page-sections/shares/insights/panelLinkMedia";
import { errorMessage } from "@/app/lib/utils/errorUtils";
import { useWalletAuth } from "@/app/lib/wallet-auth-context";

import { HISTORY_QUERY_KEY, SHARES_QUERY_KEY } from "./useSharedLinks";

/**
 * What the confirm dialog is about to revoke.
 *
 * A discriminated union rather than one `token` field, because the two carry
 * DIFFERENT things: a file row's plaintext share token, and a folder row's
 * token HASH. `revokeFolderShare` takes the former and
 * `revokeFolderShareByHash` the latter, so a single `string` would let a
 * future edit hand one to the other and still type-check.
 */
export type PendingRevoke =
  | { kind: "file"; shareToken: string }
  | { kind: "folder"; tokenHash: string };

/** What the Shared Links page can do to a link, and the dialogs it waits on. */
export function useSharedLinkActions(folderData: FolderShareSummary[] | undefined) {
  const { polkadotAddress } = useWalletAuth();
  const queryClient = useQueryClient();
  const [pendingRevoke, setPendingRevoke] = React.useState<PendingRevoke | null>(null);
  const [revokeBusy, setRevokeBusy] = React.useState(false);
  const [busyToken, setBusyToken] = React.useState<string | null>(null);
  const [clearAllOpen, setClearAllOpen] = React.useState(false);
  const [reshared, setReshared] = React.useState<ReshareOutcome | null>(null);

  const confirmRevoke = async () => {
    if (!pendingRevoke) return;
    setRevokeBusy(true);
    try {
      if (pendingRevoke.kind === "folder") {
        // Folder actions are keyed by `tokenHash`, the one id every row has.
        // Prefer the plaintext token when this device minted the share: that
        // path also forgets the local secret and clears the folder badge,
        // which the by-hash route cannot do. The Rust layer is the authority
        // on whether by-hash is permitted at all — it refuses outright on a
        // server without those routes rather than trusting their 404.
        const folderRow = folderData?.find((r) => r.tokenHash === pendingRevoke.tokenHash);
        if (folderRow?.shareToken) {
          await revokeFolderShare(folderRow.shareToken);
        } else {
          await revokeFolderShareByHash(pendingRevoke.tokenHash);
        }
        queryClient.invalidateQueries({ queryKey: [FOLDER_SHARES_QUERY_KEY, polkadotAddress] });
      } else {
        await revokeShare(pendingRevoke.shareToken);
        queryClient.invalidateQueries({ queryKey: [SHARES_QUERY_KEY, polkadotAddress] });
        queryClient.invalidateQueries({ queryKey: [HISTORY_QUERY_KEY, polkadotAddress] });
      }
      toast.success("Share link revoked");
    } catch (err) {
      toast.error(`Could not revoke share link: ${errorMessage(err)}`);
    } finally {
      setRevokeBusy(false);
      setPendingRevoke(null);
    }
  };

  const onRemoveHistory = async (token: string) => {
    try {
      await removeShareHistory(token);
      queryClient.invalidateQueries({ queryKey: [HISTORY_QUERY_KEY, polkadotAddress] });
    } catch (err) {
      toast.error(`Could not remove from history: ${errorMessage(err)}`);
    }
  };

  // Change a link's expiry in place. Unlike the reshare this replaces, the URL
  // the user already handed out keeps working — only the row's expiry moves.
  const onChangeExpiry = async (token: string, ttl: ShareTtl) => {
    setBusyToken(token);
    try {
      const expiresAt = await updateShareExpiry(token, ttl);
      toast.success(
        expiresAt === null
          ? "Link will stay active until you revoke it"
          : "Link expiry updated",
      );
      queryClient.invalidateQueries({ queryKey: [SHARES_QUERY_KEY, polkadotAddress] });
    } catch (err) {
      toast.error(`Could not update expiry: ${errorMessage(err)}`);
    } finally {
      setBusyToken(null);
    }
  };

  // Folder twin of `onChangeExpiry` — same flat expiry presets, different IPC
  // and cache key.
  const onChangeFolderExpiry = async (tokenHash: string, ttl: ShareTtl) => {
    setBusyToken(tokenHash);
    try {
      // Same token-preferred routing as revoke; see `confirmRevoke`.
      const folderRow = folderData?.find((r) => r.tokenHash === tokenHash);
      const expiresAt = folderRow?.shareToken
        ? await updateFolderShareExpiry(folderRow.shareToken, ttl)
        : await updateFolderShareExpiryByHash(tokenHash, ttl);
      toast.success(
        expiresAt === null
          ? "Link will stay active until you revoke it"
          : "Link expiry updated",
      );
      queryClient.invalidateQueries({ queryKey: [FOLDER_SHARES_QUERY_KEY, polkadotAddress] });
    } catch (err) {
      toast.error(`Could not update expiry: ${errorMessage(err)}`);
    } finally {
      setBusyToken(null);
    }
  };

  // Replace a link that carries the drive key with one that does not. Rust
  // mints the new link and revokes the old one; the outcome is shown once,
  // since a new password is never stored.
  const onReshareFolder = async (tokenHash: string) => {
    const folderRow = folderData?.find((r) => r.tokenHash === tokenHash);
    if (!folderRow?.shareToken) return;
    setBusyToken(tokenHash);
    try {
      setReshared(await reshareFolderLink(folderRow.shareToken));
      queryClient.invalidateQueries({ queryKey: [FOLDER_SHARES_QUERY_KEY, polkadotAddress] });
    } catch (err) {
      toast.error(`Could not reshare the link: ${errorMessage(err)}`);
    } finally {
      setBusyToken(null);
    }
  };

  const onCopy = async (url: string | null) => {
    if (!url) {
      toast.error("This link's key isn't on this computer. Copy it on the device that made it.");
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      toast.success(LINK_COPIED, linkCopiedToast(url));
    } catch (err) {
      toast.error(`Could not copy link: ${errorMessage(err)}`);
    }
  };

  const confirmClearHistory = async () => {
    try {
      await clearShareHistory();
      queryClient.invalidateQueries({ queryKey: [HISTORY_QUERY_KEY, polkadotAddress] });
      setClearAllOpen(false);
    } catch (err) {
      toast.error(`Could not clear history: ${errorMessage(err)}`);
    }
  };

  return {
    pendingRevoke,
    setPendingRevoke,
    revokeBusy,
    confirmRevoke,
    busyToken,
    clearAllOpen,
    setClearAllOpen,
    confirmClearHistory,
    reshared,
    setReshared,
    onRemoveHistory,
    onChangeExpiry,
    onChangeFolderExpiry,
    onReshareFolder,
    onCopy,
  };
}
