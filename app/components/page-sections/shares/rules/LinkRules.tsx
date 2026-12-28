"use client";

import { useCallback, useRef, useState, type RefObject } from "react";

import LinkEngagementSwitches from "@/components/page-sections/drive/LinkEngagementSwitches";
import EmailGateSettings, { useLinkGate, type LinkGateStore } from "@/components/page-sections/shares/insights/EmailGateSettings";
import NdaSettings, { useLinkNda, type LinkNdaStore } from "@/components/page-sections/shares/insights/NdaSettings";
import type { LinkKind } from "@/app/lib/tauri/shareGate";
import { MUTED } from "@/components/page-sections/shares/insights/panelStyles";
import { DriveLockedLine, useDriveLocked } from "@/components/page-sections/shares/insights/DriveUnlock";
import { RuleCards, type LinkRule } from "./RuleCards";
import { useRuleStack } from "./ruleStack";
import { ExpiryEditor, TTL_OPTIONS, type ExpiryEdit } from "./ExpiryEditor";
import {
  allowListSummary,
  downloadSummary,
  expirySummary,
  gateSummary,
  isWatermarkable,
  NDA_PASSWORD_REASON,
  NDA_PASSWORD_VALUE,
  ndaSummary,
  passwordSummary,
  RULE_LABELS,
  watermarkSummary,
} from "./ruleSummaries";

export { TTL_OPTIONS };

const NO_SWITCHES = { insights: false, comments: false, reactions: false } as const;

/**
 * A link's rules as cards (`RuleCards`), in the share dialog's finished link
 * and in the Insights panel's Link settings, so both read the same. Each card
 * shows only when its rule exists here: Ask for email and Allow list where
 * Rust says the server has email gates, NDA where Rust offers it, Download
 * where the link has the switch, Expiry and Password where they are known.
 * Watermark is a switch of its own where the server has one
 * (`share_watermark_switch`, Rust then sends `watermark`); elsewhere it only
 * reads the older rule, a PDF while downloads are off. Expiry offers a
 * chosen date beside the presets where the server takes one.
 *
 * Inside the side panel's Link settings (a `RuleStackContext`), the short
 * rules (Ask for email, Watermark, Download, Expiry) are drawn as rows with
 * their control in place, and only the long ones (Allow list, NDA) open as
 * a level of their own.
 */
export function LinkRules({
  shareToken,
  fileName,
  mimeType = null,
  download = null,
  onDownloadChange,
  downloadRefused = false,
  watermark = null,
  onWatermarkChange,
  watermarkRefused = false,
  savingSwitches = false,
  switchesInPlan = null,
  expiresAt,
  expiry,
  passwordOn = null,
  onUpgrade,
  onPushedChange,
  className,
}: {
  /** A file link's token; `null` for a folder link, whose rules are `FolderLinkRules`. */
  shareToken: string | null;
  fileName: string;
  mimeType?: string | null;
  /** Allow download as the link has it; `null` when it has no such switch. */
  download?: boolean | null;
  onDownloadChange?: (on: boolean) => void;
  downloadRefused?: boolean;
  /** The watermark as the link has it; `null` where it is not a setting of its own. */
  watermark?: boolean | null;
  onWatermarkChange?: (on: boolean) => void;
  watermarkRefused?: boolean;
  savingSwitches?: boolean;
  switchesInPlan?: boolean | null;
  /** RFC 3339, `null` for never; `undefined` while unknown (no card). */
  expiresAt: string | null | undefined;
  /** How to change it; none makes the card read only. */
  expiry?: ExpiryEdit | null;
  /** Whether the link needs a password; `null` when not known here. */
  passwordOn?: boolean | null;
  onUpgrade: () => void;
  onPushedChange?: (pushed: boolean) => void;
  className?: string;
}) {
  const gateStore = useLinkGate(shareToken);
  const ndaStore = useLinkNda(shareToken);
  const driveLocked = useDriveLocked();
  const stack = useRuleStack();
  const { unsaved, onDirty } = useUnsavedRules();
  const inline = stack !== null;
  const rules: LinkRule[] =
    shareToken !== null
      ? accessRules({ shareToken, kind: "file", gateStore, ndaStore, onUpgrade, driveLocked, inline, onDirty: stack?.dirty ?? onDirty })
      : [];

  if (shareToken !== null) {
    const summary = watermarkSummary(fileName, mimeType, download, watermark, gateStore.gate?.on === true);
    // A switch only for a PDF, the one file the share page draws it on.
    const editable = watermark !== null && onWatermarkChange !== undefined && isWatermarkable(fileName, mimeType);
    rules.push({
      id: "watermark",
      label: RULE_LABELS.watermark,
      ...summary,
      inline,
      editor: editable ? (
        <LinkEngagementSwitches
          layout={inline ? "row" : "list"}
          offered={NO_SWITCHES}
          value={NO_SWITCHES}
          disabled={savingSwitches}
          switchesInPlan={switchesInPlan}
          onChange={() => undefined}
          onUpgrade={onUpgrade}
          watermark={watermark}
          onWatermarkChange={onWatermarkChange}
          watermarkRefused={watermarkRefused}
        />
      ) : undefined,
    });
  }

  if (download !== null && onDownloadChange) {
    rules.push({
      id: "download",
      label: RULE_LABELS.download,
      ...downloadSummary(download),
      inline,
      editor: (
        <LinkEngagementSwitches
            layout={inline ? "row" : "list"}
            offered={NO_SWITCHES}
            value={NO_SWITCHES}
            disabled={savingSwitches}
            switchesInPlan={switchesInPlan}
            onChange={() => undefined}
            onUpgrade={onUpgrade}
            download={download}
            onDownloadChange={onDownloadChange}
            downloadRefused={downloadRefused}
            ownWatermark={watermark !== null}
          />
      ),
    });
  }

  if (expiresAt !== undefined) {
    rules.push({
      id: "expiry",
      label: RULE_LABELS.expiry,
      ...expirySummary(expiresAt),
      inline,
      editor: expiry ? (
        <ExpiryEditor expiry={expiry} expiresAt={expiresAt} label={inline ? RULE_LABELS.expiry : undefined} />
      ) : undefined,
    });
  }

  if (passwordOn !== null) {
    rules.push({ id: "password", label: RULE_LABELS.password, ...passwordSummary(passwordOn) });
  }

  return <LockableRuleCards rules={rules} onPushedChange={onPushedChange} unsaved={unsaved} className={className} />;
}

/** The editors that hold changes not saved yet, where no host keeps them. */
function useUnsavedRules() {
  const unsaved = useRef<Record<string, boolean>>({});
  const onDirty = useCallback((id: string, dirty: boolean) => {
    unsaved.current[id] = dirty;
  }, []);
  return { unsaved, onDirty };
}

/**
 * The rule cards, under one line with Unlock while any of them needs the
 * Drive unlocked (hidden while a card's editor is open).
 */
function LockableRuleCards({
  rules,
  onPushedChange,
  unsaved,
  className,
}: {
  rules: LinkRule[];
  onPushedChange?: (pushed: boolean) => void;
  unsaved?: RefObject<Record<string, boolean>>;
  className?: string;
}) {
  const [pushed, setPushed] = useState(false);
  const anyLocked = rules.some((r) => r.locked);
  if (rules.length === 0) return null;
  return (
    <div className={className}>
      {anyLocked && !pushed && <DriveLockedLine className="mb-2" />}
      <RuleCards
        rules={rules}
        unsaved={unsaved}
        onPushedChange={(p) => {
          setPushed(p);
          onPushedChange?.(p);
        }}
      />
    </div>
  );
}

/**
 * Who may open the link: Ask for email and Allow list where Rust says the
 * server has email gates for this kind of link, and NDA where Rust offers it
 * (on a password link without a text, a card that says why it can't). The
 * file and folder links' cards, built once so both read the same.
 */
export function accessRules({
  shareToken,
  kind,
  gateStore,
  ndaStore,
  onUpgrade,
  driveLocked = false,
  inline = false,
  onDirty,
}: {
  /** A file link's token, or a folder link's token hash. */
  shareToken: string;
  kind: LinkKind;
  gateStore: LinkGateStore;
  ndaStore: LinkNdaStore;
  onUpgrade: () => void;
  /**
   * The Drive is locked on this computer: what needs the account's key to
   * open or seal (turning the gate on, the lists, an NDA text made
   * elsewhere) shows a lock and unlocks first.
   */
  driveLocked?: boolean;
  /** Ask for email drawn in its row, as the side panel's Link settings does. */
  inline?: boolean;
  /** Told whether the Allow list's or the NDA's editor holds unsaved changes. */
  onDirty?: (id: string, dirty: boolean) => void;
}): LinkRule[] {
  const rules: LinkRule[] = [];
  const gate = gateStore.gate;
  if (gate?.offered) {
    rules.push({
      id: "gate",
      label: RULE_LABELS.gate,
      ...gateSummary(gate.on),
      // Turning it off needs no key; turning it on seals the (empty) lists.
      locked: driveLocked && !gate.on,
      inline,
      editor: (
        <EmailGateSettings
          shareToken={shareToken}
          kind={kind}
          onUpgrade={onUpgrade}
          layout={inline ? "row" : "list"}
          store={gateStore}
          part="switch"
        />
      ),
    });
    rules.push({
      id: "allowList",
      label: RULE_LABELS.allowList,
      ...allowListSummary(gate),
      locked: driveLocked,
      editor: (
        <EmailGateSettings
          shareToken={shareToken}
          kind={kind}
          onUpgrade={onUpgrade}
          layout="list"
          store={gateStore}
          part="lists"
          onDirtyChange={onDirty && ((d) => onDirty("allowList", d))}
        />
      ),
    });
  }

  const nda = ndaStore.nda;
  if (nda && !nda.offered && nda.passwordLink) {
    rules.push({
      id: "nda",
      label: RULE_LABELS.nda,
      on: false,
      value: NDA_PASSWORD_VALUE,
      editor: (
        <p className={`text-xs ${MUTED}`} data-testid="nda-password-reason">
          {NDA_PASSWORD_REASON}
        </p>
      ),
    });
  } else if (nda?.offered) {
    rules.push({
      id: "nda",
      label: RULE_LABELS.nda,
      ...ndaSummary(nda),
      // A text can't be written, or one made elsewhere read, until the Drive is unlocked.
      locked: driveLocked && (!nda.editable || (nda.on && nda.text === null)),
      editor: (
        <NdaSettings
          shareToken={shareToken}
          kind={kind}
          onUpgrade={onUpgrade}
          layout="list"
          store={ndaStore}
          onDirtyChange={onDirty && ((d) => onDirty("nda", d))}
        />
      ),
    });
  }
  return rules;
}

/**
 * A folder link's rules as cards, in its Insights panel: Ask for email,
 * Allow list and NDA, each where Rust says the server has it for folder
 * links (`folder_share_gates`, `folder_share_nda`). Named by the listing's
 * token hash, so they work for a link made on another device.
 */
export function FolderLinkRules({
  tokenHash,
  onUpgrade,
  onPushedChange,
  className,
}: {
  tokenHash: string;
  onUpgrade: () => void;
  onPushedChange?: (pushed: boolean) => void;
  className?: string;
}) {
  const gateStore = useLinkGate(tokenHash, "folder");
  const ndaStore = useLinkNda(tokenHash, "folder");
  const driveLocked = useDriveLocked();
  const stack = useRuleStack();
  const { unsaved, onDirty } = useUnsavedRules();
  const rules = accessRules({
    shareToken: tokenHash,
    kind: "folder",
    gateStore,
    ndaStore,
    onUpgrade,
    driveLocked,
    inline: stack !== null,
    onDirty: stack?.dirty ?? onDirty,
  });
  return <LockableRuleCards rules={rules} onPushedChange={onPushedChange} unsaved={unsaved} className={className} />;
}
