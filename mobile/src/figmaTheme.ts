export type FigmaAccentThemeId = "sharely";

export interface FigmaAccentTheme {
  id: FigmaAccentThemeId;
  name: string;
  subtitle: string;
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
    id: "system" as const,
    name: "ตามระบบเครื่อง",
    subtitle: "ปรับ Light / Dark Mode ตามอุปกรณ์อัตโนมัติ",
    swatch: "#6366F1",
    softBg: "#EEF2FF",
  },
  {
    id: "light" as const,
    name: "Light Mode (สีปกติ)",
    subtitle: "ธีมสว่าง สี Sherlink มาตรฐาน",
    swatch: "#C52732",
    softBg: "#FDF0F1",
  },
  {
    id: "dark" as const,
    name: "Dark Mode",
    subtitle: "โหมดมืด ถนอมสายตา",
    swatch: "#0F172A",
    softBg: "#E2E8F0",
  },
];

export function getFigmaTheme(_id?: string | null): FigmaAccentTheme {
  return FIGMA_THEME_PRESETS.sharely;
}

export const FIGMA_INK = {
  bgApp: "#FFFFFF",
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
} as const;

export const FIGMA_INK_DARK = {
  bgApp: "#111318",
  bgMuted: "#1E222B",
  bgChip: "#272C37",
  bgThumb: "#2B313D",
  bgCreamLogin: "#171920",
  inkPrimary: "#F1F5F9",
  inkStrong: "#FFFFFF",
  inkNavy: "#E2E8F0",
  inkSecondary: "#9CA3AF",
  inkSubtle: "#9CA3AF",
  inkNav: "#CBD5E1",
  borderLight: "#2A2F3A",
  borderCard: "#2F3542",
  borderInput: "#3F4654",
  lavenderBg: "#241F3D",
  lavenderBorder: "#3D3566",
  lavenderTag: "#2D274B",
  aiInk: "#C4B5FD",
} as const;
