/**
 * The z-index scale's layer names, lowest first. The values are the `--z-*`
 * variables in app/globals.css; tailwind.config.ts turns each into a
 * class (`z-dialog`, `z-sheet`), and `cn()` knows them as z-index classes.
 */
export const Z_LAYERS = [
  "media-backdrop",
  "sheet-lowered-backdrop",
  "sheet-lowered",
  "chrome",
  "backdrop",
  "dialog",
  "float",
  "raised",
  "raised-above",
  "raised-top",
  "capture-countdown",
  "capture-area",
  "header",
  "header-backdrop",
  "header-menu",
  "chart-menu",
  "chart-tooltip",
  "editor",
  "editor-backdrop",
  "editor-dialog",
  "editor-menu",
  "sheet-backdrop",
  "sheet",
  "sheet-menu",
  "support-backdrop",
  "support",
  "top",
] as const;
