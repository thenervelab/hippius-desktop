import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "sonner";

import type { ExcludePatternEntry } from "@/lib/types/excludePattern";

/** Message text from a Tauri IPC rejection, whatever shape it arrives in. */
function errorMessage(error: unknown, fallback: string): string {
  if (typeof error === "string") return error;
  if (error && typeof error === "object" && "message" in error) {
    const { message } = error as { message?: unknown };
    if (typeof message === "string" && message.trim()) return message;
  }
  return fallback;
}

/**
 * One drive's exclusion patterns while its editor is open: the list, the
 * pattern being typed, and adding and removing them.
 */
export function useDriveExclusions(open: boolean, label: string | undefined) {
  const [patterns, setPatterns] = useState<ExcludePatternEntry[]>([]);
  const [draft, setDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!label) return;
    setLoading(true);
    try {
      setPatterns(
        await invoke<ExcludePatternEntry[]>("list_exclude_patterns", { label }),
      );
    } catch (error) {
      toast.error(errorMessage(error, "Could not load exclusions"));
    } finally {
      setLoading(false);
    }
  }, [label]);

  useEffect(() => {
    if (open) void refresh();
  }, [open, refresh]);

  const add = async () => {
    const pattern = draft.trim();
    if (!pattern || !label || busy) return;
    setBusy(true);
    try {
      await invoke<boolean>("add_exclude_pattern", { label, pattern });
      // Reflect locally rather than refetching: the add already returned the
      // authoritative outcome, and a round trip would blank the list mid-edit.
      // A typed glob is stored as typed, so it displays as itself.
      setPatterns((current) =>
        current.some((p) => p.pattern === pattern)
          ? current
          : [...current, { pattern, display: pattern }],
      );
      setDraft("");
    } catch (error) {
      toast.error(errorMessage(error, "Could not add that pattern"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (pattern: string) => {
    if (!label || busy) return;
    setBusy(true);
    try {
      await invoke<boolean>("remove_exclude_pattern", { label, pattern });
      setPatterns((current) => current.filter((p) => p.pattern !== pattern));
    } catch (error) {
      toast.error(errorMessage(error, "Could not remove that pattern"));
    } finally {
      setBusy(false);
    }
  };

  return { patterns, draft, setDraft, loading, busy, add, remove };
}
