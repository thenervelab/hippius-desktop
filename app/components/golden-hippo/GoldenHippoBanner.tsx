"use client";

/**
 * The Golden Hippo entry points: the sidebar card, and a slim banner at the
 * top of every signed-in page while the sidebar card is not on screen (the
 * sidebar collapsed to its rail, or Settings, which has no sidebar). Each
 * only opens the dialog; what they say comes from the provider
 * (`entryView`). Outside a provider, or with nothing to say, they render
 * nothing. Ported from the Hippius Drive web app.
 */


import { GOLDEN_HIPPO_COPY, GOLDEN_HIPPO_GIFT_ART, type EntryView } from "@/lib/golden-hippo/card-view";
import { cn } from "@/lib/utils";

import { GH_CLASSES, GhIcons } from "./GoldenHippoAppUi";
import styles from "./golden-hippo.module.css";
import { useGoldenHippo } from "./GoldenHippoProvider";


export function GoldenHippoBannerView({
  entry,
  onOpen,
  onHide,
  className,
}: {
  entry: EntryView;
  onOpen: () => void;
  onHide: () => void;
  className?: string;
}) {
  const Close = GhIcons.close;
  return (
    <section
      aria-label={GOLDEN_HIPPO_COPY.eyebrow}
      data-testid="golden-hippo-banner"
      data-kind={entry.kind}
      className={cn(styles.banner, entry.quiet && styles.quiet, entry.quiet && GH_CLASSES.quiet, className)}
    >
      {entry.quiet ? null : <img src={GOLDEN_HIPPO_GIFT_ART} alt="" width={66} height={38} className={styles.bannerArt} />}
      <div className={styles.bannerText}>
        <span className={styles.bannerTitle}>{entry.title}</span>
        {entry.line ? <span className={styles.bannerLine}>{entry.line}</span> : null}
      </div>
      <button type="button" className={styles.bannerButton} onClick={onOpen}>
        {entry.cta}
      </button>
      <button
        type="button"
        className={styles.bannerClose}
        aria-label={GOLDEN_HIPPO_COPY.hide}
        title={GOLDEN_HIPPO_COPY.hide}
        onClick={onHide}
      >
        <Close aria-hidden />
      </button>
    </section>
  );
}

/** The banner, from the provider. */
export default function GoldenHippoBanner({ className }: { className?: string }) {
  const hippo = useGoldenHippo();
  if (!hippo) return null;
  if (!hippo.entry) return null;
  return (
    <GoldenHippoBannerView
      entry={hippo.entry}
      onOpen={hippo.entry.action === "upload" ? hippo.upload : hippo.openDialog}
      onHide={hippo.hideEntry}
      className={className}
    />
  );
}

export function GoldenHippoSidebarCardView({
  entry,
  onOpen,
  onHide,
  className,
}: {
  entry: EntryView;
  onOpen: () => void;
  onHide: () => void;
  className?: string;
}) {
  const Close = GhIcons.close;
  const Arrow = GhIcons.arrow;
  return (
    <section
      aria-label={GOLDEN_HIPPO_COPY.eyebrow}
      data-testid="golden-hippo-sidebar-card"
      data-kind={entry.kind}
      className={cn(styles.side, GH_CLASSES.side, className)}
    >
      <div className="relative">
        <img src={GOLDEN_HIPPO_GIFT_ART} alt="" width={201} height={116} className={styles.sideArt} />
        <button
          type="button"
          className={styles.artClose}
          aria-label={GOLDEN_HIPPO_COPY.hide}
          title={GOLDEN_HIPPO_COPY.hide}
          onClick={onHide}
        >
          <Close aria-hidden />
        </button>
      </div>
      <div className={styles.sideText}>
        <span className={cn(styles.sideTitle, GH_CLASSES.sideTitle)}>{entry.sidebarTitle}</span>
        {entry.sidebarLine ? <p className={cn(styles.sideLine, GH_CLASSES.sideLine)}>{entry.sidebarLine}</p> : null}
      </div>
      <button type="button" className={cn(styles.sideLink, GH_CLASSES.sideLink)} onClick={onOpen}>
        {entry.cta}
        <Arrow aria-hidden />
      </button>
    </section>
  );
}

/** The sidebar card, from the provider. */
export function GoldenHippoSidebarCard({ className }: { className?: string }) {
  const hippo = useGoldenHippo();
  if (!hippo?.entry) return null;
  return (
    <GoldenHippoSidebarCardView
      entry={hippo.entry}
      onOpen={hippo.entry.action === "upload" ? hippo.upload : hippo.openDialog}
      onHide={hippo.hideEntry}
      className={className}
    />
  );
}
