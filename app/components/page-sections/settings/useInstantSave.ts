import { useCallback, useRef, useState } from "react";

/**
 * Switches that save as they change. A change shows at once and is sent;
 * one made while another is on its way waits for it, so the last one made is
 * the last one saved. A refused save puts back what is saved and calls
 * `onFailed`.
 *
 * `saved` is what is stored, or null until it has been read: nothing can be
 * changed before then, so a save never sends values nobody read. `save` must
 * leave the new `saved` in place before it answers.
 */
export function useInstantSave<T extends object>(
  saved: T | null,
  save: (next: T) => Promise<void>,
  onFailed: (error: unknown) => void,
): { shown: T | null; change: (patch: Partial<T>) => void } {
  const [draft, setDraft] = useState<T | null>(null);
  const draftRef = useRef<T | null>(null);
  const sending = useRef(false);
  const latest = useRef({ save, onFailed });
  latest.current = { save, onFailed };

  const change = useCallback(
    (patch: Partial<T>) => {
      const from = draftRef.current ?? saved;
      if (!from) return;
      draftRef.current = { ...from, ...patch };
      setDraft(draftRef.current);
      if (sending.current) return;
      sending.current = true;
      void (async () => {
        try {
          let sent: T | null = null;
          while (draftRef.current && draftRef.current !== sent) {
            sent = draftRef.current;
            await latest.current.save(sent);
          }
        } catch (error) {
          latest.current.onFailed(error);
        } finally {
          sending.current = false;
          draftRef.current = null;
          setDraft(null);
        }
      })();
    },
    [saved],
  );

  return { shown: draft ?? saved, change };
}
