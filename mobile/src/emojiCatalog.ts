export interface EmojiCategory {
  id: string;
  label: string;
  labelEn: string;
  emojis: string[];
}

export const QUICK_REACTION_EMOJIS: string[] = ["❤️", "👍", "🔥", "😂", "👀", "🎉"];

export const EMOJI_PICKER_CATEGORIES: EmojiCategory[] = [
  {
    id: "popular",
    label: "ยอดนิยม",
    labelEn: "Popular",
    emojis: [
      "❤️", "👍", "🔥", "😂", "👀", "🎉", "😍", "🥳", "👏", "💯",
      "✨", "🙌", "🤩", "😭", "😮", "🤔", "🫶", "🙏", "👌", "💥",
      "⭐", "💡", "✅", "❌",
    ],
  },
  {
    id: "moods",
    label: "อารมณ์",
    labelEn: "Moods",
    emojis: [
      "😊", "🥰", "😎", "🤗", "🤭", "😌", "😅", "🤣", "🥹", "🥺",
      "😳", "😱", "🤯", "😴", "🤤", "😤", "🫡", "🫠", "🫣", "🤝",
      "💪", "✌️", "🤟", "💖",
    ],
  },
  {
    id: "trip_food",
    label: "อาหาร & ทริป",
    labelEn: "Food & Travel",
    emojis: [
      "☕", "🧋", "🍜", "🍣", "🍕", "🍔", "🍰", "🥐", "🍺", "🥂",
      "✈️", "🏖️", "🏔️", "🏕️", "🗺️", "📸", "🚗", "🚆", "🏨", "🛍️",
      "🎨", "🎵", "🎬", "📚",
    ],
  },
  {
    id: "symbols",
    label: "สัญลักษณ์",
    labelEn: "Symbols",
    emojis: [
      "📌", "🔖", "🏷️", "⚡", "🌈", "☀️", "🌙", "🌸", "🍒", "🍀",
      "🏆", "🎯", "💎", "🚀", "🔔", "💬", "1️⃣", "2️⃣", "3️⃣", "❓",
      "❗", "🇹🇭", "🇯🇵", "🇰🇷",
    ],
  },
];

const EMOJI_BASE_CLASS =
  "[\\u{1F000}-\\u{1F1E5}\\u{1F200}-\\u{1F3FA}\\u{1F400}-\\u{1FAFF}\\u2600-\\u27BF\\u2300-\\u23FF\\u2B00-\\u2BFF\\u2194-\\u21AA\\u25AA-\\u25FE\\u2934\\u2935\\u203C\\u2049\\u2122\\u2139\\u24C2\\u3030\\u303D\\u3297\\u3299\\u00A9\\u00AE]";
const EMOJI_UNIT = `${EMOJI_BASE_CLASS}(?:\\uFE0F|[\\u{1F3FB}-\\u{1F3FF}]|[\\u{E0020}-\\u{E007E}]+\\u{E007F})?`;
const EMOJI_CLUSTER_RE = new RegExp(
  `^(?:[0-9#*]\\uFE0F?\\u20E3|[\\u{1F1E6}-\\u{1F1FF}]{2}|${EMOJI_UNIT}(?:\\u200D${EMOJI_UNIT})*)`,
  "u",
);
const FULL_EMOJI_CLUSTER_RE = new RegExp(
  `^(?:[0-9#*]\\uFE0F?\\u20E3|[\\u{1F1E6}-\\u{1F1FF}]{2}|${EMOJI_UNIT}(?:\\u200D${EMOJI_UNIT})*)$`,
  "u",
);

export function extractFirstStandardEmoji(raw: string): string {
  const trimmed = String(raw || "").trim().normalize("NFC");
  if (!trimmed) return "";

  let firstCluster = "";
  const intlWithSeg = Intl as unknown as {
    Segmenter?: new (
      locale: string,
      opts: { granularity: "grapheme" },
    ) => { segment: (input: string) => Iterable<{ segment: string }> };
  };
  if (typeof intlWithSeg?.Segmenter === "function") {
    const seg = new intlWithSeg.Segmenter("en", { granularity: "grapheme" });
    for (const part of seg.segment(trimmed)) {
      if (part.segment && part.segment.trim()) {
        firstCluster = part.segment.trim();
        break;
      }
    }
  } else {
    const match = trimmed.match(EMOJI_CLUSTER_RE);
    firstCluster = match ? match[0] : "";
  }

  if (!firstCluster || firstCluster.length > 16) return "";
  if (!FULL_EMOJI_CLUSTER_RE.test(firstCluster)) return "";
  if (firstCluster === "❤" || firstCluster === "♥" || firstCluster === "♥️") return "❤️";
  if (firstCluster === "\u{1F44D}\uFE0F") return "👍";
  if (/^[0-9#*]\u20E3$/.test(firstCluster)) return `${firstCluster[0]}\uFE0F\u20E3`;
  return firstCluster;
}
