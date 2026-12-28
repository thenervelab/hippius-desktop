"use client";

import { useCallback, useEffect, useLayoutEffect, useState } from "react";

import {
  getViewModePreference,
  saveViewModePreference,
} from "@/lib/utils/userPreferencesDb";

type ViewMode = "list" | "card";

/**
 * A copy of the saved choice that can be read before the first paint. The
 * saved preference is in Rust's database, which answers after the page has
 * drawn, so a cards reader saw the list flash first on every visit. This copy
 * is only a head start: the database stays the source and corrects it.
 */
export const VIEW_MODE_CACHE_KEY = "drive-view-mode";

export function readCachedViewMode(): ViewMode | null {
  try {
    const value = window.localStorage.getItem(VIEW_MODE_CACHE_KEY);
    return value === "list" || value === "card" ? value : null;
  } catch {
    // Blocked storage: no head start, the database answers as before.
    return null;
  }
}

function writeCachedViewMode(mode: ViewMode) {
  try {
    window.localStorage.setItem(VIEW_MODE_CACHE_KEY, mode);
  } catch {
    // Blocked storage: nothing to keep.
  }
}

/** List or cards, remembered across sessions. */
export function useDriveViewMode() {
  const [viewMode, setViewMode] = useState<ViewMode>("list");

  // The head start, before the first paint. A layout effect rather than the
  // state's first value, so the static export's prerender and the first
  // client render agree.
  useLayoutEffect(() => {
    const cached = readCachedViewMode();
    if (cached) setViewMode(cached);
  }, []);

  // The saved preference, which wins over the head start.
  useEffect(() => {
    let live = true;
    void getViewModePreference().then((saved) => {
      if (!live) return;
      setViewMode(saved);
      writeCachedViewMode(saved);
    });
    return () => {
      live = false;
    };
  }, []);

  // Update view mode and save preference
  const handleViewModeChange = useCallback((mode: ViewMode) => {
    setViewMode(mode);
    writeCachedViewMode(mode);
    saveViewModePreference(mode);
  }, []);

  return { viewMode, handleViewModeChange };
}
