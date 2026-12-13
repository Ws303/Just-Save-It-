/**
 * Reactive state store for the Sharely Test Web Application.
 * Persists user workspace data in localStorage while exposing runtime QA controls.
 */
import { AI_PROVIDER_PRESETS, createInitialSeed } from "../data/seed.js";
import { getAvatarInitial, getLang, pickLang } from "../i18n/index.js";
import { guardNavigation } from "../services/routeGuard.js";
import { DEFAULT_SUPABASE_KEY, DEFAULT_SUPABASE_URL } from "../services/supabaseAuth.js";

const STORAGE_KEY = "sharely_testbed_state_v1";

function loadPersistedData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialSeed();
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.folders) || !Array.isArray(parsed.links)) {
      return createInitialSeed();
    }
    return parsed;
  } catch {
    return createInitialSeed();
  }
}

export function generateUuid() {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function inferPlatform(urlStr) {
  const low = (urlStr || "").toLowerCase();
  if (low.includes("tiktok.com")) return { platform: "TikTok", domain: "tiktok.com" };
  if (low.includes("instagram.com")) return { platform: "Instagram", domain: "instagram.com" };
  if (low.includes("facebook.com") || low.includes("fb.watch")) {
    return { platform: "Facebook", domain: "facebook.com" };
  }
  if (low.includes("youtube.com") || low.includes("youtu.be")) {
    return { platform: "YouTube", domain: "youtube.com" };
  }
  if (low.includes("x.com") || low.includes("twitter.com")) {
    return { platform: "X", domain: "x.com" };
  }
  if (low.includes("lemon8-app.com")) {
    return { platform: "Lemon8", domain: "lemon8-app.com" };
  }
  try {
    const u = new URL(urlStr.startsWith("http") ? urlStr : `https://${urlStr}`);
    return { platform: "Web", domain: u.hostname.replace(/^www\./, "") };
  } catch {
    return { platform: "Web", domain: "sharely.link" };
  }
}

export function formatPlatformDisplayName(rawPlatform, url = "") {
  const clean = String(rawPlatform || "").trim();
  const low = clean.toLowerCase();
  if (low === "lemon8") return "Lemon8";
  if (low === "youtube") return "YouTube";
  if (low === "tiktok") return "TikTok";
  if (low === "instagram") return "Instagram";
  if (low === "facebook") return "Facebook";
  if (low === "x" || low === "twitter") return "X";
  if (low === "reddit") return "Reddit";
  if (clean) return clean;
  return inferPlatform(url).platform;
}

const seed = loadPersistedData();
const LOGOUT_FLAG_KEY = "sharely_logged_out";

function buildDefaultNotifications() {
  return [
    {
      id: "n-357-1",
      type: "reminder",
      badgeLabel: pickLang("เตือนความจำ", "Reminder"),
      badgeSecondary: pickLang("เชียงใหม่", "Chiang Mai"),
      title: pickLang("ถึงเวลากลับมาดูลิงก์ที่ตั้งเตือนไว้", "Time to revisit your reminded link"),
      body: pickLang("5 คาเฟ่ที่อยากลองในเชียงใหม่ · ตั้งเตือนวันนี้ 18:00", "5 cafes to try in Chiang Mai · Reminder today 18:00"),
      time: pickLang("5 นาทีที่แล้ว", "5m ago"),
      section: "recent",
      unread: true,
      linkId: "22222222-2222-4222-8222-222222222002",
    },
    {
      id: "n-357-2",
      type: "shared_folder",
      badgeLabel: pickLang("โฟลเดอร์แชร์", "Shared folder"),
      title: pickLang("มีคนเพิ่มลิงก์ใหม่ในโฟลเดอร์ที่แชร์", "New link added to shared folder"),
      body: pickLang('มิน เพิ่ม "รวมร้านบรันช์ย่านอารีย์" ลงใน คาเฟ่ที่อยากไป', 'Min added "Ari Brunch Spots" to Cafes to Visit'),
      time: pickLang("32 นาทีที่แล้ว", "32m ago"),
      section: "recent",
      unread: true,
      folderId: "f1a10001-0000-4000-8000-000000000001",
    },
    {
      id: "n-357-3",
      type: "ai_summary",
      title: pickLang("สรุปด้วย AI พร้อมอ่านแล้ว", "AI summary ready"),
      body: pickLang('โน้ตย่อของ "เทคนิคจัดโต๊ะทำงานให้นั่งได้นาน" พร้อมใช้งาน', 'Summary for "Ergonomic Desk Setup Tips" is ready'),
      time: pickLang("เมื่อวาน", "Yesterday"),
      section: "earlier",
      unread: false,
      linkId: "22222222-2222-4222-8222-222222222012",
    },
    {
      id: "n-357-4",
      type: "invite",
      title: pickLang("ลิงก์แชร์โฟลเดอร์ถูกเปิดใช้งาน", "Folder invite link opened"),
      body: pickLang("โฟลเดอร์ ทริปญี่ปุ่น มีผู้เข้าร่วมผ่านลิงก์แล้ว 2 คน", "2 people joined Japan Trip via invite link"),
      time: pickLang("2 วันที่แล้ว", "2d ago"),
      section: "earlier",
      unread: false,
      folderId: "f1a10002-0000-4000-8000-000000000002",
    },
  ];
}

if (!seed.folders.some((f) => f.name === "ยังไม่จัดหมวด")) {
  seed.folders.unshift({
    id: "f1a10000-0000-4000-8000-000000000000",
    name: "ยังไม่จัดหมวด",
    emoji: "",
    cover: "./assets/covers/project.png",
    sharedCount: 0,
    sharedUsers: [],
    inviteSlug: "uncategorized",
    baseExternalCount: 0,
  });
}

for (const link of seed.links) {
  if (link.id === "22222222-2222-4222-8222-222222222001" && !link.media_items) {
    link.coverUrl = "./assets/covers/coffee.png";
    link.media_items = ["./assets/covers/coffee.png", "./assets/covers/food.png", "./assets/covers/project.png"];
  }
  if (link.id === "22222222-2222-4222-8222-222222222007" && !link.embed_url) {
    link.coverUrl = "./assets/covers/coffee.png";
    link.embed_url = "https://www.youtube.com/embed/dQw4w9WgXcQ";
    link.embed_type = "youtube";
  }
  if (typeof link.scheduleType === "undefined") {
    link.scheduleType = "once";
    link.repeatEveryDays = null;
  }
}

if (!Array.isArray(seed.notifications) || !seed.notifications.some((n) => n.section)) {
  seed.notifications = buildDefaultNotifications();
}

const DEFAULT_LOCAL_API_URL = "http://localhost:8000";
const SESSION_STORAGE_KEY = "sharely_auth_session_v1";
const APPEARANCE_STORAGE_KEY = "sharely_appearance_v1";
const NOTIF_READ_STORAGE_KEY = "sharely_notif_read_v1";

export function isQaModeEnabled(runtimeWindow = typeof window !== "undefined" ? window : undefined) {
  if (!runtimeWindow?.location) return false;
  const search = String(runtimeWindow.location.search || "");
  const hash = String(runtimeWindow.location.hash || "");
  return /(?:[?&]|^)qa=1(?:&|$)/.test(search) || /(?:^#|[?&])qa(?:=1)?(?:&|$)/.test(hash);
}

export function resolveDefaultViewportMode(runtimeWindow = typeof window !== "undefined" ? window : undefined) {
  return runtimeWindow && typeof runtimeWindow.innerWidth === "number" && runtimeWindow.innerWidth >= 1024
    ? "web"
    : "mobile";
}

function normalizeWebThemePref(raw) {
  if (raw === "dark") return "dark";
  return "light";
}

export function resolveEffectiveWebTheme(pref, _runtimeWindow = typeof window !== "undefined" ? window : undefined) {
  return normalizeWebThemePref(pref);
}

function loadAppearancePrefs() {
  try {
    const raw = localStorage.getItem(APPEARANCE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") {
        return {
          theme: normalizeWebThemePref(parsed.theme),
          textSize: parsed.textSize || "normal",
          notificationsEnabled: parsed.notificationsEnabled !== false,
        };
      }
    }
  } catch {}
  return { theme: "light", textSize: "normal", notificationsEnabled: true };
}

export function createEmptyWorkspace(userPatch = {}) {
  const prefs = loadAppearancePrefs();
  return {
    user: {
      id: "",
      displayName: "",
      email: "",
      avatarInitial: "S",
      notificationsEnabled: prefs.notificationsEnabled !== false,
      isAuthenticated: false,
      ...userPatch,
    },
    appearance: { theme: prefs.theme, textSize: prefs.textSize },
    aiConfig: {
      provider: "Built-in Free (Server)",
      model: "gemini-3.1-flash-lite",
      endpointUrl: "",
      keyless: true,
      apiKey: "",
      connected: true,
      lastTestedAt: null,
    },
    folders: [],
    links: [],
    notifications: [],
    lastSharedEvent: null,
    freeQuotaRemaining: 50,
    freeQuotaTotal: 50,
  };
}

export const EN_MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

export const THAI_MONTH_NAMES = [
  "มกราคม",
  "กุมภาพันธ์",
  "มีนาคม",
  "เมษายน",
  "พฤษภาคม",
  "มิถุนายน",
  "กรกฎาคม",
  "สิงหาคม",
  "กันยายน",
  "ตุลาคม",
  "พฤศจิกายน",
  "ธันวาคม",
];

export function getBangkokTodayIso(now = new Date()) {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now);
    const y = parts.find((p) => p.type === "year")?.value;
    const m = parts.find((p) => p.type === "month")?.value;
    const d = parts.find((p) => p.type === "day")?.value;
    if (y && m && d) return `${y}-${m}-${d}`;
  } catch {}
  return now.toISOString().slice(0, 10);
}

export function getCurrentBangkokMonthKey() {
  return getBangkokTodayIso().slice(0, 7);
}

export function formatThaiMonthYear(ym) {
  const [yStr, mStr] = String(ym || getCurrentBangkokMonthKey()).split("-");
  const y = Number(yStr) || new Date().getFullYear();
  const m = Math.max(1, Math.min(12, Number(mStr) || 1));
  return getLang() === "en" ? `${EN_MONTH_NAMES[m - 1]} ${y}` : `${THAI_MONTH_NAMES[m - 1]} ${y + 543}`;
}

export function getDaysInMonth(ym) {
  const [yStr, mStr] = String(ym || getCurrentBangkokMonthKey()).split("-");
  const y = Number(yStr) || new Date().getFullYear();
  const m = Math.max(1, Math.min(12, Number(mStr) || 1));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function stepYearMonth(ym, deltaMonths = 0) {
  const [yStr, mStr] = String(ym || getCurrentBangkokMonthKey()).split("-");
  const y = Number(yStr) || new Date().getFullYear();
  const m = (Number(mStr) || 1) - 1;
  const total = y * 12 + m + Number(deltaMonths || 0);
  const nextY = Math.floor(total / 12);
  const nextM = ((total % 12) + 12) % 12;
  return `${nextY}-${String(nextM + 1).padStart(2, "0")}`;
}

export function getFirstWeekdayOfMonth(ym) {
  const [yStr, mStr] = String(ym || getCurrentBangkokMonthKey()).split("-");
  const y = Number(yStr) || new Date().getFullYear();
  const m = Math.max(1, Math.min(12, Number(mStr) || 1));
  return new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
}

export function buildMonthCalendarDays(ym, todayIso = getBangkokTodayIso()) {
  const yearMonth = /^\d{4}-\d{2}$/.test(String(ym || "")) ? String(ym) : getCurrentBangkokMonthKey();
  const daysInMonth = getDaysInMonth(yearMonth);
  const leadingEmpty = getFirstWeekdayOfMonth(yearMonth);
  const days = [];
  for (let d = 1; d <= daysInMonth; d += 1) {
    const dateIso = `${yearMonth}-${String(d).padStart(2, "0")}`;
    days.push({
      day: d,
      dateIso,
      isToday: dateIso === todayIso,
      isPast: dateIso < todayIso,
    });
  }
  const remainder = (leadingEmpty + daysInMonth) % 7;
  const trailingEmpty = remainder === 0 ? 0 : 7 - remainder;
  return {
    yearMonth,
    monthLabel: formatThaiMonthYear(yearMonth),
    leadingEmpty,
    days,
    trailingEmpty,
  };
}

export function resolveRuntimeApiConfig(runtimeWindow = typeof window !== "undefined" ? window : undefined) {
  const hostname = String(runtimeWindow?.location?.hostname || "").trim().toLowerCase();
  const isLocalHost = !hostname || hostname === "localhost" || hostname === "127.0.0.1";
  const isHttpsPage = String(runtimeWindow?.location?.protocol || "").trim().toLowerCase() === "https:";
  const isOnRenderHost = hostname.endsWith(".onrender.com");

  const rawOverride = String(
    runtimeWindow?.SHERLINK_CONFIG?.apiBaseUrl || runtimeWindow?.SHARELY_CONFIG?.apiBaseUrl || ""
  ).trim();
  let validatedOverride = "";
  if (rawOverride) {
    try {
      const parsed = new URL(rawOverride);
      const targetIsLocal = parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1";
      // Render fromService `property: host` returns dotless service slug (e.g. `just-save-it-api`).
      if (!parsed.hostname.includes(".") && !targetIsLocal && isOnRenderHost) {
        parsed.hostname = `${parsed.hostname}.onrender.com`;
      }
      const schemeOk =
        parsed.protocol === "https:" || (parsed.protocol === "http:" && (!isHttpsPage || targetIsLocal));
      if (schemeOk && !parsed.username && !parsed.password) {
        validatedOverride = parsed.origin + parsed.pathname.replace(/\/+$/, "");
      }
    } catch {
      validatedOverride = "";
    }
  }

  let baseUrl = DEFAULT_LOCAL_API_URL;
  if (validatedOverride) {
    baseUrl = validatedOverride;
  } else if (!isLocalHost && runtimeWindow?.location?.origin && /^https?:\/\//i.test(runtimeWindow.location.origin)) {
    baseUrl = runtimeWindow.location.origin.replace(/\/+$/, "");
  }

  let supabaseUrl = DEFAULT_SUPABASE_URL;
  const rawSupabaseOverride = String(
    runtimeWindow?.SHERLINK_CONFIG?.supabaseUrl || runtimeWindow?.SHARELY_CONFIG?.supabaseUrl || ""
  ).trim();
  if (rawSupabaseOverride) {
    try {
      const parsedSb = new URL(rawSupabaseOverride);
      if (parsedSb.protocol === "https:" && !parsedSb.username && !parsedSb.password) {
        supabaseUrl = parsedSb.origin;
      }
    } catch {
      // Keep default project URL
    }
  }
  const supabaseAnonKey =
    String(
      runtimeWindow?.SHERLINK_CONFIG?.supabaseAnonKey || runtimeWindow?.SHARELY_CONFIG?.supabaseAnonKey || ""
    ).trim() || DEFAULT_SUPABASE_KEY;

  return {
    baseUrl: baseUrl.replace(/\/+$/, ""),
    isLocalHost,
    supabaseUrl,
    supabaseAnonKey,
  };
}

const runtimeApiConfig = resolveRuntimeApiConfig();
const qaModeActive = isQaModeEnabled();

let explicitLoggedOut = false;
try {
  explicitLoggedOut = localStorage.getItem(LOGOUT_FLAG_KEY) === "1";
} catch {
  explicitLoggedOut = false;
}

let savedSession = null;
try {
  const rawSess = localStorage.getItem(SESSION_STORAGE_KEY);
  if (rawSess) savedSession = JSON.parse(rawSess);
} catch {
  savedSession = null;
}

const initialWorkspace = runtimeApiConfig.isLocalHost ? seed : createEmptyWorkspace();
if (explicitLoggedOut && initialWorkspace.user) {
  initialWorkspace.user.isAuthenticated = false;
} else if (!explicitLoggedOut && initialWorkspace.user && runtimeApiConfig.isLocalHost) {
  initialWorkspace.user.isAuthenticated = true;
} else if (!runtimeApiConfig.isLocalHost && savedSession?.accessToken && savedSession?.user) {
  initialWorkspace.user = {
    ...initialWorkspace.user,
    id: savedSession.user.id || "",
    email: savedSession.user.email || "",
    displayName: savedSession.user.displayName || savedSession.user.display_name || pickLang("สมาชิก Sherlink", "Sherlink Member"),
    avatarInitial: getAvatarInitial(savedSession.user.displayName || savedSession.user.display_name, savedSession.user.email || "S"),
    isAuthenticated: true,
  };
} else if (!runtimeApiConfig.isLocalHost && initialWorkspace.user) {
  initialWorkspace.user.isAuthenticated = false;
}

if (typeof initialWorkspace.freeQuotaRemaining === "undefined") {
  initialWorkspace.freeQuotaRemaining = 50;
  initialWorkspace.freeQuotaTotal = 50;
}

try {
  if (typeof localStorage !== "undefined" && localStorage.getItem(APPEARANCE_STORAGE_KEY)) {
    initialWorkspace.appearance = {
      ...(initialWorkspace.appearance || {}),
      ...loadAppearancePrefs(),
    };
  }
} catch {}

const initialDesktopViewport = resolveDefaultViewportMode();

export const store = {
  state: {
    data: initialWorkspace,
    ui: {
      viewportMode: initialDesktopViewport, // "mobile" | "web" | "extension"
      qaMode: qaModeActive,
      qaViewportLocked: false,
      qaPanelCollapsed: true,
      inspectorVisible: false,
      inspectorTab: "controls", // "controls" | "logs" | "mcp" | "matrix"
      screen: initialWorkspace.user?.isAuthenticated ? "home" : "login",
      pcSection: "home", // "home" | "folders" | "folderDetail" | "favorite" | "linkDetail" | "ai" | "mcp" | "profile" | "display" | "security" | "help" | "notifications"
      prevScreen: "home",
      activeFolderId: initialWorkspace.folders[0]?.id || null,
      activeLinkId: initialWorkspace.links[1]?.id || initialWorkspace.links[0]?.id || null,
      detailNavIds: [],
      detailContextLabel: "",
      descExpanded: false,
      highlightLinkId: null,
      simulatedSourceApp: null, // null | "tiktok" | "instagram" | "youtube"
      previewIndex: 0,
      carouselIndex: 0,
      homeSearch: "",
      homeFilter: "all", // all | unread | read | favorite
      pcSearch: "",
      pcFilter: "all", // all | unread | read | favorite
      folderSearch: "",
      folderDetailSearch: "",
      folderDetailFilter: "all",
      showNotifications: false,
      notificationScreenOpen: false,
      addLinkExpanded: false,
      folderPickerSheetOpen: false,
      createFolderSheetOpen: false,
      folderCoverUploading: false,
      folderCoverError: "",
      aiConfirmModalOpen: false,
      aiSummaryStatus: "idle", // "idle" | "confirm" | "loading" | "success" | "error"
      shareSheetState: "idle", // "idle" | "loading" | "error"
      sharePermission: "viewer", // "viewer" | "editor"
      inviteExpiry: "7d", // "30m" | "1h" | "6h" | "12h" | "1d" | "7d" | "never"
      inviteMaxUses: "",
      tagPopoverOpen: false,
      noteEditing: false,
      noteDraft: "",
      titleEditing: false,
      titleDraft: "",
      calendarMonth: getCurrentBangkokMonthKey(),
      reminderScheduleType: "once", // "once" | "every_n_days"
      reminderRepeatDays: 3,
      showPassword: false,
      activeSheet: null,
      activeDialog: null,
      aiDropdown: null, // "provider" | "model" | null
      inviteLoginEmail: "",
      invitePreview: null,
      invitePreviewLoading: false,
      invitePreviewError: "",
      pendingInviteToken: "",
      authEmail: "",
      authPassword: "",
      authPasswordConfirm: "",
      authDisplayName: "",
      authMode: "login", // "login" | "signup" | "forgot"
      authGuardEnabled: true,
      postAuthRedirect: null,
      authError: null,
      toast: null,
      videoPlaying: false,
      playingVideoDirectUrl: "",
      playingVideoLoading: false,
      homePlatformFilter: "all",
      homeContentTypeFilter: "all",
      folderPlatformFilter: "all",
      folderContentTypeFilter: "all",
      filterDrawerOpen: false,
      mcpTokens: [],
      latestMcpRawToken: "",
      mcpConnections: [],
      mcpOAuthClients: [],
      mcpCanonicalUrl: "",
      latestMcpOAuthClient: null,
      mcpOAuthPendingId: "",
      mcpOAuthRequest: null,
      mcpOAuthLoading: false,
      mcpOAuthError: "",
      mcpOAuthSubmitting: false,
      itemEngagementById: {},
      emojiPickerOpenForItemId: null,
      emojiPickerTab: "popular",
      editingCommentId: null,
      editingCommentDraft: "",
      commentDraftByItemId: {},
    },
    api: {
      mode: "live", // "live" | "mock"
      authProvider: savedSession?.authProvider || (runtimeApiConfig.isLocalHost ? "backend" : "supabase"), // "backend" | "supabase" | "mock"
      baseUrl: runtimeApiConfig.baseUrl,
      supabaseUrl: runtimeApiConfig.supabaseUrl,
      supabaseAnonKey: runtimeApiConfig.supabaseAnonKey,
      userId: initialWorkspace.user?.id || "11111111-1111-4111-8111-111111111111",
      bearerToken: savedSession?.accessToken || "",
      refreshToken: savedSession?.refreshToken || "",
      jwtClaims: savedSession?.claims || null,
      useDevBypass: runtimeApiConfig.isLocalHost,
      mcpApiToken: "",
      latencyMs: 180,
      healthStatus: "unknown", // "unknown" | "healthy" | "offline"
      healthDetail: null,
      isSummarizing: false,
      summarizeOptions: {
        forceRefresh: false,
        saveToNote: false,
      },
      logs: [],
      lastMcpResult: null,
    },
  },

  listeners: new Set(),

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  },

  save() {
    try {
      const app = this.state.data.appearance || { theme: "light", textSize: "normal" };
      localStorage.setItem(
        APPEARANCE_STORAGE_KEY,
        JSON.stringify({
          theme: normalizeWebThemePref(app.theme),
          textSize: app.textSize || "normal",
          notificationsEnabled: this.state.data.user?.notificationsEnabled !== false,
        })
      );
    } catch {}
    if (this.state.data.user && !this.state.data.user.isAuthenticated) return;
    try {
      if (runtimeApiConfig.isLocalHost || this.state.api.mode === "mock") {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state.data));
      }
      if (this.state.api.bearerToken) {
        localStorage.setItem(
          SESSION_STORAGE_KEY,
          JSON.stringify({
            accessToken: this.state.api.bearerToken,
            refreshToken: this.state.api.refreshToken || "",
            claims: this.state.api.jwtClaims || null,
            authProvider: this.state.api.authProvider,
            user: {
              id: this.state.data.user?.id || "",
              email: this.state.data.user?.email || "",
              displayName: this.state.data.user?.displayName || "",
            },
          })
        );
      }
    } catch {
      // Ignore quota errors in sandboxed iframes
    }
  },

  applyAppearanceToDom() {
    if (typeof document === "undefined" || !document?.documentElement) return;
    const { theme, textSize } = this.state.data.appearance;
    const pref = normalizeWebThemePref(theme);
    const resolved = resolveEffectiveWebTheme(pref);
    document.documentElement.setAttribute("data-sharely-theme", resolved);
    document.documentElement.setAttribute("data-sharely-theme-pref", pref);
    document.documentElement.setAttribute("data-text-size", textSize || "normal");
  },

  emit() {
    this.applyAppearanceToDom();
    this.save();
    for (const fn of this.listeners) fn(this.state);
  },

  initResponsiveViewport() {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mq = window.matchMedia("(min-width: 1024px)");
    const syncViewport = (matches) => {
      if (this.state.ui.qaViewportLocked) return;
      const target = matches ? "web" : "mobile";
      if (this.state.ui.viewportMode !== target) {
        this.state.ui.viewportMode = target;
        this.emit();
      }
    };
    syncViewport(mq.matches);
    mq.addEventListener("change", (ev) => syncViewport(ev.matches));
  },

  showToast(message, durationMs = 2400) {
    this.state.ui.toast = message;
    this.emit();
    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      this._toastTimer = null;
      if (this.state.ui.toast !== message) return;
      this.state.ui.toast = null;
      if (typeof document !== "undefined" && typeof document.querySelectorAll === "function") {
        document.querySelectorAll(".toast-banner").forEach((el) => el.remove());
      } else if (typeof window !== "undefined") {
        this.emit();
      }
    }, durationMs);
    if (typeof this._toastTimer?.unref === "function") {
      this._toastTimer.unref();
    }
  },

  navigate(screen, extras = {}) {
    const {
      allowGuestSwitch = false,
      viewportMode = this.state.ui.viewportMode,
      ...restExtras
    } = extras;

    const decision = guardNavigation({
      targetScreen: screen,
      targetViewport: viewportMode,
      state: this.state,
      allowGuestSwitch,
    });

    if (!decision.allowed && decision.reason === "authentication_required") {
      this.state.ui.postAuthRedirect = {
        screen: decision.intendedRoute?.screen || "home",
        viewportMode: decision.intendedRoute?.viewportMode || resolveDefaultViewportMode(),
        activeFolderId: restExtras.activeFolderId ?? this.state.ui.activeFolderId,
        activeLinkId: restExtras.activeLinkId ?? this.state.ui.activeLinkId,
      };
      this.state.ui.viewportMode = decision.redirectViewport || resolveDefaultViewportMode();
      this.state.ui.screen = decision.redirectScreen;
      this.state.ui.activeSheet = null;
      this.state.ui.activeDialog = null;
      this.state.ui.aiDropdown = null;
      this.state.ui.showNotifications = false;
      this.showToast(pickLang("กรุณาเข้าสู่ระบบก่อนเข้าถึงหน้านี้ (Protected Route)", "Please sign in to access this page"));
      return false;
    }

    const finalScreen = decision.allowed ? decision.screen : decision.redirectScreen;
    const finalViewport = decision.allowed ? decision.viewportMode : decision.redirectViewport;
    const prev = this.state.ui.screen;
    const pcSectionMap = {
      home: "home",
      folders: "folders",
      folderDetail: "folderDetail",
      linkDetail: "linkDetail",
      ai: "ai",
      mcp: "mcp",
      profile: "profile",
      display: "display",
      security: "security",
      help: "help",
    };
    const nextPcSection = restExtras.pcSection || pcSectionMap[finalScreen];
    if ("activeLinkId" in restExtras && restExtras.activeLinkId !== this.state.ui.activeLinkId && !("descExpanded" in restExtras)) {
      this.state.ui.descExpanded = false;
    }
    Object.assign(this.state.ui, {
      prevScreen: prev !== finalScreen ? prev : this.state.ui.prevScreen,
      screen: finalScreen,
      viewportMode: finalViewport,
      ...(nextPcSection ? { pcSection: nextPcSection } : {}),
      activeSheet: null,
      activeDialog: null,
      folderCoverUploading: false,
      aiTesting: false,
      aiDropdown: null,
      showNotifications: false,
      notificationScreenOpen: false,
      videoPlaying: false,
      playingVideoIsVertical: false,
      playingVideoAspect: "",
      playingVideoDirectUrl: "",
      playingVideoLoading: false,
      imageLightboxOpen: false,
      carouselIndex: 0,
      noteEditing: false,
      titleEditing: false,
      tagPopoverOpen: false,
      aiConfirmModalOpen: false,
      aiSummaryStatus: "idle",
      aiRequestId: (this.state.ui.aiRequestId || 0) + 1,
      emojiPickerOpenForItemId: null,
      editingCommentId: null,
      editingCommentDraft: "",
      ...restExtras,
    });
    this.emit();
    return true;
  },

  setViewport(viewportMode, extras = {}) {
    const targetScreen = extras.screen || this.state.ui.screen;
    if (this.state.ui.qaMode && typeof extras.lockQa === "boolean") {
      this.state.ui.qaViewportLocked = extras.lockQa;
    } else if (this.state.ui.qaMode && viewportMode) {
      this.state.ui.qaViewportLocked = true;
    }
    return this.navigate(targetScreen, { ...extras, viewportMode });
  },

  applyAuthenticatedSession({ user, accessToken = "", refreshToken = "", claims = null, isMock = false } = {}) {
    const prevUserId = this.state.data.user?.id || "";
    const wasAuthenticated = Boolean(this.state.data.user?.isAuthenticated);
    const nextUserId = user?.id || prevUserId;
    const isAccountSwitch = Boolean(prevUserId && nextUserId && prevUserId !== nextUserId);
    const isIdentityChange = isAccountSwitch || Boolean(!prevUserId && nextUserId);
    if (isAccountSwitch || !wasAuthenticated || isIdentityChange) {
      this.state.api.authGeneration = (this.state.api.authGeneration || 0) + 1;
    }
    if (isIdentityChange) {
      this.state.api.isSummarizing = false;
      this.state.ui.aiConfirmModalOpen = false;
      this.state.ui.aiSummaryStatus = "idle";
      this.state.ui.aiTesting = false;
      this.state.ui.aiRequestId = (this.state.ui.aiRequestId || 0) + 1;
    }
    if (isAccountSwitch) {
      this.state.ui.activeSheet = null;
      this.state.ui.activeDialog = null;
      this.state.ui.folderCoverUploading = false;
      this.state.ui.folderMembers = {};
      this.state.ui.itemEngagementById = {};
      this.state.ui.emojiPickerOpenForItemId = null;
      this.state.ui.editingCommentId = null;
      this.state.ui.editingCommentDraft = "";
      this.state.ui.commentDraftByItemId = {};
      this.state.ui.mcpTokens = [];
      this.state.ui.latestMcpRawToken = "";
      this.state.ui.mcpConnections = [];
      this.state.ui.mcpOAuthClients = [];
      this.state.ui.latestMcpOAuthClient = null;
      this.state.api.mcpApiToken = "";
    }
    if (isAccountSwitch && typeof window !== "undefined") {
      this.state.data.folders = [];
      this.state.data.links = [];
      this.state.data.notifications = [];
      this.state.data.aiConfig = {
        ...this.state.data.aiConfig,
        apiKey: "",
        connected: this.state.data.aiConfig?.provider === "Built-in Free (Server)",
      };
      this.state.ui.activeFolderId = null;
      this.state.ui.activeLinkId = null;
    }
    if (user) {
      this.state.data.user.id = user.id || this.state.data.user.id;
      this.state.data.user.email = user.email || this.state.data.user.email;
      this.state.data.user.displayName =
        user.display_name || user.displayName || (user.email ? user.email.split("@")[0] : this.state.data.user.displayName);
      this.state.data.user.avatarInitial = getAvatarInitial(this.state.data.user.displayName, this.state.data.user.email || "S");
      this.state.api.userId = this.state.data.user.id;
    }
    this.state.data.user.isAuthenticated = true;
    if (accessToken) this.state.api.bearerToken = accessToken;
    if (refreshToken) this.state.api.refreshToken = refreshToken;
    if (claims) this.state.api.jwtClaims = claims;
    this.state.ui.authError = null;
    try {
      localStorage.removeItem(LOGOUT_FLAG_KEY);
    } catch {}
    if (isMock && !accessToken) {
      this.state.api.jwtClaims = { sub: this.state.data.user.id, email: this.state.data.user.email, alg: "mock" };
    }
    this.emit();
  },

  clearSession({ redirectToLogin = true, authError = null, clearWorkspace } = {}) {
    const hasBrowserDom = typeof window !== "undefined";
    const hadRealAuth = Boolean(this.state.api.bearerToken) || !runtimeApiConfig.isLocalHost || hasBrowserDom;
    const shouldClearWorkspace = typeof clearWorkspace === "boolean" ? clearWorkspace : hadRealAuth && this.state.api.mode !== "mock";
    const clearedUserId = String(this.state.data.user?.id || this.state.api?.jwtClaims?.sub || "").trim();
    this.state.data.user.isAuthenticated = false;
    this.state.api.authGeneration = (this.state.api.authGeneration || 0) + 1;
    this.state.api.isSummarizing = false;
    this.state.ui.aiConfirmModalOpen = false;
    this.state.ui.aiSummaryStatus = "idle";
    this.state.ui.aiRequestId = (this.state.ui.aiRequestId || 0) + 1;
    this.state.ui.activeSheet = null;
    this.state.ui.activeDialog = null;
    this.state.ui.folderCoverUploading = false;
    this.state.ui.folderMembers = {};
    this.state.ui.itemEngagementById = {};
    this.state.ui.emojiPickerOpenForItemId = null;
    this.state.ui.editingCommentId = null;
    this.state.ui.editingCommentDraft = "";
    this.state.ui.commentDraftByItemId = {};
    this.state.ui.aiTesting = false;
    this.state.ui.mcpTokens = [];
    this.state.ui.latestMcpRawToken = "";
    this.state.ui.mcpConnections = [];
    this.state.ui.mcpOAuthClients = [];
    this.state.ui.latestMcpOAuthClient = null;
    this.state.ui.mcpOAuthPendingId = "";
    this.state.ui.mcpOAuthRequest = null;
    this.state.ui.mcpOAuthError = "";
    this.state.ui.mcpOAuthLoading = false;
    this.state.ui.mcpOAuthSubmitting = false;
    this.state.ui.invitePreviewLoading = false;
    this.state.ui.invitePreviewError = "";
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem("sherlink_pending_mcp_oauth_v1");
      }
    } catch {
      // ignore storage errors
    }
    this.state.api.mcpApiToken = "";
    this.state.api.bearerToken = "";
    this.state.api.refreshToken = "";
    this.state.api.jwtClaims = null;
    this.state.ui.authError = authError;
    if (shouldClearWorkspace) {
      this.state.data.user.id = "";
      this.state.data.user.displayName = "";
      this.state.data.user.email = "";
      this.state.data.user.avatarInitial = "S";
      if (clearWorkspace === true || hasBrowserDom) {
        this.state.data.folders = [];
        this.state.data.links = [];
        this.state.data.notifications = [];
      }
      this.state.data.aiConfig = {
        provider: "Built-in Free (Server)",
        model: "gemini-3.1-flash-lite",
        endpointUrl: "",
        keyless: true,
        apiKey: "",
        connected: true,
        lastTestedAt: null,
      };
      this.state.ui.activeFolderId = null;
      this.state.ui.activeLinkId = null;
    }
    try {
      localStorage.setItem(LOGOUT_FLAG_KEY, "1");
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(SESSION_STORAGE_KEY);
      if (shouldClearWorkspace && clearedUserId) {
        localStorage.removeItem(`sharely_workspace_cache_v1:${clearedUserId}`);
      }
    } catch {}
    if (redirectToLogin) {
      this.state.ui.viewportMode = resolveDefaultViewportMode();
      this.state.ui.screen = "login";
      this.state.ui.pcSection = "home";
      this.state.ui.notificationScreenOpen = false;
      this.state.ui.showNotifications = false;
      this.state.ui.activeSheet = null;
      this.state.ui.activeDialog = null;
    }
    this.emit();
  },

  openSheet(sheet) {
    this.state.ui.activeSheet = sheet;
    this.state.ui.folderCoverUploading = false;
    this.state.ui.aiDropdown = null;
    this.state.ui.aiTesting = false;
    this.emit();
  },

  closeSheet() {
    this.state.ui.activeSheet = null;
    this.state.ui.folderCoverUploading = false;
    this.emit();
  },

  openDialog(dialog) {
    this.state.ui.activeDialog = dialog;
    this.emit();
  },

  closeDialog() {
    this.state.ui.activeDialog = null;
    this.emit();
  },

  loadReadNotificationIds() {
    try {
      if (typeof localStorage === "undefined") return new Set();
      const raw = localStorage.getItem(NOTIF_READ_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
    } catch {
      return new Set();
    }
  },
  saveReadNotificationIds(idSet) {
    try {
      if (typeof localStorage === "undefined") return;
      const list = Array.from(idSet || []).slice(-250);
      localStorage.setItem(NOTIF_READ_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // Ignore storage errors
    }
  },
  markNotificationRead(notifId) {
    const id = String(notifId || "").trim();
    if (!id) return;
    const item = (this.state.data.notifications || []).find((n) => n.id === id);
    if (item) item.unread = false;
    const readSet = this.loadReadNotificationIds();
    readSet.add(id);
    this.saveReadNotificationIds(readSet);
    this.emit();
  },
  markAllNotificationsRead() {
    const readSet = this.loadReadNotificationIds();
    (this.state.data.notifications || []).forEach((n) => {
      n.unread = false;
      if (n.id) readSet.add(String(n.id));
    });
    this.saveReadNotificationIds(readSet);
  },
  rebuildNotificationsFromWorkspace() {
    const data = this.state.data;
    const folders = Array.isArray(data.folders) ? data.folders : [];
    const links = Array.isArray(data.links) ? data.links : [];
    const readSet = this.loadReadNotificationIds();
    const items = [];

    links.forEach((link) => {
      const remDate = link?.reminderDate || link?.reminder?.date || "";
      const remTime = link?.reminderTime || link?.reminder?.time || "";
      const remNote = typeof link?.reminder === "string" ? link.reminder : link?.reminder?.note || "";
      if (!remDate && !remNote) return;
      const folder = folders.find((f) => f.id === link.folderId);
      const id = `notif-rem-${link.id}-${remDate || "active"}`;
      items.push({
        id,
        type: "reminder",
        title: pickLang(`เตือนความจำ: ${link.title || link.domain || "ลิงก์ที่บันทึก"}`, `Reminder: ${link.title || link.domain || "Saved link"}`),
        body: remTime ? pickLang(`นัดอ่านเวลา ${remTime}`, `Scheduled for ${remTime}`) : remNote || pickLang("ถึงกำหนดอ่านลิงก์นี้แล้ว", "Time to revisit this link"),
        time: remDate ? `${remDate}${remTime ? ` · ${remTime}` : ""}` : remNote,
        badgeLabel: folder ? folder.name : "",
        badgeSecondary: link.domain || link.platform || "",
        linkId: link.id,
        section: "recent",
        unread: !readSet.has(id),
      });
    });

    folders.forEach((f) => {
      const mCount = Number(f.memberCount ?? f.sharedCount) || 0;
      const isShared = Boolean(f.shared || f.isShared || mCount > 1 || (f.role && f.role !== "owner"));
      if (!isShared) return;
      const id = `notif-folder-${f.id}`;
      const roleLabel = f.role === "editor" ? pickLang("แก้ไขได้", "Editor") : f.role === "viewer" ? pickLang("ดูได้อย่างเดียว", "Viewer") : pickLang("เจ้าของ", "Owner");
      items.push({
        id,
        type: "shared_folder",
        title: f.role && f.role !== "owner" ? pickLang(`คุณอยู่ในโฟลเดอร์ "${f.name}"`, `You're in folder "${f.name}"`) : pickLang(`โฟลเดอร์ "${f.name}" แชร์ร่วมกัน`, `Folder "${f.name}" is shared`),
        body: mCount > 0 ? pickLang(`สมาชิก ${mCount} คน`, `${mCount} members`) : pickLang("แตะเพื่อเปิดดูลิงก์ภายในโฟลเดอร์", "Tap to view links in this folder"),
        time: pickLang("โฟลเดอร์ร่วม", "Shared folder"),
        badgeLabel: roleLabel,
        badgeSecondary: pickLang(`${Number(f.itemCount ?? f.count) || 0} ลิงก์`, `${Number(f.itemCount ?? f.count) || 0} links`),
        folderId: f.id,
        section: "earlier",
        unread: !readSet.has(id),
      });
    });

    links
      .filter((l) => Boolean(l.aiSummary || l.summary_text))
      .slice(0, 3)
      .forEach((link) => {
        const id = `notif-ai-${link.id}`;
        items.push({
          id,
          type: "ai_summary",
          title: pickLang("AI สรุปเนื้อหาพร้อมแล้ว", "AI summary ready"),
          body: link.title || link.domain || link.url,
          time: link.date || "AI Summary",
          badgeLabel: "AI Summary",
          linkId: link.id,
          section: "earlier",
          unread: !readSet.has(id),
        });
      });

    data.notifications = items;
  },
  resetSeed() {
    const fresh = createInitialSeed();
    this.state.data = fresh;
    this.state.api.userId = fresh.user.id;
    this.state.api.bearerToken = "";
    this.state.api.refreshToken = "";
    this.state.api.jwtClaims = null;
    this.state.api.logs = [];
    this.state.ui.viewportMode = this.state.ui.qaViewportLocked
      ? this.state.ui.viewportMode
      : resolveDefaultViewportMode();
    this.state.ui.pcSection = "home";
    this.state.ui.activeFolderId = fresh.folders[0].id;
    this.state.ui.activeLinkId = fresh.links[2].id;
    this.state.ui.screen = fresh.user.isAuthenticated ? "home" : "login";
    this.state.ui.postAuthRedirect = null;
    this.state.ui.authError = null;
    this.state.ui.activeSheet = null;
    this.state.ui.activeDialog = null;
    this.state.ui.folderCoverUploading = false;
    this.state.ui.folderMembers = {};
    this.state.ui.itemEngagementById = {};
    this.state.ui.emojiPickerOpenForItemId = null;
    this.state.ui.editingCommentId = null;
    this.state.ui.editingCommentDraft = "";
    this.state.ui.commentDraftByItemId = {};
    this.state.ui.aiTesting = false;
    this.state.ui.mcpTokens = [];
    this.state.ui.latestMcpRawToken = "";
    this.state.ui.mcpConnections = [];
    this.state.ui.mcpOAuthClients = [];
    this.state.ui.latestMcpOAuthClient = null;
    this.state.ui.mcpOAuthPendingId = "";
    this.state.ui.mcpOAuthRequest = null;
    this.state.ui.mcpOAuthError = "";
    this.state.ui.mcpOAuthLoading = false;
    this.state.ui.mcpOAuthSubmitting = false;
    this.state.ui.invitePreviewLoading = false;
    this.state.ui.invitePreviewError = "";
    try {
      if (typeof sessionStorage !== "undefined") {
        sessionStorage.removeItem("sherlink_pending_mcp_oauth_v1");
      }
    } catch {
      // ignore storage errors
    }
    this.state.api.mcpApiToken = "";
    this.state.ui.notificationScreenOpen = false;
    this.state.ui.showNotifications = false;
    this.showToast(pickLang("รีเซ็ตข้อมูลทดสอบทั้งหมดกลับเป็นค่าเริ่มต้นแล้ว", "Reset all demo data to defaults"));
  },

  selectAiProvider(providerId) {
    const preset = AI_PROVIDER_PRESETS.find((p) => p.id === providerId);
    const isBuiltin = preset?.backendProvider === "built-in";
    Object.assign(this.state.data.aiConfig, {
      provider: providerId,
      model: preset?.models[0] || "",
      endpointUrl: preset?.baseUrl || "",
      apiKey: "",
      keyless: isBuiltin,
      connected: isBuiltin,
      lastTestedAt: null,
      lastTestError: null,
    });
    this.state.ui.aiDropdown = null;
    this.state.ui.aiTesting = false;
    this.emit();
  },

  dismissAiSummaryModal() {
    this.state.ui.aiRequestId = (this.state.ui.aiRequestId || 0) + 1;
    this.state.ui.aiConfirmModalOpen = false;
    this.state.ui.aiSummaryStatus = "idle";
    this.emit();
  },
};

export function getFolderById(folderId) {
  return store.state.data.folders.find((f) => f.id === folderId) || null;
}

export function getLinkById(linkId) {
  return store.state.data.links.find((l) => l.id === linkId) || null;
}

export function getFolderCount(folder) {
  const actual = store.state.data.links.filter((l) => l.folderId === folder.id).length;
  // Seed maintains Figma count appearance cleanly when folder matches initial items or grows dynamically
  if (folder.id === "f1a10001-0000-4000-8000-000000000001") return actual;
  return Math.max(actual, folder.baseExternalCount || actual);
}

export function filterLinks(links, search, filterMode, { platform = "all", contentType = "all" } = {}) {
  const q = (search || "").trim().toLowerCase();
  const normPlatform = String(platform || "all").trim().toLowerCase();
  const normType = String(contentType || "all").trim().toLowerCase();
  return links.filter((item) => {
    if (filterMode === "unread" && item.status !== "unread") return false;
    if (filterMode === "read" && item.status !== "read") return false;
    if (filterMode === "favorite" && !item.favorite) return false;
    if (["inbox", "todo", "done", "archived"].includes(filterMode)) {
      const wf = String(item.workflowStatus || (item.status === "read" ? "done" : "inbox")).toLowerCase();
      if (wf !== filterMode) return false;
    }
    if (normPlatform && normPlatform !== "all") {
      const itemPlat = String(item.platform || "").trim().toLowerCase();
      if (normPlatform === "website" || normPlatform === "web") {
        const major = ["youtube", "tiktok", "instagram", "facebook", "x", "twitter", "reddit"];
        if (major.includes(itemPlat)) return false;
      } else if (normPlatform === "x") {
        if (itemPlat !== "x" && itemPlat !== "twitter") return false;
      } else if (itemPlat !== normPlatform) {
        return false;
      }
    }
    if (normType && normType !== "all") {
      const itemType = String(item.contentType || item.content_type || "article").trim().toLowerCase();
      if (itemType !== normType) return false;
    }
    if (!q) return true;
    const folder = getFolderById(item.folderId);
    const haystack = [
      item.title,
      item.note,
      item.platform,
      item.domain,
      folder?.name || "",
      ...(item.tags || []),
    ]
      .join(" ")
      .toLowerCase();
    return haystack.includes(q);
  });
}

const TRACKING_QUERY_PARAMS = new Set([
  "fbclid",
  "gclid",
  "dclid",
  "msclkid",
  "mc_cid",
  "mc_eid",
  "igshid",
  "igsh",
  "si",
  "ref",
  "ref_src",
  "ref_url",
  "yclid",
  "_ga",
  "_gl",
  "spm",
  "is_from_webapp",
  "sender_device",
]);

export function normalizeUrlForDuplicateCheck(rawUrl) {
  const cleaned = String(rawUrl || "").trim().split("#")[0];
  if (!cleaned) return "";
  const match = cleaned.match(/^(https?):\/\/([^/?]+)(\/[^?]*)?(?:\?(.*))?$/i);
  if (!match) return cleaned.toLowerCase();
  const scheme = match[1].toLowerCase();
  let authority = match[2].toLowerCase();
  if (scheme === "http" && authority.endsWith(":80")) authority = authority.slice(0, -3);
  else if (scheme === "https" && authority.endsWith(":443")) authority = authority.slice(0, -4);
  const path = (match[3] || "").replace(/\/+$/, "");
  const query = match[4] || "";
  if (!query) return `${scheme}://${authority}${path}`;
  const kept = [];
  for (const kv of query.split("&")) {
    if (!kv) continue;
    const rawKey = kv.split("=", 1)[0];
    let keyLower = rawKey;
    try {
      keyLower = decodeURIComponent(rawKey).trim().toLowerCase();
    } catch {
      keyLower = rawKey.trim().toLowerCase();
    }
    if (!keyLower || keyLower.startsWith("utm_") || TRACKING_QUERY_PARAMS.has(keyLower)) continue;
    kept.push(kv);
  }
  if (!kept.length) return `${scheme}://${authority}${path}`;
  kept.sort((a, b) => {
    const ka = a.split("=", 1)[0].toLowerCase();
    const kb = b.split("=", 1)[0].toLowerCase();
    return ka < kb ? -1 : ka > kb ? 1 : a < b ? -1 : a > b ? 1 : 0;
  });
  return `${scheme}://${authority}${path}?${kept.join("&")}`;
}

export function findDuplicateLinkItems(rawUrl, links = []) {
  const target = normalizeUrlForDuplicateCheck(rawUrl);
  if (!target || !/^https?:\/\//i.test(target)) return [];
  const matches = [];
  for (const item of links || []) {
    if (!item) continue;
    const itemNorm = normalizeUrlForDuplicateCheck(item.url || "");
    const canonNorm = item.canonicalUrl ? normalizeUrlForDuplicateCheck(item.canonicalUrl) : "";
    if (itemNorm === target || (canonNorm && canonNorm === target)) {
      matches.push(item);
    }
  }
  return matches;
}

export function findDuplicateLinkInCollection(rawUrl, links = []) {
  return findDuplicateLinkItems(rawUrl, links)[0] || null;
}

export function sortFolderLinksPinnedFirst(links = []) {
  const list = Array.isArray(links) ? links : [];
  if (list.length <= 1) return [...list];
  return list
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const aPinned = Boolean(a.item?.isPinned ?? a.item?.is_pinned);
      const bPinned = Boolean(b.item?.isPinned ?? b.item?.is_pinned);
      if (aPinned !== bPinned) return aPinned ? -1 : 1;
      if (aPinned && bPinned) {
        const aTs = Date.parse(String(a.item?.pinnedAt || a.item?.pinned_at || "")) || 0;
        const bTs = Date.parse(String(b.item?.pinnedAt || b.item?.pinned_at || "")) || 0;
        if (aTs !== bTs) return bTs - aTs;
      }
      return a.index - b.index;
    })
    .map((entry) => entry.item);
}

export function buildFolderInviteUrl(folder, role = "viewer", overrideUrl = "") {
  const cleanOverride = String(overrideUrl || "").trim();
  if (cleanOverride) return cleanOverride;
  const slug = folder?.inviteSlug || folder?.id || "share";
  const safeRole = role === "editor" ? "editor" : "viewer";
  return `https://sharely.app/invite/${slug}?role=${safeRole}`;
}

export function getItemFolderRole(item, folders = []) {
  const folderId = item?.folderId ?? item?.folder_id ?? null;
  if (!folderId) return null;
  const folder = (folders || []).find((f) => f && f.id === folderId);
  return folder?.role ? String(folder.role).trim().toLowerCase() : null;
}

export function canEditItemContent(item, folders = [], currentUserId = null) {
  if (!item) return false;
  const folderId = item?.folderId ?? item?.folder_id ?? null;
  if (!folderId) {
    const ownerId = item?.ownerId ?? item?.owner_id ?? null;
    if (currentUserId && ownerId) return String(ownerId) === String(currentUserId);
    return true;
  }
  const role = getItemFolderRole(item, folders);
  if (role === "viewer") return false;
  if (role === "owner" || role === "editor") return true;
  return true;
}

export function canDeleteItem(item, folders = [], currentUserId = null) {
  if (!item) return false;
  const folderId = item?.folderId ?? item?.folder_id ?? null;
  const ownerId = item?.ownerId ?? item?.owner_id ?? null;
  if (!folderId) {
    if (currentUserId && ownerId) return String(ownerId) === String(currentUserId);
    return true;
  }
  const role = getItemFolderRole(item, folders);
  if (role === "viewer") return false;
  if (role === "owner") return true;
  if (role === "editor") {
    if (currentUserId && ownerId) return String(ownerId) === String(currentUserId);
    return !ownerId;
  }
  return !currentUserId || !ownerId || String(ownerId) === String(currentUserId);
}

export const PENDING_SHARE_DRAFT_STORAGE_KEY = "sherlink_pending_share_v1";
export const PENDING_SHARE_DRAFT_TTL_MS = 15 * 60 * 1000;

export function savePendingShareDraft(draft) {
  try {
    if (typeof localStorage === "undefined") return;
    if (draft && (draft.url || draft.title)) {
      localStorage.setItem(
        PENDING_SHARE_DRAFT_STORAGE_KEY,
        JSON.stringify({
          url: String(draft.url || "").trim(),
          title: String(draft.title || "").trim(),
          savedAt: Date.now(),
        }),
      );
    } else {
      localStorage.removeItem(PENDING_SHARE_DRAFT_STORAGE_KEY);
    }
  } catch {}
}

export function loadPendingShareDraft() {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(PENDING_SHARE_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || (!parsed.url && !parsed.title)) return null;
    if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > PENDING_SHARE_DRAFT_TTL_MS) {
      localStorage.removeItem(PENDING_SHARE_DRAFT_STORAGE_KEY);
      return null;
    }
    return { url: String(parsed.url || "").trim(), title: String(parsed.title || "").trim() };
  } catch {
    return null;
  }
}
