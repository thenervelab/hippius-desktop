import type { useBarTooltip } from "@/app/components/capture/BarTooltip";

/**
 * Marks what has a tooltip (or, the picture, a hover face) on the card; the
 * value is its key. The card is never key, so its webview gets no hover on
 * macOS: the element under Rust's pointer is found by this mark instead.
 */
export const CARD_TIP = "data-card-tip";

/** Marks one element under `key` and names it `label` in the bar's tooltip. */
export function cardTips(tipProps: ReturnType<typeof useBarTooltip>["tipProps"]) {
  return (key: string, label: string) => ({ [CARD_TIP]: key, ...tipProps(key, { label }) });
}

export type CardTip = ReturnType<typeof cardTips>;
