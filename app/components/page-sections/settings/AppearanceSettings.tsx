"use client";

import { Palette } from "lucide-react";

import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { THEME_OPTIONS, type ThemePreference } from "@/lib/theme";
import { useAppTheme } from "@/lib/theme-context";
import { SettingGroup } from "./SettingRow";

/**
 * Light, Dark or the system's choice (app/lib/theme.ts), the same preference
 * as the account menu's. It applies as soon as it is picked, so the choice
 * explains itself and has no line of its own.
 */
export default function AppearanceSettings() {
  const { isLoaded, themePreference, setThemePreference } = useAppTheme();

  return (
    <SettingGroup label="Theme" icon={<Palette aria-hidden strokeWidth={1.5} />}>
      <SegmentedControl<ThemePreference>
        ariaLabel="Theme preference"
        disabled={!isLoaded}
        onChange={setThemePreference}
        options={THEME_OPTIONS}
        value={isLoaded ? themePreference : null}
      />
    </SettingGroup>
  );
}
