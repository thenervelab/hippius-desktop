"use client";

/**
 * The Golden Hippo dialog as drawn, for one view at a time, in one of two
 * forms: the small panel (the gift art, a title, a line and one action: an
 * invitation to unwrap, a lock, a note) and the design board, full screen
 * (the scratch card in its frame, the words and the prize step under it).
 * No calls: the provider decides the view and passes the handlers (`inline`
 * draws it in the page instead of over it, with the card in a plain stage,
 * for tests). Ported from the Hippius Drive web app; the desktop links a
 * prize email in the browser, so the in-dialog email form is not here.
 *
 * Esc and the X close either (a click on the scrim closes the panel); focus
 * stays inside while it is open and goes back to what opened it (Radix
 * Dialog).
 */


import * as Dialog from "@radix-ui/react-dialog";
import type { ReactNode } from "react";

import { GOLDEN_HIPPO_COPY, GOLDEN_HIPPO_GIFT_ART, type DialogAction, type DialogView } from "@/lib/golden-hippo/card-view";
import { cn } from "@/lib/utils";

import FoilCard from "./FoilCard";
import { GH_CLASSES, GhButton, GhDismissButton, GhExternalLinkButton, GhIcons } from "./GoldenHippoAppUi";
import styles from "./golden-hippo.module.css";

export const ACTION_LABELS: Record<DialogAction, string> = {
  unwrap: GOLDEN_HIPPO_COPY.unwrap,
  "add-email": GOLDEN_HIPPO_COPY.addEmail,
  upload: GOLDEN_HIPPO_COPY.uploadFile,
  "prize-email": GOLDEN_HIPPO_COPY.addEmail,
  "retry-unwrap": GOLDEN_HIPPO_COPY.tryAgain,
  "retry-load": GOLDEN_HIPPO_COPY.tryAgain,
  recheck: GOLDEN_HIPPO_COPY.checkAgain,
  done: GOLDEN_HIPPO_COPY.done,
};

const PILL_TONES = { pending: styles.pillPending, good: styles.pillGood, bad: styles.pillBad } as const;

export interface GoldenHippoDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Where focus goes once it closes (Radix restores it to what opened it unless this prevents that). */
  onCloseAutoFocus?: (event: Event) => void;
  view: DialogView;
  busy?: boolean;
  reducedMotion?: boolean;
  /** The player's email or name, for the back of the card. */
  player?: string | null;
  /** Something beside the eyebrow. */
  badge?: ReactNode;
  /** Remounts the card (a gift opened elsewhere arrives revealed). */
  stageKey?: string;
  onAction?: (action: DialogAction) => void;
  /** The card asks to unwrap (scratched enough, or Reveal). */
  onUnwrap?: () => void;
  onRevealed?: () => void;
  /** Draw it in the page, not over it (tests). */
  inline?: boolean;
  /** A win could ask this player for an email (no verified one, or a private relay): keep room for the form. */
  mayAskEmail?: boolean;
}

export default function GoldenHippoDialog(props: GoldenHippoDialogProps) {
  const { open, onOpenChange, inline = false } = props;
  const panel = props.view.layout === "panel";
  const Body = panel ? PanelBody : DialogBody;
  if (inline) {
    return (
      <div
        role="group"
        aria-label={props.view.title}
        className={cn(
          panel ? styles.inlinePanel : styles.inline,
          panel ? GH_CLASSES.intro : GH_CLASSES.dialog,
        )}
      >
        <Body {...props} inline />
      </div>
    );
  }
  if (!panel) {
    // Unwrap opens the design board full screen: the card's frame, its rays
    // and sparkle across the whole screen, the words under the card.
    return (
      <Dialog.Root open={open} onOpenChange={onOpenChange}>
        <Dialog.Portal>
          <Dialog.Content
            className={styles.boardDialog}
            aria-describedby={undefined}
            data-testid="golden-hippo-dialog-frame"
            data-layout="card"
            onCloseAutoFocus={props.onCloseAutoFocus}
          >
            <DialogBody {...props} />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    );
  }
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.scrim} />
        <Dialog.Content
          className={cn(styles.panel, GH_CLASSES.intro)}
          aria-describedby={undefined}
          data-testid="golden-hippo-dialog-frame"
          data-layout={props.view.layout}
          onCloseAutoFocus={props.onCloseAutoFocus}
        >
          <Body {...props} />
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The small panel: the gift art, a title, a line, one action and Close. */
function PanelBody({ view, busy = false, onAction, onOpenChange, inline = false }: GoldenHippoDialogProps) {
  const Title = inline ? "h2" : Dialog.Title;
  const primary = view.primary;
  return (
    <div data-testid="golden-hippo-dialog" data-screen={view.screen} data-layout="panel" className={styles.panelInner}>
      <div className={styles.panelArt}>
        <img src={GOLDEN_HIPPO_GIFT_ART} alt="" width={338} height={168} />
        {/* A pointer shortcut: the Close button under the actions (and Esc) is the way out from the keyboard. */}
        <button
          type="button"
          className={styles.artClose}
          aria-hidden
          tabIndex={-1}
          title={GOLDEN_HIPPO_COPY.close}
          onClick={() => onOpenChange(false)}
        >
          <GhIcons.close aria-hidden />
        </button>
      </div>
      <div className={styles.panelBody}>
        <div className="flex flex-col gap-0.5">
          <Title className={GH_CLASSES.introTitle}>{view.title}</Title>
          {view.lines.map((line) => (
            <p
              key={line}
              className={cn(GH_CLASSES.introLine, view.screen === "ready" && styles.introLineNarrow)}
              data-testid="golden-hippo-line"
            >
              {line}
            </p>
          ))}
        </div>
        <div className="flex flex-col gap-1">
          {primary ? (
            <GhButton
              className={styles.panelPrimary}
              onClick={() => onAction?.(primary)}
              disabled={busy && primary !== "done"}
              loading={busy && (primary === "retry-load" || primary === "recheck")}
            >
              {ACTION_LABELS[primary]}
            </GhButton>
          ) : null}
          {primary !== "done" ? (
            <button type="button" className={cn(styles.panelClose, GH_CLASSES.introClose)} onClick={() => onOpenChange(false)}>
              {GOLDEN_HIPPO_COPY.closePanel}
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** In the plain inline stage: room under the card for the caption and the prize step, in pixels. */
const STAGE_ROOM = 230;
/** On the board: the caption, a status (Confirming and its line), the next gift and Share on X. */
const BOARD_ROOM = 176;
/** On the board, for a player a win could ask for an email: the email step and its form too. */
const BOARD_ROOM_EMAIL = 272;

/** The card: the scratch card, the words under it, the prize step. On the board, or inline (tests). */
function DialogBody({
  view,
  busy = false,
  reducedMotion = false,
  player = null,
  badge,
  stageKey,
  onAction,
  onUnwrap,
  onRevealed,
  onOpenChange,
  inline = false,
  mayAskEmail = false,
}: GoldenHippoDialogProps) {
  // The board has its own close: no Done there.
  const action = view.primary === "done" && !inline ? null : view.primary;
  const eyebrow = (
    <div className="flex flex-wrap items-center gap-2">
      <span className={GH_CLASSES.eyebrow}>{view.eyebrow}</span>
      {badge}
    </div>
  );

  const prizeStep = (
    <div className={styles.dbody}>
      <div aria-live="polite" aria-atomic="true" className="flex flex-col gap-3 empty:hidden">
        {view.pill ? (
          <span className={cn(styles.pill, PILL_TONES[view.pill.tone])} data-testid="golden-hippo-pill">
            {view.pill.label}
          </span>
        ) : null}
        {view.lines.map((line) => (
          <p key={line} className={GH_CLASSES.line} data-testid="golden-hippo-line">
            {line}
          </p>
        ))}
      </div>

      {action || view.share ? (
        <div className={styles.dacts}>
          {action ? (
            <GhButton
              onClick={() => onAction?.(action)}
              disabled={busy && action !== "done"}
              loading={busy && action === "retry-load"}
            >
              {ACTION_LABELS[action]}
            </GhButton>
          ) : null}
          {view.share ? (
            <GhExternalLinkButton href={view.share} testId="golden-hippo-share">
              {GOLDEN_HIPPO_COPY.shareOnX}
            </GhExternalLinkButton>
          ) : null}
        </div>
      ) : null}
    </div>
  );

  return (
    <div
      data-testid="golden-hippo-dialog"
      data-screen={view.screen}
      data-layout="card"
      className={cn(styles.dcol, !inline && styles.boardCol, GH_CLASSES.board)}
    >
      {inline ? (
        <div className={styles.dhead}>
          <div className={styles.dheadText}>
            {eyebrow}
            {/* The card and its caption carry the hippo's result; the heading stays for screen readers. */}
            <h2 className={cn(view.face === "revealed" ? "sr-only" : "mt-1", GH_CLASSES.dialogTitle)}>{view.title}</h2>
          </div>
        </div>
      ) : (
        <Dialog.Title className="sr-only">{view.title}</Dialog.Title>
      )}

      <FoilCard
        key={stageKey}
        view={view}
        player={player}
        reducedMotion={reducedMotion}
        onUnwrap={onUnwrap}
        onRevealed={onRevealed}
        flat={inline}
        bottomRoom={inline ? STAGE_ROOM : mayAskEmail ? BOARD_ROOM_EMAIL : BOARD_ROOM}
        footer={prizeStep}
        board={!inline}
        head={inline ? undefined : eyebrow}
        corner={inline ? undefined : <GhDismissButton label={GOLDEN_HIPPO_COPY.close} onClick={() => onOpenChange(false)} />}
      />
    </div>
  );
}
