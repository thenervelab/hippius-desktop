/**
 * The two bands a plain striped list alternates between, where its rows are
 * not the files table's (which rounds and insets them, `fileTableStyles.ts`).
 */
export const ROW_STRIPE = {
  odd: "bg-drive-overlay",
  even: "bg-drive-canvas",
} as const;
