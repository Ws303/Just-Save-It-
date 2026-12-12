import {
  buildMcpClientConfigJson as _buildMcpClientConfigJson,
  formatRemindTimeAndZone,
  getDeviceTimezone,
} from "./itemHelpers";
import {
  cancelAllLocalRemindersSafe,
  syncLocalRemindersWithOs,
  type ReminderInput,
} from "./notifications";
import { getCachedLanguage, pickMobileLang } from "./i18n";

const _apiTr = (th: string, en: string) => pickMobileLang(getCachedLanguage(), th, en);
import {
  classifyQueueFlushStatus,
  beginAuthLogin,
  clearPkceVerifier,
  clearSession,
  enqueueOfflineItem,
  flushOfflineQueueWithSender,
  getAuthGeneration,
  getClearEpoch,
  isAuthEpochStale,
  loadAiConfig,
  loadCachedWorkspace,
  loadOfflineQueue,
  loadRegisteredPushDevice,
  loadSession,
  mergeCachedReminders,
  peekPkceVerifier,
  recordAuthDebugEvent,
  removeCachedLinkItem,
  removeCachedReminderByItemId,
  resolveSessionUserId,
  saveCachedWorkspace,
  savePkceVerifier,
  saveRegisteredPushDevice,
  saveSession,
  updateCachedReminders,
  upsertCachedLinkItem,
  upsertCachedReminder,
  type MobileAiConfig,
  type MobileFolderItem,
  type MobileLinkItem,
  type MobileReminderItem,
  type QueuedLinkPayload,
  type StoredSession,
  type WorkflowStatus,
} from "./storage";

const RAW_ENV_API_BASE = (
  typeof process !== "undefined" && process.env?.EXPO_PUBLIC_API_BASE_URL
    ? String(process.env.EXPO_PUBLIC_API_BASE_URL).trim()
    : ""
).replace(/\/+$/, "");

const RAW_ENV_SUPABASE_URL = (
  typeof process !== "undefined" && process.env?.EXPO_PUBLIC_SUPABASE_URL
    ? String(process.env.EXPO_PUBLIC_SUPABASE_URL).trim()
    : ""
).replace(/\/+$/, "");

const RAW_ENV_SUPABASE_ANON_KEY =
  typeof process !== "undefined" && process.env?.EXPO_PUBLIC_SUPABASE_ANON_KEY
    ? String(process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY).trim()
    : "";

function readExtraSupabaseAnonKey(): string {
  try {
    const cfg = require("../app.json") as { expo?: { extra?: { supabaseAnonKey?: unknown } } };
    if (typeof cfg?.expo?.extra?.supabaseAnonKey === "string") {
      return cfg.expo.extra.supabaseAnonKey.trim();
    }
  } catch {
    // Node ESM test runner falls back to node:fs below
  }
  try {
    const proc = typeof process !== "undefined" ? (process as unknown as {
      versions?: { node?: string };
      cwd?: () => string;
      getBuiltinModule?: (id: string) => Record<string, unknown> | undefined;
    }) : null;
    if (proc?.versions?.node && typeof proc.getBuiltinModule === "function" && typeof proc.cwd === "function") {
      const fsMod = proc.getBuiltinModule("node:fs") as {
        existsSync?: (p: string) => boolean;
        readFileSync?: (p: string, enc: string) => string;
      } | undefined;
      const pathMod = proc.getBuiltinModule("node:path") as {
        resolve?: (...parts: string[]) => string;
      } | undefined;
      if (fsMod?.existsSync && fsMod.readFileSync && pathMod?.resolve) {
        const candidates = [
          pathMod.resolve(proc.cwd(), "app.json"),
          pathMod.resolve(proc.cwd(), "mobile", "app.json"),
        ];
        for (const p of candidates) {
          if (fsMod.existsSync(p)) {
            const parsed = JSON.parse(fsMod.readFileSync(p, "utf8")) as {
              expo?: { extra?: { supabaseAnonKey?: unknown } };
            };
            if (typeof parsed?.expo?.extra?.supabaseAnonKey === "string") {
              return parsed.expo.extra.supabaseAnonKey.trim();
            }
          }
        }
      }
    }
  } catch {
    // Ignore non-Node environments
  }
  return "";
}

export const API_BASE = /^https?:\/\//i.test(RAW_ENV_API_BASE)
  ? RAW_ENV_API_BASE
  : "https://just-save-it-api.onrender.com";
export const SUPABASE_URL = /^https?:\/\//i.test(RAW_ENV_SUPABASE_URL)
  ? RAW_ENV_SUPABASE_URL
  : "https://pnqjamwhgzqzvpiytcln.supabase.co";
export const SUPABASE_ANON_KEY = RAW_ENV_SUPABASE_ANON_KEY || readExtraSupabaseAnonKey();

export type JsonRecord = Record<string, unknown>;

export interface McpTokenRecord {
  id: string;
  name?: string;
  prefix?: string;
  token_prefix?: string;
  token?: string;
  created_at?: string;
  last_used_at?: string | null;
  revoked_at?: string | null;
}

export interface McpOAuthConnection {
  family_id: string;
  client_id?: string;
  client_name?: string;
  scope?: string;
  created_at?: string;
  last_used_at?: string | null;
  access_expires_at?: string;
  refresh_expires_at?: string | null;
}

export interface McpOAuthClientRecord {
  client_id: string;
  client_name?: string;
  name?: string;
  client_secret?: string;
  redirect_uris?: string[];
  token_endpoint_auth_method?: string;
  scope?: string;
  created_at?: string;
}

export interface McpConnectionsPayload {
  connections?: McpOAuthConnection[];
  oauth_clients?: McpOAuthClientRecord[];
  mcp_url?: string;
}

type WorkspacePayload = {
  me: JsonRecord | null;
  items: MobileLinkItem[];
  folders: MobileFolderItem[];
  reminders: MobileReminderItem[];
  offline: boolean;
};

export type RefreshOutcome = "ok" | "invalid" | "transient";
let _refreshInFlightPromise: Promise<RefreshOutcome> | null = null;
let _refreshInFlightGen = -1;
let _workspaceInFlightPromise: Promise<WorkspacePayload> | null = null;
let _workspaceInFlightGen = -1;

const OAUTH_SETTLED_CACHE_MS = 60_000;
const _codeExchangePromises = new Map<string, Promise<ApiResult<StoredSession>>>();
const _codeExchangeResults = new Map<string, { res: ApiResult<StoredSession>; at: number }>();
const _tokenCompletionPromises = new Map<string, Promise<ApiResult<StoredSession>>>();
const _tokenCompletionResults = new Map<string, { res: ApiResult<StoredSession>; at: number }>();

export function isOAuthExchangeInFlight(): boolean {
  return _codeExchangePromises.size > 0 || _tokenCompletionPromises.size > 0;
}

// RFC 6234 SHA-256 + RFC 7636 PKCE helpers (pure TS for React Native Hermes + Node test parity)
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

function rotr(val: number, shift: number): number {
  return (val >>> shift) | (val << (32 - shift));
}

function encodeUtf8Bytes(input: string): number[] {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i += 1) {
    let cp = input.charCodeAt(i);
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < input.length) {
      const next = input.charCodeAt(i + 1);
      cp = 0x10000 + ((cp & 0x3ff) << 10) + (next & 0x3ff);
      i += 1;
      bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
  }
  return bytes;
}

function bytesToBase64Url(bytes: number[]): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (b0 << 16) | (b1 << 8) | b2;
    out += alphabet[(n >> 18) & 63];
    out += alphabet[(n >> 12) & 63];
    if (i + 1 < bytes.length) out += alphabet[(n >> 6) & 63];
    if (i + 2 < bytes.length) out += alphabet[n & 63];
  }
  return out.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function sha256Base64Url(input: string): string {
  const msg = encodeUtf8Bytes(input);
  const bitLen = msg.length * 8;
  msg.push(0x80);
  while ((msg.length % 64) !== 56) msg.push(0);
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  msg.push((hi >>> 24) & 0xff, (hi >>> 16) & 0xff, (hi >>> 8) & 0xff, hi & 0xff);
  msg.push((lo >>> 24) & 0xff, (lo >>> 16) & 0xff, (lo >>> 8) & 0xff, lo & 0xff);

  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const w = new Array<number>(64);
  for (let offset = 0; offset < msg.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] =
        (msg[offset + i * 4] << 24) |
        (msg[offset + i * 4 + 1] << 16) |
        (msg[offset + i * 4 + 2] << 8) |
        msg[offset + i * 4 + 3];
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (hh + s1 + ch + SHA256_K[i] + w[i]) | 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) | 0;
      hh = g;
      g = f;
      f = e;
      e = (d + temp1) | 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) | 0;
    }
    h[0] = (h[0] + a) | 0;
    h[1] = (h[1] + b) | 0;
    h[2] = (h[2] + c) | 0;
    h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0;
    h[5] = (h[5] + f) | 0;
    h[6] = (h[6] + g) | 0;
    h[7] = (h[7] + hh) | 0;
  }

  const outBytes: number[] = [];
  for (const word of h) {
    outBytes.push((word >>> 24) & 0xff, (word >>> 16) & 0xff, (word >>> 8) & 0xff, word & 0xff);
  }
  return bytesToBase64Url(outBytes);
}

export function buildPkceChallengePair(fixedVerifier?: string): { verifier: string; challenge: string } {
  let verifier = String(fixedVerifier || "").trim();
  if (!verifier) {
    const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
    const rnd = new Uint8Array(64);
    const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : undefined;
    if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
      cryptoObj.getRandomValues(rnd);
    } else {
      let filled = false;
      try {
        // Lazy require avoids loading React Native native modules in Node tests while supporting Hermes
        const expoCrypto = require("expo-crypto") as { getRandomValues?: (arr: Uint8Array) => Uint8Array };
        if (typeof expoCrypto?.getRandomValues === "function") {
          expoCrypto.getRandomValues(rnd);
          filled = true;
        }
      } catch {
        filled = false;
      }
      if (!filled) {
        throw new Error("Secure random number generator unavailable for PKCE");
      }
    }
    verifier = Array.from(rnd, (b) => chars[b % chars.length]).join("");
  }
  return { verifier, challenge: sha256Base64Url(verifier) };
}

export interface ApiResult<T = JsonRecord> {
  ok: boolean;
  status: number;
  data: T | null;
  error?: string;
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

async function parseJsonSafe(resp: Response): Promise<JsonRecord | null> {
  const text = await resp.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as JsonRecord;
  } catch {
    return { raw: text };
  }
}

export async function loginWithPassword(email: string, password: string): Promise<ApiResult<StoredSession>> {
  const authEpoch = beginAuthLogin();
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: email.trim(), password }),
    });
    const data = await parseJsonSafe(resp);
    const accessToken = typeof data?.access_token === "string" ? data.access_token : "";
    if (!resp.ok || !accessToken) {
      const errDesc =
        (typeof data?.error_description === "string" && data.error_description) ||
        (typeof data?.msg === "string" && data.msg) ||
        _apiTr("อีเมลหรือรหัสผ่านไม่ถูกต้อง", "Incorrect email or password");
      return { ok: false, status: resp.status, data: null, error: errDesc };
    }
    const rawUser = data?.user as JsonRecord | undefined;
    const rawMeta = rawUser?.user_metadata as JsonRecord | undefined;
    const session: StoredSession = {
      access_token: accessToken,
      refresh_token: typeof data?.refresh_token === "string" ? data.refresh_token : "",
      expires_at: typeof data?.expires_at === "number" ? data.expires_at : undefined,
      user: rawUser
        ? {
            id: String(rawUser.id || ""),
            email: String(rawUser.email || email.trim()),
            display_name: String(rawMeta?.display_name || email.split("@")[0]),
          }
        : null,
    };
    if (isAuthEpochStale(authEpoch)) {
      return { ok: false, status: 409, data: null, error: _apiTr("ออกจากระบบหรือสลับบัญชีระหว่างเข้าสู่ระบบ", "Signed out or switched account during sign-in") };
    }
    const saved = await saveSession(session, authEpoch);
    if (!saved) {
      return { ok: false, status: 409, data: null, error: _apiTr("ออกจากระบบหรือสลับบัญชีระหว่างบันทึกเซสชัน", "Signed out or switched account while saving session") };
    }
    return { ok: true, status: resp.status, data: session };
  } catch (err: unknown) {
    return { ok: false, status: 0, data: null, error: getErrorMessage(err, _apiTr("เชื่อมต่อไม่ได้", "Connection failed")) };
  }
}

export async function signupWithPassword(
  email: string,
  password: string,
  displayName?: string,
): Promise<ApiResult<JsonRecord>> {
  const authEpoch = beginAuthLogin();
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/signup`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: email.trim(),
        password,
        data: { display_name: (displayName || email.split("@")[0]).trim() },
      }),
    });
    const data = await parseJsonSafe(resp);
    if (!resp.ok) {
      const errMsg =
        (typeof data?.msg === "string" && data.msg) ||
        (typeof data?.error_description === "string" && data.error_description) ||
        _apiTr("สมัครสมาชิกไม่สำเร็จ", "Sign-up failed");
      return { ok: false, status: resp.status, data, error: errMsg };
    }
    const accessToken = typeof data?.access_token === "string" ? data.access_token : "";
    if (accessToken) {
      if (isAuthEpochStale(authEpoch)) {
        return { ok: false, status: 409, data: null, error: _apiTr("ออกจากระบบหรือสลับบัญชีระหว่างสมัครสมาชิก", "Signed out or switched account during sign-up") };
      }
      const rawUser = data?.user as JsonRecord | undefined;
      const saved = await saveSession(
        {
          access_token: accessToken,
          refresh_token: typeof data?.refresh_token === "string" ? data.refresh_token : "",
          expires_at: typeof data?.expires_at === "number" ? data.expires_at : undefined,
          user: {
            id: String(rawUser?.id || ""),
            email: String(rawUser?.email || email.trim()),
            display_name: displayName || email.split("@")[0],
          },
        },
        authEpoch,
      );
      if (!saved) {
        return { ok: false, status: 409, data: null, error: _apiTr("ออกจากระบบหรือสลับบัญชีระหว่างบันทึกเซสชัน", "Signed out or switched account while saving session") };
      }
    }
    return { ok: true, status: resp.status, data };
  } catch (err: unknown) {
    return { ok: false, status: 0, data: null, error: getErrorMessage(err, _apiTr("เชื่อมต่อไม่ได้", "Connection failed")) };
  }
}

export function getGoogleOAuthUrl(redirectUri: string, codeChallenge?: string): string {
  const base = `${SUPABASE_URL}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectUri)}`;
  if (!codeChallenge) return base;
  return `${base}&code_challenge=${encodeURIComponent(codeChallenge)}&code_challenge_method=s256`;
}

export async function prepareGoogleOAuthUrl(redirectUri: string): Promise<string> {
  const { verifier, challenge } = buildPkceChallengePair();
  await savePkceVerifier(verifier);
  return getGoogleOAuthUrl(redirectUri, challenge);
}

export async function completeOAuthWithTokens(
  accessToken: string,
  refreshToken = "",
): Promise<ApiResult<StoredSession>> {
  const cleanAccess = String(accessToken || "").trim();
  const cleanRefresh = String(refreshToken || "").trim();
  if (!cleanAccess) {
    return { ok: false, status: 400, data: null, error: _apiTr("ไม่พบ Access Token จาก Google", "Google Access Token not found") };
  }

  const cached = _tokenCompletionResults.get(cleanAccess);
  if (cached && cached.res.ok && Date.now() - cached.at < OAUTH_SETTLED_CACHE_MS) {
    const cur = await loadSession().catch(() => null);
    if (cur?.access_token === cleanAccess) {
      return cached.res;
    }
  }

  const existingPromise = _tokenCompletionPromises.get(cleanAccess);
  if (existingPromise) {
    return existingPromise;
  }

  const authEpoch = beginAuthLogin();
  const task = (async (): Promise<ApiResult<StoredSession>> => {
    let userObj: StoredSession["user"] = null;
    try {
      const resp = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
        method: "GET",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${cleanAccess}`,
        },
      });
      if (resp.ok) {
        const rawUser = await parseJsonSafe(resp);
        const rawMeta = rawUser?.user_metadata as JsonRecord | undefined;
        if (rawUser?.id || rawUser?.email) {
          userObj = {
            id: String(rawUser.id || ""),
            email: String(rawUser.email || ""),
            display_name: String(
              rawMeta?.display_name || rawMeta?.full_name || rawMeta?.name || String(rawUser.email || "").split("@")[0],
            ),
          };
        }
      }
    } catch {
      // Non-fatal: save token session and let /api/workspace hydrate profile
    }
    if (isAuthEpochStale(authEpoch)) {
      return { ok: false, status: 409, data: null, error: _apiTr("ออกจากระบบหรือสลับบัญชีระหว่างยืนยันตัวตน", "Signed out or switched account during authentication") };
    }
    const session: StoredSession = {
      access_token: cleanAccess,
      refresh_token: cleanRefresh,
      user: userObj,
    };
    const saved = await saveSession(session, authEpoch);
    if (!saved) {
      return { ok: false, status: 409, data: null, error: _apiTr("ออกจากระบบหรือสลับบัญชีระหว่างบันทึกเซสชัน", "Signed out or switched account while saving session") };
    }
    recordAuthDebugEvent("oauth_session_saved", userObj?.email || "token_ready");
    const res: ApiResult<StoredSession> = { ok: true, status: 200, data: session };
    _tokenCompletionResults.set(cleanAccess, { res, at: Date.now() });
    return res;
  })();

  _tokenCompletionPromises.set(cleanAccess, task);
  try {
    return await task;
  } finally {
    if (_tokenCompletionPromises.get(cleanAccess) === task) {
      _tokenCompletionPromises.delete(cleanAccess);
    }
  }
}

export async function exchangeOAuthCode(code: string): Promise<ApiResult<StoredSession>> {
  const cleanCode = String(code || "").trim();
  if (!cleanCode) {
    return { ok: false, status: 400, data: null, error: _apiTr("ไม่พบ Authorization Code จาก Google", "Google Authorization Code not found") };
  }

  const cached = _codeExchangeResults.get(cleanCode);
  if (cached && cached.res.ok && Date.now() - cached.at < OAUTH_SETTLED_CACHE_MS) {
    const cur = await loadSession().catch(() => null);
    if (cur?.access_token && cur.access_token === cached.res.data?.access_token) {
      return cached.res;
    }
  }

  const existingPromise = _codeExchangePromises.get(cleanCode);
  if (existingPromise) {
    return existingPromise;
  }

  const authEpoch = beginAuthLogin();
  const task = (async (): Promise<ApiResult<StoredSession>> => {
    const verifier = await peekPkceVerifier();
    try {
      const resp = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=pkce`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          auth_code: cleanCode,
          ...(verifier ? { code_verifier: verifier } : {}),
        }),
      });
      if (resp.ok || (resp.status >= 400 && resp.status < 500)) {
        await clearPkceVerifier().catch(() => {});
      }
      const data = await parseJsonSafe(resp);
      const accessToken = typeof data?.access_token === "string" ? data.access_token : "";
      if (!resp.ok || !accessToken) {
        const errMsg =
          (typeof data?.error_description === "string" && data.error_description) ||
          (typeof data?.msg === "string" && data.msg) ||
          (typeof data?.error === "string" && data.error) ||
          _apiTr("แลกรหัสยืนยันตัวตน Google ไม่สำเร็จ", "Failed to exchange Google authorization code");
        recordAuthDebugEvent("pkce_exchange_fail", `HTTP ${resp.status}: ${errMsg}`);
        return { ok: false, status: resp.status, data: null, error: errMsg };
      }
      if (isAuthEpochStale(authEpoch)) {
        return { ok: false, status: 409, data: null, error: _apiTr("ออกจากระบบหรือสลับบัญชีระหว่างแลกรหัส Google", "Signed out or switched account while exchanging Google code") };
      }
      const rawUser = data?.user as JsonRecord | undefined;
      const rawMeta = rawUser?.user_metadata as JsonRecord | undefined;
      const session: StoredSession = {
        access_token: accessToken,
        refresh_token: typeof data?.refresh_token === "string" ? data.refresh_token : "",
        expires_at: typeof data?.expires_at === "number" ? data.expires_at : undefined,
        user: rawUser
          ? {
              id: String(rawUser.id || ""),
              email: String(rawUser.email || ""),
              display_name: String(
                rawMeta?.display_name || rawMeta?.full_name || rawMeta?.name || String(rawUser.email || "").split("@")[0],
              ),
            }
          : null,
      };
      const saved = await saveSession(session, authEpoch);
      if (!saved) {
        return { ok: false, status: 409, data: null, error: _apiTr("ออกจากระบบหรือสลับบัญชีระหว่างบันทึกเซสชัน", "Signed out or switched account while saving session") };
      }
      recordAuthDebugEvent("pkce_exchange_ok", session.user?.email || "authenticated");
      const res: ApiResult<StoredSession> = { ok: true, status: resp.status, data: session };
      _codeExchangeResults.set(cleanCode, { res, at: Date.now() });
      return res;
    } catch (err: unknown) {
      const msg = getErrorMessage(err, _apiTr("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ยืนยันตัวตนได้", "Unable to connect to authentication server"));
      recordAuthDebugEvent("pkce_exchange_error", msg);
      return { ok: false, status: 0, data: null, error: msg };
    }
  })();

  _codeExchangePromises.set(cleanCode, task);
  try {
    return await task;
  } finally {
    if (_codeExchangePromises.get(cleanCode) === task) {
      _codeExchangePromises.delete(cleanCode);
    }
  }
}

function decodeBase64Utf8(b64: string): string {
  if (typeof atob === "function") {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8").decode(bytes);
    return bin;
  }
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes: number[] = [];
  const clean = b64.replace(/=+$/, "");
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = chars.indexOf(clean[i]);
    const c1 = chars.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] !== undefined ? chars.indexOf(clean[i + 2]) : -1;
    const c3 = clean[i + 3] !== undefined ? chars.indexOf(clean[i + 3]) : -1;
    if (c0 < 0 || c1 < 0) break;
    const n = (c0 << 18) | (c1 << 12) | ((Math.max(0, c2) & 63) << 6) | (Math.max(0, c3) & 63);
    bytes.push((n >> 16) & 255);
    if (c2 >= 0) bytes.push((n >> 8) & 255);
    if (c3 >= 0) bytes.push(n & 255);
  }
  const arr = new Uint8Array(bytes);
  if (typeof TextDecoder !== "undefined") return new TextDecoder("utf-8").decode(arr);
  return String.fromCharCode(...bytes);
}

function decodeJwtExpSeconds(token: string): number | null {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    const json = decodeBase64Utf8(padded);
    if (!json) return null;
    const parsed = JSON.parse(json) as { exp?: unknown };
    return typeof parsed?.exp === "number" ? parsed.exp : null;
  } catch {
    return null;
  }
}

export async function refreshSessionDetailed(): Promise<RefreshOutcome> {
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();
  if (_refreshInFlightPromise && _refreshInFlightGen === startGen) {
    return _refreshInFlightPromise;
  }
  const task = (async (): Promise<RefreshOutcome> => {
    const current = await loadSession();
    if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
      return "transient";
    }
    if (!current?.refresh_token) {
      return "invalid";
    }
    try {
      const resp = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
        method: "POST",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ refresh_token: current.refresh_token }),
      });
      if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) return "transient";
      const data = await parseJsonSafe(resp);
      const accessToken = typeof data?.access_token === "string" ? data.access_token : "";
      if (!resp.ok || !accessToken) {
        if (resp.status === 400 || resp.status === 401 || resp.status === 403) {
          // Check if Share Extension or another process already rotated the token in Shared Keychain
          const latest = await loadSession().catch(() => null);
          if (
            latest?.access_token &&
            latest.refresh_token &&
            latest.refresh_token !== current.refresh_token &&
            latest.access_token !== current.access_token
          ) {
            return "ok";
          }
          return "invalid";
        }
        return "transient";
      }
      const rawUser = data?.user as JsonRecord | undefined;
      const rawMeta = rawUser?.user_metadata as JsonRecord | undefined;
      if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) return "transient";
      const nextExp =
        typeof data?.expires_at === "number"
          ? data.expires_at
          : decodeJwtExpSeconds(accessToken) ?? current.expires_at;
      const saved = await saveSession(
        {
          access_token: accessToken,
          refresh_token: typeof data?.refresh_token === "string" ? data.refresh_token : current.refresh_token,
          expires_at: nextExp,
          user: rawUser
            ? {
                id: String(rawUser.id || current.user?.id || ""),
                email: String(rawUser.email || current.user?.email || ""),
                display_name: String(rawMeta?.display_name || current.user?.display_name || ""),
              }
            : current.user,
        },
        {
          expectedGen: startGen,
          expectedRefreshToken: current.refresh_token,
          expectedClearEpoch: startClearEpoch,
        },
      );
      return saved ? "ok" : "transient";
    } catch {
      return "transient";
    }
  })();
  _refreshInFlightPromise = task;
  _refreshInFlightGen = startGen;
  try {
    return await task;
  } finally {
    if (_refreshInFlightPromise === task) {
      _refreshInFlightPromise = null;
      _refreshInFlightGen = -1;
    }
  }
}

export async function refreshSession(): Promise<boolean> {
  return (await refreshSessionDetailed()) === "ok";
}

export async function ensureFreshSession(minRemainingSeconds = 300): Promise<boolean> {
  const session = await loadSession().catch(() => null);
  if (!session?.access_token || !session?.refresh_token) return false;
  const exp = typeof session.expires_at === "number" ? session.expires_at : decodeJwtExpSeconds(session.access_token);
  if (!exp) return true;
  const nowSec = Math.floor(Date.now() / 1000);
  if (exp - nowSec >= minRemainingSeconds) return true;
  const outcome = await refreshSessionDetailed();
  return outcome !== "invalid";
}

type SessionExpiredListener = () => void;
const _sessionExpiredListeners = new Set<SessionExpiredListener>();

export function subscribeSessionExpired(fn: SessionExpiredListener): () => void {
  _sessionExpiredListeners.add(fn);
  return () => {
    _sessionExpiredListeners.delete(fn);
  };
}

function emitSessionExpired(): void {
  for (const fn of _sessionExpiredListeners) {
    try {
      fn();
    } catch {
      // Ignore listener errors
    }
  }
}

export async function apiFetch<T = JsonRecord>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
    skipRetry?: boolean;
    skipClearOn401?: boolean;
  } = {},
): Promise<ApiResult<T>> {
  const method = options.method || "GET";
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();
  const session = await loadSession();
  if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
    return { ok: false, status: 401, data: null, error: "Session changed" };
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (session?.access_token) {
    headers.Authorization = `Bearer ${session.access_token}`;
  }

  try {
    const resp = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: options.body !== undefined && method !== "GET" ? JSON.stringify(options.body) : undefined,
    });
    if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
      return { ok: false, status: 401, data: null, error: "Session changed" };
    }

    let shouldClearOn401 = true;
    let transientRefreshError = false;
    if (resp.status === 401 && !options.skipRetry && session?.refresh_token) {
      const refreshOutcome = await refreshSessionDetailed();
      if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
        return { ok: false, status: 401, data: null, error: "Session changed" };
      }
      if (refreshOutcome === "ok") {
        return apiFetch<T>(path, { ...options, skipRetry: true });
      }
      if (refreshOutcome === "transient") {
        shouldClearOn401 = false;
        transientRefreshError = true;
      }
    }

    if (
      resp.status === 401 &&
      shouldClearOn401 &&
      !options.skipClearOn401 &&
      session?.access_token &&
      getAuthGeneration() === startGen &&
      getClearEpoch() === startClearEpoch
    ) {
      const latestBeforeClear = await loadSession().catch(() => null);
      const startUid = resolveSessionUserId(session);
      const latestUid = resolveSessionUserId(latestBeforeClear);
      const sameIdentity =
        Boolean(latestBeforeClear?.access_token) &&
        (startUid ? latestUid === startUid : !latestUid && latestBeforeClear?.access_token === session.access_token);
      if (sameIdentity && getAuthGeneration() === startGen && getClearEpoch() === startClearEpoch) {
        await clearSession();
        emitSessionExpired();
      }
    }

    const data = await parseJsonSafe(resp);
    if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
      return { ok: false, status: 401, data: null, error: "Session changed" };
    }
    if (!resp.ok) {
      const effectiveStatus = transientRefreshError && resp.status === 401 ? 503 : resp.status;
      const errDetail =
        (typeof data?.detail === "string" && data.detail) ||
        (typeof data?.message === "string" && data.message) ||
        `HTTP ${effectiveStatus}`;
      return {
        ok: false,
        status: effectiveStatus,
        data: (data as T) ?? null,
        error: errDetail,
      };
    }
    return { ok: true, status: resp.status, data: (data as T) ?? null };
  } catch (err: unknown) {
    if (getAuthGeneration() !== startGen) {
      return { ok: false, status: 401, data: null, error: "Session changed" };
    }
    return { ok: false, status: 0, data: null, error: getErrorMessage(err, "Network error") };
  }
}

function mergeUniqueMobileItems(
  target: MobileLinkItem[],
  seenIds: Set<string>,
  batch: MobileLinkItem[],
): number {
  let added = 0;
  for (const row of batch) {
    const id = row?.id ? String(row.id) : "";
    if (id && seenIds.has(id)) continue;
    if (id) seenIds.add(id);
    target.push(row);
    added += 1;
  }
  return added;
}

async function fetchCursorPaginatedItems(
  firstBatch: MobileLinkItem[],
  initialCursor: string | null | undefined,
  startGen: number,
): Promise<{ aborted: boolean; partialError: boolean; items: MobileLinkItem[] }> {
  const items: MobileLinkItem[] = [];
  const seenIds = new Set<string>();
  mergeUniqueMobileItems(items, seenIds, firstBatch);
  let nextCursor = initialCursor || null;
  let pageCount = 0;
  let partialError = false;
  while (nextCursor && pageCount < 25) {
    pageCount += 1;
    const cursorPath = `/api/items?limit=100&cursor=${encodeURIComponent(nextCursor)}`;
    let nextRes = await apiFetch<{ items?: MobileLinkItem[]; next_cursor?: string | null }>(cursorPath);
    if (nextRes.status === 401 || getAuthGeneration() !== startGen) {
      return { aborted: true, partialError: false, items: [] };
    }
    if (!nextRes.ok && (nextRes.status === 0 || nextRes.status === 429 || nextRes.status >= 500)) {
      await new Promise((r) => setTimeout(r, 250));
      if (getAuthGeneration() !== startGen) {
        return { aborted: true, partialError: false, items: [] };
      }
      nextRes = await apiFetch<{ items?: MobileLinkItem[]; next_cursor?: string | null }>(cursorPath);
      if (nextRes.status === 401 || getAuthGeneration() !== startGen) {
        return { aborted: true, partialError: false, items: [] };
      }
    }
    if (!nextRes.ok) {
      partialError = true;
      break;
    }
    const batch = Array.isArray(nextRes.data?.items) ? nextRes.data.items : [];
    const added = mergeUniqueMobileItems(items, seenIds, batch);
    const candidateCursor = nextRes.data?.next_cursor || null;
    if (batch.length === 0 || added === 0 || !candidateCursor || candidateCursor === nextCursor) {
      break;
    }
    nextCursor = candidateCursor;
  }
  return { aborted: false, partialError, items };
}

export async function fetchWorkspace(): Promise<WorkspacePayload> {
  const startGen = getAuthGeneration();
  if (_workspaceInFlightPromise && _workspaceInFlightGen === startGen) {
    return _workspaceInFlightPromise;
  }

  const emptyPayload: WorkspacePayload = {
    me: null,
    items: [],
    folders: [],
    reminders: [],
    offline: false,
  };

  const task = (async (): Promise<WorkspacePayload> => {
    const session = await loadSession();
    if (getAuthGeneration() !== startGen) {
      return emptyPayload;
    }
    if (!session?.access_token) {
      return emptyPayload;
    }

    const wsRes = await apiFetch<{
      items?: MobileLinkItem[];
      folders?: MobileFolderItem[];
      reminders?: MobileReminderItem[];
      next_cursor?: string | null;
    } & JsonRecord>("/api/workspace?limit=100");

    if (getAuthGeneration() !== startGen) {
      return emptyPayload;
    }

    if (wsRes.ok && wsRes.data && Array.isArray(wsRes.data.items)) {
      const paginated = await fetchCursorPaginatedItems(wsRes.data.items, wsRes.data.next_cursor, startGen);
      if (paginated.aborted || getAuthGeneration() !== startGen) {
        return emptyPayload;
      }
      const folders = Array.isArray(wsRes.data.folders) ? wsRes.data.folders : [];
      const reminders = Array.isArray(wsRes.data.reminders) ? wsRes.data.reminders : [];
      if (paginated.partialError) {
        const cached = await loadCachedWorkspace().catch(() => null);
        if (getAuthGeneration() !== startGen) {
          return emptyPayload;
        }
        if (cached && cached.items.length > paginated.items.length) {
          return {
            me: wsRes.data,
            items: cached.items,
            folders: folders.length ? folders : cached.folders,
            reminders: reminders.length ? reminders : cached.reminders,
            offline: true,
          };
        }
      } else {
        await saveCachedWorkspace({
          user_id:
            resolveSessionUserId(session) ||
            (typeof wsRes.data.id === "string" ? wsRes.data.id.trim() : "") ||
            undefined,
          items: paginated.items,
          folders,
          reminders,
        });
      }
      return {
        me: wsRes.data,
        items: paginated.items,
        folders,
        reminders,
        offline: paginated.partialError,
      };
    }

    if (wsRes.status !== 404) {
      if (wsRes.status === 401 || getAuthGeneration() !== startGen) {
        return emptyPayload;
      }
      const cached = await loadCachedWorkspace();
      if (getAuthGeneration() !== startGen) {
        return emptyPayload;
      }
      return {
        me: session.user ? { ...session.user } : null,
        items: cached.items,
        folders: cached.folders,
        reminders: cached.reminders,
        offline: wsRes.status === 0,
      };
    }

    // Legacy 4-endpoint fallback if backend does not have /api/workspace yet
    const [meRes, itemsRes, foldersRes, remRes] = await Promise.all([
      apiFetch<JsonRecord>("/api/auth/me"),
      apiFetch<{ items?: MobileLinkItem[]; next_cursor?: string | null }>("/api/items?limit=100"),
      apiFetch<{ folders?: MobileFolderItem[] }>("/api/folders"),
      apiFetch<{ reminders?: MobileReminderItem[] }>("/api/reminders"),
    ]);

    if (getAuthGeneration() !== startGen) {
      return emptyPayload;
    }

    if (
      meRes.status === 401 ||
      itemsRes.status === 401 ||
      foldersRes.status === 401 ||
      remRes.status === 401
    ) {
      return emptyPayload;
    }

    if (!itemsRes.ok) {
      if (itemsRes.status === 401 || getAuthGeneration() !== startGen) {
        return emptyPayload;
      }
      const cached = await loadCachedWorkspace();
      if (getAuthGeneration() !== startGen) {
        return emptyPayload;
      }
      return {
        me: meRes.ok ? meRes.data : session.user ? { ...session.user } : null,
        items: cached.items,
        folders: cached.folders,
        reminders: cached.reminders,
        offline: itemsRes.status === 0,
      };
    }

    const firstBatch = Array.isArray(itemsRes.data?.items) ? itemsRes.data.items : [];
    const paginated = await fetchCursorPaginatedItems(firstBatch, itemsRes.data?.next_cursor, startGen);
    if (paginated.aborted || getAuthGeneration() !== startGen) {
      return emptyPayload;
    }
    const folders = Array.isArray(foldersRes.data?.folders) ? foldersRes.data.folders : [];
    const reminders = Array.isArray(remRes.data?.reminders) ? remRes.data.reminders : [];

    if (paginated.partialError) {
      const cached = await loadCachedWorkspace().catch(() => null);
      if (getAuthGeneration() !== startGen) {
        return emptyPayload;
      }
      if (cached && cached.items.length > paginated.items.length) {
        return {
          me: meRes.ok ? meRes.data : null,
          items: cached.items,
          folders: folders.length ? folders : cached.folders,
          reminders: reminders.length ? reminders : cached.reminders,
          offline: true,
        };
      }
    } else {
      await saveCachedWorkspace({
        user_id:
          resolveSessionUserId(session) ||
          (meRes.ok && typeof meRes.data?.id === "string" ? meRes.data.id.trim() : "") ||
          undefined,
        items: paginated.items,
        folders,
        reminders,
      });
    }
    return {
      me: meRes.ok ? meRes.data : null,
      items: paginated.items,
      folders,
      reminders,
      offline: paginated.partialError,
    };
  })();

  _workspaceInFlightPromise = task;
  _workspaceInFlightGen = startGen;
  try {
    return await task;
  } finally {
    if (_workspaceInFlightPromise === task) {
      _workspaceInFlightPromise = null;
      _workspaceInFlightGen = -1;
    }
  }
}

export interface PreviewUrlResponsePayload {
  url: string;
  canonical_url?: string;
  title?: string | null;
  description?: string | null;
  image_url?: string | null;
  thumbnail_url?: string | null;
  media_items?: string[];
  embed_type?: string;
  embed_url?: string | null;
  site_name?: string | null;
  content_type?: string | null;
  platform?: string;
  preview_status?: string;
  cached?: boolean;
  existing_count?: number;
  existing_items?: Array<{
    id: string;
    title?: string | null;
    folder_id?: string | null;
    folder_name?: string | null;
    saved_at?: string | null;
  }>;
}

export async function previewLinkUrl(rawUrl: string): Promise<ApiResult<PreviewUrlResponsePayload>> {
  return apiFetch<PreviewUrlResponsePayload>("/api/preview", {
    method: "POST",
    body: { url: rawUrl.trim() },
  });
}

export async function resolveItemVideo(
  itemId: string,
): Promise<ApiResult<{ item_id?: string; video_url?: string | null }>> {
  return apiFetch<{ item_id?: string; video_url?: string | null }>(
    `/api/items/${encodeURIComponent(itemId)}/video`,
  );
}

export async function saveLinkItem(payload: {
  url: string;
  title?: string;
  description?: string | null;
  thumbnail_url?: string | null;
  image_url?: string | null;
  media_items?: string[];
  embed_url?: string | null;
  embed_type?: string | null;
  platform?: string;
  note?: string;
  tags?: string[];
  folder_id?: string | null;
  status?: WorkflowStatus;
}): Promise<ApiResult<JsonRecord> & { queued?: boolean }> {
  const startGen = getAuthGeneration();
  const res = await apiFetch<JsonRecord>("/api/items", { method: "POST", body: payload });
  if (getAuthGeneration() !== startGen) {
    return { ok: false, status: 401, data: null, error: "Session changed" };
  }
  if (!res.ok && res.status === 0) {
    await enqueueOfflineItem(payload);
    return {
      ok: true,
      status: 202,
      queued: true,
      data: { ...payload, queued: true },
    };
  }
  return res;
}

export async function flushOfflineQueue(
  customSender?: (item: QueuedLinkPayload) => Promise<boolean | "ok" | "retry" | "drop">,
): Promise<{ flushed: number; remaining: number }> {
  if (!customSender) {
    const session = await loadSession().catch(() => null);
    if (!session?.access_token) {
      return { flushed: 0, remaining: await getOfflineQueueCount() };
    }
  }
  const sender =
    customSender ||
    (async (entry: QueuedLinkPayload): Promise<"ok" | "retry" | "drop"> => {
      const res = await apiFetch("/api/items", {
        method: "POST",
        body: {
          url: entry.url,
          title: entry.title,
          note: entry.note,
          tags: entry.tags,
          folder_id: entry.folder_id ?? null,
          status: entry.status || "inbox",
        },
      });
      if (res.ok) return "ok";
      return classifyQueueFlushStatus(res.status);
    });

  const out = await flushOfflineQueueWithSender(sender);
  return { flushed: out.flushed, remaining: out.remaining };
}

export async function getOfflineQueueCount(): Promise<number> {
  const q = await loadOfflineQueue();
  return q.length;
}

export interface LocalSyncOccurrence {
  reminder_id?: string | null;
  item_id: string;
  schedule_type?: "once" | "every_n_days" | string;
  occurrence_at: string;
  repeat_every_days?: number | null;
  timezone?: string;
  title: string;
  item_url?: string | null;
  is_overdue?: boolean;
}

export interface LocalSyncResponsePayload {
  ios_remote_push_active: boolean;
  max_slots: number;
  total_active_rules: number;
  notifications: LocalSyncOccurrence[];
  overdue: LocalSyncOccurrence[];
  truncated: boolean;
  generated_at?: string;
}

export interface RefreshPreviewResponsePayload {
  status?: string;
  cached?: boolean;
  storage_uploaded?: boolean;
  error?: string;
  item?: MobileLinkItem;
}

export async function patchLinkItem(itemId: string, patch: Record<string, unknown>): Promise<ApiResult<MobileLinkItem>> {
  const startGen = getAuthGeneration();
  const res = await apiFetch<MobileLinkItem>(`/api/items/${encodeURIComponent(itemId)}`, { method: "PATCH", body: patch });
  if (res.ok && res.data && getAuthGeneration() === startGen) {
    await upsertCachedLinkItem(res.data).catch(() => {});
  }
  return res;
}

export async function deleteLinkItem(itemId: string): Promise<ApiResult<JsonRecord>> {
  const startGen = getAuthGeneration();
  const res = await apiFetch<JsonRecord>(`/api/items/${encodeURIComponent(itemId)}`, { method: "DELETE" });
  if (res.ok && getAuthGeneration() === startGen) {
    await removeCachedLinkItem(itemId).catch(() => {});
  }
  return res;
}

export async function refreshLinkPreview(
  itemId: string,
  options?: { preserveTitle?: boolean },
): Promise<ApiResult<RefreshPreviewResponsePayload & Partial<MobileLinkItem>>> {
  const querySuffix = options?.preserveTitle ? "?preserve_title=true" : "";
  return apiFetch<RefreshPreviewResponsePayload & Partial<MobileLinkItem>>(
    `/api/items/${encodeURIComponent(itemId)}/refresh-preview${querySuffix}`,
    {
      method: "POST",
      body: {},
    },
  );
}

const DEFAULT_BUILT_IN_AI_CONFIG: MobileAiConfig = {
  provider: "built-in",
  model: "gemini-3.1-flash-lite",
  base_url: "",
  api_key: "",
  keyless: false,
};

function buildAiConfigPayload(cfg: MobileAiConfig) {
  const isBuiltIn = cfg.provider === "built-in";
  const isKeylessCustom = cfg.provider === "custom" && Boolean(cfg.keyless);
  return isBuiltIn
    ? { provider: "built-in", api_key: null, base_url: null, model: cfg.model || null }
    : {
        provider: cfg.provider,
        api_key: isKeylessCustom ? null : cfg.api_key?.trim() || null,
        base_url: cfg.base_url?.trim() || null,
        model: cfg.model?.trim() || null,
      };
}

export async function summarizeLinkItem(itemId: string, forceRefresh = false): Promise<ApiResult<JsonRecord>> {
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();
  const cfg = await loadAiConfig().catch(() => DEFAULT_BUILT_IN_AI_CONFIG);
  if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
    return { ok: false, status: 401, data: null, error: "Session changed" };
  }
  return apiFetch<JsonRecord>("/api/ai/summarize", {
    method: "POST",
    body: {
      item_id: itemId,
      force_refresh: forceRefresh,
      save_to_note: false,
      summary_language: getCachedLanguage() === "en" ? "en" : "th",
      ai_config: buildAiConfigPayload(cfg),
    },
  });
}

export async function testAiConnection(cfgOverride?: MobileAiConfig): Promise<ApiResult<JsonRecord>> {
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();
  const cfg = cfgOverride || (await loadAiConfig().catch(() => DEFAULT_BUILT_IN_AI_CONFIG));
  if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
    return { ok: false, status: 401, data: null, error: "Session changed" };
  }
  return apiFetch<JsonRecord>("/api/ai/test", {
    method: "POST",
    body: {
      ai_config: buildAiConfigPayload(cfg),
    },
  });
}

export async function updateProfileDisplayName(displayName: string): Promise<ApiResult<JsonRecord>> {
  const cleanName = displayName.trim();
  if (!cleanName) {
    return { ok: false, status: 400, data: null, error: _apiTr("กรุณาระบุชื่อที่ต้องการ", "Please enter a display name") };
  }
  return apiFetch<JsonRecord>("/api/auth/me", {
    method: "PATCH",
    body: { display_name: cleanName },
  });
}

export async function sendPasswordResetEmail(email: string): Promise<ApiResult<JsonRecord>> {
  const cleanEmail = email.trim();
  if (!cleanEmail) {
    return { ok: false, status: 400, data: null, error: _apiTr("กรุณาระบุอีเมล", "Please enter an email") };
  }
  try {
    const resp = await fetch(`${SUPABASE_URL}/auth/v1/recover`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_ANON_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ email: cleanEmail }),
    });
    const data = await parseJsonSafe(resp);
    if (!resp.ok) {
      const errDesc =
        (typeof data?.error_description === "string" && data.error_description) ||
        (typeof data?.msg === "string" && data.msg) ||
        _apiTr("ไม่สามารถส่งลิงก์รีเซ็ตรหัสผ่านได้", "Unable to send password reset link");
      return { ok: false, status: resp.status, data: null, error: errDesc };
    }
    return { ok: true, status: resp.status, data: data ?? {} };
  } catch (err: unknown) {
    return { ok: false, status: 0, data: null, error: getErrorMessage(err, _apiTr("เชื่อมต่อไม่ได้", "Connection failed")) };
  }
}

export async function updateAccountEmail(newEmail: string): Promise<ApiResult<JsonRecord>> {
  const cleanEmail = String(newEmail || "").trim();
  if (!cleanEmail || !cleanEmail.includes("@")) {
    return { ok: false, status: 400, data: null, error: _apiTr("กรุณาระบุอีเมลที่ถูกต้อง", "Please enter a valid email") };
  }
  const startGen = getAuthGeneration();
  const startEpoch = getClearEpoch();
  const isStaleAuth = () =>
    getAuthGeneration() !== startGen || isAuthEpochStale({ expectedClearEpoch: startEpoch });
  await ensureFreshSession(60);
  if (isStaleAuth()) {
    return { ok: false, status: 401, data: null, error: _apiTr("สถานะผู้ใช้เปลี่ยนไปแล้ว กรุณาลองใหม่", "Account session changed, please try again") };
  }
  let sess = await loadSession().catch(() => null);
  if (isStaleAuth() || !sess?.access_token) {
    return { ok: false, status: 401, data: null, error: _apiTr("กรุณาเข้าสู่ระบบใหม่อีกครั้ง", "Please sign in again") };
  }
  try {
    const sendPut = (token: string) =>
      fetch(`${SUPABASE_URL}/auth/v1/user`, {
        method: "PUT",
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ email: cleanEmail }),
      });

    let resp = await sendPut(sess.access_token);
    if (isStaleAuth()) {
      return { ok: false, status: 401, data: null, error: _apiTr("สถานะผู้ใช้เปลี่ยนไปแล้ว กรุณาลองใหม่", "Account session changed, please try again") };
    }
    if (resp.status === 401) {
      const outcome = await refreshSessionDetailed();
      if (isStaleAuth()) {
        return { ok: false, status: 401, data: null, error: _apiTr("สถานะผู้ใช้เปลี่ยนไปแล้ว กรุณาลองใหม่", "Account session changed, please try again") };
      }
      if (outcome === "ok") {
        sess = await loadSession().catch(() => null);
        if (isStaleAuth() || !sess?.access_token) {
          return { ok: false, status: 401, data: null, error: _apiTr("กรุณาเข้าสู่ระบบใหม่อีกครั้ง", "Please sign in again") };
        }
        resp = await sendPut(sess.access_token);
        if (isStaleAuth()) {
          return { ok: false, status: 401, data: null, error: _apiTr("สถานะผู้ใช้เปลี่ยนไปแล้ว กรุณาลองใหม่", "Account session changed, please try again") };
        }
      }
    }
    const data = await parseJsonSafe(resp);
    if (isStaleAuth()) {
      return { ok: false, status: 401, data: null, error: _apiTr("สถานะผู้ใช้เปลี่ยนไปแล้ว กรุณาลองใหม่", "Account session changed, please try again") };
    }
    if (!resp.ok) {
      const errDesc =
        (typeof data?.error_description === "string" && data.error_description) ||
        (typeof data?.msg === "string" && data.msg) ||
        (typeof data?.message === "string" && data.message) ||
        _apiTr("ไม่สามารถอัปเดตอีเมลได้", "Unable to update email");
      return { ok: false, status: resp.status, data: null, error: errDesc };
    }
    return { ok: true, status: resp.status, data: data ?? { email: cleanEmail } };
  } catch (err: unknown) {
    return { ok: false, status: 0, data: null, error: getErrorMessage(err, _apiTr("เชื่อมต่อไม่ได้", "Connection failed")) };
  }
}

const WEB_APP_ORIGIN = "https://just-save-it-web.onrender.com";

export function resolveFolderCoverUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim();
  if (!cleaned || /[\s"'<>]/.test(cleaned)) return "";
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  if (cleaned.startsWith("/local-media/")) return `${API_BASE}${cleaned}`;
  if (cleaned.startsWith("./assets/covers/") || cleaned.startsWith("/assets/covers/")) {
    return `${WEB_APP_ORIGIN}/${cleaned.replace(/^\.?\//, "")}`;
  }
  return "";
}

export async function uploadFolderCover(
  imageBase64: string,
  filename = "cover.jpg",
): Promise<ApiResult<{ cover_url: string }>> {
  return apiFetch<{ cover_url: string }>("/api/folders/cover-upload", {
    method: "POST",
    body: { image_base64: imageBase64, filename },
  });
}

export async function createFolder(
  name: string,
  emoji = "",
  coverUrl?: string | null,
): Promise<ApiResult<MobileFolderItem>> {
  const cleanEmoji = String(emoji || "").trim();
  return apiFetch<MobileFolderItem>("/api/folders", {
    method: "POST",
    body: {
      name: name.trim(),
      ...(cleanEmoji ? { emoji: cleanEmoji } : {}),
      ...(coverUrl !== undefined ? { cover_url: coverUrl } : {}),
    },
  });
}

export async function updateFolder(
  folderId: string,
  patch: { name?: string; emoji?: string; cover_url?: string | null },
): Promise<ApiResult<MobileFolderItem>> {
  const body: Record<string, unknown> = {};
  if (patch.name !== undefined) body.name = patch.name.trim();
  if (patch.emoji !== undefined) body.emoji = patch.emoji;
  if ("cover_url" in patch) body.cover_url = patch.cover_url ?? null;
  return apiFetch<MobileFolderItem>(`/api/folders/${encodeURIComponent(folderId)}`, {
    method: "PATCH",
    body,
  });
}

export async function deleteFolder(folderId: string): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(`/api/folders/${encodeURIComponent(folderId)}`, {
    method: "DELETE",
  });
}

export interface DiscordInviteCreateOptions {
  role: "viewer" | "editor";
  expires_in_minutes?: number;
  expires_in_days?: number;
  never_expires?: boolean;
  max_uses?: number | null;
}

export function buildMobileInvitePayload(
  optionsOrRole: "viewer" | "editor" | DiscordInviteCreateOptions = "editor",
): Record<string, unknown> {
  if (typeof optionsOrRole === "string") {
    return { role: optionsOrRole === "viewer" ? "viewer" : "editor", expires_in_days: 7 };
  }
  const role = optionsOrRole.role === "viewer" ? "viewer" : "editor";
  const body: Record<string, unknown> = { role };
  if (optionsOrRole.never_expires) {
    body.never_expires = true;
  } else if (typeof optionsOrRole.expires_in_minutes === "number" && optionsOrRole.expires_in_minutes > 0) {
    body.expires_in_minutes = optionsOrRole.expires_in_minutes;
  } else if (typeof optionsOrRole.expires_in_days === "number" && optionsOrRole.expires_in_days > 0) {
    body.expires_in_days = optionsOrRole.expires_in_days;
  } else {
    body.expires_in_days = 7;
  }
  if (typeof optionsOrRole.max_uses === "number" && optionsOrRole.max_uses > 0) {
    body.max_uses = optionsOrRole.max_uses;
  }
  return body;
}

export async function createFolderInvite(
  folderId: string,
  optionsOrRole: "viewer" | "editor" | DiscordInviteCreateOptions = "editor",
): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(`/api/folders/${encodeURIComponent(folderId)}/invites`, {
    method: "POST",
    body: buildMobileInvitePayload(optionsOrRole),
  });
}

export async function listFolderMembers(folderId: string): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(`/api/folders/${encodeURIComponent(folderId)}/members`);
}

export interface FolderShareStateInput {
  isVirtualInbox: boolean;
  folder: Pick<MobileFolderItem, "owner_id" | "role"> | null;
  members: Array<{ user_id?: string; role?: string }>;
  ownerId?: string | null;
  callerRole?: string | null;
  selfUserId?: string | null;
}

export function computeFolderShareState(input: FolderShareStateInput): {
  isOwner: boolean;
  sharedPeerCount: number;
  hasExplicitOwnerRow: boolean;
} {
  const { isVirtualInbox, folder, members, ownerId, callerRole, selfUserId } = input;
  const effectiveRole = String(callerRole || folder?.role || "").trim().toLowerCase();
  const isOwner = Boolean(!isVirtualInbox && folder && (!effectiveRole || effectiveRole === "owner"));
  const effectiveOwnerId = String(ownerId || folder?.owner_id || "").trim();
  const hasExplicitOwnerRow = members.some((m) => {
    const mRole = String(m.role || "").trim().toLowerCase();
    if (mRole === "owner") return true;
    if (effectiveOwnerId && m.user_id === effectiveOwnerId) return true;
    if (!effectiveOwnerId && isOwner && selfUserId && m.user_id === selfUserId) return true;
    return false;
  });
  const sharedPeerCount = hasExplicitOwnerRow
    ? Math.max(0, members.length - 1)
    : members.filter((m) => String(m.role || "").trim().toLowerCase() !== "owner").length;
  return { isOwner, sharedPeerCount, hasExplicitOwnerRow };
}

export async function revokeFolderInvite(folderId: string, token: string): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(
    `/api/folders/${encodeURIComponent(folderId)}/invites/${encodeURIComponent(token)}`,
    { method: "DELETE" },
  );
}

export async function updateFolderMemberRole(
  folderId: string,
  memberUserId: string,
  role: "viewer" | "editor",
): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(
    `/api/folders/${encodeURIComponent(folderId)}/members/${encodeURIComponent(memberUserId)}`,
    {
      method: "PATCH",
      body: { role: role === "editor" ? "editor" : "viewer" },
    },
  );
}

export async function removeFolderMember(
  folderId: string,
  memberUserId: string,
): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(
    `/api/folders/${encodeURIComponent(folderId)}/members/${encodeURIComponent(memberUserId)}`,
    { method: "DELETE" },
  );
}

export interface FolderInvitePreview {
  token: string;
  valid: boolean;
  reason?: string | null;
  folder_id?: string;
  folder_name?: string;
  folder_emoji?: string;
  folder_cover_url?: string | null;
  role?: "viewer" | "editor" | string;
  inviter_name?: string;
  item_count?: number;
  member_count?: number;
  expires_at?: string | null;
  never_expires?: boolean;
  max_uses?: number | null;
  use_count?: number;
}

export async function previewFolderInvite(token: string): Promise<ApiResult<FolderInvitePreview>> {
  const cleanToken = String(token || "").trim();
  if (!cleanToken) {
    return {
      ok: false,
      status: 400,
      data: null,
      error: _apiTr("ไม่พบรหัสคำเชิญ", "Invite token not found"),
    };
  }
  try {
    const resp = await fetch(`${API_BASE}/api/invites/${encodeURIComponent(cleanToken)}`, {
      method: "GET",
      headers: { Accept: "application/json" },
    });
    const text = await resp.text();
    let parsed: unknown = null;
    try {
      parsed = text ? JSON.parse(text) : null;
    } catch {
      parsed = null;
    }
    const parsedObj = parsed && typeof parsed === "object" ? (parsed as JsonRecord) : null;
    if (!resp.ok || !parsedObj) {
      const detail =
        parsedObj && typeof parsedObj.detail === "string"
          ? String(parsedObj.detail)
          : _apiTr("ไม่พบลิงก์คำเชิญนี้หรือลิงก์หมดอายุแล้ว", "This invite link is invalid or has expired");
      return { ok: false, status: resp.status, data: null, error: detail };
    }
    return { ok: true, status: resp.status, data: parsedObj as unknown as FolderInvitePreview };
  } catch (err: unknown) {
    return {
      ok: false,
      status: 0,
      data: null,
      error: getErrorMessage(err, _apiTr("ไม่สามารถเชื่อมต่อเซิร์ฟเวอร์ได้", "Unable to reach server")),
    };
  }
}

export async function acceptFolderInvite(token: string): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(`/api/invites/${encodeURIComponent(token.trim())}/accept`, {
    method: "POST",
    body: {},
  });
}

export async function fetchLocalSyncReminders(): Promise<ApiResult<LocalSyncResponsePayload>> {
  return apiFetch<LocalSyncResponsePayload>("/api/reminders/local-sync");
}

function mapLocalSyncOccurrencesToReminders(
  occurrences: LocalSyncOccurrence[],
  overdue: LocalSyncOccurrence[],
): MobileReminderItem[] {
  const byItem = new Map<string, LocalSyncOccurrence>();
  for (const occ of [...occurrences, ...overdue]) {
    const itemId = String(occ?.item_id || "").trim();
    if (!itemId) continue;
    const prev = byItem.get(itemId);
    if (!prev) {
      byItem.set(itemId, occ);
      continue;
    }
    const prevMs = Date.parse(String(prev.occurrence_at || ""));
    const nextMs = Date.parse(String(occ.occurrence_at || ""));
    if (Number.isFinite(nextMs) && (!Number.isFinite(prevMs) || nextMs < prevMs)) {
      byItem.set(itemId, occ);
    }
  }
  return Array.from(byItem.values()).map((occ) => ({
    id: occ.reminder_id || undefined,
    item_id: occ.item_id,
    title: occ.title,
    url: occ.item_url || undefined,
    schedule_type: occ.schedule_type,
    remind_at: occ.occurrence_at,
    next_remind_at: occ.occurrence_at,
    repeat_every_days: occ.repeat_every_days ?? null,
    is_enabled: true,
    enabled: true,
  }));
}

export async function syncRemindersFromServer(
  fallbackReminders?: MobileReminderItem[],
): Promise<{
  syncedCount: number;
  iosRemoteActive: boolean;
  fromLocalSync: boolean;
  occurrences: LocalSyncOccurrence[];
  overdue: LocalSyncOccurrence[];
  reminders: MobileReminderItem[];
}> {
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();

  const localSyncRes = await fetchLocalSyncReminders();
  if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
    return {
      syncedCount: 0,
      iosRemoteActive: false,
      fromLocalSync: false,
      occurrences: [],
      overdue: [],
      reminders: [],
    };
  }

  if (localSyncRes.ok && localSyncRes.data && Array.isArray(localSyncRes.data.notifications)) {
    const iosRemoteActive = Boolean(localSyncRes.data.ios_remote_push_active);
    const occurrences = localSyncRes.data.notifications;
    const overdue = Array.isArray(localSyncRes.data.overdue) ? localSyncRes.data.overdue : [];
    const syncedCount = await syncLocalRemindersWithOs(
      iosRemoteActive ? [] : (occurrences as ReminderInput[]),
    );
    if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
      return {
        syncedCount: 0,
        iosRemoteActive: false,
        fromLocalSync: false,
        occurrences: [],
        overdue: [],
        reminders: [],
      };
    }

    if (iosRemoteActive) {
      let remoteReminders: MobileReminderItem[] = Array.isArray(fallbackReminders) ? fallbackReminders : [];
      if (Array.isArray(fallbackReminders)) {
        await updateCachedReminders(remoteReminders).catch(() => {});
      } else {
        const remRes = await apiFetch<{ reminders?: MobileReminderItem[] }>("/api/reminders");
        if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
          return {
            syncedCount: 0,
            iosRemoteActive: false,
            fromLocalSync: false,
            occurrences: [],
            overdue: [],
            reminders: [],
          };
        }
        if (remRes.ok && Array.isArray(remRes.data?.reminders)) {
          remoteReminders = remRes.data.reminders;
          await updateCachedReminders(remoteReminders).catch(() => {});
        } else {
          const cached = await loadCachedWorkspace().catch(() => null);
          remoteReminders = Array.isArray(cached?.reminders) ? cached.reminders : [];
        }
      }
      return {
        syncedCount,
        iosRemoteActive,
        fromLocalSync: true,
        occurrences,
        overdue,
        reminders: remoteReminders,
      };
    }

    const syncedReminders = mapLocalSyncOccurrencesToReminders(occurrences, overdue);
    if (localSyncRes.data.truncated) {
      await mergeCachedReminders(syncedReminders).catch(() => {});
    } else {
      await updateCachedReminders(syncedReminders).catch(() => {});
    }
    return {
      syncedCount,
      iosRemoteActive,
      fromLocalSync: true,
      occurrences,
      overdue,
      reminders: syncedReminders,
    };
  }

  let remList = Array.isArray(fallbackReminders) ? fallbackReminders : [];
  if (!Array.isArray(fallbackReminders)) {
    const remRes = await apiFetch<{ reminders?: MobileReminderItem[] }>("/api/reminders");
    if (getAuthGeneration() !== startGen || getClearEpoch() !== startClearEpoch) {
      return {
        syncedCount: 0,
        iosRemoteActive: false,
        fromLocalSync: false,
        occurrences: [],
        overdue: [],
        reminders: [],
      };
    }
    if (remRes.ok && Array.isArray(remRes.data?.reminders)) {
      remList = remRes.data.reminders;
      await updateCachedReminders(remList).catch(() => {});
    } else {
      const cached = await loadCachedWorkspace().catch(() => null);
      remList = Array.isArray(cached?.reminders) ? cached.reminders : [];
    }
  }

  const syncedCount = await syncLocalRemindersWithOs(remList as ReminderInput[]);
  return {
    syncedCount,
    iosRemoteActive: false,
    fromLocalSync: false,
    occurrences: [],
    overdue: [],
    reminders: remList,
  };
}

export async function saveReminder(
  itemId: string,
  payload: {
    schedule_type?: "once" | "every_n_days";
    remind_at: string;
    remind_time?: string;
    timezone?: string;
    repeat_every_days?: number | null;
  },
): Promise<ApiResult<MobileReminderItem>> {
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();
  const parsedDate = new Date(payload.remind_at);
  const validDate = !Number.isNaN(parsedDate.getTime());
  const computed = validDate
    ? formatRemindTimeAndZone(parsedDate, payload.timezone)
    : { remind_time: "18:00:00", timezone: payload.timezone || getDeviceTimezone() };
  const effectiveScheduleType = payload.schedule_type || "once";
  const effectiveRepeatDays =
    effectiveScheduleType === "every_n_days" ? payload.repeat_every_days || 3 : null;
  const effectiveRemindTime = payload.remind_time || computed.remind_time;

  const res = await apiFetch<MobileReminderItem>(`/api/reminders/${encodeURIComponent(itemId)}`, {
    method: "PUT",
    body: {
      item_id: itemId,
      schedule_type: effectiveScheduleType,
      next_remind_at: payload.remind_at,
      remind_at: payload.remind_at,
      repeat_every_days: effectiveRepeatDays,
      remind_time: effectiveRemindTime,
      timezone: payload.timezone || computed.timezone,
      is_enabled: true,
    },
  });
  if (res.ok && getAuthGeneration() === startGen && getClearEpoch() === startClearEpoch) {
    await upsertCachedReminder({
      ...(res.data || {}),
      item_id: itemId,
      schedule_type: res.data?.schedule_type || effectiveScheduleType,
      remind_at: res.data?.remind_at || res.data?.next_remind_at || payload.remind_at,
      next_remind_at: res.data?.next_remind_at || res.data?.remind_at || payload.remind_at,
      repeat_every_days: res.data?.repeat_every_days ?? effectiveRepeatDays,
      remind_time: res.data?.remind_time || effectiveRemindTime,
      is_enabled: true,
      enabled: true,
    }).catch(() => {});
  }
  return res;
}

export async function deleteReminder(itemId: string): Promise<ApiResult<JsonRecord>> {
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();
  const res = await apiFetch<JsonRecord>(`/api/reminders/${encodeURIComponent(itemId)}`, { method: "DELETE" });
  if (res.ok && getAuthGeneration() === startGen && getClearEpoch() === startClearEpoch) {
    await removeCachedReminderByItemId(itemId).catch(() => {});
  }
  return res;
}

export async function registerPushDevice(payload: {
  platform: "android" | "ios";
  delivery_mode: "remote" | "local_sync";
  push_token?: string | null;
}): Promise<ApiResult<JsonRecord>> {
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();
  const res = await apiFetch<JsonRecord>("/api/devices", {
    method: "POST",
    body: {
      platform: payload.platform,
      delivery_mode: payload.delivery_mode,
      push_token: payload.push_token ?? null,
      is_active: true,
    },
  });
  if (res.ok && getAuthGeneration() === startGen && getClearEpoch() === startClearEpoch) {
    await saveRegisteredPushDevice({
      platform: payload.platform,
      delivery_mode: payload.delivery_mode,
      push_token: payload.push_token ?? null,
    }).catch(() => {});
  }
  return res;
}

export async function deactivatePushDevice(payload: {
  platform: "android" | "ios";
  push_token?: string | null;
}): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>("/api/devices/deactivate", {
    method: "POST",
    body: {
      platform: payload.platform,
      push_token: payload.push_token ?? null,
    },
    skipRetry: true,
    skipClearOn401: true,
  });
}

export function buildMcpClientConfigJson(rawToken: string, apiOrigin = API_BASE): string {
  return _buildMcpClientConfigJson(rawToken, apiOrigin);
}

export async function listMcpTokens(): Promise<ApiResult<{ tokens?: McpTokenRecord[] }>> {
  return apiFetch<{ tokens?: McpTokenRecord[] }>("/api/auth/tokens?active_only=true");
}

export async function createMcpToken(name: string): Promise<ApiResult<McpTokenRecord>> {
  return apiFetch<McpTokenRecord>("/api/auth/tokens", {
    method: "POST",
    body: { name: name.trim() || "Mobile Token" },
  });
}

export async function revokeMcpToken(tokenId: string): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(`/api/auth/tokens/${encodeURIComponent(tokenId)}`, { method: "DELETE" });
}

export async function listMcpConnections(): Promise<ApiResult<McpConnectionsPayload>> {
  return apiFetch<McpConnectionsPayload>("/api/mcp/connections");
}

export async function revokeMcpConnection(familyId: string): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(`/api/mcp/connections/${encodeURIComponent(familyId)}`, {
    method: "DELETE",
  });
}

export async function createManualMcpOAuthClient(
  name: string,
  redirectUri: string,
): Promise<ApiResult<McpOAuthClientRecord>> {
  return apiFetch<McpOAuthClientRecord>("/api/mcp/oauth-clients", {
    method: "POST",
    body: {
      name: name.trim() || "Mobile Client",
      redirect_uri: redirectUri.trim(),
    },
  });
}

export async function revokeManualMcpOAuthClient(clientId: string): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>(`/api/mcp/oauth-clients/${encodeURIComponent(clientId)}`, {
    method: "DELETE",
  });
}

export async function exportWorkspaceJson(): Promise<ApiResult<JsonRecord>> {
  return apiFetch<JsonRecord>("/api/export");
}

export async function submitBetaFeedback(payload: {
  topic: string;
  detail: string;
  category?: "bug" | "feature" | "general" | "other";
  pageContext?: string;
  contactEmail?: string | null;
}): Promise<ApiResult<JsonRecord>> {
  const topic = String(payload.topic || "").trim();
  const detail = String(payload.detail || "").trim();
  const combined = [topic, detail].filter(Boolean).join(" — ").trim();
  if (combined.length < 3) {
    return { ok: false, status: 400, data: null, error: _apiTr("กรุณาระบุหัวข้อหรือรายละเอียดอย่างน้อย 3 ตัวอักษร", "Please enter at least 3 characters for title or details") };
  }
  const cleanEmail = String(payload.contactEmail || "").trim();
  return apiFetch<JsonRecord>("/api/feedback", {
    method: "POST",
    body: {
      category: payload.category || "bug",
      message: combined.slice(0, 2000),
      page_context: (payload.pageContext || "mobile_profile").slice(0, 255),
      contact_email: cleanEmail ? cleanEmail.slice(0, 255) : null,
      allow_contact: Boolean(cleanEmail),
    },
  });
}

export async function deleteMyAccount(): Promise<ApiResult<JsonRecord>> {
  const startGen = getAuthGeneration();
  const startClearEpoch = getClearEpoch();
  const res = await apiFetch<JsonRecord>("/api/auth/me", { method: "DELETE" });
  if (res.ok && getAuthGeneration() === startGen && getClearEpoch() === startClearEpoch) {
    await cancelAllLocalRemindersSafe();
    await clearSession();
  }
  return res;
}

export async function logoutAccount(): Promise<void> {
  const startClearEpoch = getClearEpoch();
  const startSession = await loadSession().catch(() => null);
  const startUid = resolveSessionUserId(startSession);
  const startAccessToken = startSession?.access_token || "";
  const registeredDevice = await loadRegisteredPushDevice().catch(() => null);
  const logoutReq = apiFetch("/api/auth/logout", {
    method: "POST",
    body: {},
    skipRetry: true,
    skipClearOn401: true,
  });
  if (registeredDevice) {
    await Promise.allSettled([
      logoutReq,
      deactivatePushDevice({
        platform: registeredDevice.platform,
        push_token: registeredDevice.push_token,
      }),
    ]);
  } else {
    await logoutReq;
  }
  if (getClearEpoch() !== startClearEpoch) {
    return;
  }
  const latestSession = await loadSession().catch(() => null);
  if (!latestSession) {
    return;
  }
  const latestUid = resolveSessionUserId(latestSession);
  const switchedUser = startUid
    ? latestUid !== startUid
    : Boolean(latestUid) || (latestSession.access_token || "") !== startAccessToken;
  if (switchedUser) {
    return;
  }
  await cancelAllLocalRemindersSafe();
  await clearSession();
}
