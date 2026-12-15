"use client";

import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

interface SelectionToolbarSlot {
  /** Where the selection's actions are drawn: the files toolbar's own line. */
  host: HTMLElement | null;
  setHost: (host: HTMLElement | null) => void;
  /** The selection's actions are up, so the toolbar's own controls hide. */
  docked: boolean;
  setDocked: (docked: boolean) => void;
}

const SelectionToolbarContext = createContext<SelectionToolbarSlot | null>(null);

/**
 * Lets the selection's actions take the files toolbar's line while rows are
 * picked. The toolbar (`FilesPanel`) is above the table and the cards, which
 * own the actions, so they meet here.
 */
export function SelectionToolbarProvider({ children }: { children: ReactNode }) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [docked, setDocked] = useState(false);
  const slot = useMemo(() => ({ host, setHost, docked, setDocked }), [host, docked]);
  return <SelectionToolbarContext.Provider value={slot}>{children}</SelectionToolbarContext.Provider>;
}

/** The toolbar's side: `null` on a page that gives the selection no line. */
export function useSelectionToolbarSlot(): SelectionToolbarSlot | null {
  return useContext(SelectionToolbarContext);
}

/**
 * The actions' side: takes the toolbar's line while `active`. Returns the
 * slot, or `null` on a page without one, where the actions float instead.
 *
 * A layout effect, so the toolbar's controls and the selection's swap in the
 * same paint.
 */
export function useDockSelection(active: boolean): SelectionToolbarSlot | null {
  const slot = useContext(SelectionToolbarContext);
  const setDocked = slot?.setDocked;
  useLayoutEffect(() => {
    if (!active || !setDocked) return;
    setDocked(true);
    return () => setDocked(false);
  }, [active, setDocked]);
  return slot;
}
