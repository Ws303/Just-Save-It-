export type FigmaAccentThemeId = "sharely";

export interface FigmaAccentTheme {
  id: FigmaAccentThemeId;
  name: string;
  subtitle: string;
  subtitleEn: string;
  accent: string;
  accentStrong: string;
  accentText: string;
  swatch: string;
  soft: string;
  softBorder: string;
  previewBg: string;
}

export const FIGMA_THEME_PRESETS: Record<FigmaAccentThemeId, FigmaAccentTheme> = {
  sharely: {
    id: "sharely",
    name: "Sherlink",
    subtitle: "ธีมมาตรฐาน",
    subtitleEn: "Default theme",
    accent: "#C72D2D",
    accentStrong: "#BE1429",
    accentText: "#A81C1C",
    swatch: "#C52732",
    soft: "#FCF0F0",
    softBorder: "#F3D2D7",
    previewBg: "#FDF0F1",
  },
};

export const FIGMA_THEME_OPTIONS: FigmaAccentTheme[] = [
  FIGMA_THEME_PRESETS.sharely,
];

export const APPEARANCE_MODE_OPTIONS = [
  {
    id: "light" as const,
    name: "Light Mode",
    subtitle: "เหมาะสำหรับเวลากลางวัน",
    subtitleEn: "Best for daytime",
    swatch: "#C52732",
    softBg: "#FDF0F1",
  },
  {
    id: "dark" as const,
    name: "Dark Mode",
    subtitle: "เหมาะสำหรับเวลากลางคืน",
    subtitleEn: "Best for nighttime",
    swatch: "#000000",
    softBg: "#FCEEF7",
  },
];

export function getFigmaTheme(_id?: string | null): FigmaAccentTheme {
  return FIGMA_THEME_PRESETS.sharely;
}

export const FIGMA_INK = {
  bgApp: "#FFFFFF",
  bgCard: "#FFFFFF",
  bgElevated: "#FFFFFF",
  bgInput: "#F9FAFB",
  bgMuted: "#F6F6F6",
  bgChip: "#EEEEEE",
  bgThumb: "#E3E3E3",
  bgCreamLogin: "#FFF8EE",
  inkPrimary: "#233642",
  inkStrong: "#222222",
  inkNavy: "#07112F",
  inkSecondary: "#61666B",
  inkSubtle: "#666666",
  inkNav: "#4F4F4F",
  borderLight: "#E6E6E6",
  borderCard: "#DDDDDD",
  borderInput: "#BBBBBB",
  lavenderBg: "#F1EEFF",
  lavenderBorder: "#E2DAFF",
  lavenderTag: "#F0ECFA",
  aiInk: "#4331A8",
  dangerBg: "#FEF2F2",
  dangerBorder: "#FECACA",
  dangerText: "#B91C1C",
  successBg: "#E5F4EC",
  successText: "#166345",
} as const;

export const FIGMA_INK_DARK = {
  bgApp: "#111318",
  bgCard: "#1A1E28",
  bgElevated: "#222736",
  bgInput: "#202532",
  bgMuted: "#1E222B",
  bgChip: "#262C3A",
  bgThumb: "#2B3242",
  bgCreamLogin: "#171920",
  inkPrimary: "#F4F6FA",
  inkStrong: "#FFFFFF",
  inkNavy: "#E2E8F0",
  inkSecondary: "#A0AAB8",
  inkSubtle: "#94A3B8",
  inkNav: "#CBD5E1",
  borderLight: "#2A3040",
  borderCard: "#31384A",
  borderInput: "#41495E",
  lavenderBg: "#241F3D",
  lavenderBorder: "#3D3566",
  lavenderTag: "#2D274B",
  aiInk: "#C4B5FD",
  dangerBg: "#33191D",
  dangerBorder: "#5E272E",
  dangerText: "#FCA5A5",
  successBg: "#142B1F",
  successText: "#86EFAC",
} as const;

export function resolveIsDarkMode(
  mode: string,
  systemScheme: "light" | "dark" | null | undefined,
): boolean {
  if (mode === "dark") return true;
  if (mode === "light" || mode === "white" || mode === "cream") return false;
  return systemScheme === "dark";
}

export type AppInkPalette = {
  [K in keyof typeof FIGMA_INK]: string;
};
export type AppTheme = FigmaAccentTheme;
