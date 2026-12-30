"use client";

// What the create form holds before anything is made, and the one place that
// turns it into the choice sent with the mint.

import { useEffect, useState } from "react";

import {
  getLinkSettingsDefault,
  type LinkSettings,
  type OfferedSwitches,
} from "@/app/lib/tauri/shareInsights";
import {
  generateSharePassword,
  getSharePreviewDefault,
  type ShareChoice,
  type ShareTtl,
  type ShareVisibility,
} from "@/app/lib/tauri/shares";

import type { PreviewSubject, SwitchSource } from "./shareFlow";

/**
 * Minimum password length. Mirrors `SHARE_PASSWORD_MIN_LEN` in hcfs-client —
 * this copy only drives the inline hint and the disabled state, so a drift
 * degrades to a worse message, never to a weak password being accepted: Rust
 * re-validates at the IPC boundary and rejects.
 */
export const PASSWORD_MIN_LEN = 8;

export function useShareChoice({
  previewSubject,
  onConfirm,
}: {
  previewSubject: PreviewSubject;
  onConfirm: (choice: ShareChoice, offered: SwitchSource | null) => void;
}) {
  const [visibility, setVisibility] = useState<ShareVisibility>("public");
  // A new link lasts 7 days unless changed: the same default as the share
  // dialogs on the web and on the phone.
  const [ttl, setTtl] = useState<ShareTtl>("7d");
  // Pre-filled with a generated password the first time the user switches to
  // "Password protected", so the common path is strong-by-default and the user
  // can still overwrite it. Empty until then, so we never generate one for a
  // share that stays public.
  const [password, setPassword] = useState("");
  // Whether the preview switch is shown, and where it stands. Rust decides
  // both (on for a capture when Settings says so); until it answers the
  // switch is hidden and off, so nothing is sent by a quick confirm.
  const [previewOffered, setPreviewOffered] = useState(false);
  const [chatPreview, setChatPreview] = useState(false);
  const { folderLabel: previewLabel, fileName: previewName, isFolder: previewIsFolder } = previewSubject;
  useEffect(() => {
    let alive = true;
    getSharePreviewDefault(previewLabel, previewName, previewIsFolder)
      .then((d) => {
        if (!alive || !d) return;
        setPreviewOffered(d.offered);
        setChatPreview(d.on);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [previewLabel, previewName, previewIsFolder]);
  // A password link never gets a preview: the switch is hidden and off.
  const previewShown = previewOffered && visibility === "public";
  // Insights, Comments and Reactions: which this server takes and where they
  // start (on for a capture when Settings says so), both from Rust. Hidden
  // until it answers, so a quick confirm sends nothing.
  const [offered, setOffered] = useState<OfferedSwitches | null>(null);
  // Rust's plan answer: `false` locks turning any switch on behind the
  // upgrade prompt; `null` (unread) locks nothing.
  const [switchesInPlan, setSwitchesInPlan] = useState<boolean | null>(null);
  const [engagement, setEngagement] = useState<LinkSettings>({
    insights: false,
    comments: false,
    reactions: false,
  });
  useEffect(() => {
    let alive = true;
    getLinkSettingsDefault(previewLabel, previewName, previewIsFolder)
      .then((d) => {
        if (!alive || !d) return;
        setOffered(d.offered);
        setEngagement(d.on);
        setSwitchesInPlan(d.switchesInPlan ?? null);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [previewLabel, previewName, previewIsFolder]);
  const switchesShown =
    offered !== null && (offered.insights || offered.comments || offered.reactions);

  const onVisibilityChange = (next: ShareVisibility) => {
    setVisibility(next);
    // Fetch a generated default the first time the user opts into a password.
    // If the backend call fails the field simply stays empty and the user
    // types their own — or leaves it blank, in which case the mint generates
    // one server-side anyway.
    if (next === "private" && !password) {
      void generateSharePassword()
        .then(setPassword)
        .catch(() => undefined);
    }
  };

  const passwordTooShort =
    visibility === "private" && password.length < PASSWORD_MIN_LEN;

  const confirm = () =>
    onConfirm({
      ttl,
      visibility,
      // Only send a password on the private branch — Rust drops it on
      // the public one anyway, but not sending it keeps the intent
      // unambiguous at the boundary.
      password: visibility === "private" ? password : undefined,
      chatPreview: previewShown && chatPreview,
      linkSettings: switchesShown
        ? visibility === "private"
          ? { ...engagement, comments: false }
          : engagement
        : undefined,
    }, switchesShown ? { offered, switchesInPlan } : null);

  return {
    visibility,
    onVisibilityChange,
    password,
    setPassword,
    passwordTooShort,
    ttl,
    setTtl,
    previewShown,
    chatPreview,
    setChatPreview,
    /** The switches this server takes, or `null` while none are shown. */
    switchesOffered: switchesShown ? offered : null,
    switchesInPlan,
    engagement,
    setEngagement,
    confirm,
  };
}
