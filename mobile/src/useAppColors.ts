import { useEffect, useState } from "react";
import { useColorScheme } from "react-native";
import { FIGMA_INK, FIGMA_INK_DARK, FIGMA_THEME_PRESETS } from "./figmaTheme";
import { loadThemeMode, subscribeThemeMode, type AppThemeMode } from "./storage";

export function resolveIsDarkMode(
  mode: AppThemeMode,
  systemScheme: "light" | "dark" | null | undefined,
): boolean {
  if (mode === "dark") return true;
  if (mode === "light" || mode === "white" || mode === "cream") return false;
  return systemScheme === "dark";
}

export function useAppColors() {
  const systemScheme = useColorScheme();
  const [themeMode, setThemeMode] = useState<AppThemeMode>("system");

  useEffect(() => {
    void loadThemeMode().then(setThemeMode).catch(() => {});
    return subscribeThemeMode(setThemeMode);
  }, []);

  const isDark = resolveIsDarkMode(themeMode, systemScheme);
  const ink = isDark ? FIGMA_INK_DARK : FIGMA_INK;
  const theme = isDark
    ? {
        ...FIGMA_THEME_PRESETS.sharely,
        accent: "#E04848",
        accentStrong: "#C72D2D",
        accentText: "#F87171",
        swatch: "#E04848",
        soft: "#2A181B",
        softBorder: "#5A262C",
        previewBg: "#231619",
      }
    : FIGMA_THEME_PRESETS.sharely;

  return { themeMode, isDark, ink, theme };
}
