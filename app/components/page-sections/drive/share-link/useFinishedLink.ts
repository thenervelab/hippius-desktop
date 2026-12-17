"use client";

// The finished link's settings and every change the owner makes to them from
// the dialog. Each change is shown at once and put back if it is refused.

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { isDownloadNotInPlan, isWatermarkNotInPlan } from "@/components/page-sections/shares/insights/insightsView";
import { getLinkSettings, switchChange, type LinkSettings } from "@/app/lib/tauri/shareInsights";
import { setLinkSettings } from "@/app/lib/tauri/shareLinkWrites";
import {
  setShareExpiryDate,
  setSharePreview,
  updateFolderShareExpiry,
  updateShareExpiry,
  type ShareLink,
  type ShareTtl,
} from "@/app/lib/tauri/shares";
import { errorMessage } from "@/app/lib/utils/errorUtils";

import { copyPasswordFailed, SWITCHES_NOT_ON, updateExpiryFailed } from "./copy";
import type { Engagement, ExpiryEdit } from "./shareFlow";

export function useFinishedLink({
  link,
  password,
  chatPreview,
  engagement,
  expiry,
  autoCopied,
  onCopy,
}: {
  link: ShareLink;
  password?: string;
  chatPreview: boolean;
  engagement: Engagement | null;
  expiry: ExpiryEdit;
  /** The link was put on the clipboard when it was made. */
  autoCopied: boolean;
  /** Resolves `true` only once the link is on the clipboard. */
  onCopy: () => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  const [copiedPw, setCopiedPw] = useState(false);
  const [previewOn, setPreviewOn] = useState(chatPreview);
  const [previewSaving, setPreviewSaving] = useState(false);
  const [switches, setSwitches] = useState<LinkSettings | null>(engagement?.value ?? null);
  const [switchesSaving, setSwitchesSaving] = useState(false);
  const [switchesNote, setSwitchesNote] = useState<string | null>(null);
  const switchesTouched = useRef(false);
  // Allow download, as the link has it: `null` until read, and for good on a
  // server without the switch (Rust sends none), which draws no row.
  const [download, setDownload] = useState<boolean | null>(null);
  const [downloadRefused, setDownloadRefused] = useState(false);
  // The watermark, where it is a setting of its own (Rust sends it only on a
  // server with the switch): `null` until read, and for good otherwise.
  const [watermark, setWatermark] = useState<boolean | null>(null);
  const [watermarkRefused, setWatermarkRefused] = useState(false);
  // The expiry as chosen and as the server has it. A change is shown at once
  // and put back if the server refuses, like the switches.
  // `null` once the link ends on a chosen date instead of a preset.
  const [ttl, setTtl] = useState<ShareTtl | null>(expiry.ttl);
  const [expiresAt, setExpiresAt] = useState<string | null>(link.expiresAt);
  const [expirySaving, setExpirySaving] = useState(false);

  const changeExpiry = async (next: ShareTtl) => {
    if (!expiry.by || next === ttl) return;
    const before = ttl;
    setTtl(next);
    setExpirySaving(true);
    try {
      setExpiresAt(
        expiry.by === "folder"
          ? await updateFolderShareExpiry(link.shareToken, next)
          : await updateShareExpiry(link.shareToken, next),
      );
    } catch (err) {
      setTtl(before);
      toast.error(updateExpiryFailed(errorMessage(err)));
    } finally {
      setExpirySaving(false);
    }
  };

  // The switches asked for are sent just after the link is made, in the
  // background. Read them back (Rust answers once that send is done), so the
  // switches show what the link has, and say so when one did not turn on. A
  // change the user already made wins over this read.
  // The same read gives Allow download, so it is read for every file link
  // whose switches are shown, not only when one was asked for.
  useEffect(() => {
    const asked = engagement?.value;
    if (!asked) return;
    const askedAny = asked.insights || asked.comments || asked.reactions;
    let alive = true;
    getLinkSettings(link.shareToken)
      .then((real) => {
        if (!alive) return;
        setDownload(real.download ?? null);
        setWatermark(real.watermark ?? null);
        if (!askedAny || switchesTouched.current) return;
        setSwitches(real.on);
        const missed = (["insights", "comments", "reactions"] as const).some(
          (key) => asked[key] && real.offered[key] && !real.on[key],
        );
        if (missed) setSwitchesNote(SWITCHES_NOT_ON);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
    // Once, for the link just made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [link.shareToken]);

  // Shown as changed at once, put back if the server refuses. Only the
  // switch flipped is sent.
  const changeSwitches = async (next: LinkSettings) => {
    const before = switches;
    switchesTouched.current = true;
    setSwitchesNote(null);
    setSwitches(next);
    setSwitchesSaving(true);
    try {
      await setLinkSettings(link.shareToken, before ? switchChange(before, next) : next);
    } catch (err) {
      setSwitches(before);
      toast.error(errorMessage(err));
    } finally {
      setSwitchesSaving(false);
    }
  };

  // Shown as changed at once, put back if Rust refuses; a refusal for the
  // plan shows the upgrade card instead of a toast.
  const changeDownload = async (next: boolean) => {
    const before = download;
    setDownload(next);
    setDownloadRefused(false);
    setSwitchesSaving(true);
    try {
      await setLinkSettings(link.shareToken, { download: next });
      // A watermark the owner never set follows downloads: read it back.
      if (watermark !== null) {
        const real = await getLinkSettings(link.shareToken).catch(() => null);
        if (real) setWatermark(real.watermark ?? null);
      }
    } catch (err) {
      setDownload(before);
      if (isDownloadNotInPlan(err)) setDownloadRefused(true);
      else toast.error(errorMessage(err));
    } finally {
      setSwitchesSaving(false);
    }
  };

  const changeWatermark = async (next: boolean) => {
    const before = watermark;
    setWatermark(next);
    setWatermarkRefused(false);
    setSwitchesSaving(true);
    try {
      await setLinkSettings(link.shareToken, { watermark: next });
    } catch (err) {
      setWatermark(before);
      if (isWatermarkNotInPlan(err)) setWatermarkRefused(true);
      else toast.error(errorMessage(err));
    } finally {
      setSwitchesSaving(false);
    }
  };

  // A chosen end date, for a file link on a server that takes one.
  const changeExpiryDate = async (day: string) => {
    if (expiry.by !== "file") return;
    setExpirySaving(true);
    try {
      setExpiresAt(await setShareExpiryDate(link.shareToken, day));
      setTtl(null);
    } catch (err) {
      toast.error(updateExpiryFailed(errorMessage(err)));
    } finally {
      setExpirySaving(false);
    }
  };

  // Off removes the preview from the server; on makes it again from the
  // file. Shown as changed at once, put back if Rust refuses.
  const changePreview = async (next: boolean) => {
    setPreviewOn(next);
    setPreviewSaving(true);
    try {
      await setSharePreview(link.shareToken, next);
    } catch (err) {
      setPreviewOn(!next);
      toast.error(errorMessage(err));
    } finally {
      setPreviewSaving(false);
    }
  };

  const handleCopyPassword = async () => {
    if (!password || copiedPw) return;
    try {
      await navigator.clipboard.writeText(password);
      setCopiedPw(true);
      setTimeout(() => setCopiedPw(false), 2000);
    } catch (err) {
      toast.error(copyPasswordFailed(errorMessage(err)));
    }
  };

  const handleCopy = async () => {
    if (copied) return;
    if (await onCopy()) setCopied(true);
  };

  // The button says so, for the copy made with the link too.
  useEffect(() => {
    if (autoCopied) setCopied(true);
  }, [autoCopied]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  return {
    copied,
    copyLink: handleCopy,
    copiedPassword: copiedPw,
    copyPassword: handleCopyPassword,
    previewOn,
    previewSaving,
    changePreview,
    switches,
    switchesSaving,
    switchesNote,
    changeSwitches,
    download,
    downloadRefused,
    changeDownload,
    watermark,
    watermarkRefused,
    changeWatermark,
    ttl,
    expiresAt,
    expirySaving,
    changeExpiry,
    changeExpiryDate,
  };
}
