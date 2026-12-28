"use client";

import { useCallback, useEffect, useState } from "react";

import {
  getViewModePreference,
  saveViewModePreference,
} from "@/lib/utils/userPreferencesDb";

/** List or cards, remembered across sessions. */
export function useDriveViewMode() {
  const [viewMode, setViewMode] = useState<"list" | "card">("list");

  // Load user's view mode preference on component mount
  useEffect(() => {
    async function loadViewModePreference() {
      const savedViewMode = await getViewModePreference();
      setViewMode(savedViewMode);
    }
    loadViewModePreference();
  }, []);

  // Update view mode and save preference
  const handleViewModeChange = useCallback((mode: "list" | "card") => {
    setViewMode(mode);
    saveViewModePreference(mode);
  }, []);

  return { viewMode, handleViewModeChange };
}
