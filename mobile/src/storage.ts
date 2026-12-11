import { clearDetailNavContext } from "./detailNavContext";

export type AppThemeMode = "system" | "light" | "dark" | "cream" | "white";
export type FigmaAccentThemeId = "sharely";
export type VideoPreviewMode = "inline" | "sheet";
export type AppLanguage = "th" | "en";
export type WorkflowStatus = "inbox" | "todo" | "done" | "archived";

export interface StoredUser {
  id: string;
  email: string;
  display_name?: string;
  tier?: string;
}

export interface StoredSession {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  user: StoredUser | null;
}

export interface MobileLinkItem {
  id: string;
  owner_id?: string | null;
  url: string;
  canonical_url?: string | null;
  title?: string;
  description?: string;
  platform?: string;
  content_type?: string;
  contentType?: string;
  thumbnail_url?: string | null;
  image_url?: string | null;
  coverUrl?: string | null;
  thumb_url?: string | null;
  media_url?: string | null;
  media_type?: string | null;
  media_items?: Array<string | Record<string, unknown>> | null;
  embed_type?: string | null;
  embed_url?: string | null;
  preview_status?: string | null;
  enrich_status?: string | null;
  enrich_error?: string | null;
  status?: WorkflowStatus | string;
  is_favorite?: boolean;
  is_pinned?: boolean;
  pinned_at?: string | null;
  tags?: string[];
  tag_names?: string[];
  note?: string | null;
  user_note?: string | null;
  ai_summary?: string | null;
  folder_id?: string | null;
  saved_at?: string | null;
  comment_count?: number;
  reaction_summary?: Array<{ emoji: string; count: number }>;
}

export interface MobileFolderItem {
  id: string;
  name: string;
  emoji?: string | null;
  icon?: string | null;
  cover_url?: string | null;
  item_count?: number;
  owner_id?: string;
  role?: string;
  is_shared?: boolean;
  member_count?: number;
}

export interface ItemReactionReactor {
  user_id: string;
  display_name: string;
}

export interface ItemReactionSummary {
  emoji: string;
  count: number;
  reacted_by_me: boolean;
  reactors?: ItemReactionReactor[];
}

export interface ItemComment {
  id: string;
  item_id: string;
  user_id: string;
  author_name: string;
  author_avatar_url?: string | null;
  body: string;
  created_at?: string | null;
  updated_at?: string | null;
  edited_at?: string | null;
  can_edit: boolean;
  can_delete: boolean;
}

export interface ItemEngagementResponse {
  item_id: string;
  folder_id?: string | null;
  is_shared_folder: boolean;
  role?: string | null;
  can_comment: boolean;
  can_react: boolean;
  has_more_comments?: boolean;
  comment_count?: number;
  comments: ItemComment[];
  reactions: ItemReactionSummary[];
}

export interface MobileAiConfig {
  provider: "built-in" | "byok" | "custom";
  vendor?: string;
  model?: string;
  base_url?: string;
  api_key?: string;
  keyless?: boolean;
}

export interface MobileReminderItem {
  id?: string;
  item_id: string;
  title?: string;
  url?: string;
  schedule_type?: string;
  remind_at?: string | null;
  next_remind_at?: string | null;
  scheduled_for?: string | null;
  next_run_at?: string | null;
  remind_time?: string | null;
  repeat_every_days?: number | null;
  is_enabled?: boolean;
  enabled?: boolean;
  status?: string;
}

export interface QueuedLinkPayload {
  client_id: string;
  user_id?: string;
  url: string;
  title?: string;
  note?: string;
  tags?: string[];
  folder_id?: string | null;
  status?: WorkflowStatus;
  queued_at: string;
}

export interface CachedWorkspace {
  user_id?: string;
  items: MobileLinkItem[];
  folders: MobileFolderItem[];
  reminders: MobileReminderItem[];
  updated_at: string;
}

interface StorageBackend {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
}

export interface RegisteredPushDevice {
  user_id?: string;
  platform: "android" | "ios";
  delivery_mode: "remote" | "local_sync";
  push_token: string | null;
}

const KEYS = {
  session: "jsi_mobile_session",
  offlineQueue: "jsi_mobile_offline_queue",
  cache: "jsi_mobile_cache",
  theme: "jsi_mobile_theme",
  pkceVerifier: "jsi_mobile_pkce_verifier",
  pushDevice: "jsi_mobile_push_device",
  aiConfig: "sherlink_mobile_ai_config",
  aiApiKey: "sherlink_mobile_ai_api_key",
  figmaTheme: "sherlink_mobile_figma_theme",
  videoPreviewMode: "jsi_mobile_video_preview_mode",
  language: "sherlink_ui_lang",
};

const memoryStore = new Map<string, string>();
const memoryStorageBackend: StorageBackend = {
  async getItem(key: string) {
    return memoryStore.has(key) ? memoryStore.get(key) ?? null : null;
  },
  async setItem(key: string, value: string) {
    memoryStore.set(key, value);
  },
  async removeItem(key: string) {
    memoryStore.delete(key);
  },
};
let _memWorkspaceCache: CachedWorkspace | null = null;
let _memPkceVerifier = "";
let _authGeneration = 0;
let _activeUserId = "";

export function getAuthGeneration(): number {
  return _authGeneration;
}
let asyncStoragePromise: Promise<StorageBackend | null> | null = null;
let secureStoragePromise: Promise<StorageBackend | null> | null = null;

interface SecureStoreModuleShape {
  getItemAsync?: (key: string) => Promise<string | null>;
  setItemAsync?: (key: string, value: string) => Promise<void>;
  deleteItemAsync?: (key: string) => Promise<void>;
}

function isWebRuntime(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const rn = require("react-native") as { Platform?: { OS?: string } };
    if (rn?.Platform?.OS === "web") return true;
  } catch {
    // Ignore when react-native is unavailable in Node test environment
  }
  return typeof window !== "undefined" && typeof document !== "undefined";
}

export function toSecureStorageBackend(mod: unknown): StorageBackend | null {
  if (isWebRuntime()) return null;
  if (!mod || typeof mod !== "object") return null;
  const candidate = ((mod as { default?: unknown })?.default ?? mod) as SecureStoreModuleShape;
  if (
    typeof candidate.getItemAsync === "function" &&
    typeof candidate.setItemAsync === "function" &&
    typeof candidate.deleteItemAsync === "function"
  ) {
    const getItemAsync = candidate.getItemAsync.bind(candidate);
    const setItemAsync = candidate.setItemAsync.bind(candidate);
    const deleteItemAsync = candidate.deleteItemAsync.bind(candidate);
    return {
      getItem: (key: string) => getItemAsync(key),
      setItem: (key: string, value: string) => setItemAsync(key, value),
      removeItem: (key: string) => deleteItemAsync(key),
    };
  }
  return null;
}

let _testStandardBackend: StorageBackend | null = null;
let _testSecureBackend: StorageBackend | null = null;
let _testSharedAuthBackend: SharedIosAuthBackend | null = null;
let _hasTestSharedAuthBackend = false;
let _sharedIosAuthPromise: Promise<SharedIosAuthBackend | null> | null = null;

export interface SharedIosAuthState {
  status: "session" | "logged_out" | "empty";
  session?: StoredSession | null;
}

export interface SharedIosAuthBackend {
  getSessionState: () => Promise<SharedIosAuthState>;
  saveSession: (session: StoredSession) => Promise<void>;
  markLoggedOut: () => Promise<void>;
}

export function __setStorageBackendsForTests(
  backends: { standard?: StorageBackend | null; secure?: StorageBackend | null } | null,
): void {
  _testStandardBackend = backends?.standard ?? null;
  _testSecureBackend = backends?.secure ?? null;
}

export function __setSharedAuthBackendForTests(backend?: SharedIosAuthBackend | null): void {
  if (backend === undefined) {
    _hasTestSharedAuthBackend = false;
    _testSharedAuthBackend = null;
  } else {
    _hasTestSharedAuthBackend = true;
    _testSharedAuthBackend = backend;
  }
}

function getDefaultSharedApiBaseUrl(): string {
  const raw =
    typeof process !== "undefined" && process.env?.EXPO_PUBLIC_API_BASE_URL
      ? String(process.env.EXPO_PUBLIC_API_BASE_URL).trim()
      : "";
  const clean = raw.replace(/\/+$/, "");
  return /^https?:\/\//i.test(clean) ? clean : "https://just-save-it-api.onrender.com";
}

function normalizeSharedSession(raw: unknown): StoredSession | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const accessToken = typeof obj.access_token === "string" ? obj.access_token.trim() : "";
  if (!accessToken) return null;
  const refreshToken = typeof obj.refresh_token === "string" ? obj.refresh_token.trim() : "";
  const expiresAt = typeof obj.expires_at === "number" ? obj.expires_at : undefined;
  const rawUser = obj.user && typeof obj.user === "object" ? (obj.user as Record<string, unknown>) : null;
  const user: StoredUser | null = rawUser
    ? {
        id: String(rawUser.id || "").trim(),
        email: String(rawUser.email || "").trim(),
        display_name: typeof rawUser.display_name === "string" ? rawUser.display_name : undefined,
        tier: typeof rawUser.tier === "string" ? rawUser.tier : undefined,
      }
    : null;
  return {
    access_token: accessToken,
    refresh_token: refreshToken,
    expires_at: expiresAt,
    user,
  };
}

async function getSharedIosAuthBackend(): Promise<SharedIosAuthBackend | null> {
  if (_hasTestSharedAuthBackend) return _testSharedAuthBackend;
  if (!_sharedIosAuthPromise) {
    _sharedIosAuthPromise = Promise.resolve().then(() => {
      try {
        // Use CommonJS require instead of dynamic import() so Metro does not run metroImportAll
        // across every lazy getter on react-native (which triggers PushNotificationIOS invariant).
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const rn = require("react-native") as {
          Platform?: { OS?: string };
          NativeModules?: {
            SherlinkSharedAuth?: {
              getSessionState?: () => Promise<{ status?: string; sessionJson?: string }>;
              saveSession?: (sessionJson: string) => Promise<boolean>;
              markLoggedOut?: () => Promise<boolean>;
              saveLanguage?: (lang: string) => Promise<boolean>;
            };
          };
        };
        if (rn?.Platform?.OS !== "ios") return null;
        const nativeMod = rn?.NativeModules?.SherlinkSharedAuth;
        if (
          !nativeMod ||
          typeof nativeMod.getSessionState !== "function" ||
          typeof nativeMod.saveSession !== "function" ||
          typeof nativeMod.markLoggedOut !== "function"
        ) {
          return null;
        }
        return {
          async getSessionState(): Promise<SharedIosAuthState> {
            const res = await nativeMod.getSessionState!();
            if (res?.status === "session" && typeof res.sessionJson === "string" && res.sessionJson.trim()) {
              try {
                const parsed = normalizeSharedSession(JSON.parse(res.sessionJson));
                if (parsed) {
                  return { status: "session", session: parsed };
                }
              } catch {
                return { status: "empty" };
              }
            }
            if (res?.status === "logged_out") {
              return { status: "logged_out" };
            }
            return { status: "empty" };
          },
          async saveSession(session: StoredSession): Promise<void> {
            const payload = {
              access_token: session.access_token,
              refresh_token: session.refresh_token,
              expires_at: session.expires_at,
              api_base_url: getDefaultSharedApiBaseUrl(),
              user: session.user,
              updated_at: Math.floor(Date.now() / 1000),
            };
            await nativeMod.saveSession!(JSON.stringify(payload));
          },
          async markLoggedOut(): Promise<void> {
            await nativeMod.markLoggedOut!();
          },
          async saveLanguage(lang: AppLanguage): Promise<void> {
            if (typeof nativeMod.saveLanguage === "function") {
              await nativeMod.saveLanguage(lang);
            }
          },
        };
      } catch {
        return null;
      }
    });
  }
  return _sharedIosAuthPromise;
}

async function getSecureSessionBackend(): Promise<StorageBackend> {
  if (_testSecureBackend) return _testSecureBackend;
  if (_testStandardBackend) return _testStandardBackend;
  if (isWebRuntime()) {
    return getStorageBackend();
  }
  if (!secureStoragePromise) {
    secureStoragePromise = import("expo-secure-store")
      .then((mod) => toSecureStorageBackend(mod))
      .catch(() => null);
  }
  const secure = await secureStoragePromise;
  if (secure) return secure;
  return getStorageBackend();
}

function isStorageBackend(candidate: unknown): candidate is StorageBackend {
  if (!candidate || typeof candidate !== "object") return false;
  const rec = candidate as Record<string, unknown>;
  return (
    typeof rec.getItem === "function" &&
    typeof rec.setItem === "function" &&
    typeof rec.removeItem === "function"
  );
}

async function getStorageBackend(): Promise<StorageBackend> {
  if (_testStandardBackend) return _testStandardBackend;
  if (!asyncStoragePromise) {
    asyncStoragePromise = import("@react-native-async-storage/async-storage")
      .then((mod) => {
        const candidate = (mod as { default?: unknown })?.default ?? mod;
        return isStorageBackend(candidate) ? candidate : null;
      })
      .catch(() => null);
  }
  const backend = await asyncStoragePromise;
  if (backend) return backend;
  return memoryStorageBackend;
}

async function readJson<T>(key: string, fallback: T): Promise<T> {
  const backend = await getStorageBackend();
  const raw = await backend.getItem(key);
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

async function writeJson(key: string, value: unknown): Promise<void> {
  const backend = await getStorageBackend();
  await backend.setItem(key, JSON.stringify(value));
}

async function _clearUserScopedStorageUnlocked(
  secureBackend: StorageBackend,
  fallbackBackend: StorageBackend,
): Promise<void> {
  clearDetailNavContext();
  _memWorkspaceCache = null;
  await fallbackBackend.removeItem(KEYS.cache);
  await fallbackBackend.removeItem(KEYS.offlineQueue);
  await fallbackBackend.removeItem(KEYS.pushDevice);
  await fallbackBackend.removeItem(KEYS.aiConfig);
  await secureBackend.removeItem(KEYS.aiApiKey);
  if (secureBackend !== fallbackBackend) {
    await fallbackBackend.removeItem(KEYS.aiApiKey);
  }
}

async function _readLocalSessionOnlyUnlocked(): Promise<StoredSession | null> {
  const secureBackend = await getSecureSessionBackend();
  const raw = await secureBackend.getItem(KEYS.session);
  if (raw) {
    try {
      return JSON.parse(raw) as StoredSession;
    } catch {
      return null;
    }
  }
  const fallbackBackend = await getStorageBackend();
  if (secureBackend !== fallbackBackend) {
    const legacyRaw = await fallbackBackend.getItem(KEYS.session);
    if (legacyRaw) {
      try {
        return JSON.parse(legacyRaw) as StoredSession;
      } catch {
        return null;
      }
    }
  }
  return null;
}

async function _loadSessionUnlocked(): Promise<StoredSession | null> {
  const sharedBackend = await getSharedIosAuthBackend();
  if (!sharedBackend) {
    return _readLocalSessionOnlyUnlocked();
  }

  const sharedState = await sharedBackend.getSessionState().catch(() => null);
  const localSess = await _readLocalSessionOnlyUnlocked();

  if (sharedState?.status === "session" && sharedState.session?.access_token) {
    const sharedSess = sharedState.session;
    const sharedUid = resolveSessionUserId(sharedSess);
    const localUid = resolveSessionUserId(localSess);
    const secureBackend = await getSecureSessionBackend();
    const fallbackBackend = await getStorageBackend();
    if (localUid && sharedUid && localUid !== sharedUid) {
      await _clearUserScopedStorageUnlocked(secureBackend, fallbackBackend);
    }
    const needsLocalUpdate =
      !localSess ||
      localSess.access_token !== sharedSess.access_token ||
      localSess.refresh_token !== sharedSess.refresh_token ||
      localUid !== sharedUid;
    if (needsLocalUpdate) {
      await secureBackend.setItem(KEYS.session, _serializeSlimSession(sharedSess));
      if (secureBackend !== fallbackBackend) {
        await fallbackBackend.removeItem(KEYS.session);
      }
    }
    return sharedSess;
  }

  if (sharedState?.status === "logged_out") {
    if (localSess || _activeUserId) {
      const secureBackend = await getSecureSessionBackend();
      const fallbackBackend = await getStorageBackend();
      await secureBackend.removeItem(KEYS.session);
      if (secureBackend !== fallbackBackend) {
        await fallbackBackend.removeItem(KEYS.session);
      }
      await _clearUserScopedStorageUnlocked(secureBackend, fallbackBackend);
      _activeUserId = "";
    }
    return null;
  }

  if (localSess?.access_token) {
    await sharedBackend.saveSession(localSess).catch(() => {});
  }
  return localSess;
}

export async function loadSession(): Promise<StoredSession | null> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  return runSerializedAuthStorage(async () => {
    const sess = await _loadSessionUnlocked();
    if (sess && _authGeneration === startGen && _clearEpoch === startClearEpoch && !_activeUserId) {
      _activeUserId = resolveSessionUserId(sess);
    }
    return sess;
  });
}

export async function syncSessionFromSharedAuth(): Promise<{
  changed: boolean;
  signedOut: boolean;
  switchedAccount: boolean;
  session: StoredSession | null;
}> {
  return runSerializedAuthStorage(async () => {
    const sharedBackend = await getSharedIosAuthBackend();
    if (!sharedBackend) {
      const current = await _readLocalSessionOnlyUnlocked();
      return { changed: false, signedOut: false, switchedAccount: false, session: current };
    }
    const prevLocal = await _readLocalSessionOnlyUnlocked();
    const prevUid = resolveSessionUserId(prevLocal) || _activeUserId;
    const prevHadSession = Boolean(prevLocal?.access_token || prevUid);

    const nextSess = await _loadSessionUnlocked();
    const nextUid = resolveSessionUserId(nextSess);
    const nextHasSession = Boolean(nextSess?.access_token);

    if (prevHadSession && !nextHasSession) {
      _authGeneration += 1;
      _activeUserId = "";
      return { changed: true, signedOut: true, switchedAccount: false, session: null };
    }

    const switchedAccount = Boolean(prevHadSession && nextHasSession && prevUid && nextUid && prevUid !== nextUid);
    const loggedInFromEmpty = Boolean(!prevHadSession && nextHasSession);
    if (switchedAccount || loggedInFromEmpty) {
      _authGeneration += 1;
      _activeUserId = nextUid;
      return { changed: true, signedOut: false, switchedAccount, session: nextSess };
    }

    if (nextHasSession && nextUid && !_activeUserId) {
      _activeUserId = nextUid;
    }
    return { changed: false, signedOut: false, switchedAccount: false, session: nextSess };
  });
}

const B64_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function decodeBase64Pure(b64: string): string {
  let out = "";
  const clean = String(b64 || "").replace(/=+$/, "");
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = B64_CHARS.indexOf(clean[i]);
    const c2 = B64_CHARS.indexOf(clean[i + 1]);
    if (c1 < 0 || c2 < 0) break;
    const c3 = i + 2 < clean.length ? B64_CHARS.indexOf(clean[i + 2]) : -1;
    const c4 = i + 3 < clean.length ? B64_CHARS.indexOf(clean[i + 3]) : -1;
    const n = (c1 << 18) | (c2 << 12) | ((c3 >= 0 ? c3 : 0) << 6) | (c4 >= 0 ? c4 : 0);
    out += String.fromCharCode((n >> 16) & 255);
    if (c3 >= 0) out += String.fromCharCode((n >> 8) & 255);
    if (c4 >= 0) out += String.fromCharCode(n & 255);
  }
  return out;
}

export function resolveSessionUserId(session: StoredSession | null | undefined): string {
  const direct = String(session?.user?.id || "").trim();
  if (direct) return direct;
  const token = String(session?.access_token || "").trim();
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return "";
  try {
    let b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    while (b64.length % 4) b64 += "=";
    const raw = typeof globalThis.atob === "function" ? globalThis.atob(b64) : decodeBase64Pure(b64);
    const parsed = JSON.parse(raw) as { sub?: unknown };
    return String(parsed?.sub || "").trim();
  } catch {
    return "";
  }
}

let _authStorageQueue: Promise<unknown> = Promise.resolve();
let _clearEpoch = 0;
let _loginSeq = 0;

function runSerializedAuthStorage<T>(fn: () => Promise<T>): Promise<T> {
  const next = _authStorageQueue.then(fn, fn);
  _authStorageQueue = next.catch(() => {});
  return next;
}

export function getClearEpoch(): number {
  return _clearEpoch;
}

export function beginAuthLogin(): { expectedClearEpoch: number; expectedLoginSeq: number } {
  _loginSeq += 1;
  return { expectedClearEpoch: _clearEpoch, expectedLoginSeq: _loginSeq };
}

export function isAuthEpochStale(epoch?: { expectedClearEpoch?: number; expectedLoginSeq?: number }): boolean {
  if (!epoch) return false;
  if (epoch.expectedClearEpoch !== undefined && _clearEpoch !== epoch.expectedClearEpoch) return true;
  if (epoch.expectedLoginSeq !== undefined && _loginSeq !== epoch.expectedLoginSeq) return true;
  return false;
}

function _serializeSlimSession(session: StoredSession): string {
  const rawUser = session.user;
  const slimUser: StoredUser | null = rawUser
    ? {
        id: String(rawUser.id || "").trim(),
        email: String(rawUser.email || "").trim(),
        ...(typeof rawUser.display_name === "string" && rawUser.display_name.trim()
          ? { display_name: rawUser.display_name.trim().slice(0, 120) }
          : {}),
      }
    : null;
  const slimPayload: StoredSession = {
    access_token: String(session.access_token || ""),
    refresh_token: String(session.refresh_token || ""),
    ...(typeof session.expires_at === "number" ? { expires_at: session.expires_at } : {}),
    user: slimUser,
  };
  let serialized = JSON.stringify(slimPayload);
  if (serialized.length >= 1500 && slimPayload.user) {
    slimPayload.user = {
      id: slimPayload.user.id,
      email: slimPayload.user.email,
    };
    serialized = JSON.stringify(slimPayload);
  }
  return serialized;
}

export async function saveSession(
  session: StoredSession,
  options?: {
    expectedGen?: number;
    expectedRefreshToken?: string;
    expectedClearEpoch?: number;
    expectedLoginSeq?: number;
  },
): Promise<boolean> {
  let activeExpectedGen = options?.expectedGen;
  const expectedRefreshToken = options?.expectedRefreshToken;
  const expectedClearEpoch =
    options?.expectedClearEpoch !== undefined ? options.expectedClearEpoch : _clearEpoch;
  const expectedLoginSeq = options?.expectedLoginSeq;
  return runSerializedAuthStorage(async () => {
    const isStaleExpectedGen = () =>
      (activeExpectedGen !== undefined && _authGeneration !== activeExpectedGen) ||
      _clearEpoch !== expectedClearEpoch ||
      (expectedLoginSeq !== undefined && _loginSeq !== expectedLoginSeq);
    if (isStaleExpectedGen()) return false;
    const prev = await _loadSessionUnlocked().catch(() => null);
    if (isStaleExpectedGen()) return false;
    if (expectedRefreshToken && prev?.refresh_token !== expectedRefreshToken) {
      return false;
    }
    const prevUid = resolveSessionUserId(prev) || _activeUserId;
    const prevHadSession = Boolean(prev?.access_token || prev?.refresh_token || prevUid);
    const nextUid = resolveSessionUserId(session);
    const nextHasSession = Boolean(nextUid || session?.access_token);
    if (expectedRefreshToken && prevUid && nextUid && prevUid !== nextUid) {
      return false;
    }
    const fallbackBackend = await getStorageBackend();
    if (isStaleExpectedGen()) return false;
    const secureBackend = await getSecureSessionBackend();
    if (isStaleExpectedGen()) return false;

    const shouldClearStorage =
      (prevHadSession && (!nextUid || nextUid !== prevUid)) ||
      (!prevUid && nextUid && _activeUserId !== nextUid);
    const shouldBumpGen = shouldClearStorage || (!prevHadSession && nextHasSession);
    if (shouldClearStorage) {
      _authGeneration += 1;
      if (activeExpectedGen !== undefined) activeExpectedGen = _authGeneration;
      await _clearUserScopedStorageUnlocked(secureBackend, fallbackBackend);
      if (isStaleExpectedGen()) return false;
    } else if (shouldBumpGen) {
      _authGeneration += 1;
      if (activeExpectedGen !== undefined) activeExpectedGen = _authGeneration;
    }
    _activeUserId = nextUid;
    await secureBackend.setItem(KEYS.session, _serializeSlimSession(session));
    if (secureBackend !== fallbackBackend) {
      await fallbackBackend.removeItem(KEYS.session);
    }
    if (isStaleExpectedGen()) {
      if (_activeUserId === nextUid) {
        _activeUserId = "";
      }
      const rawOnDisk = await secureBackend.getItem(KEYS.session).catch(() => null);
      if (rawOnDisk) {
        try {
          const parsed = JSON.parse(rawOnDisk) as { access_token?: string };
          if (parsed?.access_token === session.access_token) {
            await secureBackend.removeItem(KEYS.session);
          }
        } catch {
          // Ignore parse error on teardown
        }
      }
      return false;
    }
    const sharedBackend = await getSharedIosAuthBackend();
    if (sharedBackend) {
      await sharedBackend.saveSession(session).catch(() => {});
    }
    if (shouldBumpGen) {
      // Re-bump after storage commit so any concurrent read during IPC fails its generation check.
      _authGeneration += 1;
    }
    return true;
  });
}

export async function clearSession(): Promise<void> {
  clearDetailNavContext();
  _clearEpoch += 1;
  _authGeneration += 1;
  _activeUserId = "";
  _memWorkspaceCache = null;
  _memPkceVerifier = "";
  await runSerializedAuthStorage(async () => {
    _activeUserId = "";
    _memWorkspaceCache = null;
    _memPkceVerifier = "";
    const secureBackend = await getSecureSessionBackend();
    await secureBackend.removeItem(KEYS.session);
    const fallbackBackend = await getStorageBackend();
    if (secureBackend !== fallbackBackend) {
      await fallbackBackend.removeItem(KEYS.session);
    }
    await fallbackBackend.removeItem(KEYS.pkceVerifier);
    await _clearUserScopedStorageUnlocked(secureBackend, fallbackBackend);
    const sharedBackend = await getSharedIosAuthBackend();
    if (sharedBackend) {
      await sharedBackend.markLoggedOut().catch(() => {});
    }
    _authGeneration += 1;
  });
}

export async function savePkceVerifier(verifier: string): Promise<void> {
  const clean = String(verifier || "").trim();
  _memPkceVerifier = clean;
  const backend = await getStorageBackend();
  if (clean) {
    await backend.setItem(KEYS.pkceVerifier, clean);
  } else {
    await backend.removeItem(KEYS.pkceVerifier);
  }
}

export async function peekPkceVerifier(): Promise<string> {
  let value = _memPkceVerifier;
  if (!value) {
    const backend = await getStorageBackend();
    value = (await backend.getItem(KEYS.pkceVerifier)) || "";
    if (value) _memPkceVerifier = value.trim();
  }
  return value.trim();
}

export async function clearPkceVerifier(): Promise<void> {
  _memPkceVerifier = "";
  const backend = await getStorageBackend();
  await backend.removeItem(KEYS.pkceVerifier);
}

export async function consumePkceVerifier(): Promise<string> {
  const value = await peekPkceVerifier();
  await clearPkceVerifier();
  return value;
}

async function _setOfflineQueueUnlocked(queue: QueuedLinkPayload[]): Promise<void> {
  await writeJson(KEYS.offlineQueue, queue);
}

export async function loadOfflineQueue(expectedUserId?: string): Promise<QueuedLinkPayload[]> {
  return runSerializedAuthStorage(async () => {
    const rows = await readJson<QueuedLinkPayload[]>(KEYS.offlineQueue, []);
    if (!Array.isArray(rows)) return [];
    let uid = String(expectedUserId ?? "").trim();
    if (expectedUserId === undefined) {
      const session = await _loadSessionUnlocked().catch(() => null);
      uid = resolveSessionUserId(session) || _activeUserId;
    }
    if (!uid) {
      return rows.filter((item) => !item?.user_id);
    }
    return rows.filter((item) => Boolean(item?.user_id) && String(item.user_id).trim() === uid);
  });
}

export async function setOfflineQueue(queue: QueuedLinkPayload[]): Promise<void> {
  return runSerializedAuthStorage(() => _setOfflineQueueUnlocked(queue));
}

export async function enqueueOfflineItem(
  payload: Omit<QueuedLinkPayload, "client_id" | "queued_at"> & { client_id?: string; queued_at?: string },
): Promise<QueuedLinkPayload[]> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  return runSerializedAuthStorage(async () => {
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return [];
    }
    const session = await _loadSessionUnlocked().catch(() => null);
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return [];
    }
    const uid = String(payload.user_id ?? (resolveSessionUserId(session) || _activeUserId)).trim();
    const allRows = await readJson<QueuedLinkPayload[]>(KEYS.offlineQueue, []);
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return [];
    }
    const safeAll = Array.isArray(allRows) ? allRows : [];
    const foreignRows = uid
      ? safeAll.filter((item) => Boolean(item?.user_id) && String(item.user_id).trim() !== uid)
      : safeAll.filter((item) => Boolean(item?.user_id));
    const ownCurrent = uid
      ? safeAll.filter((item) => Boolean(item?.user_id) && String(item.user_id).trim() === uid)
      : safeAll.filter((item) => !item?.user_id);
    const entry: QueuedLinkPayload = {
      ...payload,
      user_id: uid || undefined,
      client_id: payload.client_id || `q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      queued_at: payload.queued_at || new Date().toISOString(),
    };
    const deduped = ownCurrent.filter((item) => item.client_id !== entry.client_id);
    const next = [entry, ...deduped, ...foreignRows].slice(0, 100);
    await _setOfflineQueueUnlocked(next);
    return [entry, ...deduped].slice(0, 100);
  });
}

export type OfflineFlushOutcome = boolean | "ok" | "retry" | "drop";

export function classifyQueueFlushStatus(httpStatus: number): "ok" | "retry" | "drop" {
  if (httpStatus >= 200 && httpStatus < 300) return "ok";
  if (httpStatus === 400 || httpStatus === 403 || httpStatus === 404 || httpStatus === 422) {
    return "drop";
  }
  return "retry";
}

function getQueueEntryKey(entry: Partial<QueuedLinkPayload>): string {
  return String(entry?.client_id || `${entry?.user_id || ""}::${entry?.url || ""}::${entry?.queued_at || ""}`);
}

export async function flushOfflineQueueWithSender(
  sender: (item: QueuedLinkPayload) => Promise<OfflineFlushOutcome>,
): Promise<{ flushed: number; remaining: number; dropped: number; failed: QueuedLinkPayload[] }> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  const prep = await runSerializedAuthStorage<{
    earlyResult?: { flushed: number; remaining: number; dropped: number; failed: QueuedLinkPayload[] };
    currentUid?: string;
    queue?: QueuedLinkPayload[];
    removedKeys?: Set<string>;
  }>(async () => {
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return { earlyResult: { flushed: 0, remaining: 0, dropped: 0, failed: [] } };
    }
    const session = await _loadSessionUnlocked().catch(() => null);
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return { earlyResult: { flushed: 0, remaining: 0, dropped: 0, failed: [] } };
    }
    const currentUid = resolveSessionUserId(session) || _activeUserId;
    const allRows = await readJson<QueuedLinkPayload[]>(KEYS.offlineQueue, []);
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return { earlyResult: { flushed: 0, remaining: 0, dropped: 0, failed: [] } };
    }
    const safeAll = Array.isArray(allRows) ? allRows : [];
    if (!safeAll.length) {
      return { earlyResult: { flushed: 0, remaining: 0, dropped: 0, failed: [] } };
    }

    const foreignRemaining: QueuedLinkPayload[] = [];
    const queue: QueuedLinkPayload[] = [];
    const removedKeys = new Set<string>();
    for (const entry of safeAll) {
      const entryUid = String(entry?.user_id || "").trim();
      if (!currentUid) {
        if (!entryUid) queue.push(entry);
        else foreignRemaining.push(entry);
      } else if (!entryUid) {
        removedKeys.add(getQueueEntryKey(entry));
        continue; // Drop legacy unstamped entries when authenticated
      } else if (entryUid !== currentUid) {
        foreignRemaining.push(entry);
      } else {
        queue.push(entry);
      }
    }

    if (!queue.length) {
      if (foreignRemaining.length !== safeAll.length) {
        await _setOfflineQueueUnlocked(safeAll.filter((item) => !removedKeys.has(getQueueEntryKey(item))));
      }
      return { earlyResult: { flushed: 0, remaining: 0, dropped: 0, failed: [] } };
    }
    return { currentUid, queue, removedKeys };
  });

  if (prep.earlyResult) {
    return prep.earlyResult;
  }

  const currentUid = prep.currentUid || "";
  const queue = prep.queue || [];
  const removedKeys = prep.removedKeys || new Set<string>();

  const remaining: QueuedLinkPayload[] = [];
  let flushed = 0;
  let dropped = 0;
  for (let i = 0; i < queue.length; i += 1) {
    const entry = queue[i];
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      remaining.push(...queue.slice(i));
      break;
    }
    try {
      const outcome = await sender(entry);
      if (outcome === true || outcome === "ok") {
        flushed += 1;
        removedKeys.add(getQueueEntryKey(entry));
      } else if (outcome === "drop") {
        dropped += 1;
        removedKeys.add(getQueueEntryKey(entry));
      } else {
        remaining.push(entry);
      }
    } catch {
      remaining.push(entry);
    }
  }

  return runSerializedAuthStorage(async () => {
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return { flushed, remaining: remaining.length, dropped, failed: remaining };
    }
    const latestSession = await _loadSessionUnlocked().catch(() => null);
    const latestUid = resolveSessionUserId(latestSession) || _activeUserId;
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch || latestUid !== currentUid) {
      return { flushed, remaining: remaining.length, dropped, failed: remaining };
    }
    const latestRows = await readJson<QueuedLinkPayload[]>(KEYS.offlineQueue, []);
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return { flushed, remaining: remaining.length, dropped, failed: remaining };
    }
    const safeLatest = Array.isArray(latestRows) ? latestRows : [];
    const nextQueue = safeLatest.filter((item) => {
      const itemUid = String(item?.user_id || "").trim();
      if (currentUid && !itemUid) return false;
      return !removedKeys.has(getQueueEntryKey(item));
    });
    await _setOfflineQueueUnlocked(nextQueue);
    return { flushed, remaining: remaining.length, dropped, failed: remaining };
  });
}

export function getMemoryCachedWorkspace(): CachedWorkspace | null {
  if (!_memWorkspaceCache) return null;
  const cacheUid = String(_memWorkspaceCache.user_id || "").trim();
  if (!cacheUid || !_activeUserId || cacheUid !== _activeUserId) {
    return null;
  }
  return _memWorkspaceCache;
}

export async function loadCachedWorkspace(): Promise<CachedWorkspace> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  return runSerializedAuthStorage(async () => {
    const session = await _loadSessionUnlocked().catch(() => null);
    const currentUid = resolveSessionUserId(session) || _activeUserId;
    const empty: CachedWorkspace = {
      user_id: currentUid || undefined,
      items: [],
      folders: [],
      reminders: [],
      updated_at: "",
    };
    if (!currentUid || _authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      if (!currentUid) _memWorkspaceCache = null;
      return empty;
    }
    _activeUserId = currentUid;
    if (_memWorkspaceCache) {
      const cacheUid = String(_memWorkspaceCache.user_id || "").trim();
      if (!cacheUid || cacheUid !== currentUid) {
        _memWorkspaceCache = null;
      } else {
        return _memWorkspaceCache;
      }
    }
    const data = await readJson<CachedWorkspace>(KEYS.cache, empty);
    const dataUid = String(data.user_id || "").trim();
    if (!dataUid || dataUid !== currentUid || _authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return empty;
    }
    if (data.updated_at || data.items.length > 0 || data.folders.length > 0) {
      _memWorkspaceCache = data;
    }
    return data;
  });
}

export async function saveCachedWorkspace(data: Omit<CachedWorkspace, "updated_at">): Promise<void> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  return runSerializedAuthStorage(async () => {
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return;
    }
    const session = await _loadSessionUnlocked().catch(() => null);
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return;
    }
    const liveUid = String(resolveSessionUserId(session) || _activeUserId).trim();
    if (!liveUid) {
      return;
    }
    const requestedUid = String(data.user_id ?? "").trim();
    if (requestedUid && requestedUid !== liveUid) {
      return;
    }
    const currentUid = requestedUid || liveUid;
    const stamped: CachedWorkspace = {
      ...data,
      user_id: currentUid,
      updated_at: new Date().toISOString(),
    };
    const backend = await getStorageBackend();
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return;
    }
    _activeUserId = currentUid;
    _memWorkspaceCache = stamped;
    await backend.setItem(KEYS.cache, JSON.stringify(stamped));
  });
}

async function mutateCachedWorkspace(
  mutator: (current: CachedWorkspace) => CachedWorkspace | null,
): Promise<void> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  return runSerializedAuthStorage(async () => {
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return;
    }
    const session = await _loadSessionUnlocked().catch(() => null);
    const currentUid = resolveSessionUserId(session) || _activeUserId;
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch || !currentUid) {
      return;
    }
    if (_memWorkspaceCache) {
      const memUid = String(_memWorkspaceCache.user_id || "").trim();
      if (memUid && memUid === currentUid) {
        const nextMem = mutator(_memWorkspaceCache);
        if (nextMem) {
          _memWorkspaceCache = { ...nextMem, user_id: currentUid, updated_at: new Date().toISOString() };
        }
      } else if (memUid && memUid !== currentUid) {
        _memWorkspaceCache = null;
      }
    }
    const existing = await readJson<CachedWorkspace | null>(KEYS.cache, null);
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return;
    }
    const existingUid = String(existing?.user_id || "").trim();
    if (existing && existingUid === currentUid) {
      const nextDisk = mutator(existing);
      if (nextDisk) {
        await writeJson(KEYS.cache, { ...nextDisk, user_id: currentUid, updated_at: new Date().toISOString() });
      }
    }
  });
}

export async function removeCachedLinkItem(itemId: string): Promise<void> {
  const targetId = String(itemId || "").trim();
  if (!targetId) return;
  return mutateCachedWorkspace((ws) => {
    if (!Array.isArray(ws.items)) return null;
    return {
      ...ws,
      items: ws.items.filter((it) => it.id !== targetId),
    };
  });
}

export async function upsertCachedLinkItem(updatedItem: MobileLinkItem): Promise<void> {
  const targetId = String(updatedItem?.id || "").trim();
  if (!targetId) return;
  return mutateCachedWorkspace((ws) => {
    const items = Array.isArray(ws.items) ? ws.items : [];
    const idx = items.findIndex((it) => it.id === targetId);
    const nextItems =
      idx >= 0
        ? items.map((it, i) => (i === idx ? { ...it, ...updatedItem } : it))
        : [updatedItem, ...items];
    return { ...ws, items: nextItems };
  });
}

export async function updateCachedReminders(reminders: MobileReminderItem[]): Promise<void> {
  return mutateCachedWorkspace((ws) => ({
    ...ws,
    reminders: Array.isArray(reminders) ? reminders : [],
  }));
}

export async function upsertCachedReminder(reminder: MobileReminderItem): Promise<void> {
  const targetId = String(reminder?.item_id || "").trim();
  if (!targetId) return;
  return mutateCachedWorkspace((ws) => {
    const existing = Array.isArray(ws.reminders) ? ws.reminders : [];
    const idx = existing.findIndex((r) => r.item_id === targetId);
    const normalized: MobileReminderItem = { ...reminder, item_id: targetId };
    const nextReminders =
      idx >= 0
        ? existing.map((r, i) => (i === idx ? { ...r, ...normalized } : r))
        : [normalized, ...existing];
    return { ...ws, reminders: nextReminders };
  });
}

export async function removeCachedReminderByItemId(itemId: string): Promise<void> {
  const targetId = String(itemId || "").trim();
  if (!targetId) return;
  return mutateCachedWorkspace((ws) => {
    if (!Array.isArray(ws.reminders)) return null;
    return {
      ...ws,
      reminders: ws.reminders.filter((r) => r.item_id !== targetId),
    };
  });
}

export async function mergeCachedReminders(updates: MobileReminderItem[]): Promise<void> {
  const list = Array.isArray(updates) ? updates : [];
  if (!list.length) return;
  return mutateCachedWorkspace((ws) => {
    const existing = Array.isArray(ws.reminders) ? ws.reminders : [];
    const byItem = new Map<string, MobileReminderItem>();
    for (const rem of existing) {
      const id = String(rem?.item_id || "").trim();
      if (id) byItem.set(id, rem);
    }
    for (const rem of list) {
      const id = String(rem?.item_id || "").trim();
      if (!id) continue;
      const prev = byItem.get(id);
      byItem.set(id, prev ? { ...prev, ...rem, item_id: id } : { ...rem, item_id: id });
    }
    return { ...ws, reminders: Array.from(byItem.values()) };
  });
}

export async function saveRegisteredPushDevice(
  device: Omit<RegisteredPushDevice, "user_id">,
): Promise<void> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  return runSerializedAuthStorage(async () => {
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) return;
    const session = await _loadSessionUnlocked().catch(() => null);
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) return;
    const uid = resolveSessionUserId(session) || _activeUserId;
    if (!uid) return;
    const record: RegisteredPushDevice = { ...device, user_id: uid };
    await writeJson(KEYS.pushDevice, record);
  });
}

export async function loadRegisteredPushDevice(): Promise<RegisteredPushDevice | null> {
  return runSerializedAuthStorage(async () => {
    const session = await _loadSessionUnlocked().catch(() => null);
    const uid = resolveSessionUserId(session) || _activeUserId;
    if (!uid) return null;
    const data = await readJson<RegisteredPushDevice | null>(KEYS.pushDevice, null);
    if (!data || String(data.user_id || "").trim() !== uid) return null;
    return data;
  });
}

export async function clearRegisteredPushDevice(): Promise<void> {
  return runSerializedAuthStorage(async () => {
    const backend = await getStorageBackend();
    await backend.removeItem(KEYS.pushDevice);
  });
}

export interface AuthDebugEvent {
  at: string;
  stage: string;
  detail: string;
}

const MAX_DEBUG_EVENTS = 25;
let _authDebugEvents: AuthDebugEvent[] = [];
type DebugListener = (events: AuthDebugEvent[]) => void;
const _debugListeners = new Set<DebugListener>();

function redactAuthSensitive(text: string): string {
  return String(text || "")
    .replace(
      /(access_token|refresh_token|id_token|code|code_verifier|token|api_key|secret|password)=([^&#\s]+)/gi,
      (_m, key) => `${key}=***`,
    )
    .replace(/(\/invite\/)([A-Za-z0-9_-]+)/gi, "$1***")
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1***");
}

export function recordAuthDebugEvent(stage: string, detail = ""): void {
  const entry: AuthDebugEvent = {
    at: new Date().toLocaleTimeString("th-TH", { hour12: false }),
    stage: String(stage || "event"),
    detail: redactAuthSensitive(detail).slice(0, 180),
  };
  _authDebugEvents = [entry, ..._authDebugEvents].slice(0, MAX_DEBUG_EVENTS);
  for (const listener of _debugListeners) {
    listener(_authDebugEvents);
  }
}

export function getAuthDebugEvents(): AuthDebugEvent[] {
  return _authDebugEvents;
}

export function clearAuthDebugEvents(): void {
  _authDebugEvents = [];
  for (const listener of _debugListeners) {
    listener(_authDebugEvents);
  }
}

export function subscribeAuthDebugEvents(listener: DebugListener): () => void {
  _debugListeners.add(listener);
  return () => {
    _debugListeners.delete(listener);
  };
}

let _debugBannerEnabled = false;
type BannerListener = (enabled: boolean) => void;
const _bannerListeners = new Set<BannerListener>();

export function getDebugBannerEnabled(): boolean {
  return _debugBannerEnabled;
}

export function setDebugBannerEnabled(enabled: boolean): void {
  _debugBannerEnabled = Boolean(enabled);
  for (const listener of _bannerListeners) {
    listener(_debugBannerEnabled);
  }
}

export function subscribeDebugBanner(listener: BannerListener): () => void {
  _bannerListeners.add(listener);
  return () => {
    _bannerListeners.delete(listener);
  };
}

export function getThemePageBg(mode: AppThemeMode, systemScheme?: "light" | "dark" | null): string {
  if (mode === "dark" || (mode === "system" && systemScheme === "dark")) return "#111318";
  if (mode === "cream") return "#F6F3EC";
  return "#FFFFFF";
}

type ThemeListener = (mode: AppThemeMode) => void;
const _themeListeners = new Set<ThemeListener>();

export function subscribeThemeMode(listener: ThemeListener): () => void {
  _themeListeners.add(listener);
  return () => {
    _themeListeners.delete(listener);
  };
}

export async function loadThemeMode(): Promise<AppThemeMode> {
  const backend = await getStorageBackend();
  const raw = await backend.getItem(KEYS.theme);
  if (raw === "dark" || raw === "light" || raw === "white" || raw === "cream") return raw;
  return "light";
}

export async function saveThemeMode(mode: AppThemeMode): Promise<void> {
  const backend = await getStorageBackend();
  await backend.setItem(KEYS.theme, mode);
  for (const listener of _themeListeners) {
    listener(mode);
  }
}

type LanguageListener = (lang: AppLanguage) => void;
let _cachedLanguage: AppLanguage = "th";
const _languageListeners = new Set<LanguageListener>();

export function getCachedLanguage(): AppLanguage {
  return _cachedLanguage;
}

export function subscribeLanguage(listener: LanguageListener): () => void {
  _languageListeners.add(listener);
  return () => {
    _languageListeners.delete(listener);
  };
}

export async function loadLanguage(): Promise<AppLanguage> {
  const backend = await getStorageBackend();
  const raw = await backend.getItem(KEYS.language);
  const next: AppLanguage = String(raw || "").trim().toLowerCase() === "en" ? "en" : "th";
  _cachedLanguage = next;
  return next;
}

export async function saveLanguage(lang: AppLanguage): Promise<void> {
  const next: AppLanguage = lang === "en" ? "en" : "th";
  _cachedLanguage = next;
  const backend = await getStorageBackend();
  await backend.setItem(KEYS.language, next);
  try {
    const sharedAuth = (await getSharedIosAuthBackend()) as
      | (SharedIosAuthBackend & { saveLanguage?: (lang: AppLanguage) => Promise<void> })
      | null;
    if (sharedAuth && typeof sharedAuth.saveLanguage === "function") {
      await sharedAuth.saveLanguage(next);
    }
  } catch {
    // ignore native shared keychain sync failure in non-iOS/test environments
  }
  for (const listener of _languageListeners) {
    listener(next);
  }
}

type FigmaAccentListener = (id: FigmaAccentThemeId) => void;
const _figmaThemeListeners = new Set<FigmaAccentListener>();

export function subscribeFigmaAccentTheme(listener: FigmaAccentListener): () => void {
  _figmaThemeListeners.add(listener);
  return () => {
    _figmaThemeListeners.delete(listener);
  };
}

export async function loadFigmaAccentTheme(): Promise<FigmaAccentThemeId> {
  return "sharely";
}

export async function saveFigmaAccentTheme(id: FigmaAccentThemeId): Promise<void> {
  const backend = await getStorageBackend();
  await backend.setItem(KEYS.figmaTheme, id);
  for (const listener of _figmaThemeListeners) {
    listener(id);
  }
}

type VideoPreviewModeListener = (mode: VideoPreviewMode) => void;
const _videoPreviewModeListeners = new Set<VideoPreviewModeListener>();

export function subscribeVideoPreviewMode(listener: VideoPreviewModeListener): () => void {
  _videoPreviewModeListeners.add(listener);
  return () => {
    _videoPreviewModeListeners.delete(listener);
  };
}

export async function loadVideoPreviewMode(): Promise<VideoPreviewMode> {
  const backend = await getStorageBackend();
  const raw = await backend.getItem(KEYS.videoPreviewMode);
  if (raw === "sheet" || raw === "inline") return raw;
  return "inline";
}

export async function saveVideoPreviewMode(mode: VideoPreviewMode): Promise<void> {
  const next: VideoPreviewMode = mode === "sheet" ? "sheet" : "inline";
  const backend = await getStorageBackend();
  await backend.setItem(KEYS.videoPreviewMode, next);
  for (const listener of _videoPreviewModeListeners) {
    listener(next);
  }
}

function defaultBuiltInAiConfig(): MobileAiConfig {
  return {
    provider: "built-in",
    vendor: "built-in",
    model: "gemini-3.1-flash-lite",
    base_url: "",
    api_key: "",
    keyless: false,
  };
}

export async function loadAiConfig(): Promise<MobileAiConfig> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  return runSerializedAuthStorage(async () => {
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return defaultBuiltInAiConfig();
    }
    const backend = await getStorageBackend();
    const secureBackend = await getSecureSessionBackend();
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return defaultBuiltInAiConfig();
    }
    let parsed: Partial<MobileAiConfig> = {};
    try {
      const raw = await backend.getItem(KEYS.aiConfig);
      if (raw) parsed = JSON.parse(raw) as Partial<MobileAiConfig>;
    } catch {}
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return defaultBuiltInAiConfig();
    }
    let apiKey = "";
    try {
      apiKey = (await secureBackend.getItem(KEYS.aiApiKey)) || "";
    } catch {}
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) {
      return defaultBuiltInAiConfig();
    }
    const prov = parsed.provider === "byok" || parsed.provider === "custom" ? parsed.provider : "built-in";
    return {
      provider: prov,
      vendor: parsed.vendor || (prov === "built-in" ? "built-in" : "openai"),
      model: parsed.model || (prov === "built-in" ? "gemini-3.1-flash-lite" : "gpt-4o-mini"),
      base_url: parsed.base_url || "",
      api_key: apiKey,
      keyless: Boolean(parsed.keyless),
    };
  });
}

export async function saveAiConfig(cfg: MobileAiConfig): Promise<void> {
  const startGen = _authGeneration;
  const startClearEpoch = _clearEpoch;
  return runSerializedAuthStorage(async () => {
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) return;
    const backend = await getStorageBackend();
    const secureBackend = await getSecureSessionBackend();
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) return;
    const isKeylessCustom = cfg.provider === "custom" && Boolean(cfg.keyless);
    const meta: Omit<MobileAiConfig, "api_key"> = {
      provider: cfg.provider,
      vendor: cfg.vendor || (cfg.provider === "built-in" ? "built-in" : "openai"),
      model: cfg.model || "",
      base_url: cfg.base_url || "",
      keyless: isKeylessCustom,
    };
    await backend.setItem(KEYS.aiConfig, JSON.stringify(meta));
    if (_authGeneration !== startGen || _clearEpoch !== startClearEpoch) return;
    const cleanKey = String(cfg.api_key || "").trim();
    if (cleanKey && cfg.provider !== "built-in" && !isKeylessCustom) {
      await secureBackend.setItem(KEYS.aiApiKey, cleanKey);
    } else {
      await secureBackend.removeItem(KEYS.aiApiKey);
    }
  });
}

export const DEFAULT_ANDROID_BINDER_MAX_CHARS = 250_000;

export function csvCell(val: unknown): string {
  const s = String(val ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  if (/[",\n\r]/.test(neutralized)) {
    return `"${neutralized.replace(/"/g, '""')}"`;
  }
  return neutralized;
}

export function buildBoundedCsvExport(
  items: MobileLinkItem[],
  maxChars: number = DEFAULT_ANDROID_BINDER_MAX_CHARS,
): {
  csv: string;
  truncated: boolean;
  exportedCount: number;
  totalCount: number;
} {
  const bom = "\uFEFF";
  const header = "title,url,platform,status,favorite,note,tags,saved_at";
  const lines = [bom + header];
  let totalLen = lines[0].length;
  let exportedCount = 0;
  let truncated = false;

  for (const it of items) {
    const row = [
      csvCell(it.title || ""),
      csvCell(it.url || ""),
      csvCell(it.platform || ""),
      csvCell(it.status || "inbox"),
      csvCell(it.is_favorite ? "true" : "false"),
      csvCell(it.note || it.user_note || ""),
      csvCell((it.tags || it.tag_names || []).join(";")),
      csvCell(it.saved_at || ""),
    ].join(",");
    if (totalLen + 1 + row.length > maxChars) {
      truncated = true;
      break;
    }
    lines.push(row);
    totalLen += 1 + row.length;
    exportedCount += 1;
  }

  return {
    csv: lines.join("\n"),
    truncated,
    exportedCount,
    totalCount: items.length,
  };
}

export function buildBoundedExportPayloadJson(
  exportData: Record<string, unknown>,
  maxChars: number = DEFAULT_ANDROID_BINDER_MAX_CHARS,
): { jsonString: string; truncated: boolean; totalItems: number; exportedItems: number } {
  const fullJson = JSON.stringify(exportData, null, 2);
  const rawItems = Array.isArray(exportData.items) ? exportData.items : [];
  if (fullJson.length <= maxChars) {
    return {
      jsonString: fullJson,
      truncated: false,
      totalItems: rawItems.length,
      exportedItems: rawItems.length,
    };
  }

  const makeCandidate = (count: number): string =>
    JSON.stringify(
      {
        ...exportData,
        _truncated_for_android_share: true,
        _total_items: rawItems.length,
        _exported_items: count,
        items: rawItems.slice(0, count),
      },
      null,
      2,
    );

  let lo = 0;
  let hi = rawItems.length;
  let bestCount = 0;
  let bestJson = makeCandidate(0);

  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = makeCandidate(mid);
    if (candidate.length <= maxChars) {
      bestCount = mid;
      bestJson = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }

  if (bestJson.length > maxChars) {
    bestCount = 0;
    bestJson = JSON.stringify({
      _truncated_for_android_share: true,
      _total_items: rawItems.length,
      _exported_items: 0,
      items: [],
    });
  }

  return {
    jsonString: bestJson,
    truncated: true,
    totalItems: rawItems.length,
    exportedItems: bestCount,
  };
}
