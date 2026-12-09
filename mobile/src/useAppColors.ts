import { useEffect, useState } from "react";
import { useColorScheme } from "react-native";
import {
  FIGMA_INK,
  FIGMA_INK_DARK,
  FIGMA_THEME_PRESETS,
  resolveIsDarkMode,
  type AppInkPalette,
  type AppTheme,
} from "./figmaTheme";
import { loadThemeMode, subscribeThemeMode, type AppThemeMode } from "./storage";

export { resolveIsDarkMode };

export function useAppColors(): {
  themeMode: AppThemeMode;
  isDark: boolean;
  ink: AppInkPalette;
  theme: AppTheme;
} {
  const systemScheme = useColorScheme();
  const [themeMode, setThemeMode] = useState<AppThemeMode>("light");

  useEffect(() => {
    void loadThemeMode().then(setThemeMode).catch(() => {});
    return subscribeThemeMode(setThemeMode);
  }, []);

  const isDark = resolveIsDarkMode(themeMode, systemScheme);
  const ink: AppInkPalette = isDark ? FIGMA_INK_DARK : FIGMA_INK;
  const theme: AppTheme = isDark
    ? {
        ...FIGMA_THEME_PRESETS.sharely,
        accent: "#E24C4C",
        accentStrong: "#C72D2D",
        accentText: "#FCA5A5",
        swatch: "#E24C4C",
        soft: "#2E191D",
        softBorder: "#5E272E",
        previewBg: "#231619",
      }
    : FIGMA_THEME_PRESETS.sharely;

  return { themeMode, isDark, ink, theme };
}
