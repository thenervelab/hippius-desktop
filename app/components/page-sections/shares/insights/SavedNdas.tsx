"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { toast } from "sonner";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  listSavedNdas,
  removeSavedNda,
  renameSavedNda,
  saveSavedNda,
  type SavedNda,
  type SavedNdas,
} from "@/app/lib/tauri/savedNdas";
import { actionErrorLine } from "./insightsView";
import { useUnlockCount } from "./useUnlockCount";

export const CHOOSE_NDA_LABEL = "Choose a saved NDA";
export const SAVE_TO_LIST_LABEL = "Save to my NDAs";
export const MANAGE_LABEL = "Manage saved NDAs";

export const QUIET_BUTTON = cn(
  "inline-flex items-center gap-1 rounded text-xs font-medium text-grey-30 hover:text-grey-10",
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-50 disabled:opacity-50",
  "dark:text-grey-dark-700 dark:hover:text-white",
);
const MENU_ITEM = cn(
  "cursor-pointer rounded-md px-2 py-1.5 text-xs text-grey-10 outline-none",
  "hover:bg-grey-90 focus:bg-grey-90 dark:text-white dark:hover:bg-white/5 dark:focus:bg-white/5",
);
const INPUT = cn(
  "h-7 min-w-0 flex-1 rounded-md border px-2 text-xs outline-none",
  "border-grey-80 bg-white text-grey-10 focus:border-primary-50",
  "dark:border-[#494949] dark:bg-[#1f1f1f] dark:text-grey-dark-800",
);

/** Rust's sentence for a refusal it worded, else a line naming what failed. */
function failure(doing: string, err: unknown): string {
  const e = err as { kind?: unknown; message?: unknown } | null;
  if (e?.kind === "Validation" && typeof e.message === "string") return e.message;
  return actionErrorLine(doing, err, navigator.onLine);
}

/**
 * The owner's saved NDAs, read from Rust while `enabled` (the NDA editor is
 * open), and again after the Drive is unlocked. `null` until read, and when
 * the read fails: then nothing of them is drawn.
 */
export function useSavedNdas(enabled: boolean) {
  const [list, setList] = useState<SavedNdas | null>(null);
  const unlocks = useUnlockCount();
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    Promise.resolve()
      .then(() => listSavedNdas())
      .then((l) => alive && setList(l))
      .catch(() => alive && setList(null));
    return () => {
      alive = false;
    };
  }, [enabled, unlocks]);

  /** Saves `text` and returns the entry; shows why when it can't. */
  const save = useCallback(async (text: string, id: string | null, title: string | null) => {
    try {
      const { saved, list: next } = await saveSavedNda(text, id, title);
      setList(next);
      toast.success("Saved to your NDAs");
      return saved;
    } catch (err) {
      toast.error(failure("save it to your NDAs", err));
      return null;
    }
  }, []);

  const rename = useCallback(async (id: string, title: string) => {
    try {
      setList(await renameSavedNda(id, title));
      return true;
    } catch (err) {
      toast.error(failure("rename it", err));
      return false;
    }
  }, []);

  const remove = useCallback(async (id: string) => {
    try {
      setList(await removeSavedNda(id));
      return true;
    } catch (err) {
      toast.error(failure("delete it", err));
      return false;
    }
  }, []);

  const usable = list?.offered === true && list.open;
  return { ndas: usable ? list.ndas : [], usable, save, rename, remove };
}

export type SavedNdasStore = ReturnType<typeof useSavedNdas>;

/**
 * "Choose a saved NDA": the saved texts, newest first, and a way into
 * managing them. Choosing one only fills the text box; the link keeps its
 * own copy once saved.
 */
export function SavedNdaPicker({
  ndas,
  disabled,
  onChoose,
  onManage,
}: {
  ndas: SavedNda[];
  disabled?: boolean;
  onChoose: (nda: SavedNda) => void;
  onManage: () => void;
}) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn(QUIET_BUTTON, "self-start")} disabled={disabled}>
          {CHOOSE_NDA_LABEL}
          <ChevronDown aria-hidden className="size-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="start"
        className="z-[70] w-[260px] max-w-[calc(100vw-2rem)] rounded-lg border border-grey-80 bg-white p-1 dark:border-black-300 dark:bg-black-500"
      >
        <div className="max-h-[200px] overflow-y-auto">
          {ndas.map((n) => (
            <DropdownMenuItem key={n.id} className={MENU_ITEM} onSelect={() => onChoose(n)}>
              <span className="block w-full truncate" title={n.title}>
                {n.title}
              </span>
            </DropdownMenuItem>
          ))}
        </div>
        <DropdownMenuSeparator className="my-1 h-px bg-grey-80 dark:bg-black-300" />
        <DropdownMenuItem className={MENU_ITEM} onSelect={onManage}>
          {MANAGE_LABEL}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** One saved NDA in the manager: its name, Rename and Delete, each asked in the row. */
function ManagedRow({ nda, store }: { nda: SavedNda; store: SavedNdasStore }) {
  const [mode, setMode] = useState<"idle" | "renaming" | "deleting">("idle");
  const [name, setName] = useState(nda.title);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (mode === "renaming") input.current?.select();
  }, [mode]);

  const rename = async () => {
    if (busy) return;
    if (name.trim() === nda.title) {
      setMode("idle");
      return;
    }
    setBusy(true);
    const ok = await store.rename(nda.id, name);
    setBusy(false);
    if (ok) setMode("idle");
  };

  const remove = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await store.remove(nda.id);
    setBusy(false);
    if (!ok) setMode("idle");
  };

  if (mode === "renaming") {
    return (
      <li className="flex items-center gap-2 py-1.5">
        <input
          ref={input}
          aria-label={`Name for ${nda.title}`}
          value={name}
          maxLength={80}
          disabled={busy}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") void rename();
            if (e.key === "Escape") {
              e.stopPropagation();
              setName(nda.title);
              setMode("idle");
            }
          }}
          className={INPUT}
        />
        <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={() => void rename()}>
          Save
        </button>
        <button
          type="button"
          className={QUIET_BUTTON}
          disabled={busy}
          onClick={() => {
            setName(nda.title);
            setMode("idle");
          }}
        >
          Cancel
        </button>
      </li>
    );
  }

  return (
    <li className="flex min-w-0 items-center gap-3 py-1.5">
      <span className="min-w-0 flex-1 truncate text-xs text-grey-10 dark:text-white" title={nda.title}>
        {mode === "deleting" ? `Delete "${nda.title}"?` : nda.title}
      </span>
      {mode === "deleting" ? (
        <>
          <button
            type="button"
            className={cn(QUIET_BUTTON, "text-error-50 hover:text-error-50 dark:text-error-70 dark:hover:text-error-70")}
            disabled={busy}
            onClick={() => void remove()}
          >
            Delete
          </button>
          <button type="button" className={QUIET_BUTTON} disabled={busy} onClick={() => setMode("idle")}>
            Cancel
          </button>
        </>
      ) : (
        <>
          <button
            type="button"
            aria-label={`Rename ${nda.title}`}
            className={QUIET_BUTTON}
            onClick={() => {
              setName(nda.title);
              setMode("renaming");
            }}
          >
            Rename
          </button>
          <button
            type="button"
            aria-label={`Delete ${nda.title}`}
            className={QUIET_BUTTON}
            onClick={() => setMode("deleting")}
          >
            Delete
          </button>
        </>
      )}
    </li>
  );
}

/**
 * The saved NDAs to rename or delete, in place of the picker. Changing one
 * never changes a link that already uses its text.
 */
export function SavedNdasManager({ store, onDone }: { store: SavedNdasStore; onDone: () => void }) {
  return (
    <div className="flex flex-col gap-1" data-testid="saved-ndas-manager">
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs font-medium text-grey-30 dark:text-grey-dark-700">Saved NDAs</p>
        <button type="button" className={QUIET_BUTTON} onClick={onDone}>
          Done
        </button>
      </div>
      {store.ndas.length === 0 ? (
        <p className="py-1.5 text-xs text-grey-50 dark:text-grey-dark-600">No saved NDAs</p>
      ) : (
        <ul className="max-h-[220px] divide-y divide-grey-80 overflow-y-auto dark:divide-[#494949]">
          {store.ndas.map((n) => (
            <ManagedRow key={n.id} nda={n} store={store} />
          ))}
        </ul>
      )}
    </div>
  );
}
