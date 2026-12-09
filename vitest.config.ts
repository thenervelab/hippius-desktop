import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./vitest.setup.ts"],
    // Above the 5 s `asyncUtilTimeout` in vitest.setup.ts, so a slow
    // findBy/waitFor fails with its own message instead of a bare timeout.
    testTimeout: 15000,
    coverage: {
      // NO global threshold on purpose: most .tsx files are presentational and
      // their risky logic lives in Rust, so a global floor would only pressure
      // mock-tautology tests. Instead we ratchet per-scope floors on the four
      // logic-bearing directories (the data-projection layer history shows
      // breaking on feature additions). The floors below are set ~1 point under
      // the measured coverage at the time of writing — they LOCK the current
      // level (a regression that drops a scope below its floor fails
      // `pnpm test:coverage`, which CI runs) and are meant to be ratcheted UP as
      // coverage grows, never down. Caveat: these are aggregate-per-scope, so a
      // single new untested file in a large scope (utils/hooks) may not move the
      // number enough to trip — they catch real regressions and set the ratchet
      // baseline, not every individual gap. Re-measure with
      // `pnpm test:coverage` before raising a floor.
      provider: "v8",
      reportsDirectory: "./coverage",
      reporter: ["text-summary", "html"],
      include: ["app/**/*.{ts,tsx}"],
      exclude: [
        "app/**/__tests__/**",
        "app/**/*.test.{ts,tsx}",
        "app/**/*.d.ts",
        "app/lib/test-utils/**",
        "app/lib/chat/testing/**",
        "app/lib/chat/crypto/testing/**",
        "app/e2e/**",
      ],
      thresholds: {
        // Re-measured on vitest 4, which changed how v8 coverage is counted
        // (it remaps through the source AST). The same tests read lower under it (utils branches 87 -> 74.9, hooks branches
        // 74 -> 52.7, hooks functions 63 -> 53.5, upload-feed 96 -> 93.7/95.9),
        // so the floors below that moved were reset to about one point under
        // the new reading. Ratchet up from here as before.
        // Branches: 84 → 87 with the spreadsheet-preview parsers. Their first
        // cut measured 84.x locally but 77.7 in CI, because the suite covering
        // the ExcelJS path was `skipIf`-ed on a sample file that existed on one
        // machine — a floor can only hold if every test that props it up runs
        // everywhere, so that fixture is now generated in-process.
        "app/lib/utils/**": { statements: 33, branches: 73, functions: 49, lines: 33 },
        "app/lib/upload-feed/**": { statements: 92, branches: 78, functions: 95, lines: 94 },
        "app/lib/tray/**": { statements: 82, branches: 83, functions: 65, lines: 82 },
        // History: 35 → 32 by P1-9 (removing ~1000 lines of dead tray-menu code
        // shrank the covered-line count the old floor was propped up by), then
        // ratcheted back UP to 33 by P1-5 after adding direct tests for the
        // `useSyncSnapshot` data-projection layer (the `actionableSyncFilesAtom`
        // selector + the seed-vs-live race guard). Floors sit ~1 point under the
        // measured 33.7/75.6/64.2/33.7 — ratchet UP from here, never down.
        "app/lib/hooks/**": { statements: 33, branches: 51, functions: 52, lines: 33 },
      },
    },
  },
  resolve: {
    alias: {
      "@/components": path.resolve(__dirname, "app/components"),
      "@/lib": path.resolve(__dirname, "app/lib"),
      "@/services": path.resolve(__dirname, "app/lib/services"),
      "@/app": path.resolve(__dirname, "app"),
    },
  },
});
