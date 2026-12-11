/**
 * Standard Unicode Emoji Catalog for IG-style Shared Folder Item Reactions (F20).
 * Zero external dependencies — supports Quick 6 bar, 4-tab picker, and OS emoji keyboard extraction.
 */

export const QUICK_REACTION_EMOJIS = ["❤️", "👍", "🔥", "😂", "👀", "🎉"];

export const EMOJI_PICKER_CATEGORIES = [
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

const _EMOJI_BASE_CLASS =
  "[\\u{1F000}-\\u{1F1E5}\\u{1F200}-\\u{1F3FA}\\u{1F400}-\\u{1FAFF}\\u2600-\\u27BF\\u2300-\\u23FF\\u2B00-\\u2BFF\\u2194-\\u21AA\\u25AA-\\u25FE\\u2934\\u2935\\u203C\\u2049\\u2122\\u2139\\u24C2\\u3030\\u303D\\u3297\\u3299\\u00A9\\u00AE]";
const _EMOJI_UNIT = `${_EMOJI_BASE_CLASS}(?:\\uFE0F|[\\u{1F3FB}-\\u{1F3FF}]|[\\u{E0020}-\\u{E007E}]+\\u{E007F})?`;
const _EMOJI_CLUSTER_RE = new RegExp(
  `^(?:[0-9#*]\\uFE0F?\\u20E3|[\\u{1F1E6}-\\u{1F1FF}]{2}|${_EMOJI_UNIT}(?:\\u200D${_EMOJI_UNIT})*)`,
  "u"
);
const _FULL_EMOJI_CLUSTER_RE = new RegExp(
  `^(?:[0-9#*]\\uFE0F?\\u20E3|[\\u{1F1E6}-\\u{1F1FF}]{2}|${_EMOJI_UNIT}(?:\\u200D${_EMOJI_UNIT})*)$`,
  "u"
);

/**
 * Extract the first single Unicode emoji grapheme cluster from user input (e.g. OS emoji keyboard).
 * Returns "" if input does not contain a valid standard Unicode emoji.
 */
export function extractFirstStandardEmoji(raw) {
  const trimmed = String(raw || "").trim().normalize("NFC");
  if (!trimmed) return "";

  let firstCluster = "";
  if (typeof Intl !== "undefined" && typeof Intl.Segmenter === "function") {
    const seg = new Intl.Segmenter("en", { granularity: "grapheme" });
    for (const part of seg.segment(trimmed)) {
      if (part.segment && part.segment.trim()) {
        firstCluster = part.segment.trim();
        break;
      }
    }
  } else {
    const match = trimmed.match(_EMOJI_CLUSTER_RE);
    firstCluster = match ? match[0] : "";
  }

  if (!firstCluster || firstCluster.length > 16) return "";
  if (!_FULL_EMOJI_CLUSTER_RE.test(firstCluster)) return "";
  if (firstCluster === "❤" || firstCluster === "♥" || firstCluster === "♥️") return "❤️";
  if (firstCluster === "\u{1F44D}\uFE0F") return "👍";
  if (/^[0-9#*]\u20E3$/.test(firstCluster)) return `${firstCluster[0]}\uFE0F\u20E3`;
  return firstCluster;
}
