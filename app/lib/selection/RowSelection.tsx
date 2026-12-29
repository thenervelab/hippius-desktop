"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type RefObject,
} from "react";

import { useFileSelection } from "@/app/contexts/FileSelectionContext";
import type { FormattedUserFile } from "@/app/lib/hooks/use-user-files";

import { gridStep, keysBetween, stepKey, withoutCovered } from "./selectionSteps";
import { useDismissSelection } from "./useDismissSelection";

/** What a row or card does when it is clicked or reached with the keyboard. */
export interface RowEntry {
  /** Annotated with the folder it is in, as the selection keeps it. */
  file: FormattedUserFile;
  /** Adds it to the selection or takes it out (Cmd or Ctrl and a click). */
  toggle: () => void;
  open: () => void;
  /** F2. Left out where the row cannot be renamed. */
  rename?: () => void;
  /** It can be picked: not a whole drive, not on its way out. */
  selectable: boolean;
}

type EntryRef = RefObject<RowEntry>;

interface RowSelectionApi {
  register: (key: string, entry: EntryRef) => () => void;
  /** A click on a row: alone, up to it with Shift, or in and out with Cmd or Ctrl. */
  click: (event: Pick<MouseEvent, "shiftKey" | "metaKey" | "ctrlKey">, key: string) => void;
  open: (key: string) => void;
}

const RowSelectionContext = createContext<RowSelectionApi | null>(null);

/** A row's own control, whose click, double click and keys are its own. */
const CONTROL = "button, a, input, [role='button'], .action-menu-area, .folder-expander-area";
const NAME = "[data-row-name]";

const ownControl = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;
  const control = target.closest(CONTROL);
  return control !== null && !control.matches(NAME);
};

/**
 * The basic file manager's model for a list or a grid of files, the same as
 * the Drive web app's: a click picks, a click on the name or a double click
 * opens, Cmd or Ctrl adds, Shift takes everything in between, the arrow keys
 * move and Shift extends, Enter opens, F2 renames, Cmd or Ctrl and A takes all,
 * and Escape or a click on the empty page lets go.
 *
 * Rows say what they are with `useSelectableRow`; their order is the page's.
 * The row the arrow keys are on has a ring; a click, also one with Shift or
 * Cmd held, shows the selection alone (`[data-row-keys]` in globals.css).
 *
 * A row that leaves the list (its folder folded, the next page, a file that is
 * gone) leaves the selection too, so nothing out of sight is ever acted on.
 */
export function RowSelectionArea({
  layout = "list",
  className,
  children,
}: {
  layout?: "list" | "grid";
  className?: string;
  children: ReactNode;
}) {
  const areaRef = useRef<HTMLDivElement>(null);
  const rows = useRef(new Map<string, EntryRef>());
  const anchor = useRef<string | null>(null);
  const cursor = useRef<string | null>(null);
  const { selectedFiles, replaceSelection, clearSelection, keepShown } = useFileSelection();
  const hasSelection = selectedFiles.length > 0;

  // After the whole change is on screen: a row drawn anew leaves and comes
  // back within it.
  const checking = useRef(false);
  const dropHidden = useCallback(() => {
    if (checking.current) return;
    checking.current = true;
    queueMicrotask(() => {
      checking.current = false;
      if (areaRef.current) keepShown((key) => rows.current.has(key));
    });
  }, [keepShown]);
  // What was picked in a list this one replaces.
  useEffect(dropHidden, [dropHidden]);

  const elements = useCallback(
    () => Array.from(areaRef.current?.querySelectorAll<HTMLElement>("[data-row-key]") ?? []),
    [],
  );

  const pick = useCallback(
    (keys: readonly string[]) => {
      const files = keys.flatMap((key) => {
        const entry = rows.current.get(key)?.current;
        return entry?.selectable ? [entry.file] : [];
      });
      replaceSelection(withoutCovered(files));
    },
    [replaceSelection],
  );

  const api = useMemo<RowSelectionApi>(
    () => ({
      register: (key, entry) => {
        rows.current.set(key, entry);
        return () => {
          if (rows.current.get(key) !== entry) return;
          rows.current.delete(key);
          dropHidden();
        };
      },
      click: (event, key) => {
        const entry = rows.current.get(key)?.current;
        if (!entry?.selectable) return;
        cursor.current = key;
        if (event.shiftKey) {
          // The anchor stays, so clicking back towards it makes it smaller.
          pick(keysBetween(elements().map((el) => el.dataset.rowKey ?? ""), anchor.current, key));
          anchor.current ??= key;
          return;
        }
        anchor.current = key;
        if (event.metaKey || event.ctrlKey) entry.toggle();
        else pick([key]);
      },
      open: (key) => rows.current.get(key)?.current?.open(),
    }),
    [elements, pick, dropHidden],
  );

  const letGo = useCallback(() => {
    anchor.current = null;
    cursor.current = null;
    clearSelection();
  }, [clearSelection]);
  useDismissSelection(hasSelection, letGo);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      // A field, a menu or a dialog has the keys, or something else on the page has them.
      if (target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="menu"]')) return;
      if (document.querySelector('[role="dialog"], [role="menu"]')) return;
      const inArea = Boolean(target && areaRef.current?.contains(target));
      if (!inArea && target !== document.body) return;

      const command = event.metaKey || event.ctrlKey;
      if (event.key === "Escape") {
        if (!hasSelection) return;
        event.preventDefault();
        letGo();
        return;
      }
      if (command && event.key.toLowerCase() === "a") {
        event.preventDefault();
        pick(elements().map((el) => el.dataset.rowKey ?? ""));
        return;
      }

      const step =
        event.key === "Home"
          ? -Infinity
          : event.key === "End"
            ? Infinity
            : layout === "grid"
              ? gridStep(event.key, columnsOf(elements()))
              : event.key === "ArrowDown"
                ? 1
                : event.key === "ArrowUp"
                  ? -1
                  : 0;
      if (step !== 0) {
        if (command) return;
        const shown = elements();
        const order = shown.map((el) => el.dataset.rowKey ?? "");
        const next = stepKey(order, cursor.current, step);
        if (!next) return;
        event.preventDefault();
        cursor.current = next;
        const row = shown[order.indexOf(next)];
        areaRef.current?.setAttribute("data-row-keys", "");
        row.focus({ preventScroll: true });
        row.scrollIntoView({ block: "nearest" });
        if (event.shiftKey) {
          pick(keysBetween(order, anchor.current, next));
          anchor.current ??= next;
        } else {
          anchor.current = next;
          pick([next]);
        }
        return;
      }

      if (command || event.shiftKey || ownControl(target)) return;
      // Space on a focused row is the browser's "scroll the page", which
      // jumped the list from under the row. Taken here; a control inside the
      // row (`ownControl`) keeps its own Space.
      if (event.key === " " && inArea && target?.closest("[data-row-key]")) {
        event.preventDefault();
        return;
      }
      const entry = cursor.current ? rows.current.get(cursor.current)?.current : undefined;
      if (!entry) return;
      // On the name itself Enter is the name's own click.
      if (event.key === "Enter" && !target?.closest(NAME)) {
        event.preventDefault();
        entry.open();
      } else if (event.key === "F2" && entry.rename) {
        event.preventDefault();
        entry.rename();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [elements, hasSelection, layout, letGo, pick]);

  return (
    <RowSelectionContext.Provider value={api}>
      <div
        ref={areaRef}
        className={className}
        onPointerDown={() => areaRef.current?.removeAttribute("data-row-keys")}
        onMouseDown={keepTextUnmarked}
      >
        {children}
      </div>
    </RowSelectionContext.Provider>
  );
}

/**
 * A Shift click marks the text from the last click to this one, and a double
 * click the word under it, both painted on the press. Here they pick and open.
 */
function keepTextUnmarked(event: ReactMouseEvent) {
  if (!event.shiftKey && event.detail < 2) return;
  if ((event.target as Element).closest?.('input, textarea, [contenteditable="true"]')) return;
  event.preventDefault();
}

/** How many cards are on the first line. */
function columnsOf(cards: readonly HTMLElement[]): number {
  const top = cards[0]?.getBoundingClientRect().top;
  const wrapped = cards.findIndex((card) => card.getBoundingClientRect().top !== top);
  return wrapped < 0 ? cards.length : wrapped;
}

/**
 * Makes an element a row of the area around it. Spread the result on it, after
 * any handlers of its own. `key` must be the row's `selectionKey`.
 */
export function useSelectableRow(key: string, entry: RowEntry) {
  const api = useContext(RowSelectionContext);
  // The newest, whenever it is used: a row is memoized and renders rarely.
  const latest = useRef(entry);
  latest.current = entry;
  useEffect(() => api?.register(key, latest), [api, key]);
  return {
    "data-row-key": key,
    onClick: (event: ReactMouseEvent) => {
      if (!ownControl(event.target)) api?.click(event, key);
    },
    onDoubleClick: (event: ReactMouseEvent) => {
      if (ownControl(event.target) || (event.target as Element).closest?.(NAME)) return;
      api?.open(key);
    },
  };
}
