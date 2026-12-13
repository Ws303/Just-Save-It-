/**
 * Link Flows & Sheets (Figma 1:1 Fidelity):
 * - Add Link Bottom Sheets: 319:4332, 319:4791 (Expanded), 319:4779 (Folder Picker), 319:4659 (Create Folder), 319:541 (Share from External App)
 * - Link Detail & AI Flow: 319:6090, 372:821, 319:5253 (AI Confirm), 319:5264 (AI Loading), 319:5271 (AI Success), 319:5279 (AI Error), 319:5120 (Note Modal), 319:5131 (Tag Modal)
 * - Spec 1A Rich Preview inside fixed 358x186px (border-radius: 15px): fallback, single cover, multi-image carousel, allowlisted video iframe
 * - Spec 2B Reminder Bottom Sheet: 319:5142 + compact recurrence row (once / every_n_days)
 */
import { icons, escHtml, safeHrefUrl, safeImgUrl, resolveMediaThumbUrl } from "../components/icons.js";
import { getAvatarInitial, getLang, pickLang, t, localizeSystemFolderName } from "../i18n/index.js";
import { QUICK_REACTION_EMOJIS, EMOJI_PICKER_CATEGORIES } from "../data/emojiCatalog.js";
import {
  getFolderById,
  getLinkById,
  buildMonthCalendarDays,
  formatPlatformDisplayName,
  findDuplicateLinkItems,
  canEditItemContent,
} from "../state/store.js";

export function renderDuplicateUrlWarningBanner(rawUrl, links = [], folders = [], previewDup = null) {
  const localMatches = findDuplicateLinkItems(rawUrl, links);
  const previewItems = Array.isArray(previewDup?.existingItems) ? previewDup.existingItems : [];
  const previewCount = Number(previewDup?.existingCount || previewItems.length || 0);
  const byId = new Map();
  for (const item of [...localMatches, ...previewItems]) {
    if (item && item.id && !byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  const merged = [...byId.values()];
  const totalCount = Math.max(merged.length, localMatches.length, previewCount);
  if (totalCount <= 0) return "";
  const primary = merged[0] || localMatches[0] || previewItems[0] || null;
  const folderId = primary?.folderId ?? primary?.folder_id ?? null;
  const folderName =
    primary?.folder_name ||
    (folders || []).find((f) => f.id === folderId)?.name ||
    pickLang("รวมไว้ดูทีหลัง", "Watch Later");
  const dupTitle =
    (primary
      ? primary.title && !primary.url
        ? String(primary.title)
        : formatCardDisplayTitle(primary)
      : "") || String(rawUrl || "").trim();
  const detailText = primary
    ? pickLang(
        `พบในคลังแล้ว ${totalCount} รายการ (${dupTitle} · ${folderName}) — หากกดบันทึกต่อจะสร้างเป็นอีกรายการแยกกัน`,
        `Already saved ${totalCount} time(s) (${dupTitle} · ${folderName}) — saving again will create a separate item`
      )
    : pickLang(
        `พบในคลังแล้ว ${totalCount} รายการ — หากกดบันทึกต่อจะสร้างเป็นอีกรายการแยกกัน`,
        `Already saved ${totalCount} time(s) — saving again will create a separate item`
      );
  return `
    <div class="dup-warning-box" role="status">
      <div class="dup-warning-head">
        ${icons.alertTriangle(15)}
        <span>${escHtml(pickLang("ลิงก์นี้เคยบันทึกไว้แล้ว", "Link already saved"))}</span>
      </div>
      <p class="dup-warning-body">${escHtml(detailText)}</p>
    </div>
  `;
}

const EMBED_ALLOWLIST_RULES = [
  { hosts: ["youtube.com", "www.youtube.com", "m.youtube.com", "youtube-nocookie.com", "www.youtube-nocookie.com"], exact: false, check: (p) => p.startsWith("/embed/") },
  { hosts: ["tiktok.com", "www.tiktok.com"], exact: false, check: (p) => p.startsWith("/embed/") || p.startsWith("/player/v1/") },
  { hosts: ["player.vimeo.com"], exact: true, check: (p) => p.startsWith("/video/") },
  { hosts: ["open.spotify.com"], exact: true, check: (p) => p.startsWith("/embed/") },
  { hosts: ["platform.twitter.com"], exact: true, check: (p) => p.startsWith("/embed/") },
  { hosts: ["facebook.com", "www.facebook.com", "web.facebook.com"], exact: false, check: (p) => p.startsWith("/plugins/") },
  { hosts: ["instagram.com", "www.instagram.com"], exact: false, check: (p) => /^\/(?:p|reel|tv)\/[A-Za-z0-9_-]+\/embed\/?$/.test(p) },
  { hosts: ["embed.reddit.com", "redditmedia.com", "www.redditmedia.com"], exact: false, check: (p) => p.startsWith("/r/") || p.startsWith("/mediaembed/") },
];

/**
 * Resolve a safe HTTPS iframe embed URL strictly within per-platform allowlist and embed path rules.
 * Returns null if missing, invalid, non-HTTPS, containing userinfo/traversal, or outside allowlist.
 */
export function resolveAllowlistedEmbedUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname || "/";
    if (path.split("/").includes("..")) return null;
    const matched = EMBED_ALLOWLIST_RULES.some((rule) => {
      const hostOk = rule.exact
        ? rule.hosts.includes(host)
        : rule.hosts.some((h) => host === h || host.endsWith(`.${h}`));
      return hostOk && rule.check(path);
    });
    return matched ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/**
 * Validate a direct HTTPS video stream URL strictly against Meta CDN media hosts.
 */
export function resolveAllowlistedDirectVideoUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    const host = parsed.hostname.toLowerCase();
    const allowed =
      host === "cdninstagram.com" ||
      host.endsWith(".cdninstagram.com") ||
      host === "fbcdn.net" ||
      host.endsWith(".fbcdn.net");
    return allowed ? parsed.toString() : null;
  } catch {
    return null;
  }
}

const META_CROPPED_STP_RE = /[?&]stp=c\d+\.\d+\.\d+\.\d+/i;
const META_DOWNSCALED_RE = /(?:[?&]stp=[^&]*cmp\d+|_s(?:640|480|320|240|150)x(?:640|480|320|240|150))/i;
const META_ASSET_FILENAME_RE = /^\d+_\d+_\d+_[a-z]\.(?:jpg|jpeg|png|webp)$/i;
const TIKTOK_ASSET_ID_RE = /\/tos-[^/]+\/([A-Za-z0-9_-]{12,})(?:~|$)/;

function getPreviewAssetKey(url) {
  const exact = url.split("#")[0];
  try {
    const parsed = new URL(exact);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname || "";
    const base = (path.split("/").pop() || "").toLowerCase();
    if (
      host.includes("fbcdn.net") ||
      host.includes("cdninstagram.com") ||
      path.includes("/v/t")
    ) {
      if (META_ASSET_FILENAME_RE.test(base) || base.length >= 28) {
        return `meta:${base}`;
      }
    }
    if (host.includes("tiktokcdn") || host.includes("muscdn")) {
      const m = path.match(TIKTOK_ASSET_ID_RE);
      if (m) return `tt:${m[1]}`;
    }
    if (host === "pbs.twimg.com" && path.startsWith("/media/")) {
      const twId = base.split(".")[0];
      if (twId) return `twimg:${twId}`;
    }
    if (host === "preview.redd.it" || host === "i.redd.it") {
      return `reddit:${path.toLowerCase()}`;
    }
  } catch {}
  return `exact:${exact}`;
}

export function getPreviewMediaImages(item) {
  const list = Array.isArray(item?.mediaItems)
    ? item.mediaItems
    : Array.isArray(item?.media_items)
      ? item.media_items
      : [];
  const rawUrls = list
    .map((m) => (typeof m === "string" ? m : m?.media_url || m?.url || m?.thumbnail_url || ""))
    .map((u) => safeImgUrl(u))
    .filter(Boolean);

  const deduped = [];
  const posByAssetKey = new Map();
  for (const url of rawUrls) {
    const key = getPreviewAssetKey(url);
    const isExact = key.startsWith("exact:");
    const isCropped = META_CROPPED_STP_RE.test(url) || META_DOWNSCALED_RE.test(url);
    if (posByAssetKey.has(key)) {
      if (!isExact && !isCropped) {
        const prevIdx = posByAssetKey.get(key);
        const prevUrl = deduped[prevIdx];
        if (META_CROPPED_STP_RE.test(prevUrl) || META_DOWNSCALED_RE.test(prevUrl)) {
          deduped[prevIdx] = url;
        }
      }
      continue;
    }
    posByAssetKey.set(key, deduped.length);
    deduped.push(url);
  }

  // Legacy already-saved items may hold [uploaded_cover.webp, og_cropped_s640x640 / lookaside.fbsbx]
  if (deduped.length >= 2 && /\/thumbnails\/[a-f0-9]{16,64}\.webp/i.test(deduped[0])) {
    const filtered = [
      deduped[0],
      ...deduped
        .slice(1)
        .filter(
          (u) =>
            !(
              (META_CROPPED_STP_RE.test(u) && /_s(?:640|480|320)x(?:640|480|320)/i.test(u)) ||
              u.toLowerCase().includes("lookaside.fbsbx.com")
            )
        ),
    ];
    return filtered.slice(0, 5);
  }
  return deduped.slice(0, 5);
}

const FB_STATS_SEG_RE =
  /(?:\d|แสน|ล้าน|พัน|หมื่น).*(?:ยอดดู|รับชม|ความรู้สึก|ถูกใจ|ความคิดเห็น|คอมเมนต์|แชร์|ผู้ติดตาม|คนกำลังพูดถึง|views?|reactions?|likes?|comments?|shares?|followers?)|(?:ยอดดู|รับชม|ความรู้สึก|ถูกใจ|ความคิดเห็น|คอมเมนต์|แชร์|ผู้ติดตาม|views?|reactions?|likes?|comments?|shares?).*(?:\d|แสน|ล้าน|พัน|หมื่น)/i;
const FB_INLINE_STATS_TH_RE =
  /(?:(?<=\.\s)|^)(?:ผู้ติดตาม|ถูกใจ)\s*[\d,.]+\s*(?:แสน|ล้าน|พัน|หมื่น)?\s*คน(?:\s*·\s*[\d,.]+\s*(?:แสน|ล้าน|พัน|หมื่น)?\s*คน[^\s.]*)*\.?\s*/gi;
const FB_INLINE_STATS_EN_RE =
  /(?:(?<=\.\s)|^)[\d,.]+[KMBkmb]?\s+(?:likes?|followers?)(?:\s*·\s*[\d,.]+[KMBkmb]?\s+(?:talking about this|were here|followers?))*\.?\s*/gi;
const IG_OG_TITLE_RE = /^(.+?)\s+(?:on|บน)\s+Instagram:\s*["“”]?([\s\S]+?)["“”]?\s*$/i;
const IG_OG_DESC_RE =
  /^(?:[\d,.]+[KMBkmb]?\s*(?:likes?|comments?)|(?:ถูกใจ|ความคิดเห็น)\s*[^,-]+)(?:[\s,·•]+(?:[\d,.]+[KMBkmb]?\s*(?:likes?|comments?)|(?:ถูกใจ|ความคิดเห็น)\s*[^,-]+))*\s*-\s*([A-Za-z0-9._]+)(?:\s+(?:on|บน|เมื่อ)\s+[^:]+)?:\s*([\s\S]*?)\s*$/i;
const IG_PROFILE_STATS_RE =
  /^(?:ผู้ติดตาม\s*[^-]+|[\d,.]+[KMBkmb]?\s*Followers,\s*[\d,.]+[KMBkmb]?\s*Following,\s*[\d,.]+[KMBkmb]?\s*Posts)\s*-\s*/i;
const IG_PROFILE_TITLE_RE =
  /^(.+?)\s*\((@?[A-Za-z0-9._]+)\)\s*[•·]\s*(?:Instagram|รูปภาพและวิดีโอบน\s*Instagram|รูปและวิดีโอ\s*Instagram).*$/i;
const IG_PROFILE_SEE_RE =
  /^(?:ดูรูปภาพและวิดีโอบน\s*Instagram\s*จาก|See Instagram photos and videos from)\s+(.+?)(?:\s*\((@?[A-Za-z0-9._]+)\))?\s*(?::\s*([\s\S]*))?$/i;
const TT_META_DESC_RE =
  /^(?:[\d,.]+[KMBkmb]?\s*Likes?(?:,\s*[\d,.]+[KMBkmb]?\s*Comments?)?\.?\s*|ถูกใจ\s*[\d,.]+[KMBkmb]?\s*(?:แสน|ล้าน|พัน|หมื่น)?\s*ครั้ง(?:,\s*ความคิดเห็น\s*[\d,.]+[KMBkmb]?\s*(?:แสน|ล้าน|พัน|หมื่น)?\s*รายการ)?\.?\s*)(?:TikTok (?:video|photo) from\s+([^:]+):\s*["“”]?([\s\S]+?)["“”]?\s*$|(?:วิดีโอ|รูปภาพ|โพสต์)\s*TikTok\s*จาก\s+([^:]+):\s*["“”]?([\s\S]+?)["“”]?\s*$)?/i;
const NOTIFICATION_PREFIX_RE = /^\(\d+\+?\)\s+/;
const GENERIC_PLATFORM_TITLES = new Set([
  "instagram",
  "log in • instagram",
  "login • instagram",
  "เข้าสู่ระบบ • instagram",
  "เข้าสู่ระบบ instagram",
  "instagram photo",
  "instagram video",
  "instagram reel",
  "instagram reels",
  "facebook",
  "facebook - log in or sign up",
  "facebook - เข้าสู่ระบบหรือสมัครใช้งาน",
  "log into facebook",
  "log in to facebook",
  "เข้าสู่ระบบ facebook",
  "watch",
  "facebook watch",
  "reels",
  "facebook reels",
  "tiktok",
  "tiktok - make your day",
  "watch trending videos for you",
  "watch trending videos for you | tiktok",
  "explore - find your favourite videos on tiktok",
  "discover | tiktok",
  "เข้าสู่ระบบ | tiktok",
  "youtube",
  "- youtube",
  "home - youtube",
  "shorts - youtube",
  "x",
  "twitter",
  "home / x",
  "log in to x / x",
  "explore / x",
  "x (formerly twitter)",
  "reddit",
  "reddit - dive into anything",
  "reddit - the heart of the internet",
  "vimeo",
  "spotify",
  "spotify – web player",
  "threads",
  "pinterest",
]);

function stripBalancedCaptionQuotes(rawCap) {
  const cap = String(rawCap || "").trim();
  if ((cap.startsWith('"') && cap.endsWith('".')) || (cap.startsWith("“") && cap.endsWith("”."))) {
    return cap.slice(1, -2).trim();
  }
  if ((cap.startsWith('"') && cap.endsWith('"')) || (cap.startsWith("“") && cap.endsWith("”"))) {
    return cap.slice(1, -1).trim();
  }
  const dqCount = (cap.match(/"/g) || []).length;
  const cdqCount = (cap.match(/”/g) || []).length;
  if ((cap.endsWith('".') && dqCount % 2 === 1) || (cap.endsWith("”.") && cdqCount % 2 === 1)) {
    return cap.slice(0, -2).trim();
  }
  return cap;
}

export function isGenericOrNoisyTitle(title, platformLower = "", rawUrl = "") {
  const stripped = String(title || "").trim();
  if (!stripped) return true;
  const lowered = stripped.toLowerCase();
  if (/^https?:\/\//i.test(stripped)) return true;
  if (rawUrl) {
    const rawTrim = String(rawUrl).trim().toLowerCase();
    if (lowered === rawTrim) return true;
    try {
      const host = new URL(rawUrl).hostname.toLowerCase();
      if (host && (lowered === host || lowered === host.replace(/^www\./, ""))) return true;
    } catch {}
  }
  const noBadge = stripped.replace(NOTIFICATION_PREFIX_RE, "").trim();
  const noBadgeLower = noBadge.toLowerCase();
  if (GENERIC_PLATFORM_TITLES.has(lowered) || GENERIC_PLATFORM_TITLES.has(noBadgeLower)) return true;
  if (NOTIFICATION_PREFIX_RE.test(stripped) && (/\s*[-–|]\s*YouTube$/i.test(stripped) || GENERIC_PLATFORM_TITLES.has(noBadgeLower))) {
    return true;
  }
  if ((platformLower.includes("instagram") || /instagram\.com/i.test(rawUrl)) && /^@?[A-Za-z0-9._]+\s+(?:on|บน)\s+Instagram\s*$/i.test(noBadge)) {
    return true;
  }
  if ((platformLower.includes("tiktok") || /tiktok\.com/i.test(rawUrl)) && (
    /^(?:watch trending|discover|make your day|tiktok)\b.*\|\s*tiktok$/i.test(noBadgeLower) ||
    /^(?:[^|\n]+\s+(?:on|บน)\s+tiktok|tiktok's creator profile|photo on tiktok)$/i.test(noBadgeLower)
  )) {
    return true;
  }
  return false;
}

function scrubGenericPlatformTitle(title, platformLower = "", rawUrl = "") {
  const stripped = String(title || "").trim();
  if (!stripped) return "";
  if (!isGenericOrNoisyTitle(stripped, platformLower, rawUrl)) return stripped;
  let cleaned = stripped.replace(NOTIFICATION_PREFIX_RE, "").trim();
  if (platformLower.includes("youtube") || /youtube\.com|youtu\.be/i.test(rawUrl)) {
    cleaned = cleaned.replace(/\s*[-–|]\s*YouTube\s*$/i, "").trim();
  } else if (platformLower === "x" || /x\.com|twitter\.com/i.test(rawUrl)) {
    cleaned = cleaned.replace(/\s*\/\s*(?:X|Twitter)\s*$/i, "").trim();
  } else if (platformLower.includes("tiktok") || /tiktok\.com/i.test(rawUrl)) {
    cleaned = cleaned.replace(/\s*\|\s*TikTok\s*$/i, "").trim();
  } else if (platformLower.includes("facebook") || /facebook\.com|fb\.watch/i.test(rawUrl)) {
    cleaned = cleaned.replace(/\s*\|\s*Facebook\s*$/i, "").trim();
  }
  if (!cleaned || isGenericOrNoisyTitle(cleaned, platformLower, rawUrl)) return "";
  return cleaned;
}

function extractSocialUrlAuthor(rawUrl, platformLower) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    const segs = (parsed.pathname || "").split("/").filter(Boolean);
    if (!segs.length) return "";
    const first = segs[0];
    if (platformLower.includes("tiktok") && first.startsWith("@")) return first;
    if (
      platformLower.includes("instagram") &&
      !["p", "reel", "reels", "tv", "stories", "explore", "share", "accounts"].includes(first.toLowerCase())
    ) {
      return first.startsWith("@") ? first : `@${first}`;
    }
    if (
      platformLower.includes("facebook") &&
      ![
        "watch",
        "reel",
        "reels",
        "share",
        "plugins",
        "photo",
        "photo.php",
        "permalink.php",
        "story.php",
        "videos",
        "groups",
        "events",
        "login",
      ].includes(first.toLowerCase())
    ) {
      return first;
    }
  } catch {}
  return "";
}

const IG_RESERVED_ROOT_PATHS = new Set([
  "p",
  "reel",
  "reels",
  "tv",
  "share",
  "stories",
  "explore",
  "direct",
  "accounts",
  "about",
  "legal",
  "developer",
  "directory",
  "api",
  "static",
]);

export function extractInstagramProfileHandle(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    const host = parsed.hostname.toLowerCase();
    if (host !== "instagram.com" && !host.endsWith(".instagram.com")) return "";
    const path = parsed.pathname || "/";
    if (/^\/(?:[^/]+\/)?(?:p|reel|reels|tv|share)\/[A-Za-z0-9_-]+/i.test(path)) return "";
    const m = path.match(/^\/([A-Za-z0-9._]+)\/?$/);
    if (!m) return "";
    const seg = m[1];
    if (IG_RESERVED_ROOT_PATHS.has(seg.toLowerCase())) return "";
    return seg.startsWith("@") ? seg : `@${seg}`;
  } catch {
    return "";
  }
}
const FB_FEED_PATHS = new Set([
  "",
  "/",
  "/home.php",
  "/watch",
  "/reel",
  "/reels",
  "/marketplace",
  "/gaming",
  "/groups/feed",
  "/bookmarks",
  "/notifications",
  "/messages",
  "/friends",
  "/saved",
  "/memories",
  "/settings",
  "/login",
  "/login.php",
]);

function isSocialProfileOrPageUrl(rawUrl, platformLower = "") {
  try {
    const parsed = new URL(String(rawUrl || "").trim());
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname || "/";
    const normPath = path.replace(/\/+$/, "").toLowerCase() || "/";
    const params = parsed.searchParams;
    if (platformLower.includes("instagram") || host === "instagram.com" || host.endsWith(".instagram.com")) {
      if (/^\/(?:[^/]+\/)?(?:p|reel|reels|tv|share)\/[A-Za-z0-9_-]+/i.test(path)) return false;
      const m = path.match(/^\/([A-Za-z0-9._]+)\/?$/);
      return Boolean(m && !IG_RESERVED_ROOT_PATHS.has(m[1].toLowerCase()));
    }
    if (platformLower.includes("tiktok") || host === "tiktok.com" || host.endsWith(".tiktok.com")) {
      return /^\/@[A-Za-z0-9._-]+\/?$/i.test(path);
    }
    if (
      (platformLower.includes("facebook") || host === "facebook.com" || host.endsWith(".facebook.com")) &&
      host !== "fb.watch" &&
      !host.endsWith(".fb.watch")
    ) {
      if (
        /(?:^\/share\/(?:[pvr]\/)?[A-Za-z0-9_-]+|\/(?:posts|videos|photos|permalink)\/[^/]+|^\/(?:reel|reels)\/[^/]+|^\/(?:permalink|story|photo)\.php|^\/(?:watch|reel|reels|videos|video\.php)(?:\/|$)|pfbid[A-Za-z0-9]+)/i.test(
          path
        )
      ) {
        return false;
      }
      if (params.get("story_fbid") || params.get("fbid") || params.get("v") || params.get("multi_permalinks")) {
        return false;
      }
      if (normPath === "/profile.php") return Boolean(params.get("id"));
      if (FB_FEED_PATHS.has(normPath)) return false;
      return normPath !== "/";
    }
  } catch {}
  return false;
}

function normalizeCompareCaption(str, collapseSpaces = false) {
  const cleaned = String(str || "")
    .trim()
    .replace(/^[\s"'“”‘’]+|[\s"'“”‘’….\-]+$/g, "");
  return (collapseSpaces ? cleaned.replace(/\s+/g, "") : cleaned.replace(/\s+/g, " ")).toLowerCase();
}

function extractShortOpeningTitle(caption, maxChars = 58) {
  const raw = String(caption || "");
  if (!raw.trim()) return "";
  let firstLine = "";
  for (const ln of raw.split(/\r?\n/)) {
    const cleaned = ln
      .replace(/\*\*|__/g, "")
      .trim()
      .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "");
    if (cleaned) {
      firstLine = cleaned.replace(/\s+/g, " ");
      break;
    }
  }
  if (!firstLine) return "";

  const sentMatch = firstLine.match(/^(.{8,}?[!?.])(?:\s+|$)/);
  if (sentMatch && sentMatch[1].trim().length <= maxChars) {
    return sentMatch[1].trim();
  }
  if (firstLine.length <= maxChars) {
    return firstLine;
  }
  const windowStr = firstLine.slice(0, maxChars);
  const spaceIdx = windowStr.lastIndexOf(" ");
  if (spaceIdx >= 16) {
    return `${windowStr.slice(0, spaceIdx).replace(/[\s,;:\-—–·•.]+$/, "")}…`;
  }
  return `${windowStr.replace(/[\s,;:\-—–·•.]+$/, "")}…`;
}

function combineAuthorDisplay(displayAuthor, handleAuthor) {
  const disp = String(displayAuthor || "").trim();
  const hnd = String(handleAuthor || "").trim();
  if (disp && hnd) {
    const normDisp = disp.replace(/^@/, "").toLowerCase();
    const normHnd = hnd.replace(/^@/, "").toLowerCase();
    if (normDisp === normHnd || normDisp.includes(normHnd)) return disp;
    return `${disp} (${hnd.startsWith("@") ? hnd : `@${hnd}`})`;
  }
  return disp || hnd || "";
}

export function canPinItemInFolder(item, folders = []) {
  const folderId = item?.folderId ?? item?.folder_id ?? null;
  if (!folderId) return false;
  const folder = (folders || []).find((f) => f && f.id === folderId);
  if (folder?.role && String(folder.role).trim().toLowerCase() === "viewer") {
    return false;
  }
  return true;
}

export function canEditItemTitle(item, folders = [], currentUserId = null) {
  return canEditItemContent(item, folders, currentUserId);
}

export function formatCardDisplayTitle(item) {
  return formatPostDetailTitleAndDesc(item).displayTitle || String(item?.title || item?.url || "").trim();
}

/**
 * Strip view/reaction/comment counts from FB/IG/TikTok metadata and extract concise 1-line caption title across platforms.
 */
export function formatPostDetailTitleAndDesc(item) {
  const rawTitle = String(item?.title || "").trim();
  const rawDesc = String(item?.description || "").trim();
  const rawUrl = String(item?.url || "").trim();
  const effectiveUrl = String(item?.canonical_url || item?.canonicalUrl || rawUrl).trim();
  const platLower = String(item?.platform || "").toLowerCase();
  const isFb =
    platLower.includes("facebook") || effectiveUrl.includes("facebook.com") || effectiveUrl.includes("fb.watch");
  const isIg = platLower.includes("instagram") || effectiveUrl.includes("instagram.com");
  const isTt = platLower.includes("tiktok") || effectiveUrl.includes("tiktok.com");
  const isProfileOrPage = (isFb || isIg || isTt) && isSocialProfileOrPageUrl(effectiveUrl, platLower);

  if (!isFb && !isIg && !isTt) {
    const cleanedTitle = scrubGenericPlatformTitle(rawTitle, platLower, rawUrl);
    const nonGenericTitle =
      cleanedTitle ||
      (rawDesc && !rawDesc.startsWith("By ") ? extractShortOpeningTitle(rawDesc) : "") ||
      rawTitle ||
      rawUrl;
    const sameNonSocial =
      rawDesc && normalizeCompareCaption(rawDesc) === normalizeCompareCaption(nonGenericTitle);
    return {
      displayTitle: nonGenericTitle,
      displayDesc: sameNonSocial ? "" : rawDesc,
    };
  }

  let t = rawTitle;
  let d = rawDesc;
  let displayAuthor = "";
  let handleAuthor = "";

  if (isFb) {
    if (t.includes("|")) {
      const parts = t
        .split("|")
        .map((p) => p.trim())
        .filter(Boolean);
      while (parts.length > 1 && FB_STATS_SEG_RE.test(parts[0])) {
        parts.shift();
      }
      if (parts.length > 1 && parts[parts.length - 1].toLowerCase() === "facebook") {
        parts.pop();
      }
      if (parts.length >= 2) {
        if (parts[0].length <= 45 && parts[1].length > parts[0].length) {
          displayAuthor = parts[0];
          t = parts.slice(1).join(" | ").trim() || displayAuthor;
        } else {
          displayAuthor = parts[parts.length - 1];
          t = parts.slice(0, -1).join(" | ").trim() || displayAuthor;
        }
      } else if (parts.length === 1) {
        t = parts[0];
      }
    } else if (FB_STATS_SEG_RE.test(t) && t.length < 80) {
      t = "";
    }
    if (d) {
      if (d.includes("|")) {
        const dParts = d
          .split("|")
          .map((p) => p.trim())
          .filter(Boolean);
        while (dParts.length > 1 && FB_STATS_SEG_RE.test(dParts[0])) {
          dParts.shift();
        }
        d = dParts.join(" | ").trim();
      }
      d = d.replace(FB_INLINE_STATS_TH_RE, "").replace(FB_INLINE_STATS_EN_RE, "").trim();
      if (t && d.startsWith(`${t}. `)) {
        d = d.slice(t.length + 2).trim();
      } else if (t && d.startsWith(`${t} `) && t.length <= 45) {
        d = d.slice(t.length).replace(/^[\s.\-·•]+/, "").trim();
      }
    }
  } else if (isIg) {
    const mProfT = t.match(IG_PROFILE_TITLE_RE);
    const mSeeT = !mProfT ? t.match(IG_PROFILE_SEE_RE) : null;
    const mTitle = !mProfT && !mSeeT ? t.match(IG_OG_TITLE_RE) : null;
    if (mProfT) {
      displayAuthor = mProfT[1].trim();
      handleAuthor = `@${mProfT[2].trim().replace(/^@/, "")}`;
      t = combineAuthorDisplay(displayAuthor, handleAuthor);
    } else if (mSeeT) {
      displayAuthor = mSeeT[1].trim();
      if (mSeeT[2]) handleAuthor = `@${mSeeT[2].trim().replace(/^@/, "")}`;
      t = combineAuthorDisplay(displayAuthor, handleAuthor);
    } else if (mTitle) {
      displayAuthor = mTitle[1].trim();
      const cap = mTitle[2].trim();
      t = cap ? `${displayAuthor}: ${cap}` : displayAuthor;
    }
    if (d) {
      const mDesc = d.match(IG_OG_DESC_RE);
      if (mDesc) {
        handleAuthor = `@${mDesc[1].trim().replace(/^@/, "")}`;
        d = stripBalancedCaptionQuotes(mDesc[2]);
      } else {
        const statsM = d.match(IG_PROFILE_STATS_RE);
        const statsPrefix = statsM ? statsM[0].replace(/\s*-\s*$/, "").trim() : "";
        const dAfterStats = d.replace(IG_PROFILE_STATS_RE, "").trim();
        const mSeeD = dAfterStats.match(IG_PROFILE_SEE_RE);
        if (mSeeD) {
          if (!displayAuthor) displayAuthor = mSeeD[1].trim();
          if (mSeeD[2] && !handleAuthor) handleAuthor = `@${mSeeD[2].trim().replace(/^@/, "")}`;
          const trailingBio = stripBalancedCaptionQuotes(mSeeD[3] || "");
          if (trailingBio && statsPrefix) {
            d = `${statsPrefix} — ${trailingBio}`;
          } else {
            d = trailingBio || statsPrefix;
          }
          if (isProfileOrPage && (!t || IG_PROFILE_SEE_RE.test(t))) {
            t = combineAuthorDisplay(displayAuthor, handleAuthor) || t;
          }
        } else {
          d = stripBalancedCaptionQuotes(dAfterStats);
        }
      }
    }
  } else if (isTt && d) {
    const mTt = d.match(TT_META_DESC_RE);
    if (mTt && (mTt[1] || mTt[3])) {
      displayAuthor = (mTt[1] || mTt[3] || "").trim();
      d = stripBalancedCaptionQuotes(mTt[2] || mTt[4] || "");
    } else {
      d = d
        .replace(
          /^(?:[\d,.]+[KMBkmb]?\s*Likes?(?:,\s*[\d,.]+[KMBkmb]?\s*Comments?)?\.?\s*|ถูกใจ\s*[\d,.]+[KMBkmb]?\s*(?:แสน|ล้าน|พัน|หมื่น)?\s*ครั้ง(?:,\s*ความคิดเห็น\s*[\d,.]+[KMBkmb]?\s*(?:แสน|ล้าน|พัน|หมื่น)?\s*รายการ)?\.?\s*)/i,
          ""
        )
        .trim();
    }
  }

  t = scrubGenericPlatformTitle(t, platLower, effectiveUrl);

  if (isProfileOrPage) {
    if (!t) {
      t =
        combineAuthorDisplay(displayAuthor, handleAuthor) ||
        extractSocialUrlAuthor(effectiveUrl, isFb ? "facebook" : isIg ? "instagram" : "tiktok") ||
        String(item?.site_name || "").trim() ||
        rawTitle ||
        rawUrl;
    }
    const sameProfileText = Boolean(t && d && normalizeCompareCaption(t) === normalizeCompareCaption(d));
    return {
      displayTitle: t,
      displayDesc: sameProfileText ? "" : d,
    };
  }

  let tCore = t;
  let dCore = d;
  const mTc = t.match(/^([^:\n|]{1,50}):\s+([\s\S]+)$/);
  if (mTc && !/^https?$/i.test(mTc[1].trim())) {
    if (!displayAuthor) displayAuthor = mTc[1].trim();
    tCore = mTc[2].trim();
  }
  tCore = scrubGenericPlatformTitle(tCore, platLower, rawUrl);
  dCore = stripBalancedCaptionQuotes(dCore);
  const mDc = dCore.match(/^(@[A-Za-z0-9._-]+)\s+[—–-]\s+([\s\S]+)$/);
  if (mDc) {
    if (!handleAuthor) handleAuthor = mDc[1].trim();
    dCore = mDc[2].trim();
  } else {
    const mDc2 = dCore.match(/^([^:\n|—]{1,50})\s+—\s+([\s\S]+)$/);
    if (mDc2) {
      if (!displayAuthor) displayAuthor = mDc2[1].trim();
      dCore = mDc2[2].trim();
    }
  }
  dCore = stripBalancedCaptionQuotes(dCore);

  const normT = normalizeCompareCaption(tCore);
  const normD = normalizeCompareCaption(dCore);
  const normTCompact = normalizeCompareCaption(tCore, true);
  const normDCompact = normalizeCompareCaption(dCore, true);
  const isDup =
    Boolean(normT && normD) &&
    (normT === normD ||
      (normTCompact && normTCompact === normDCompact) ||
      (normT.length >= 12 && (normD.startsWith(normT) || normT.startsWith(normD))) ||
      (normTCompact.length >= 12 && (normDCompact.startsWith(normTCompact) || normTCompact.startsWith(normDCompact))));

  const isSyntheticDesc =
    Boolean(dCore) && ((dCore.startsWith("@") && !dCore.includes(" ")) || dCore.startsWith("โพสต์จาก "));
  const urlAuthor = extractSocialUrlAuthor(rawUrl, isFb ? "facebook" : isIg ? "instagram" : "tiktok");
  const tCoreLower = (tCore || "").trim().toLowerCase();
  const tIsAuthorOrGeneric =
    !tCore ||
    isGenericOrNoisyTitle(tCore, platLower, rawUrl) ||
    (Boolean(displayAuthor) && tCoreLower === displayAuthor.trim().toLowerCase()) ||
    (Boolean(handleAuthor) &&
      (tCoreLower === handleAuthor.trim().toLowerCase() || tCoreLower === handleAuthor.trim().replace(/^@/, "").toLowerCase())) ||
    (Boolean(urlAuthor) &&
      (tCoreLower === urlAuthor.trim().toLowerCase() || tCoreLower === urlAuthor.trim().replace(/^@/, "").toLowerCase()));
  const tIsMultilineOrLong = Boolean(tCore && (/[\r\n]/.test(tCore) || tCore.length > 65));
  const shouldUseOpeningSentence =
    Boolean(dCore) &&
    !isSyntheticDesc &&
    (isDup || tIsAuthorOrGeneric || tIsMultilineOrLong);

  if (shouldUseOpeningSentence) {
    const bestCaption = !isDup || dCore.length >= tCore.length ? dCore : tCore || dCore;
    const shortOpening = extractShortOpeningTitle(bestCaption);
    return {
      displayTitle: shortOpening || t || rawTitle || rawUrl,
      displayDesc: bestCaption,
    };
  }

  if (tCore && (isDup || tIsMultilineOrLong)) {
    const shortOpening = extractShortOpeningTitle(tCore);
    return {
      displayTitle: shortOpening || tCore,
      displayDesc: !d || isSyntheticDesc || tCore.length > d.length ? tCore : d,
    };
  }

  const fallbackOwner =
    combineAuthorDisplay(displayAuthor, handleAuthor) ||
    urlAuthor ||
    item?.site_name ||
    rawTitle ||
    rawUrl;
  return {
    displayTitle: t || fallbackOwner,
    displayDesc: d && normalizeCompareCaption(d) !== normalizeCompareCaption(t) ? d : "",
  };
}

function isPlayableVideoEmbed(embedUrl, item) {
  if (!embedUrl) return false;
  const contentType = String(item?.contentType || item?.content_type || "").toLowerCase();
  const rawUrlLower = String(item?.canonical_url || item?.canonicalUrl || item?.url || "").toLowerCase();
  try {
    const parsed = new URL(embedUrl);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (host.includes("facebook.com") && path.includes("/plugins/post.php")) {
      return false;
    }
    if (host.includes("instagram.com") && path.startsWith("/p/") && contentType !== "video") {
      return false;
    }
    if (host.includes("tiktok.com") && /\/photo\//.test(rawUrlLower)) {
      return false;
    }
    if (
      host.includes("youtube.com") &&
      /youtube\.com\/(?:post\/|@|channel\/|c\/|user\/)/.test(rawUrlLower) &&
      !/[?&]v=|\/(?:watch|shorts|embed|live)\//.test(rawUrlLower) &&
      contentType !== "video"
    ) {
      return false;
    }
  } catch {
    return false;
  }
  return true;
}

/**
 * Derive fallback video embed URL and thumbnail locally when raw URL is a supported video platform
 * (e.g., before backend unfurl enrichment completes).
 */
export function deriveVideoEmbedInfo(item) {
  const rawUrl = String(item?.url || "").trim();
  const explicitEmbed = resolveAllowlistedEmbedUrl(item?.embedUrl || item?.embed_url);
  let embedUrl = isPlayableVideoEmbed(explicitEmbed, item) ? explicitEmbed : null;
  let thumbUrl = "";
  let platform = item?.platform || "";
  let isVertical = Boolean(
    embedUrl &&
      (embedUrl.includes("tiktok.com/") || /instagram\.com\/(?:reel|tv)\//i.test(embedUrl))
  );

  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      const host = parsed.hostname.toLowerCase();
      if (host === "youtu.be" || host.endsWith(".youtu.be") || host.includes("youtube.com")) {
        let ytId = "";
        if (host === "youtu.be" || host.endsWith(".youtu.be")) {
          ytId = parsed.pathname.split("/").filter(Boolean)[0] || "";
        } else if (parsed.pathname === "/watch") {
          ytId = parsed.searchParams.get("v") || "";
        } else {
          const m = parsed.pathname.match(/^\/(?:embed|shorts|live)\/([A-Za-z0-9_-]{6,})/);
          if (m) ytId = m[1];
        }
        if (parsed.pathname.startsWith("/shorts/")) isVertical = true;
        if (/^[A-Za-z0-9_-]{6,}$/.test(ytId)) {
          embedUrl = embedUrl || `https://www.youtube.com/embed/${ytId}`;
          thumbUrl = `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`;
          platform = platform || "YouTube";
        }
      } else if (host === "vimeo.com" || host === "www.vimeo.com") {
        const vm = parsed.pathname.match(/^\/(\d{5,})/);
        if (vm) {
          embedUrl = embedUrl || `https://player.vimeo.com/video/${vm[1]}`;
          platform = platform || "Vimeo";
        }
      } else if (host.includes("tiktok.com")) {
        isVertical = true;
        const tm = parsed.pathname.match(/\/video\/(\d+)/);
        if (tm) {
          embedUrl = embedUrl || `https://www.tiktok.com/embed/v2/${tm[1]}`;
          platform = platform || "TikTok";
        }
      } else if (host.includes("instagram.com")) {
        const igMatch = parsed.pathname.match(/\/(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
        if (igMatch) {
          const kind = igMatch[1].toLowerCase() === "reels" ? "reel" : igMatch[1].toLowerCase();
          if (kind === "reel" || kind === "tv") isVertical = true;
          if (!embedUrl && kind === "reel") {
            embedUrl = `https://www.instagram.com/reel/${igMatch[2]}/embed`;
          }
          platform = platform || "Instagram";
        }
      } else if (host.includes("facebook.com") || host === "fb.watch") {
        const pathLower = (parsed.pathname || "").toLowerCase();
        const isFbVideo =
          host === "fb.watch" ||
          /\/(?:watch|videos|reel|reels)\b/.test(pathLower) ||
          Boolean(parsed.searchParams.get("v"));
        if (/\/reel\b/.test(pathLower)) isVertical = true;
        if (isFbVideo && !embedUrl && host !== "fb.watch" && !pathLower.startsWith("/share/")) {
          embedUrl = `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(rawUrl)}&show_text=false`;
          platform = platform || "Facebook";
        }
      }
    } catch {}
  }
  return { embedUrl: resolveAllowlistedEmbedUrl(embedUrl), thumbUrl, platform, isVertical };
}

function withAutoplayParam(embedUrl) {
  try {
    const u = new URL(embedUrl);
    if (u.hostname.includes("tiktok.com")) {
      const vidMatch = u.pathname.match(/\/(?:embed\/v2|player\/v1)\/(\d+)/);
      if (vidMatch) {
        return `https://www.tiktok.com/player/v1/${vidMatch[1]}?autoplay=1&music_info=0&description=0&rel=0`;
      }
    }
    if (
      u.hostname.includes("youtube.com") ||
      u.hostname.includes("youtube-nocookie.com") ||
      u.hostname.includes("vimeo.com") ||
      (u.hostname.includes("facebook.com") && u.pathname.includes("/plugins/video.php"))
    ) {
      u.searchParams.set("autoplay", "1");
      u.searchParams.set("playsinline", "1");
    }
    return u.toString();
  } catch {
    return embedUrl;
  }
}

/**
 * Spec 1A: Rich Preview rendered inside the preview container, adapting aspect ratio to video/post dimensions.
 */
export function renderRichPreviewBox(item, uiState = {}, options = {}) {
  const baseBoxClass = options.desktop ? "figma-rich-preview-box is-desktop" : "figma-rich-preview-box";
  const derivedVideo = deriveVideoEmbedInfo(item);
  const safeEmbedUrl = derivedVideo.embedUrl;
  const mediaImages = getPreviewMediaImages(item);
  const singleCover = resolveMediaThumbUrl(item) || mediaImages[0] || derivedVideo.thumbUrl || "";
  const isPrivate =
    item?.previewStatus === "private_or_restricted" ||
    item?.preview_status === "private_or_restricted" ||
    item?.enrich_error === "private_or_restricted";

  // Case 1: Interactive video iframe on allowlisted domain
  if (safeEmbedUrl) {
    const isVert = Boolean(derivedVideo.isVertical || uiState.playingVideoIsVertical);
    const customAspectAttr =
      uiState.playingVideoAspect && /^\d+\s*\/\s*\d+$/.test(String(uiState.playingVideoAspect))
        ? ` style="aspect-ratio: ${escHtml(String(uiState.playingVideoAspect))};"`
        : "";
    if (uiState.videoPlaying) {
      const directVideoUrl = resolveAllowlistedDirectVideoUrl(uiState.playingVideoDirectUrl);
      const activeSrc = withAutoplayParam(safeEmbedUrl);
      const playingClass = isVert
        ? `${baseBoxClass} is-playing is-vertical-video`
        : `${baseBoxClass} is-playing`;
      const mediaEl = directVideoUrl
        ? `<video
            class="figma-preview-video"
            src="${escHtml(directVideoUrl)}"
            ${singleCover ? `poster="${escHtml(singleCover)}"` : ""}
            controls
            loop
            autoplay
            playsinline
          ></video>`
        : `<iframe
            class="figma-preview-iframe"
            src="${escHtml(activeSrc)}"
            title="${escHtml(item?.title || pickLang("ตัวอย่างวิดีโอ", "Video preview"))}"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
            allowfullscreen
            sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
            referrerpolicy="strict-origin-when-cross-origin"
          ></iframe>`;
      return `
        <div class="${playingClass}"${customAspectAttr} data-node-id="319:6103">
          ${mediaEl}
          <button
            type="button"
            class="figma-preview-close-btn"
            data-action="stop-embed-video"
            title="${escHtml(pickLang("ปิดตัวเล่นวิดีโอ", "Close video player"))}"
            aria-label="${escHtml(pickLang("ปิดตัวเล่นวิดีโอ", "Close video player"))}"
          >
            ${icons.close(14)}
          </button>
        </div>
      `;
    }
    const posterBoxClass = isVert
      ? `${baseBoxClass} has-media is-vertical-video`
      : `${baseBoxClass} has-media`;
    const playLoading = Boolean(uiState.playingVideoLoading);
    return `
      <div class="${posterBoxClass}" data-node-id="319:6103">
        ${
          singleCover
            ? `<img class="figma-preview-img" src="${escHtml(singleCover)}" alt="${escHtml(item?.title || "")}" referrerpolicy="no-referrer" />`
            : `<div class="figma-preview-video-poster"></div>`
        }
        <button
          type="button"
          class="figma-preview-play-btn${playLoading ? " is-loading" : ""}"
          data-action="play-embed-video"
          aria-label="${escHtml(pickLang("เล่นวิดีโอตัวอย่าง", "Play video preview"))}"
          ${playLoading ? "disabled" : ""}
        >
          ${icons.play(22)}
        </button>
        <span class="figma-preview-badge">${escHtml(derivedVideo.platform || item?.platform || "Video")} · ${playLoading ? escHtml(pickLang("กำลังเตรียมคลิป...", "Preparing video...")) : escHtml(pickLang("แตะเพื่อเล่น", "Tap to play"))}</span>
      </div>
    `;
  }

  // Case 2: Multi-image carousel (2–5 images inside adaptive preview container)
  if (mediaImages.length >= 2) {
    const total = mediaImages.length;
    const rawIdx = Number(uiState.carouselIndex || 0);
    const activeIdx = ((rawIdx % total) + total) % total;
    const currentSrc = mediaImages[activeIdx];
    const safeOrigUrl = safeHrefUrl(item?.url);
    const isLastSlide = activeIdx === total - 1;
    return `
      <div class="${baseBoxClass} has-media" data-node-id="319:6103">
        <img
          class="figma-preview-img is-zoomable"
          src="${escHtml(currentSrc)}"
          alt="${escHtml(item?.title || "")}"
          referrerpolicy="no-referrer"
          data-action="open-image-lightbox"
          data-slide-img="1"
          data-item-id="${escHtml(item?.id || "")}"
          title="${escHtml(pickLang("แตะเพื่อขยายเต็มจอ", "Tap to zoom"))}"
        />
        <div class="figma-slide-fallback" data-slide-fallback="1" hidden>
          <span>${escHtml(pickLang("ไม่สามารถโหลดรูปภาพนี้ได้", "Unable to load this image"))}</span>
          ${
            safeOrigUrl
              ? `<a href="${escHtml(safeOrigUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(pickLang("เปิดดูในโพสต์ต้นฉบับ ↗", "Open in original post ↗"))}</a>`
              : ""
          }
        </div>
        <button
          type="button"
          class="figma-carousel-arrow prev"
          data-action="carousel-prev"
          data-id="${escHtml(item.id)}"
          aria-label="${escHtml(pickLang("รูปก่อนหน้า", "Previous photo"))}"
        >‹</button>
        <button
          type="button"
          class="figma-carousel-arrow next"
          data-action="carousel-next"
          data-id="${escHtml(item.id)}"
          aria-label="${escHtml(pickLang("รูปถัดไป", "Next photo"))}"
        >›</button>
        <span class="figma-preview-badge">${activeIdx + 1}/${total}</span>
        ${
          isLastSlide && safeOrigUrl
            ? `<a
                class="figma-preview-more-link"
                href="${escHtml(safeOrigUrl)}"
                target="_blank"
                rel="noopener noreferrer"
              >${escHtml(pickLang("ดูรูปทั้งหมดในโพสต์ต้นฉบับ ↗", "View all photos in original post ↗"))}</a>`
            : ""
        }
        <button
          type="button"
          class="figma-preview-zoom-btn"
          data-action="open-image-lightbox"
          title="${escHtml(pickLang("ขยายรูปเต็มจอ", "Expand image"))}"
          aria-label="${escHtml(pickLang("ขยายรูปเต็มจอ", "Expand image"))}"
        >⤢ ${escHtml(pickLang("ขยาย", "Expand"))}</button>
        <div class="figma-carousel-dots">
          ${mediaImages
            .map(
              (_, i) => `
            <button
              type="button"
              class="figma-carousel-dot ${i === activeIdx ? "active" : ""}"
              data-action="carousel-dot"
              data-id="${escHtml(item.id)}"
              data-index="${i}"
              aria-label="${escHtml(pickLang(`รูปที่ ${i + 1}`, `Photo ${i + 1}`))}"
            ></button>`
            )
            .join("")}
        </div>
      </div>
    `;
  }

  // Case 3: Single cover image
  if (singleCover) {
    const safeOrigUrl = safeHrefUrl(item?.url);
    return `
      <div class="${baseBoxClass} has-media" data-node-id="319:6103">
        <img
          class="figma-preview-img is-zoomable"
          src="${escHtml(singleCover)}"
          alt="${escHtml(item?.title || "")}"
          referrerpolicy="no-referrer"
          data-action="open-image-lightbox"
          data-slide-img="1"
          data-item-id="${escHtml(item?.id || "")}"
          title="${escHtml(pickLang("แตะเพื่อขยายเต็มจอ", "Tap to zoom"))}"
        />
        <div class="figma-slide-fallback" data-slide-fallback="1" hidden>
          <span>${escHtml(pickLang("ไม่สามารถโหลดรูปภาพนี้ได้", "Unable to load this image"))}</span>
          ${
            safeOrigUrl
              ? `<a href="${escHtml(safeOrigUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(pickLang("เปิดดูในโพสต์ต้นฉบับ ↗", "Open in original post ↗"))}</a>`
              : ""
          }
        </div>
        <button
          type="button"
          class="figma-preview-zoom-btn"
          data-action="open-image-lightbox"
          title="${escHtml(pickLang("ขยายรูปเต็มจอ", "Expand image"))}"
          aria-label="${escHtml(pickLang("ขยายรูปเต็มจอ", "Expand image"))}"
        >⤢ ${escHtml(pickLang("ขยาย", "Expand"))}</button>
      </div>
    `;
  }

  // Case 4: Private/restricted post or exact Figma fallback card (#f0ecfa) when no cover/media
  if (isPrivate) {
    return `
      <div class="${baseBoxClass} is-fallback is-private" data-node-id="319:6103">
        <p class="figma-preview-fallback-title">${escHtml(pickLang("ไม่สามารถแสดงตัวอย่างได้", "Preview unavailable"))}</p>
        <p class="figma-preview-fallback-sub">${escHtml(pickLang("โพสต์นี้เป็นแบบส่วนตัว (Private) หรือถูกจำกัดสิทธิ์การเข้าถึง กรุณากดเปิดลิงก์ต้นฉบับเพื่อดูเนื้อหา", "This post is private or restricted. Please open the original link to view it."))}</p>
      </div>
    `;
  }

  const igProfileHandle = extractInstagramProfileHandle(
    item?.canonicalUrl || item?.canonical_url || item?.url
  );
  return `
    <div class="${baseBoxClass} is-fallback" data-node-id="319:6103">
      ${
        igProfileHandle
          ? `<span class="figma-preview-fallback-handle">${escHtml(igProfileHandle)}</span>`
          : ""
      }
      <p class="figma-preview-fallback-title">${escHtml(pickLang("ไม่มีตัวอย่างลิงก์", "No link preview"))}</p>
      <p class="figma-preview-fallback-sub">${escHtml(pickLang("เปิดลิงก์ต้นฉบับเพื่อดูเนื้อหา", "Open the original link to view"))}</p>
    </div>
  `;
}

/**
 * Shared modals for Link Detail & Desktop PC Right Inspector:
 * - 319:5253 AI Confirm
 * - 319:5264 AI Loading
 * - 319:5271 AI Success
 * - 319:5279 AI Error
 * - 319:5120 Note Multiline Edit Modal
 * - 319:5131 Add Tag Modal
 */
export function renderLinkDetailModals(state, item) {
  if (!item) return "";
  const ui = state.ui;

  if (ui.imageLightboxOpen) {
    const mediaImages = getPreviewMediaImages(item);
    const derivedVideo = deriveVideoEmbedInfo(item);
    const singleCover = resolveMediaThumbUrl(item) || mediaImages[0] || derivedVideo.thumbUrl || "";
    const list = mediaImages.length >= 2 ? mediaImages : singleCover ? [singleCover] : [];
    if (list.length) {
      const total = list.length;
      const rawIdx = Number(ui.carouselIndex || 0);
      const activeIdx = ((rawIdx % total) + total) % total;
      const currentSrc = list[activeIdx];
      const safeOrigUrl = safeHrefUrl(item?.url);
      const isLastSlide = total >= 2 && activeIdx === total - 1;
      return `
        <div class="modal-backdrop center figma-lightbox-backdrop" data-action="close-image-lightbox">
          <div class="figma-lightbox-stage">
            <button
              type="button"
              class="figma-lightbox-close-btn"
              data-action="close-image-lightbox"
              title="${escHtml(pickLang("ปิดภาพขยาย", "Close image"))}"
              aria-label="${escHtml(pickLang("ปิดภาพขยาย", "Close image"))}"
            >
              ${icons.close(18)}
            </button>
            ${
              total >= 2
                ? `<span class="figma-lightbox-counter">${activeIdx + 1}/${total}</span>`
                : ""
            }
            <img
              class="figma-lightbox-img"
              src="${escHtml(currentSrc)}"
              alt="${escHtml(item?.title || "")}"
              referrerpolicy="no-referrer"
              data-slide-img="1"
              data-item-id="${escHtml(item?.id || "")}"
            />
            <div class="figma-slide-fallback" data-slide-fallback="1" hidden>
              <span>${escHtml(pickLang("ไม่สามารถโหลดรูปภาพนี้ได้", "Unable to load this image"))}</span>
              ${
                safeOrigUrl
                  ? `<a href="${escHtml(safeOrigUrl)}" target="_blank" rel="noopener noreferrer">${escHtml(pickLang("เปิดดูในโพสต์ต้นฉบับ ↗", "Open in original post ↗"))}</a>`
                  : ""
              }
            </div>
            ${
              total >= 2
                ? `
              <button
                type="button"
                class="figma-carousel-arrow prev figma-lightbox-arrow"
                data-action="carousel-prev"
                data-id="${escHtml(item.id)}"
                aria-label="${escHtml(pickLang("รูปก่อนหน้า", "Previous photo"))}"
              >‹</button>
              <button
                type="button"
                class="figma-carousel-arrow next figma-lightbox-arrow"
                data-action="carousel-next"
                data-id="${escHtml(item.id)}"
                aria-label="${escHtml(pickLang("รูปถัดไป", "Next photo"))}"
              >›</button>`
                : ""
            }
            ${
              isLastSlide && safeOrigUrl
                ? `<a
                    class="figma-lightbox-more-link"
                    href="${escHtml(safeOrigUrl)}"
                    target="_blank"
                    rel="noopener noreferrer"
                  >${escHtml(pickLang("ดูรูปทั้งหมดในโพสต์ต้นฉบับ ↗", "View all photos in original post ↗"))}</a>`
                : ""
            }
          </div>
        </div>
      `;
    }
  }

  if (ui.aiConfirmModalOpen || ui.aiSummaryStatus === "confirm") {
    return `
      <div class="modal-backdrop center figma-dialog-backdrop" data-action="close-ai-confirm">
        <div class="figma-dialog-card" data-node-id="319:5253">
          <h3 class="figma-dialog-title">${escHtml(pickLang("ยืนยันการสรุปด้วย AI", "Confirm AI Summary"))}</h3>
          <div class="figma-ai-token-notice">
            ${escHtml(pickLang("ผู้ให้บริการ AI ที่คุณเชื่อมต่อจะประมวลผลเนื้อหาต้นฉบับ โดยใช้ Token ของคุณ และอาจมีค่าใช้จ่าย", "Your connected AI provider will process the original content using your token (standard usage charges may apply)."))}
          </div>
          <div class="figma-dialog-actions">
            <button type="button" class="figma-btn-outline-44" data-action="close-ai-confirm">${escHtml(t("cancel"))}</button>
            <button type="button" class="figma-btn-red-44" data-action="confirm-ai-summarize" data-id="${escHtml(item.id)}" data-force-refresh="1">${escHtml(t("confirm"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (ui.aiSummaryStatus === "loading") {
    return `
      <div class="modal-backdrop center figma-dialog-backdrop">
        <div class="figma-dialog-card" data-node-id="319:5264">
          <h3 class="figma-dialog-title">${escHtml(pickLang("กำลังสรุปเนื้อหา…", "Summarizing…"))}</h3>
          <p class="figma-dialog-sub">${escHtml(pickLang("กำลังตรวจว่าเปิดอ่านต้นฉบับได้", "Checking source accessibility"))}</p>
          <button type="button" class="figma-btn-outline-44 full" data-action="close-ai-confirm">${escHtml(t("cancel"))}</button>
        </div>
      </div>
    `;
  }

  if (ui.aiSummaryStatus === "success") {
    return `
      <div class="modal-backdrop center figma-dialog-backdrop" data-action="close-ai-confirm">
        <div class="figma-dialog-card" data-node-id="319:5271">
          <h3 class="figma-dialog-title">${escHtml(pickLang("สรุปจากต้นฉบับ", "Original summary"))}</h3>
          <div class="figma-ai-result-box">
            ${escHtml(item.aiSummary || pickLang("สรุปเนื้อหาเรียบร้อยแล้ว", "Summary completed"))}
          </div>
          <button type="button" class="figma-btn-outline-44 full" data-action="close-ai-confirm">${escHtml(t("close"))}</button>
        </div>
      </div>
    `;
  }

  if (ui.aiSummaryStatus === "error") {
    return `
      <div class="modal-backdrop center figma-dialog-backdrop" data-action="close-ai-confirm">
        <div class="figma-dialog-card" data-node-id="319:5279">
          <h3 class="figma-dialog-title">${escHtml(pickLang("สรุปไม่สำเร็จ", "Summary failed"))}</h3>
          <p class="figma-dialog-sub">${escHtml(pickLang("เข้าถึงเนื้อหาต้นฉบับไม่ได้ จึงยังไม่มีสรุปให้แสดง", "Unable to access source content to generate a summary"))}</p>
          <div class="figma-dialog-actions">
            <button type="button" class="figma-btn-outline-44" data-action="close-ai-confirm">${escHtml(t("close"))}</button>
            <button type="button" class="figma-btn-red-44" data-action="confirm-ai-summarize" data-id="${escHtml(item.id)}" data-force-refresh="1">${escHtml(pickLang("ลองอีกครั้ง", "Try again"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (ui.titleEditing) {
    const { displayTitle } = formatPostDetailTitleAndDesc(item);
    return `
      <div class="modal-backdrop center figma-dialog-backdrop" data-action="cancel-title-edit">
        <div class="figma-dialog-card" data-node-id="319:5120-title">
          <h3 class="figma-dialog-title">${escHtml(pickLang("แก้ไขชื่อลิงก์", "Edit link title"))}</h3>
          <input
            type="text"
            class="figma-modal-input"
            placeholder="${escHtml(pickLang("กรอกชื่อลิงก์...", "Enter link title..."))}"
            value="${escHtml(ui.titleDraft ?? displayTitle ?? item.title ?? "")}"
            data-bind-title-draft="1"
          />
          <div class="figma-dialog-actions">
            <button type="button" class="figma-btn-outline-44" data-action="cancel-title-edit">${escHtml(t("cancel"))}</button>
            <button type="button" class="figma-btn-red-44" data-action="save-title-inline" data-id="${escHtml(item.id)}">${escHtml(t("save"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (ui.noteEditing) {
    return `
      <div class="modal-backdrop center figma-dialog-backdrop" data-action="cancel-note-edit">
        <div class="figma-dialog-card" data-node-id="319:5120">
          <h3 class="figma-dialog-title">${escHtml(pickLang("แก้ไขโน้ต", "Edit note"))}</h3>
          <textarea
            class="figma-modal-textarea"
            placeholder="${escHtml(pickLang("กลับมาเปิดลิงก์นี้ช่วงวันหยุด...", "Revisit this link on the weekend..."))}"
            data-bind-note-draft="1"
          >${escHtml(ui.noteDraft ?? item.note ?? "")}</textarea>
          <div class="figma-dialog-actions">
            <button type="button" class="figma-btn-outline-44" data-action="cancel-note-edit">${escHtml(t("cancel"))}</button>
            <button type="button" class="figma-btn-red-44" data-action="save-note-inline" data-id="${escHtml(item.id)}">${escHtml(t("save"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  if (ui.tagPopoverOpen) {
    const quickTags = getLang() === "en" ? ["#readlater", "#cafe", "#travel", "#ideas", "#food"] : ["#อ่านทีหลัง", "#คาเฟ่", "#เที่ยว", "#ไอเดีย", "#อาหาร"];
    return `
      <div class="modal-backdrop center figma-dialog-backdrop" data-action="toggle-tag-popover">
        <div class="figma-dialog-card" data-node-id="319:5131">
          <h3 class="figma-dialog-title">${escHtml(pickLang("เพิ่มแท็ก", "Add tag"))}</h3>
          <input
            type="text"
            class="figma-modal-input"
            placeholder="${escHtml(pickLang("อ่านทีหลัง", "readlater"))}"
            value="${escHtml(ui.tagDraft || "")}"
            data-bind-tag-draft="1"
          />
          <div class="figma-quick-tag-row">
            ${quickTags
              .map(
                (tag) => `
              <button type="button" class="figma-tag-suggest-btn" data-action="add-tag-inline" data-id="${escHtml(item.id)}" data-tag="${escHtml(tag)}">
                ${escHtml(tag)}
              </button>`
              )
              .join("")}
          </div>
          <div class="figma-dialog-actions">
            <button type="button" class="figma-btn-outline-44" data-action="toggle-tag-popover">${escHtml(t("cancel"))}</button>
            <button type="button" class="figma-btn-red-44" data-action="add-tag-inline" data-id="${escHtml(item.id)}">${escHtml(pickLang("เพิ่มแท็ก", "Add tag"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  return "";
}

export function resolveDetailNavIds(state) {
  const links = state?.data?.links || [];
  const existingIds = new Set(links.map((l) => l.id));
  const rawNav = Array.isArray(state?.ui?.detailNavIds) ? state.ui.detailNavIds : [];
  const filtered = rawNav.filter((id) => existingIds.has(id));
  return filtered.length > 0 ? filtered : links.map((l) => l.id);
}

export function renderOriginalDescriptionBlock(item, uiState = {}) {
  const rawDesc = String(item?.description || "").trim();
  const { displayDesc } = formatPostDetailTitleAndDesc(item);
  const effUrl = String(item?.canonical_url || item?.canonicalUrl || item?.url || "").toLowerCase();
  const platLower = String(item?.platform || "").toLowerCase();
  const isSocial =
    platLower.includes("facebook") ||
    platLower.includes("instagram") ||
    platLower.includes("tiktok") ||
    effUrl.includes("facebook.com") ||
    effUrl.includes("fb.watch") ||
    effUrl.includes("instagram.com") ||
    effUrl.includes("tiktok.com");
  const fullDesc = isSocial
    ? displayDesc || (displayDesc === "" ? "" : rawDesc)
    : rawDesc.length >= (displayDesc || "").length
      ? rawDesc
      : displayDesc;
  if (!fullDesc) return "";
  const isLong = fullDesc.length > 180 || fullDesc.split(/\r?\n/).length > 4;
  const expanded = Boolean(uiState?.descExpanded);
  return `
    <div class="figma-detail-desc-block ${isLong && !expanded ? "clamped" : ""}">
      <div class="figma-detail-desc-head">
        <span class="figma-detail-sec-label">${escHtml(pickLang("คำอธิบายจากโพสต์ต้นฉบับ", "Original post description"))}</span>
      </div>
      <p class="figma-detail-post-desc">${escHtml(fullDesc)}</p>
      ${
        isLong
          ? `<button type="button" class="figma-detail-desc-toggle" data-action="toggle-desc-expand">
               ${expanded ? escHtml(pickLang("ย่อข้อความ", "Show less")) : escHtml(pickLang("อ่านเพิ่มเติม", "Read more"))}
             </button>`
          : ""
      }
    </div>
  `;
}

export function isFolderSharedFlag(folder) {
  if (!folder) return false;
  if (folder.is_shared === true || folder.shared === true || folder.isShared === true) return true;
  if (Number(folder.sharedCount ?? folder.member_count ?? 0) > 0) return true;
  if (folder.role && String(folder.role).trim().toLowerCase() !== "owner") return true;
  return false;
}

function formatEngagementRelativeTime(iso) {
  if (!iso) return pickLang("เมื่อสักครู่", "Just now");
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return pickLang("เมื่อสักครู่", "Just now");
  const diffSec = Math.max(0, Math.floor((Date.now() - dt.getTime()) / 1000));
  if (diffSec < 60) return pickLang("เมื่อสักครู่", "Just now");
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return pickLang(`${diffMin} นาทีที่แล้ว`, `${diffMin}m ago`);
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return pickLang(`${diffHr} ชั่วโมงที่แล้ว`, `${diffHr}h ago`);
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return pickLang(`${diffDay} วันที่แล้ว`, `${diffDay}d ago`);
  try {
    return dt.toLocaleDateString(getLang() === "en" ? "en-US" : "th-TH", { day: "numeric", month: "short" });
  } catch {
    return String(iso).slice(0, 10);
  }
}

export function renderSharedEngagementSection(state, item) {
  if (!item?.id) return "";
  const folders = state?.data?.folders || [];
  const folder = item.folderId ? folders.find((f) => f.id === item.folderId) || getFolderById(item.folderId) : null;
  const ui = state?.ui || {};
  const engagement = ui.itemEngagementById?.[item.id] || null;
  const folderKnown = Boolean(folder);
  const folderShared = isFolderSharedFlag(folder);
  const isShared = folderKnown ? folderShared : Boolean(engagement?.isSharedFolder);

  const isLoading = !engagement || Boolean(engagement.loading) || (!engagement.loaded && !engagement.error);
  const hasError = !isLoading && Boolean(engagement?.error);
  const roleNorm = String(engagement?.role || folder?.role || "owner").trim().toLowerCase();
  const canComment = engagement?.loaded ? Boolean(engagement.canComment) : roleNorm !== "viewer";
  const canReact = engagement?.loaded ? Boolean(engagement.canReact) : roleNorm !== "viewer";
  const comments = Array.isArray(engagement?.comments) ? engagement.comments : [];
  const reactions = Array.isArray(engagement?.reactions) ? engagement.reactions : [];
  const activeReactionMap = new Map(reactions.map((r) => [r.emoji, r]));
  const activeTab = ui.emojiPickerTab || "popular";
  const currentCategory = EMOJI_PICKER_CATEGORIES.find((c) => c.id === activeTab) || EMOJI_PICKER_CATEGORIES[0];
  const draftVal = ui.commentDraftByItemId?.[item.id] ?? "";
  const safeId = escHtml(item.id);
  const controlsDisabled = isLoading || (hasError && !engagement?.loaded);
  const disabledAttr = controlsDisabled ? "disabled" : "";
  const pickerOpen = !controlsDisabled && ui.emojiPickerOpenForItemId === item.id && canReact;

  // Build IG-style reaction bar: active reactions first, plus remaining quick defaults when writable
  const quickSuggestions = canReact
    ? QUICK_REACTION_EMOJIS.filter((em) => !activeReactionMap.has(em)).slice(0, Math.max(0, 6 - reactions.length))
    : [];
  const emptyPrompt = canComment
    ? isShared
      ? pickLang("ยังไม่มีความคิดเห็น · เริ่มคุยกับเพื่อนในโฟลเดอร์ได้เลย", "No comments yet · Start a conversation in this folder")
      : pickLang("ยังไม่มีความคิดเห็น · เขียนโน้ตหรือความคิดเห็นบนโพสต์นี้ได้เลย", "No comments yet · Write a note or comment on this post")
    : pickLang("ยังไม่มีความคิดเห็น", "No comments yet");
  const composerPlaceholder = isShared ? pickLang("แสดงความคิดเห็นในโฟลเดอร์แชร์...", "Comment in shared folder...") : pickLang("เขียนความคิดเห็นบนโพสต์นี้...", "Write a comment on this post...");

  return `
    <section
      class="shared-engagement-block ${isLoading ? "is-loading" : ""}"
      data-shared-engagement="${safeId}"
      aria-busy="${isLoading ? "true" : "false"}"
    >
      <div class="shared-engagement-inner">
        <div class="shared-engagement-head">
          <div class="shared-engagement-title-wrap">
            <span class="shared-engagement-ico">${icons.chat(16)}</span>
            <h3 class="shared-engagement-title">${escHtml(pickLang("ความคิดเห็นและปฏิกิริยา", "Comments & Reactions"))}</h3>
            <span class="shared-engagement-count">${Number(engagement?.commentCount ?? engagement?.comment_count ?? comments.length)}</span>
          </div>
          ${
            roleNorm === "viewer"
              ? `<span class="shared-role-pill viewer">${escHtml(pickLang("สิทธิ์ดูอย่างเดียว", "View only"))}</span>`
              : ""
          }
        </div>

        ${
          hasError
            ? `<div class="shared-engagement-error-banner" role="alert">
                 <span>${escHtml(engagement.error)}</span>
                 <button type="button" class="shared-engagement-retry-btn" data-retry-engagement="${safeId}">${escHtml(pickLang("ลองใหม่", "Retry"))}</button>
               </div>`
            : ""
        }

        <div class="reaction-bar" role="group" aria-label="${escHtml(pickLang("ปฏิกิริยาต่อโพสต์", "Post reactions"))}">
          ${reactions
            .map((r) => {
              const reactorNames = (r.reactors || []).map((u) => u.display_name || pickLang("สมาชิก", "Member")).join(", ");
              const cls = `reaction-pill ${r.reacted_by_me ? "active" : ""}`;
              if (!canReact) {
                return `<span class="${cls} readonly" title="${escHtml(reactorNames)}"><span class="reaction-emoji">${escHtml(r.emoji)}</span><span class="reaction-count">${Number(r.count || 0)}</span></span>`;
              }
              return `
                <button
                  type="button"
                  class="${cls}"
                  data-toggle-reaction="${safeId}"
                  data-emoji="${escHtml(r.emoji)}"
                  title="${escHtml(reactorNames || r.emoji)}"
                  ${disabledAttr}
                >
                  <span class="reaction-emoji">${escHtml(r.emoji)}</span>
                  <span class="reaction-count">${Number(r.count || 0)}</span>
                </button>`;
            })
            .join("")}
          ${quickSuggestions
            .map(
              (em) => `
            <button
              type="button"
              class="reaction-pill suggestion"
              data-toggle-reaction="${safeId}"
              data-emoji="${escHtml(em)}"
              title="${escHtml(pickLang(`กดปฏิกิริยา ${em}`, `React with ${em}`))}"
              ${disabledAttr}
            >
              <span class="reaction-emoji">${escHtml(em)}</span>
            </button>`
            )
            .join("")}
          ${
            canReact
              ? `<button
                   type="button"
                   class="reaction-add-btn ${pickerOpen ? "active" : ""}"
                   data-toggle-emoji-picker="${safeId}"
                   title="${escHtml(pickLang("เลือกอิโมจิเพิ่มเติม", "Choose more emoji"))}"
                   aria-label="${escHtml(pickLang("เลือกอิโมจิเพิ่มเติม", "Choose more emoji"))}"
                   ${disabledAttr}
                 >${icons.plus(14)}</button>`
              : ""
          }
        </div>

        ${
          pickerOpen
            ? `
          <div class="emoji-picker-popover" role="dialog" aria-label="${escHtml(pickLang("เลือกอิโมจิมาตรฐาน", "Choose standard emoji"))}">
            <div class="emoji-picker-tabs">
              ${EMOJI_PICKER_CATEGORIES.map(
                (cat) => `
                <button
                  type="button"
                  class="emoji-picker-tab ${cat.id === currentCategory.id ? "active" : ""}"
                  data-emoji-picker-tab="${escHtml(cat.id)}"
                >${escHtml(pickLang(cat.label, cat.labelEn || cat.label))}</button>`
              ).join("")}
            </div>
            <div class="emoji-picker-grid">
              ${currentCategory.emojis
                .map(
                  (em) => `
                <button
                  type="button"
                  class="emoji-picker-btn ${activeReactionMap.get(em)?.reacted_by_me ? "active" : ""}"
                  data-toggle-reaction="${safeId}"
                  data-emoji="${escHtml(em)}"
                  aria-label="${escHtml(pickLang(`เลือก ${em}`, `Select ${em}`))}"
                >${escHtml(em)}</button>`
                )
                .join("")}
            </div>
            <div class="emoji-picker-custom-row">
              <input
                type="text"
                class="emoji-picker-custom-input"
                maxlength="16"
                placeholder="${escHtml(pickLang("พิมพ์อิโมจิจากคีย์บอร์ด เช่น 🧋", "Type an emoji from keyboard e.g. 🧋"))}"
                data-custom-emoji-input="${safeId}"
              />
              <button
                type="button"
                class="emoji-picker-custom-submit"
                data-submit-custom-emoji="${safeId}"
              >${escHtml(pickLang("เพิ่ม", "Add"))}</button>
            </div>
          </div>`
            : ""
        }

        ${
          engagement?.hasMoreComments
            ? `<p class="shared-engagement-hint">${escHtml(pickLang(`แสดง 500 ความคิดเห็นล่าสุดจากทั้งหมด ${Number(engagement?.commentCount || comments.length)} รายการ`, `Showing latest 500 of ${Number(engagement?.commentCount || comments.length)} comments`))}</p>`
            : ""
        }

        ${
          comments.length === 0
            ? `<p class="shared-engagement-hint">${emptyPrompt}</p>`
            : `<div class="comment-list">
                ${comments
                  .map((c) => {
                    const author = String(c.author_name || pickLang("สมาชิก", "Member"));
                    const initial = getAvatarInitial(author);
                    const isEditing = !isLoading && ui.editingCommentId === c.id;
                    return `
                      <div class="comment-item" data-comment-id="${escHtml(c.id)}">
                        <div class="comment-avatar">${escHtml(initial)}</div>
                        <div class="comment-content">
                          <div class="comment-meta">
                            <strong class="comment-author">${escHtml(author)}</strong>
                            <span class="comment-time">${escHtml(formatEngagementRelativeTime(c.created_at))}${c.edited_at ? escHtml(pickLang(" · แก้ไขแล้ว", " · Edited")) : ""}</span>
                            <div class="comment-item-actions">
                              ${
                                c.can_edit && !isEditing
                                  ? `<button type="button" class="comment-action-btn" data-edit-comment="${escHtml(c.id)}" data-item-id="${safeId}" title="${escHtml(pickLang("แก้ไขความคิดเห็น", "Edit comment"))}" aria-label="${escHtml(pickLang("แก้ไขความคิดเห็น", "Edit comment"))}" ${disabledAttr}>${icons.pencil(13)}</button>`
                                  : ""
                              }
                              ${
                                c.can_delete && !isEditing
                                  ? `<button type="button" class="comment-action-btn danger" data-delete-comment="${escHtml(c.id)}" data-item-id="${safeId}" title="${escHtml(pickLang("ลบความคิดเห็น", "Delete comment"))}" aria-label="${escHtml(pickLang("ลบความคิดเห็น", "Delete comment"))}" ${disabledAttr}>${icons.trash(13)}</button>`
                                  : ""
                              }
                            </div>
                          </div>
                          ${
                            isEditing
                              ? `<div class="comment-edit-box">
                                   <textarea
                                     class="comment-edit-input"
                                     rows="2"
                                     maxlength="1000"
                                     data-edit-comment-input="${escHtml(c.id)}"
                                   >${escHtml(ui.editingCommentDraft ?? c.body)}</textarea>
                                   <div class="comment-edit-actions">
                                     <button type="button" class="btn-outline-pill sm" data-cancel-comment-edit="1">${escHtml(t("cancel"))}</button>
                                     <button type="button" class="btn-accent-pill sm" data-save-comment-edit="${escHtml(c.id)}" data-item-id="${safeId}">${escHtml(t("save"))}</button>
                                   </div>
                                 </div>`
                              : `<p class="comment-body">${escHtml(c.body)}</p>`
                          }
                        </div>
                      </div>`;
                  })
                  .join("")}
              </div>`
        }

        ${
          canComment
            ? `<div class="comment-composer">
                 <textarea
                   class="comment-composer-input"
                   rows="2"
                   maxlength="1000"
                   placeholder="${composerPlaceholder}"
                   data-comment-input="${safeId}"
                   ${disabledAttr}
                 >${escHtml(draftVal)}</textarea>
                 <button type="button" class="comment-send-btn" data-submit-comment="${safeId}" ${disabledAttr}>${escHtml(pickLang("ส่ง", "Send"))}</button>
               </div>`
            : `<div class="comment-readonly-banner">
                 <span>${escHtml(pickLang("คุณมีสิทธิ์ดูอย่างเดียว · ไม่สามารถแสดงความคิดเห็นหรือกดปฏิกิริยาได้", "You have view-only access · You cannot comment or react"))}</span>
               </div>`
        }
      </div>
      ${
        isLoading
          ? `<div class="shared-engagement-loading-overlay" role="status" aria-live="polite">
               <div class="shared-engagement-loading-pill">
                 <span class="shared-engagement-spinner" aria-hidden="true"></span>
                 <span>${escHtml(pickLang("กำลังโหลดความคิดเห็น...", "Loading comments..."))}</span>
               </div>
             </div>`
          : ""
      }
    </section>
  `;
}

export function renderLinkDetailScreen(state) {
  const links = state.data.links || [];
  const item = getLinkById(state.ui.activeLinkId) || links[0];
  if (!item) {
    return `<div class="app-pad"><button class="btn-outline-pill" data-nav="home">${escHtml(pickLang("กลับหน้าหลัก", "Back to home"))}</button></div>`;
  }
  const folder = getFolderById(item.folderId);
  const navIds = resolveDetailNavIds(state);
  const idx = Math.max(0, navIds.indexOf(item.id));
  const isSeen = item.status === "read";
  const canEdit = canEditItemContent(item, state.data.folders, state.data.user?.id);
  const backTarget = state.ui.prevScreen === "folderDetail" ? "folderDetail" : "home";
  const sourceLabel =
    state.ui.detailContextLabel ||
    (folder?.name ? localizeSystemFolderName(folder.name, { asWatchLater: true }) : pickLang("บันทึกล่าสุด", "Recently saved"));
  const { displayTitle } = formatPostDetailTitleAndDesc(item);

  return `
    <div class="figma-detail-page" data-node-id="319:6090">
      <div class="figma-detail-topbar" data-node-id="319:6091">
        <button type="button" class="figma-back-btn" data-nav="${backTarget}" aria-label="${escHtml(t("back"))}">
          ${icons.back(22)}
        </button>
        <div class="figma-detail-top-titles">
          <h1 class="figma-detail-top-heading">${escHtml(t("details"))}</h1>
          <p class="figma-detail-top-sub">${idx + 1}/${Math.max(1, navIds.length)} · ${escHtml(sourceLabel)}</p>
        </div>
        <div style="display:flex;align-items:center;gap:4px;">
          ${
            canEdit && canPinItemInFolder(item, state.data.folders)
              ? `<button type="button" class="pin-btn ${item.isPinned ? "active" : ""}" data-toggle-pin="${escHtml(item.id)}" title="${escHtml(item.isPinned ? t("unpin") : t("pin"))}">
                   ${icons.pin(16)}
                 </button>`
              : ""
          }
          ${
            canEdit
              ? `<button type="button" class="cherry-btn ${item.favorite ? "active" : ""}" data-toggle-fav="${escHtml(item.id)}" title="${escHtml(t("favorites"))}">
                   ${icons.cherry(20)}
                 </button>`
              : `<span class="shared-engagement-role-badge">${escHtml(t("viewOnly"))}</span>`
          }
        </div>
      </div>

      <div class="figma-detail-scroll" data-detail-swipe-host="1">
        <button type="button" class="figma-detail-edge-hint" data-link-nav="-1" ${navIds.length <= 1 ? "disabled" : ""}>
          <span class="figma-edge-chevron" style="display:inline-block;transform:rotate(180deg);">⌄</span>
          <span>${escHtml(t("prevPost"))}</span>
        </button>

        ${renderRichPreviewBox(item, state.ui)}

        <div class="figma-detail-post-info">
          <div class="figma-detail-title-row">
            <a
              class="figma-detail-post-title-link"
              href="${escHtml(safeHrefUrl(item.url))}"
              target="_blank"
              rel="noopener noreferrer"
            >
              <span>${escHtml(displayTitle)}</span>
              <span class="figma-detail-ext-icon">${icons.externalLink(18)}</span>
            </a>
            ${
              canEditItemTitle(item, state.data.folders, state.data.user?.id)
                ? `<button
                     type="button"
                     class="figma-detail-title-edit-btn"
                     data-action="open-edit-title"
                     data-id="${escHtml(item.id)}"
                     title="${escHtml(pickLang("แก้ไขชื่อ", "Edit title"))}"
                     aria-label="${escHtml(pickLang("แก้ไขชื่อ", "Edit title"))}"
                   >
                     ${icons.pencil(15)}
                   </button>`
                : ""
            }
          </div>
          <p class="figma-detail-post-meta">
            ${escHtml(formatPlatformDisplayName(item.platform, item.url) || "Web")} · ${escHtml(item.savedAgo || pickLang("เมื่อสักครู่", "Just now"))} · ${escHtml(folder?.name ? localizeSystemFolderName(folder.name, { asWatchLater: true }) : pickLang("ทั่วไป", "General"))}${item.isPinned ? escHtml(pickLang(" · ปักหมุดแล้ว", " · Pinned")) : ""}
          </p>
        </div>

        ${renderOriginalDescriptionBlock(item, state.ui)}

        <button type="button" class="figma-detail-reminder-pill" data-open-reminder="${escHtml(item.id)}">
          ${icons.clock(17)}
          <span>${escHtml(item.reminder || t("noReminderSet"))}</span>
        </button>

        <div class="figma-detail-status-block">
          <div class="figma-detail-status-row">
            <span class="figma-detail-sec-label">${escHtml(t("viewStatus"))}</span>
            ${
              canEdit
                ? `<button
                     type="button"
                     class="figma-detail-status-toggle ${isSeen ? "seen" : "unseen"}"
                     data-toggle-seen="${escHtml(item.id)}"
                   >
                     ${
                       isSeen
                         ? `<span class="seen-check">${icons.check(12)}</span><span>${escHtml(t("filterViewed"))}</span><span class="swap-arrows">⇄</span>`
                         : `<span>${escHtml(t("filterUnviewed"))}</span><span class="swap-arrows">⇄</span>`
                     }
                   </button>`
                : `<span class="figma-detail-status-toggle ${isSeen ? "seen" : "unseen"}" aria-readonly="true" style="cursor:default;">
                     ${
                       isSeen
                         ? `<span class="seen-check">${icons.check(12)}</span><span>${escHtml(t("filterViewed"))}</span>`
                         : `<span>${escHtml(t("filterUnviewed"))}</span>`
                     }
                   </span>`
            }
          </div>

          <div class="figma-detail-tags-row">
            ${(item.tags || [])
              .map(
                (tag) =>
                  canEdit
                    ? `<button
                         type="button"
                         class="figma-detail-tag-pill"
                         data-action="remove-tag-inline"
                         data-id="${escHtml(item.id)}"
                         data-tag="${escHtml(tag)}"
                         title="${escHtml(pickLang("แตะเพื่อลบแท็ก", "Tap to remove tag"))}"
                       >
                         ${escHtml(tag.startsWith("#") ? tag : `#${tag}`)} ×
                       </button>`
                    : `<span class="figma-detail-tag-pill" style="cursor:default;">
                         ${escHtml(tag.startsWith("#") ? tag : `#${tag}`)}
                       </span>`
              )
              .join("")}
            ${
              canEdit
                ? `<button type="button" class="figma-detail-add-tag-btn" data-action="toggle-tag-popover">
                     ${escHtml(pickLang("+ เพิ่มแท็ก", "+ Add tag"))}
                   </button>`
                : ""
            }
          </div>
        </div>

        <div class="figma-detail-note-block">
          <div class="figma-detail-note-head">
            <span class="figma-detail-sec-label">${escHtml(t("myNote"))}</span>
            ${
              canEdit
                ? `<button type="button" class="figma-detail-edit-pill" data-action="toggle-note-edit" data-id="${escHtml(item.id)}">
                     ${escHtml(pickLang("แก้ไข", "Edit"))}
                   </button>`
                : ""
            }
          </div>
          ${
            canEdit
              ? `<div
                   class="figma-detail-note-box ${item.note ? "has-note" : ""}"
                   role="button"
                   tabindex="0"
                   data-action="toggle-note-edit"
                   data-id="${escHtml(item.id)}"
                 >
                   ${item.note ? escHtml(item.note) : `<span class="placeholder">${escHtml(pickLang("เพิ่มโน้ต…", "Add note…"))}</span>`}
                 </div>`
              : `<div class="figma-detail-note-box ${item.note ? "has-note" : ""}" style="cursor:default;">
                   ${item.note ? escHtml(item.note) : `<span class="placeholder">${escHtml(pickLang("ยังไม่มีโน้ต", "No note yet"))}</span>`}
                 </div>`
          }
        </div>

        <div class="figma-detail-ai-block" data-node-id="372:873">
          ${
            item.aiSummary
              ? `
            <div class="figma-detail-ai-card">
              <div class="figma-detail-ai-card-head">
                <span class="ai-ico">${icons.bot(18)}</span>
                <strong>${escHtml(t("aiSourceSummary"))}</strong>
                ${canEdit ? `<button type="button" class="figma-detail-ai-rerun" data-action="open-ai-confirm">${escHtml(pickLang("สรุปใหม่", "Re-summarize"))}</button>` : ""}
              </div>
              <p class="figma-detail-ai-card-body">${escHtml(item.aiSummary)}</p>
            </div>`
              : canEdit
                ? `
            <button type="button" class="figma-detail-ai-trigger" data-action="open-ai-confirm">
              <span class="ai-ico">${icons.bot(18)}</span>
              <span>${escHtml(pickLang("สรุปด้วย AI", "Summarize with AI"))}</span>
            </button>`
                : ""
          }
        </div>

        ${renderSharedEngagementSection(state, item)}

        <button type="button" class="figma-detail-edge-hint bottom" data-link-nav="1" ${navIds.length <= 1 ? "disabled" : ""}>
          <span class="figma-edge-chevron">⌃</span>
          <span>${escHtml(t("nextPost"))}</span>
        </button>
      </div>

      <div class="figma-detail-sticky-cta">
        <a
          class="figma-detail-open-btn"
          href="${escHtml(safeHrefUrl(item.url))}"
          target="_blank"
          rel="noopener noreferrer"
        >
          ${escHtml(t("openOriginalLink"))}
        </a>
      </div>

      ${renderLinkDetailModals(state, item)}
    </div>
  `;
}

export function renderSavedPreviewScreen(state) {
  const unread = state.data.links.filter((l) => l.status === "unread");
  const pool = unread.length ? unread : state.data.links;
  const idx = Math.max(0, Math.min(state.ui.previewIndex || 0, pool.length - 1));
  const item = pool[idx];
  const folder = item ? getFolderById(item.folderId) : null;
  const { displayTitle, displayDesc } = item ? formatPostDetailTitleAndDesc(item) : { displayTitle: "", displayDesc: "" };

  return `
    <div class="figma-detail-page">
      <div class="figma-detail-topbar">
        <button type="button" class="figma-back-btn" data-nav="home">${icons.back(22)}</button>
        <div class="figma-detail-top-titles">
          <h1 class="figma-detail-top-heading">${escHtml(pickLang("ดูรายการที่บันทึกไว้", "Saved items"))}</h1>
          <p class="figma-detail-top-sub">${idx + 1} ${escHtml(pickLang("จาก", "of"))} ${Math.max(1, pool.length)} · ${item?.status === "unread" ? escHtml(t("filterUnviewed")) : escHtml(t("filterViewed"))}</p>
        </div>
      </div>

      ${
        !item
          ? `<div class="app-pad"><p>${escHtml(pickLang("ไม่มีรายการที่ยังไม่ได้ดู", "No unviewed items"))}</p></div>`
          : `
        <div class="figma-detail-scroll">
          ${renderRichPreviewBox(item, state.ui)}
          <div class="figma-detail-post-info">
            <h2 class="figma-detail-post-title-link" style="text-decoration:none;cursor:pointer;" data-open-link="${escHtml(item.id)}">
              ${escHtml(displayTitle)}
            </h2>
            <p class="figma-detail-post-meta">${escHtml(formatPlatformDisplayName(item.platform, item.url))} · ${escHtml(pickLang("โฟลเดอร์", "Folder "))}${escHtml(folder?.name ? localizeSystemFolderName(folder.name, { asWatchLater: true }) : pickLang("ทั่วไป", "General"))}</p>
          </div>

          ${renderOriginalDescriptionBlock(item, state.ui)}

          <div class="figma-detail-ai-card">
            <div class="figma-detail-ai-card-head">
              <span class="ai-ico">${icons.bot(18)}</span>
              <strong>${escHtml(pickLang("สรุปเนื้อหา", "Summary"))}</strong>
            </div>
            <p class="figma-detail-ai-card-body">
              ${escHtml(item.aiSummary || pickLang(`สรุปเนื้อหาจาก ${item.platform} — แตะเพื่อเปิดหน้าเต็มหรือสรุปด้วย AI`, `Summary from ${item.platform} — tap to open full view or summarize with AI`))}
            </p>
          </div>

          <div style="display:flex;flex-direction:column;gap:8px;">
            <a class="figma-detail-open-btn" href="${escHtml(safeHrefUrl(item.url))}" target="_blank" rel="noopener noreferrer">
              ${escHtml(t("openOriginalLink"))}
            </a>
            <button type="button" class="figma-btn-outline-44 full" style="height:48px;border-radius:24px;" data-preview-mark-read="${escHtml(item.id)}">
              ${escHtml(pickLang("ทำเครื่องหมายว่าดูแล้ว", "Mark as viewed"))}
            </button>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;">
            <button type="button" class="tb-btn" data-preview-step="-1" ${idx === 0 ? "disabled" : ""}>${escHtml(pickLang("↑ รายการก่อนหน้า", "↑ Previous"))}</button>
            <span class="tiny-hint">${escHtml(pickLang("ปัดขึ้นเพื่อดูรายการถัดไป", "Swipe up for next"))}</span>
            <button type="button" class="tb-btn" data-preview-step="1" ${idx >= pool.length - 1 ? "disabled" : ""}>${escHtml(pickLang("↓ รายการถัดไป", "↓ Next"))}</button>
          </div>
        </div>`
      }
    </div>
  `;
}

function renderExternalShareSheet(state, sheet) {
  const d = sheet.draft;
  const folders = state.data.folders || [];
  const selectedFolderId = d.folderId === undefined ? folders[0]?.id || null : d.folderId;
  const quickTags = getLang() === "en" ? ["#cafe", "#ari", "#japan", "#food"] : ["#คาเฟ่", "#อารีย์", "#ญี่ปุ่น", "#อาหาร"];
  const previewThumb = resolveMediaThumbUrl(d);

  return `
    <div class="modal-backdrop share-sheet-backdrop" data-close-sheet="1">
      <div class="bottom-sheet figma-white-sheet" data-node-id="319:541">
        <div class="figma-sheet-handle"></div>
        <div class="figma-ext-sheet-top">
          <h3 class="figma-sheet-h3">${escHtml(pickLang("บันทึกลิงก์", "Save Link"))}</h3>
          <button
            type="button"
            class="figma-ext-reminder-icon ${d.reminder ? "active" : ""}"
            data-toggle-draft-reminder="1"
            title="${escHtml(d.reminder || pickLang("ตั้งเตือน", "Set reminder"))}"
          >
            ${icons.clock(20)}
          </button>
        </div>

        <div class="figma-ext-link-preview">
          <div class="figma-ext-link-thumb">
            ${previewThumb ? `<img src="${escHtml(previewThumb)}" alt="" />` : `<span>${escHtml(getAvatarInitial(d.platform || "L"))}</span>`}
          </div>
          <div class="figma-ext-link-info">
            <input
              type="text"
              class="figma-ext-title-input"
              value="${escHtml(d.title || pickLang("คาเฟ่สายมินิมอลอารีย์", "Minimalist Ari Cafe"))}"
              placeholder="${escHtml(pickLang("ชื่อโพสต์", "Post title"))}"
              data-bind-save-title="1"
            />
            <span class="figma-ext-domain">${escHtml(d.domain || "tiktok.com/...")}</span>
          </div>
        </div>

        <div data-dup-warning-host="1">${renderDuplicateUrlWarningBanner(d.url, state.data.links || [], folders, { existingCount: d.existingCount, existingItems: d.existingItems })}</div>

        <div class="figma-sheet-field">
          <span class="figma-sheet-label">${escHtml(pickLang("โฟลเดอร์", "Folder"))}</span>
          <div class="figma-chip-wrap">
            <button
              type="button"
              class="figma-pill-choice ${!selectedFolderId ? "selected" : ""}"
              data-select-save-folder="__none__"
            >${escHtml(pickLang("ไม่ใส่โฟลเดอร์", "No folder"))}</button>
            ${folders
              .map((f) => {
                const selected = selectedFolderId === f.id;
                return `
                  <button
                    type="button"
                    class="figma-pill-choice ${selected ? "selected" : ""}"
                    data-select-save-folder="${escHtml(f.id)}"
                  >${escHtml(localizeSystemFolderName(f.name, { asWatchLater: true }))}</button>`;
              })
              .join("")}
            <button type="button" class="figma-pill-choice" data-action="open-create-folder-sheet">${escHtml(pickLang("+ ใหม่", "+ New"))}</button>
          </div>
        </div>

        <div class="figma-sheet-field">
          <span class="figma-sheet-label">${escHtml(pickLang("แท็ก", "Tags"))}</span>
          <div class="figma-chip-wrap">
            ${quickTags
              .map((tag) => {
                const active = (d.tags || []).includes(tag);
                return `
                  <button
                    type="button"
                    class="figma-pill-choice ${active ? "selected" : ""}"
                    data-toggle-save-tag="${escHtml(tag)}"
                  >${escHtml(tag)}</button>`;
              })
              .join("")}
          </div>
        </div>

        <input
          type="text"
          class="figma-sheet-input"
          value="${escHtml(d.note || "")}"
          placeholder="${escHtml(pickLang("เพิ่มโน้ต (ไม่บังคับ)", "Add note (optional)"))}"
          data-bind-save-note="1"
        />

        <button type="button" class="figma-sheet-submit-btn" data-submit-save-link="1">${escHtml(t("save"))}</button>
      </div>
    </div>
  `;
}

function renderSaveLinkPreviewCard(d) {
  const rawUrl = String(d?.url || "").trim();
  if (!d?.previewLoading && !rawUrl) return "";
  if (d?.previewLoading) {
    return `
      <div class="figma-save-preview-card is-loading" data-save-preview-card="1">
        <div class="figma-save-preview-thumb figma-save-preview-skeleton"></div>
        <div class="figma-save-preview-meta">
          <div class="figma-save-preview-loading-text">${escHtml(pickLang("กำลังดึงพรีวิวลิงก์...", "Fetching link preview..."))}</div>
        </div>
      </div>
    `;
  }
  let domainLabel = String(d?.domain || "").trim();
  if (!domainLabel && rawUrl) {
    try {
      domainLabel = new URL(rawUrl).hostname.replace(/^www\./i, "");
    } catch {}
  }
  const safeThumb = safeImgUrl(d?.coverUrl) || resolveMediaThumbUrl(d);
  const platformLabel = formatPlatformDisplayName(d?.platform || "website") || "Website";
  const titleLabel = String(d?.title || "").trim() || domainLabel || rawUrl;
  return `
    <div class="figma-save-preview-card" data-save-preview-card="1">
      <div class="figma-save-preview-thumb">
        ${
          safeThumb
            ? `<img src="${escHtml(safeThumb)}" alt="" referrerpolicy="no-referrer" />`
            : `<span class="figma-save-preview-fallback">${icons.externalLink(20)}</span>`
        }
      </div>
      <div class="figma-save-preview-meta">
        <div class="figma-save-preview-source">
          <span class="figma-save-preview-platform">${escHtml(platformLabel)}</span>
          ${domainLabel ? `<span class="figma-save-preview-domain">${escHtml(domainLabel)}</span>` : ""}
        </div>
        <div class="figma-save-preview-title">${escHtml(titleLabel)}</div>
        ${
          d?.preview_status === "private_or_restricted"
            ? `<div class="figma-save-preview-hint">${escHtml(pickLang("ลิงก์ส่วนตัว · บันทึกได้ปกติ", "Private link · Still saveable"))}</div>`
            : ""
        }
      </div>
    </div>
  `;
}

export function renderSaveAndReminderSheets(state) {
  const sheet = state.ui.activeSheet;
  if (!sheet) return "";

  // Add Link Bottom Sheets: 319:541 (external share) OR 319:4332 / 319:4791 (in-app Add Link)
  if (sheet.type === "saveLink") {
    if (state.ui.simulatedSourceApp) {
      return renderExternalShareSheet(state, sheet);
    }

    const d = sheet.draft;
    const folders = state.data.folders || [];
    const selectedFolder = folders.find((f) => f.id === d.folderId) || null;
    const isExpanded = Boolean(state.ui.addLinkExpanded || d.showAdvanced);
    const quickTags = getLang() === "en" ? ["#cafe", "#ideas", "#travel", "#food", "#readlater"] : ["#คาเฟ่", "#ไอเดีย", "#เที่ยว", "#อาหาร", "#อ่านทีหลัง"];

    const nestedPicker = state.ui.folderPickerSheetOpen
      ? `
      <div class="modal-backdrop figma-nested-backdrop" data-action="close-folder-picker-sheet">
        <div class="bottom-sheet figma-white-sheet" data-node-id="319:4779">
          <div class="figma-sheet-handle" data-action="close-folder-picker-sheet"></div>
          <h3 class="figma-picker-title">${escHtml(pickLang("เลือกโฟลเดอร์", "Select folder"))}</h3>
          <div class="figma-picker-list">
            <button
              type="button"
              class="figma-picker-option ${!d.folderId ? "selected" : ""}"
              data-select-save-folder="__none__"
            >${escHtml(pickLang("ไม่ใส่โฟลเดอร์ (ยังไม่จัดหมวด)", "No folder (Uncategorized)"))}</button>
            ${folders
              .map((f) => {
                const active = d.folderId === f.id;
                return `
                  <button
                    type="button"
                    class="figma-picker-option ${active ? "selected" : ""}"
                    data-select-save-folder="${escHtml(f.id)}"
                  >${escHtml(f.name)}</button>`;
              })
              .join("")}
            <button type="button" class="figma-sheet-inline-link" data-action="open-create-folder-sheet">
              ${escHtml(pickLang("+ สร้างโฟลเดอร์ใหม่", "+ New folder"))}
            </button>
          </div>
        </div>
      </div>`
      : "";

    const nestedCreateFolder = state.ui.createFolderSheetOpen
      ? `
      <div class="modal-backdrop figma-nested-backdrop" data-action="close-create-folder-sheet">
        <div class="bottom-sheet figma-white-sheet" data-node-id="319:4659">
          <div class="figma-sheet-handle" data-action="close-create-folder-sheet"></div>
          <h2 class="figma-add-sheet-title">${escHtml(pickLang("สร้างโฟลเดอร์", "Create folder"))}</h2>

          <div class="figma-sheet-field">
            <label class="figma-sheet-label">${escHtml(pickLang("ชื่อโฟลเดอร์", "Folder name"))}</label>
            <input
              type="text"
              class="figma-sheet-input"
              value="${escHtml(state.ui.inlineFolderName || "")}"
              placeholder="${escHtml(pickLang("ตั้งชื่อโฟลเดอร์ของคุณ", "Name your folder"))}"
              data-bind-inline-folder-name="1"
            />
          </div>

          <div class="figma-privacy-info-card">
            <strong>${escHtml(pickLang("มองเห็นได้เฉพาะคุณ", "Visible only to you"))}</strong>
            <p>${escHtml(pickLang("แชร์ให้เพื่อนได้ภายหลังจากหน้าโฟลเดอร์", "You can share with friends later from the folder page"))}</p>
          </div>

          <button type="button" class="figma-sheet-submit-btn" data-action="create-folder-inline">${escHtml(pickLang("สร้างโฟลเดอร์", "Create folder"))}</button>
        </div>
      </div>`
      : "";

    return `
      <div class="modal-backdrop share-sheet-backdrop" data-close-sheet="1">
        <div
          class="bottom-sheet figma-white-sheet ${isExpanded ? "is-expanded" : ""}"
          data-node-id="${isExpanded ? "319:4791" : "319:4332"}"
        >
          <div class="figma-sheet-handle"></div>

          <div class="figma-add-sheet-scroll">
            <div class="figma-add-sheet-head">
              <h2 class="figma-add-sheet-title">${escHtml(pickLang("เพิ่มลิงก์", "Add link"))}</h2>
              <button type="button" class="figma-share-close-btn" data-close-sheet="1" aria-label="${escHtml(t("close"))}">×</button>
            </div>

            <div class="figma-sheet-field">
              <label class="figma-sheet-label">${escHtml(pickLang("ลิงก์ที่ต้องการบันทึก", "Link to save"))}</label>
              <div class="figma-url-control">
                <input
                  type="url"
                  class="figma-url-input"
                  value="${escHtml(d.url || "")}"
                  placeholder="https://…"
                  data-bind-save-url="1"
                />
                <button type="button" class="figma-red-inline-action" data-action="paste-clipboard-url">
                  ${escHtml(pickLang("วางลิงก์", "Paste link"))}
                </button>
              </div>
              <div data-dup-warning-host="1">${renderDuplicateUrlWarningBanner(d.url, state.data.links || [], folders, { existingCount: d.existingCount, existingItems: d.existingItems })}</div>
              ${renderSaveLinkPreviewCard(d)}
            </div>

            <div class="figma-sheet-field">
              <label class="figma-sheet-label">${escHtml(pickLang("บันทึกในโฟลเดอร์", "Save to folder"))}</label>
              <button
                type="button"
                class="figma-select-control"
                data-action="open-folder-picker-sheet"
              >
                <span class="${selectedFolder ? "has-value" : "placeholder"}">
                  ${selectedFolder ? escHtml(localizeSystemFolderName(selectedFolder.name, { asWatchLater: true })) : escHtml(pickLang("ยังไม่เลือกโฟลเดอร์", "No folder selected"))}
                </span>
                <span class="caret">⌄</span>
              </button>
              <button type="button" class="figma-sheet-inline-link" data-action="open-create-folder-sheet">
                ${escHtml(pickLang("+ สร้างโฟลเดอร์ใหม่", "+ New folder"))}
              </button>
            </div>

            <div class="figma-sheet-field">
              <label class="figma-sheet-label">${escHtml(pickLang("แท็ก (ไม่บังคับ)", "Tags (optional)"))}</label>
              <div class="figma-tag-selector-box">
                ${quickTags
                  .map((tag) => {
                    const active = (d.tags || []).includes(tag);
                    return `
                      <button
                        type="button"
                        class="figma-pill-choice ${active ? "selected" : ""}"
                        data-toggle-save-tag="${escHtml(tag)}"
                      >${escHtml(tag)}</button>`;
                  })
                  .join("")}
              </div>
            </div>

            <div class="figma-sheet-field">
              <label class="figma-sheet-label">${escHtml(pickLang("โน้ต (ไม่บังคับ)", "Note (optional)"))}</label>
              <textarea
                class="figma-note-control"
                placeholder="${escHtml(pickLang("จดสิ่งที่อยากกลับมาดู…", "Jot down why you saved this…"))}"
                data-bind-save-note="1"
              >${escHtml(d.note || "")}</textarea>
            </div>

            <button
              type="button"
              class="figma-sheet-inline-link"
              data-action="toggle-add-link-expand"
            >
              ${isExpanded ? escHtml(pickLang("ซ่อนตัวเลือกเพิ่มเติม", "Hide extra options")) : escHtml(pickLang("+ ตัวเลือกเพิ่มเติม (ชื่อโพสต์ / ตั้งเตือน)", "+ More options (Title / Reminder)"))}
            </button>

            ${
              isExpanded
                ? `
              <div class="figma-sheet-field">
                <label class="figma-sheet-label">${escHtml(pickLang("ชื่อโพสต์ (ไม่บังคับ · ดึงอัตโนมัติได้)", "Post title (optional · auto-fetched)"))}</label>
                <div class="figma-url-control">
                  <input
                    type="text"
                    class="figma-url-input"
                    value="${escHtml(d.title || "")}"
                    placeholder="${escHtml(pickLang("ชื่อเรื่องหรือคำอธิบายโพสต์", "Post title or description"))}"
                    data-bind-save-title="1"
                  />
                </div>
              </div>
              <div class="figma-sheet-field">
                <label class="figma-sheet-label">${escHtml(pickLang("ตั้งเตือนด่วน", "Quick reminder"))}</label>
                <button
                  type="button"
                  class="figma-pill-choice ${d.reminder ? "selected" : ""}"
                  data-toggle-draft-reminder="1"
                >
                  ${icons.clock(14)} ${escHtml(d.reminder || pickLang("เตือนวันนี้ 18:00", "Remind today 18:00"))}
                </button>
              </div>`
                : ""
            }
          </div>

          <div class="figma-sheet-sticky-footer">
            <button type="button" class="figma-sheet-submit-btn" data-submit-save-link="1">${escHtml(pickLang("บันทึกลิงก์", "Save link"))}</button>
          </div>
        </div>
      </div>
      ${nestedPicker}
      ${nestedCreateFolder}
    `;
  }

  // Reminder Bottom Sheet (Figma 319:5142 + Spec 2B Recurring Reminder Selector)
  if (sheet.type === "reminder") {
    const cal = buildMonthCalendarDays(sheet.yearMonth);
    const daySelected = Math.min(Number(sheet.day || 1), cal.days.length);
    const dows = getLang() === "en" ? ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"] : ["อา", "จ", "อ", "พ", "พฤ", "ศ", "ส"];
    const scheduleType = sheet.scheduleType || state.ui.reminderScheduleType || "once";
    const repeatDays = Number(sheet.repeatEveryDays || state.ui.reminderRepeatDays || 3);

    return `
      <div class="modal-backdrop" data-close-sheet="1">
        <div class="bottom-sheet figma-reminder-sheet" data-node-id="319:5142">
          <div class="figma-sheet-handle"></div>
          <h3 class="figma-reminder-title">${escHtml(pickLang("ตั้งเตือน", "Set Reminder"))}</h3>

          <div class="figma-cal-month-row">
            <button type="button" class="figma-cal-nav-btn" data-cal-month="-1" aria-label="${escHtml(pickLang("เดือนก่อนหน้า", "Previous month"))}">${icons.back(18)}</button>
            <strong class="figma-cal-month-label">${escHtml(sheet.monthLabel || cal.monthLabel)}</strong>
            <button type="button" class="figma-cal-nav-btn" data-cal-month="1" aria-label="${escHtml(pickLang("เดือนถัดไป", "Next month"))}">${icons.chevronRight(18)}</button>
          </div>

          <div class="figma-cal-grid">
            ${dows.map((d) => `<div class="figma-cal-dow">${d}</div>`).join("")}
            ${Array.from({ length: cal.leadingEmpty }, () => `<span class="figma-cal-day empty" aria-hidden="true"></span>`).join("")}
            ${cal.days
              .map(
                (cell) => `
              <button
                type="button"
                class="figma-cal-day ${cell.isPast ? "muted is-past" : ""} ${cell.isToday ? "is-today" : ""} ${cell.day === daySelected ? "selected" : ""}"
                data-select-cal-day="${cell.day}"
                ${cell.isPast ? `disabled aria-disabled="true"` : ""}
              >${cell.day}</button>`
              )
              .join("")}
          </div>

          <div class="figma-time-field">
            <span class="figma-time-label">${escHtml(pickLang("เวลา", "Time"))}</span>
            <input
              type="time"
              lang="en-GB"
              class="figma-time-input"
              value="${escHtml(sheet.time || "18:00")}"
              data-bind-cal-time="1"
            />
          </div>

          <div class="figma-recurrence-row">
            <div class="figma-recurrence-tabs" role="group" aria-label="${escHtml(pickLang("รูปแบบการเตือน", "Recurrence"))}">
              <button
                type="button"
                class="figma-recur-pill ${scheduleType !== "every_n_days" ? "active" : ""}"
                data-action="set-reminder-schedule-type"
                data-schedule-type="once"
              >${escHtml(pickLang("ครั้งเดียว", "Once"))}</button>
              <button
                type="button"
                class="figma-recur-pill ${scheduleType === "every_n_days" ? "active" : ""}"
                data-action="set-reminder-schedule-type"
                data-schedule-type="every_n_days"
              >${escHtml(pickLang("ซ้ำทุก N วัน", "Every N days"))}</button>
            </div>
            ${
              scheduleType === "every_n_days"
                ? `<div class="figma-recur-stepper">
                     <button type="button" class="figma-step-btn" data-action="step-reminder-repeat-days" data-delta="-1" aria-label="${escHtml(pickLang("ลดจำนวนวัน", "Decrease days"))}">−</button>
                     <span>${escHtml(pickLang(`ทุก ${repeatDays} วัน`, `Every ${repeatDays} days`))}</span>
                     <button type="button" class="figma-step-btn" data-action="step-reminder-repeat-days" data-delta="1" aria-label="${escHtml(pickLang("เพิ่มจำนวนวัน", "Increase days"))}">+</button>
                   </div>`
                : ""
            }
          </div>

          <div class="figma-reminder-actions">
            <button type="button" class="figma-btn-outline-48" data-clear-reminder="${escHtml(sheet.linkId)}">${escHtml(pickLang("ลบเตือน", "Delete"))}</button>
            <button type="button" class="figma-btn-red-48" data-save-reminder="${escHtml(sheet.linkId)}">${escHtml(pickLang("ตั้งเตือน", "Set reminder"))}</button>
          </div>
        </div>
      </div>
    `;
  }

  return "";
}
