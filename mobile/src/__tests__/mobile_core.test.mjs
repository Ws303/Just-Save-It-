import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import assert from "node:assert/strict";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith(".") && !/\.[a-z0-9]+$/i.test(specifier)) {
      try {
        return nextResolve(`${specifier}.ts`, context);
      } catch {
        // fallback to default resolution
      }
    }
    return nextResolve(specifier, context);
  },
});

const { planIosLocalNotifications } = await import("../notifications.ts");
const {
  QUICK_REACTION_EMOJIS,
  EMOJI_PICKER_CATEGORIES,
  extractFirstStandardEmoji,
} = await import("../emojiCatalog.ts");
const {
  buildBoundedCsvExport,
  buildBoundedExportPayloadJson,
  classifyQueueFlushStatus,
  clearAuthDebugEvents,
  clearSession,
  csvCell,
  enqueueOfflineItem,
  flushOfflineQueueWithSender,
  getAuthDebugEvents,
  getAuthGeneration,
  getMemoryCachedWorkspace,
  getThemePageBg,
  loadAiConfig,
  loadCachedWorkspace,
  loadOfflineQueue,
  recordAuthDebugEvent,
  removeCachedLinkItem,
  resolveSessionUserId,
  saveAiConfig,
  saveCachedWorkspace,
  saveSession,
  saveThemeMode,
  setOfflineQueue,
  subscribeThemeMode,
  __setStorageBackendsForTests,
} = await import("../storage.ts");

const {
  extractInviteTokenFromUrl,
  extractSharedPayloadFromRoute,
  extractSharedUrlFromIntent,
  parseOAuthCallbackUrl,
} = await import("../shareIntent.ts");

const {
  clearDetailNavContext,
  getDetailNavContext,
  resolveScopedDetailNav,
  setDetailNavContext,
} = await import("../detailNavContext.ts");

const {
  MOBILE_CONTENT_TYPE_FILTERS,
  MOBILE_PLATFORM_FILTERS,
  buildMcpClientConfigJson,
  extractMobileInstagramProfileHandle,
  filterMobileLinkItems,
  isOwnedWatchLaterFolder,
  matchesContentTypeFilter,
  matchesPlatformFilter,
} = await import("../itemHelpers.ts");

const {
  apiFetch,
  buildPkceChallengePair,
  completeOAuthWithTokens,
  deleteLinkItem,
  exchangeOAuthCode,
  fetchWorkspace,
  prepareGoogleOAuthUrl,
  refreshSession,
  sha256Base64Url,
} = await import("../api.ts");

const {
  isPostClearSafeToNavigate,
  runGuardedBusyAction,
  shouldNavigateAfterLogout,
} = await import("../actionGuards.ts");

test("planIosLocalNotifications enforces <= 64 cap and ascending sort", () => {
  const baseNow = Date.parse("2026-11-15T12:00:00Z");
  const reminders = [];

  for (let i = 100; i >= 1; i -= 1) {
    reminders.push({
      id: `rem-${i}`,
      item_id: `item-${i}`,
      title: `Item ${i}`,
      url: `https://example.com/${i}`,
      enabled: true,
      schedule_type: "once",
      remind_at: new Date(baseNow + i * 60_000).toISOString(),
    });
  }

  // Disabled & past one-shot reminders should be excluded
  reminders.push({
    id: "rem-disabled",
    item_id: "item-disabled",
    title: "Disabled",
    enabled: false,
    schedule_type: "once",
    remind_at: new Date(baseNow + 30_000).toISOString(),
  });
  reminders.push({
    id: "rem-past",
    item_id: "item-past",
    title: "Past",
    enabled: true,
    schedule_type: "once",
    remind_at: new Date(baseNow - 60_000).toISOString(),
  });
  // Recurring past trigger rolls forward automatically
  reminders.push({
    id: "rem-daily",
    item_id: "item-daily",
    title: "Daily",
    enabled: true,
    schedule_type: "daily",
    remind_at: new Date(baseNow - 24 * 3600_000 + 15_000).toISOString(),
  });

  const planned = planIosLocalNotifications(reminders, baseNow, 64);
  assert.equal(planned.length, 64);
  assert.equal(planned[0].itemId, "item-daily");
  assert.equal(planned[1].itemId, "item-1");

  for (let idx = 1; idx < planned.length; idx += 1) {
    assert.ok(planned[idx].triggerAtMs >= planned[idx - 1].triggerAtMs);
  }
});

test("extractSharedUrlFromIntent extracts URLs from Android ACTION_SEND text and deep links", () => {
  const androidText = extractSharedUrlFromIntent(
    "ดูคลิปนี้เลย https://vt.tiktok.com/ZS12345/ สนุกมาก",
  );
  assert.ok(androidText);
  assert.equal(androidText.url, "https://vt.tiktok.com/ZS12345/");
  assert.equal(androidText.title, "ดูคลิปนี้เลย สนุกมาก");

  const deepLink = extractSharedUrlFromIntent(
    "sharely://share?url=https%3A%2F%2Fexample.com%2Fguide&title=Bangkok+Guide",
  );
  assert.ok(deepLink);
  assert.equal(deepLink.url, "https://example.com/guide");
  assert.equal(deepLink.title, "Bangkok Guide");

  const empty = extractSharedUrlFromIntent("ข้อความธรรมดาไม่มีลิงก์");
  assert.equal(empty, null);

  assert.equal(extractInviteTokenFromUrl("sharely://invite/tok_abc123"), "tok_abc123");
  assert.equal(extractInviteTokenFromUrl("https://just-save-it-web.onrender.com/invite/f-9988"), "f-9988");
});

test("offline queue enqueue preserves duplicate URLs and recovers failed items on flush", async () => {
  await setOfflineQueue([]);
  await enqueueOfflineItem({ url: "https://example.com/1", title: "One" });
  await enqueueOfflineItem({ url: "https://example.com/2", title: "Two" });
  await enqueueOfflineItem({ url: "https://example.com/1", title: "One Copy 2" });

  let queued = await loadOfflineQueue();
  assert.equal(queued.length, 3);

  const res = await flushOfflineQueueWithSender(async (item) => item.url.endsWith("/2"));
  assert.equal(res.flushed, 1);
  assert.equal(res.remaining, 2);

  queued = await loadOfflineQueue();
  assert.equal(queued.length, 2);
  assert.equal(queued.every((q) => q.url === "https://example.com/1"), true);
});

test("offline queue drops permanent 4xx poison-pill entries while retaining retry items", async () => {
  await setOfflineQueue([]);
  await enqueueOfflineItem({ url: "https://example.com/bad-422", title: "Bad Payload" });
  await enqueueOfflineItem({ url: "https://example.com/transient-503", title: "Transient" });
  await enqueueOfflineItem({ url: "https://example.com/good-201", title: "Good" });

  const res = await flushOfflineQueueWithSender(async (item) => {
    if (item.url.includes("bad-422")) return "drop";
    if (item.url.includes("good-201")) return "ok";
    return "retry";
  });

  assert.equal(res.flushed, 1);
  assert.equal(res.dropped, 1);
  assert.equal(res.remaining, 1);

  const remaining = await loadOfflineQueue();
  assert.equal(remaining.length, 1);
  assert.equal(remaining[0].url, "https://example.com/transient-503");

  assert.equal(classifyQueueFlushStatus(400), "drop");
  assert.equal(classifyQueueFlushStatus(403), "drop");
  assert.equal(classifyQueueFlushStatus(404), "drop");
  assert.equal(classifyQueueFlushStatus(422), "drop");
  assert.equal(classifyQueueFlushStatus(503), "retry");
  assert.equal(classifyQueueFlushStatus(201), "ok");
});

test("L-RES-2 / L-RES-3 / L-RES-1: theme subscription, valid bounded PDPA JSON, and expo-router query-string runtime requirement", async () => {
  assert.equal(getThemePageBg("cream"), "#F6F3EC");
  assert.equal(getThemePageBg("white"), "#FFFFFF");
  assert.equal(getThemePageBg("dark"), "#111318");

  const seenModes = [];
  const unsub = subscribeThemeMode((mode) => seenModes.push(mode));
  try {
    await saveThemeMode("dark");
    await saveThemeMode("white");
  } finally {
    unsub();
  }
  assert.deepEqual(seenModes, ["dark", "white"]);

  // Fewer than 10 huge items exceeding maxChars must STILL produce valid parseable JSON <= maxChars
  const hugeItems = Array.from({ length: 5 }, (_, idx) => ({
    id: `huge-${idx}`,
    url: `https://example.com/${idx}`,
    note: "x".repeat(400),
  }));
  const bounded = buildBoundedExportPayloadJson({ user: { id: "u1" }, items: hugeItems }, 900);
  assert.equal(bounded.truncated, true);
  assert.ok(bounded.jsonString.length <= 900, `Expected <= 900 chars, got ${bounded.jsonString.length}`);
  assert.ok(bounded.exportedItems < 5 && bounded.exportedItems >= 1, `Unexpected exported count: ${bounded.exportedItems}`);
  const parsed = JSON.parse(bounded.jsonString);
  assert.equal(parsed._truncated_for_android_share, true);
  assert.equal(parsed.items.length, bounded.exportedItems);

  // Document & assert L-RES-1: expo-router calls require("query-string") without listing it in its dependencies
  const testDir = dirname(fileURLToPath(import.meta.url));
  const routerPathFromState = resolve(testDir, "../../node_modules/expo-router/build/fork/getPathFromState.js");
  const routerPkgPath = resolve(testDir, "../../node_modules/expo-router/package.json");
  if (existsSync(routerPathFromState) && existsSync(routerPkgPath)) {
    const code = readFileSync(routerPathFromState, "utf8");
    const pkg = JSON.parse(readFileSync(routerPkgPath, "utf8"));
    assert.match(code, /require\(["']query-string["']\)/);
    assert.equal(Boolean(pkg.dependencies?.["query-string"]), false);
  }
});

test("parseOAuthCallbackUrl supports fragment tokens, PKCE code, and OAuth errors while extractSharedUrlFromIntent skips auth-callback", () => {
  const implicit = parseOAuthCallbackUrl(
    "sharely://auth-callback#access_token=acc-123&refresh_token=ref-456&token_type=bearer",
  );
  assert.equal(implicit.isAuthCallback, true);
  assert.equal(implicit.accessToken, "acc-123");
  assert.equal(implicit.refreshToken, "ref-456");
  assert.equal(implicit.code, "");
  assert.equal(extractSharedUrlFromIntent("sharely://auth-callback#access_token=acc-123"), null);

  const pkce = parseOAuthCallbackUrl("sharely://auth-callback?code=pkce_code_999");
  assert.equal(pkce.isAuthCallback, true);
  assert.equal(pkce.code, "pkce_code_999");
  assert.equal(pkce.accessToken, "");
  assert.equal(extractSharedUrlFromIntent("sharely://auth-callback?code=pkce_code_999"), null);

  const errCb = parseOAuthCallbackUrl(
    "justsaveit:///auth-callback?error=access_denied&error_description=User+cancelled+login",
  );
  assert.equal(errCb.isAuthCallback, true);
  assert.equal(errCb.error, "access_denied");
  assert.equal(errCb.errorDescription, "User cancelled login");

  const normalShare = parseOAuthCallbackUrl("sharely://share?url=https%3A%2F%2Fexample.com");
  assert.equal(normalShare.isAuthCallback, false);
});

test("sha256Base64Url matches RFC 7636 Appendix B test vector and PKCE flow exchanges verifier", async () => {
  assert.equal(
    sha256Base64Url("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"),
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
  );

  await clearSession();
  clearAuthDebugEvents();
  const oauthUrl = await prepareGoogleOAuthUrl("sharely://auth-callback");
  const parsed = new URL(oauthUrl);
  assert.equal(parsed.searchParams.get("provider"), "google");
  assert.equal(parsed.searchParams.get("redirect_to"), "sharely://auth-callback");
  assert.equal(parsed.searchParams.get("code_challenge_method"), "s256");
  const challenge = parsed.searchParams.get("code_challenge") || "";
  assert.equal(challenge.length, 43);

  const origFetch = globalThis.fetch;
  let capturedBody = null;
  let capturedUrl = "";
  try {
    globalThis.fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(String(init?.body || "{}"));
      const payload = {
        access_token: "pkce-jwt-abc",
        refresh_token: "pkce-ref-xyz",
        user: {
          id: "u-pkce-1",
          email: "pkce@example.com",
          user_metadata: { full_name: "PKCE Tester" },
        },
      };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(payload),
        json: async () => payload,
      };
    };

    const res = await exchangeOAuthCode("auth-code-777");
    assert.equal(res.ok, true);
    assert.match(capturedUrl, /\/auth\/v1\/token\?grant_type=pkce$/);
    assert.equal(capturedBody.auth_code, "auth-code-777");
    assert.ok(capturedBody.code_verifier);
    assert.equal(sha256Base64Url(capturedBody.code_verifier), challenge);
    assert.equal(res.data?.access_token, "pkce-jwt-abc");
    assert.equal(res.data?.user?.email, "pkce@example.com");
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("fetchWorkspace uses single /api/workspace call, supports 404 fallback, skips unauthenticated network calls, and isolates cache on logout", async () => {
  await clearSession();
  await saveCachedWorkspace({
    items: [{ id: "unsigned-1", title: "Unsigned", normalized_url: "https://unsigned.test", domain: "unsigned.test", is_favorite: false, created_at: "2026-11-16T00:00:00Z" }],
    folders: [],
    reminders: [],
  });
  assert.equal(getMemoryCachedWorkspace(), null, "Signed-out saveCachedWorkspace must not populate memory cache");

  await saveSession({ access_token: "tok-stale", refresh_token: "ref-stale", user: { id: "stale-user", email: "stale@example.com" } });
  await saveCachedWorkspace({
    items: [{ id: "stale-1", title: "Stale", normalized_url: "https://stale.test", domain: "stale.test", is_favorite: false, created_at: "2026-11-16T00:00:00Z" }],
    folders: [],
    reminders: [],
  });
  assert.equal(getMemoryCachedWorkspace()?.items.length, 1);
  await clearSession();
  assert.equal(getMemoryCachedWorkspace(), null);

  const origFetch = globalThis.fetch;
  let fetchCalls = [];
  try {
    globalThis.fetch = async (url) => {
      const target = String(url);
      fetchCalls.push(target);
      if (target.includes("/api/workspace")) {
        const wsPayload = {
          id: "user-1",
          email: "user1@example.com",
          items: [
            { id: "it-1", title: "Fast Item", normalized_url: "https://fast.dev", domain: "fast.dev", is_favorite: false, created_at: "2026-11-16T01:00:00Z" },
          ],
          folders: [{ id: "f-1", name: "Work", icon: "📁" }],
          reminders: [],
          next_cursor: null,
        };
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(wsPayload),
          json: async () => wsPayload,
        };
      }
      throw new Error(`Unexpected fetch URL: ${target}`);
    };

    // Unauthenticated: zero network calls!
    const guestWs = await fetchWorkspace();
    assert.equal(fetchCalls.length, 0);
    assert.equal(guestWs.me, null);

    // Authenticated: single /api/workspace call
    await saveSession({ access_token: "tok-1", refresh_token: "ref-1", user: { id: "user-1", email: "user1@example.com" } });
    const authedWs = await fetchWorkspace();
    assert.equal(fetchCalls.length, 1);
    assert.match(fetchCalls[0], /\/api\/workspace\?limit=100$/);
    assert.equal(authedWs.items.length, 1);
    assert.equal(authedWs.folders[0]?.name, "Work");
    assert.equal(getMemoryCachedWorkspace()?.items[0]?.id, "it-1");

    // 404 fallback to legacy 4 endpoints
    fetchCalls = [];
    globalThis.fetch = async (url) => {
      const target = String(url);
      fetchCalls.push(target);
      if (target.includes("/api/workspace")) {
        const errPayload = { detail: "Not Found" };
        return {
          ok: false,
          status: 404,
          text: async () => JSON.stringify(errPayload),
          json: async () => errPayload,
        };
      }
      const mapPayload = target.includes("/api/auth/me")
        ? { id: "user-1", email: "user1@example.com" }
        : target.includes("/api/items")
          ? { items: [{ id: "it-legacy", title: "Legacy", normalized_url: "https://legacy.dev", domain: "legacy.dev", is_favorite: false, created_at: "2026-11-16T01:00:00Z" }] }
          : target.includes("/api/folders")
            ? { folders: [] }
            : { reminders: [] };
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(mapPayload),
        json: async () => mapPayload,
      };
    };

    const legacyWs = await fetchWorkspace();
    assert.equal(fetchCalls.length, 5);
    assert.equal(legacyWs.items[0]?.id, "it-legacy");

    // Clear session clears memory workspace cache
    await clearSession();
    assert.equal(getMemoryCachedWorkspace(), null);
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("recordAuthDebugEvent redacts access_token, refresh_token, code, and code_verifier", () => {
  clearAuthDebugEvents();
  recordAuthDebugEvent(
    "oauth_cb",
    "sharely://auth-callback#access_token=secret_jwt&refresh_token=secret_ref&code=secret_code&code_verifier=secret_ver&ok=1",
  );
  const events = getAuthDebugEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].stage, "oauth_cb");
  assert.doesNotMatch(events[0].detail, /secret_jwt|secret_ref|secret_code|secret_ver/);
  assert.match(events[0].detail, /access_token=\*\*\*/);
  assert.match(events[0].detail, /refresh_token=\*\*\*/);
  assert.match(events[0].detail, /code=\*\*\*/);
  assert.match(events[0].detail, /code_verifier=\*\*\*/);
  clearAuthDebugEvents();
});

test("Cycle 2 [C2]: coalesced OAuth PKCE/token callbacks, CSPRNG fail-closed, and redacted invite/Bearer logs", async () => {
  const origCrypto = globalThis.crypto;
  const origFetch = globalThis.fetch;

  // Fail closed when CSPRNG is absent (must never fall back to Math.random)
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  try {
    assert.throws(() => buildPkceChallengePair(), /Secure random number generator unavailable/);
  } finally {
    Object.defineProperty(globalThis, "crypto", { value: origCrypto, configurable: true });
  }

  await clearSession();
  await prepareGoogleOAuthUrl("sharely://auth-callback");
  let pkceCalls = 0;
  let userCalls = 0;
  try {
    globalThis.fetch = async (url) => {
      const target = String(url);
      if (target.includes("/auth/v1/token?grant_type=pkce")) {
        pkceCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        const body = {
          access_token: "coalesced-jwt",
          refresh_token: "coalesced-ref",
          user: { id: "u-coalesced", email: "coalesced@example.com" },
        };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
      }
      if (target.includes("/auth/v1/user")) {
        userCalls += 1;
        await new Promise((r) => setTimeout(r, 20));
        const body = { id: "u-imp", email: "imp@example.com" };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
      }
      throw new Error(`Unexpected fetch: ${target}`);
    };

    const [r1, r2] = await Promise.all([
      exchangeOAuthCode("dup-code-999"),
      exchangeOAuthCode("dup-code-999"),
    ]);
    const r3 = await exchangeOAuthCode("dup-code-999");
    assert.equal(pkceCalls, 1, "Duplicate PKCE callback must issue only 1 token request");
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, true);
    assert.equal(r1.data?.access_token, "coalesced-jwt");

    const [t1, t2] = await Promise.all([
      completeOAuthWithTokens("imp-tok-123", "imp-ref-123"),
      completeOAuthWithTokens("imp-tok-123", "imp-ref-123"),
    ]);
    assert.equal(userCalls, 1, "Duplicate implicit token callback must issue only 1 user check");
    assert.equal(t1.ok, true);
    assert.equal(t2.ok, true);
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }

  // L2: invite tokens, Bearer headers, token/password/secret params are redacted
  clearAuthDebugEvents();
  recordAuthDebugEvent(
    "deep_link",
    "https://just-save-it-web.onrender.com/invite/secretInvite99?token=tok123&password=pw1&secret=s1 Bearer eyJhbGci.payload.sig",
  );
  const dbg = getAuthDebugEvents()[0]?.detail || "";
  assert.doesNotMatch(dbg, /secretInvite99|tok123|pw1|eyJhbGci/);
  assert.match(dbg, /\/invite\/\*\*\*/);
  assert.match(dbg, /token=\*\*\*/);
  assert.match(dbg, /Bearer \*\*\*/);
  clearAuthDebugEvents();
});

test("Cycle 2 [C5, M4, L1]: account isolation on cache/offline queue, in-flight fetch abort, cursor pagination >500 items, delete cache prune, and http(s) URL guard", async () => {
  await clearSession();
  const origFetch = globalThis.fetch;

  try {
    // 1) User A stores cache & offline item, then User B logs in -> User A artifacts purged & isolated
    await saveSession({ access_token: "tok-a", refresh_token: "ref-a", user: { id: "user-a", email: "a@test.com" } });
    await saveCachedWorkspace({ items: [{ id: "a-item", url: "https://a.test", title: "Secret A" }], folders: [], reminders: [] });
    await enqueueOfflineItem({ url: "https://a.test/q", title: "Queue A" });
    assert.equal((await loadOfflineQueue()).length, 1);

    await saveSession({ access_token: "tok-b", refresh_token: "ref-b", user: { id: "user-b", email: "b@test.com" } });
    assert.equal((await loadCachedWorkspace()).items.length, 0, "User A cache must be cleared on account switch");
    assert.equal((await loadOfflineQueue()).length, 0, "User A offline queue must be cleared on account switch");

    // Even if User A's offline queue entry sits in storage alongside User B's, User B only sees/flushes User B's own
    await enqueueOfflineItem({ url: "https://a.test/foreign", title: "Foreign", user_id: "user-a" });
    await enqueueOfflineItem({ url: "https://b.test/own", title: "Own" });
    const ownQueue = await loadOfflineQueue();
    assert.equal(ownQueue.length, 1);
    assert.equal(ownQueue[0].url, "https://b.test/own");

    // 2) Mid-flight fetchWorkspace aborted cleanly on logout
    let resolveDelayed = null;
    const fetchStarted = new Promise((notify) => {
      globalThis.fetch = async (url) => {
        if (String(url).includes("/api/workspace")) {
          notify();
          return new Promise((r) => {
            resolveDelayed = r;
          });
        }
        return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) };
      };
    });
    const wsPromise = fetchWorkspace();
    await fetchStarted;
    await clearSession();
    assert.ok(typeof resolveDelayed === "function");
    resolveDelayed({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ items: [{ id: "stale-b", url: "https://b.test", title: "Stale B" }], folders: [], reminders: [] }),
      json: async () => ({ items: [{ id: "stale-b", url: "https://b.test", title: "Stale B" }], folders: [], reminders: [] }),
    });
    const abortedWs = await wsPromise;
    assert.equal(abortedWs.items.length, 0, "Aborted fetch after logout must not leak state");
    assert.equal(getMemoryCachedWorkspace(), null, "Aborted fetch must not populate cache after clearSession");

    // 3) M4 cursor pagination >500 items with deduplication + L1 delete cache pruning
    await saveSession({ access_token: "tok-m4", refresh_token: "ref-m4", user: { id: "user-m4", email: "m4@test.com" } });
    const seenUrls = [];
    const makeBatch = (start, count, overlap = null) => {
      const list = [];
      if (overlap) list.push({ id: overlap, url: `https://m.test/${overlap}`, title: overlap });
      for (let i = start; i < start + count; i += 1) {
        list.push({ id: `m-${i}`, url: `https://m.test/${i}`, title: `Item ${i}` });
      }
      return list;
    };
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      seenUrls.push(u);
      if (u.includes("/api/workspace")) {
        const body = { id: "user-m4", items: makeBatch(0, 100), folders: [], reminders: [], next_cursor: "mc-1" };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
      }
      if (u.includes("cursor=mc-1")) {
        const body = { items: makeBatch(100, 100, "m-99"), next_cursor: "mc-2" };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
      }
      if (u.includes("cursor=mc-2")) {
        const body = { items: makeBatch(200, 100), next_cursor: "mc-3" };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
      }
      if (u.includes("cursor=mc-3")) {
        const body = { items: makeBatch(300, 100), next_cursor: "mc-4" };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
      }
      if (u.includes("cursor=mc-4")) {
        const body = { items: makeBatch(400, 100), next_cursor: "mc-5" };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
      }
      if (u.includes("cursor=mc-5")) {
        const body = { items: makeBatch(500, 100), next_cursor: null };
        return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body };
      }
      if (u.endsWith("/api/items/m-0") && init.method === "DELETE") {
        return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) };
      }
      throw new Error(`Unexpected URL: ${u}`);
    };

    const m4Ws = await fetchWorkspace();
    assert.equal(m4Ws.items.length, 600, "Mobile fetchWorkspace must hydrate >500 items and deduplicate overlap");
    assert.equal(seenUrls.some((u) => u.includes("offset=")), false);

    // L1: deleteLinkItem prunes item immediately from memory & stored cache
    const delRes = await deleteLinkItem("m-0");
    assert.equal(delRes.ok, true);
    assert.equal(getMemoryCachedWorkspace()?.items.some((it) => it.id === "m-0"), false);
    assert.equal((await loadCachedWorkspace()).items.some((it) => it.id === "m-0"), false);

    // L1: item/[id].tsx Linking.openURL allows only http(s)
    const testDir = dirname(fileURLToPath(import.meta.url));
    const itemScreenCode = readFileSync(resolve(testDir, "../../app/item/[id].tsx"), "utf8");
    assert.match(itemScreenCode, /\^https\?:\\\/\\\//i);
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("Cycle 3 [C-2, H-2]: user:null OAuth isolation, guest loadCachedWorkspace fail-closed, apiFetch 401 no-replay, and flush no-resurrect/concurrent-enqueue", async () => {
  await clearSession();
  const origFetch = globalThis.fetch;

  const makeFakeJwt = (sub) => {
    const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const p = Buffer.from(JSON.stringify({ sub })).toString("base64url");
    return `${h}.${p}.sig`;
  };

  try {
    // 1) User A stores cache & offline item; User B signs in via OAuth fallback with user: null + JWT access_token
    await saveSession({
      access_token: makeFakeJwt("mob-user-a"),
      refresh_token: "ref-a",
      user: { id: "mob-user-a", email: "a@mob.test" },
    });
    await saveCachedWorkspace({
      items: [{ id: "mob-secret-a", url: "https://secret-a.test", title: "Secret A" }],
      folders: [],
      reminders: [],
    });
    await enqueueOfflineItem({ url: "https://secret-a.test/q", title: "Queue A" });

    assert.equal(resolveSessionUserId({ access_token: makeFakeJwt("mob-user-b"), refresh_token: "r", user: null }), "mob-user-b");
    await saveSession({
      access_token: makeFakeJwt("mob-user-b"),
      refresh_token: "ref-b",
      user: null,
    });
    assert.equal((await loadCachedWorkspace()).items.length, 0, "User A cache must be purged when switching to user:null JWT");
    assert.equal((await loadOfflineQueue()).length, 0, "User A offline queue must be purged on user:null switch");

    await enqueueOfflineItem({ url: "https://b.test/queued", title: "B Queue" });
    assert.equal((await loadOfflineQueue("mob-user-b")).length, 1, "B's queue must stamp JWT sub instead of A's stale _activeUserId");

    // Switching to user:null + opaque non-JWT token ALSO purges prior cache/queue & resets active owner
    await saveSession({
      access_token: "opaque-token-c",
      refresh_token: "ref-c",
      user: null,
    });
    assert.equal((await loadCachedWorkspace()).items.length, 0);
    assert.equal((await loadOfflineQueue()).length, 0);

    // 2) Signed-out loadCachedWorkspace fails closed even if memory or disk has stale items
    await clearSession();
    assert.equal((await loadCachedWorkspace()).items.length, 0);
    const guestWs = await fetchWorkspace();
    assert.equal(guestWs.items.length, 0);

    // 3) apiFetch 401 when switching accounts mid-flight MUST NOT refresh or replay under User B
    await saveSession({
      access_token: makeFakeJwt("mob-a-401"),
      refresh_token: "ref-a-401",
      user: { id: "mob-a-401", email: "a401@mob.test" },
    });
    let resolveDelayedReq;
    let calledRefreshWithB = false;
    let replayedWithB = false;
    globalThis.fetch = async (url, init = {}) => {
      const u = String(url);
      const auth = init?.headers?.Authorization || "";
      if (u.includes("grant_type=refresh_token")) {
        if (String(init.body || "").includes("ref-b-401")) calledRefreshWithB = true;
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ access_token: "bad-new-tok", refresh_token: "bad-ref" }),
          json: async () => ({ access_token: "bad-new-tok", refresh_token: "bad-ref" }),
        };
      }
      if (auth.includes("mob-b-401-tok")) {
        replayedWithB = true;
        return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) };
      }
      return new Promise((r) => {
        resolveDelayedReq = r;
      });
    };
    const pendingReq = apiFetch("/api/items", { method: "POST", body: { url: "https://a.test" } });
    await new Promise((r) => setTimeout(r, 15));
    await saveSession({
      access_token: "mob-b-401-tok",
      refresh_token: "ref-b-401",
      user: { id: "mob-b-401", email: "b401@mob.test" },
    });
    resolveDelayedReq({ ok: false, status: 401, text: async () => '{"detail":"expired"}', json: async () => ({ detail: "expired" }) });
    const reqOut = await pendingReq;
    assert.equal(reqOut.ok, false);
    assert.equal(calledRefreshWithB, false, "Must not refresh User B session for User A 401");
    assert.equal(replayedWithB, false, "Must not replay User A request under User B token");

    // 4) flushOfflineQueueWithSender preserves concurrent enqueue & refuses to resurrect after clearSession()
    await setOfflineQueue([]);
    await enqueueOfflineItem({ url: "https://b401.test/one", title: "One" });
    let releaseFirst;
    const flushOne = flushOfflineQueueWithSender(async () => {
      await new Promise((r) => {
        releaseFirst = r;
      });
      return "ok";
    });
    await new Promise((r) => setTimeout(r, 15));
    await enqueueOfflineItem({ url: "https://b401.test/two", title: "Concurrent Two" });
    releaseFirst();
    const out1 = await flushOne;
    assert.equal(out1.flushed, 1);
    const remAfterConcurrent = await loadOfflineQueue();
    assert.equal(remAfterConcurrent.length, 1);
    assert.equal(remAfterConcurrent[0].url, "https://b401.test/two");

    // Now simulate logout during flush: purged queue must stay empty!
    let releaseLogoutFlush;
    const flushOnLogout = flushOfflineQueueWithSender(async () => {
      await new Promise((r) => {
        releaseLogoutFlush = r;
      });
      return "retry";
    });
    await new Promise((r) => setTimeout(r, 15));
    await clearSession();
    releaseLogoutFlush();
    await flushOnLogout;
    assert.equal((await loadOfflineQueue("mob-b-401")).length, 0, "Cleared offline queue must not resurrect after clearSession");
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("Cycle 4 [F-3]: signed-out enqueueOfflineItem preserves foreign rows & mid-flush account switch never clobbers User B", async () => {
  const makeFakeJwt = (sub) => {
    const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const p = Buffer.from(JSON.stringify({ sub })).toString("base64url");
    return `${h}.${p}.sig`;
  };
  await clearSession();
  try {
    // Seed a foreign user's stamped offline item alongside signed-out state
    const foreignEntry = {
      url: "https://foreign.test/kept",
      title: "Foreign User Item",
      user_id: "mob-foreign-user",
      client_id: "c-foreign-1",
      queued_at: new Date().toISOString(),
    };
    await setOfflineQueue([foreignEntry]);

    // While signed out (!uid), enqueueOfflineItem must retain mob-foreign-user's row
    await enqueueOfflineItem({ url: "https://guest.test/new", title: "Guest Item" });
    const foreignAfter = await loadOfflineQueue("mob-foreign-user");
    assert.equal(foreignAfter.length, 1);
    assert.equal(foreignAfter[0].url, "https://foreign.test/kept");
    const guestAfter = await loadOfflineQueue("");
    assert.equal(guestAfter.length, 1);
    assert.equal(guestAfter[0].url, "https://guest.test/new");

    // Account switch mid-flush must never resurrect User A remaining items or clobber User B queue
    await clearSession();
    await saveSession({
      access_token: makeFakeJwt("mob-a-f3"),
      refresh_token: "ref-a-f3",
      user: { id: "mob-a-f3", email: "af3@mob.test" },
    });
    await setOfflineQueue([]);
    await enqueueOfflineItem({ url: "https://a-f3.test/one", title: "A1" });
    await enqueueOfflineItem({ url: "https://a-f3.test/two", title: "A2" });

    let releaseSender;
    const flushA = flushOfflineQueueWithSender(async () => {
      await new Promise((r) => {
        releaseSender = r;
      });
      return "ok";
    });
    await new Promise((r) => setTimeout(r, 15));

    await saveSession({
      access_token: makeFakeJwt("mob-b-f3"),
      refresh_token: "ref-b-f3",
      user: { id: "mob-b-f3", email: "bf3@mob.test" },
    });
    await enqueueOfflineItem({ url: "https://b-f3.test/only", title: "B Only" });

    releaseSender();
    await flushA;

    const queueB = await loadOfflineQueue("mob-b-f3");
    assert.equal(queueB.length, 1);
    assert.equal(queueB[0].url, "https://b-f3.test/only");
    const queueA = await loadOfflineQueue("mob-a-f3");
    assert.equal(queueA.length, 0, "Switched-out User A queue must stay cleared");
  } finally {
    await clearSession();
  }
});

test("Cycle 5 [M-3, L-1]: deleteLinkItem/removeCachedLinkItem guards account switch & saveSession bumps gen on opaque token", async () => {
  const makeFakeJwt = (sub) => {
    const h = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const p = Buffer.from(JSON.stringify({ sub })).toString("base64url");
    return `${h}.${p}.sig`;
  };
  await clearSession();
  const origFetch = globalThis.fetch;

  try {
    // 1. LOW-1: guest -> opaque token (non-JWT, user: null) still bumps authGeneration
    const genBeforeOpaque = getAuthGeneration();
    await saveSession({ access_token: "opaque-token-without-dots", refresh_token: "r-op", user: null });
    assert.ok(getAuthGeneration() > genBeforeOpaque, "Opaque session save must bump authGeneration");

    // 2. MEDIUM-3: mid-flight deleteLinkItem settling after account switch does NOT overwrite User B cache
    await clearSession();
    await saveSession({
      access_token: makeFakeJwt("mob-a-m3"),
      refresh_token: "ref-a-m3",
      user: { id: "mob-a-m3", email: "am3@mob.test" },
    });
    await saveCachedWorkspace({
      user_id: "mob-a-m3",
      items: [{ id: "m-a-del", url: "https://a.test/del", title: "A Del" }],
      folders: [],
      reminders: [],
    });

    let resolveDel;
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).includes("/api/items/") && init.method === "DELETE") {
        return new Promise((r) => {
          resolveDel = r;
        });
      }
      return { ok: true, status: 200, text: async () => "{}", json: async () => ({}) };
    };

    const pDel = deleteLinkItem("m-a-del");
    await new Promise((r) => setTimeout(r, 15));

    // User switches to User B and caches User B items while User A's DELETE is still in flight
    await saveSession({
      access_token: makeFakeJwt("mob-b-m3"),
      refresh_token: "ref-b-m3",
      user: { id: "mob-b-m3", email: "bm3@mob.test" },
    });
    await saveCachedWorkspace({
      user_id: "mob-b-m3",
      items: [{ id: "m-b-keep", url: "https://b.test/keep", title: "B Keep" }],
      folders: [],
      reminders: [],
    });

    resolveDel({ ok: true, status: 200, text: async () => '{"deleted":true}', json: async () => ({ deleted: true }) });
    await pDel;

    const cachedB = await loadCachedWorkspace();
    assert.deepEqual(cachedB.items.map((it) => it.id), ["m-b-keep"], "User B cache must stay intact after User A delete settles");

    // Signed-out removeCachedLinkItem is a safe no-op
    await clearSession();
    await removeCachedLinkItem("m-b-keep");
    assert.equal((await loadCachedWorkspace()).items.length, 0);

    // Cycle 6 [M-2, L-3]: saveCachedWorkspace rejects explicit user_id when signed out or mismatched
    await saveCachedWorkspace({
      user_id: "mob-explicit-leaked",
      items: [{ id: "bad-1", url: "https://bad.test/1", title: "Should Not Persist" }],
      folders: [],
      reminders: [],
    });
    assert.equal(getMemoryCachedWorkspace(), null, "Signed-out saveCachedWorkspace with explicit user_id must be ignored");

    await saveSession({
      access_token: makeFakeJwt("mob-owner-a"),
      refresh_token: "ref-oa",
      user: { id: "mob-owner-a", email: "oa@mob.test" },
    });
    await saveCachedWorkspace({
      user_id: "mob-owner-b",
      items: [{ id: "bad-2", url: "https://bad.test/2", title: "Cross-Account Cache" }],
      folders: [],
      reminders: [],
    });
    assert.equal(getMemoryCachedWorkspace(), null, "Cross-account saveCachedWorkspace must be rejected");
    assert.equal((await loadCachedWorkspace()).items.length, 0);
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("Cycle 7 [H-2, M-4]: apiFetch network-drop & saveLinkItem abort across switch without queue poisoning, clearSession double-bump, and index.tsx guard", async () => {
  const makeFakeJwtC7 = (sub) => {
    const body = btoa(JSON.stringify({ sub })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
  };
  const apiMod = await import("../api.ts");
  const storageMod = await import("../storage.ts");
  const { saveLinkItem } = apiMod;
  const origFetch = globalThis.fetch;

  try {
    // 1. clearSession bumps _authGeneration by >= 2 and blocks racing saveCachedWorkspace
    await saveSession({
      access_token: makeFakeJwtC7("mob-c7-race"),
      refresh_token: "r-c7",
      user: { id: "mob-c7-race", email: "race@mob.test" },
    });
    const genBeforeClear = getAuthGeneration();
    const pSaveRace = saveCachedWorkspace({
      user_id: "mob-c7-race",
      items: [{ id: "race-item", url: "https://race.test", title: "Race" }],
      folders: [],
      reminders: [],
    });
    await clearSession();
    const genAfterClear = getAuthGeneration();
    await pSaveRace;
    assert.ok(genAfterClear >= genBeforeClear + 2, `Expected double gen bump (>= +2), got +${genAfterClear - genBeforeClear}`);
    assert.equal(getMemoryCachedWorkspace(), null);
    assert.equal((await loadCachedWorkspace()).items.length, 0);

    // 2. apiFetch network error during account switch converts to status 401 (not status 0)
    await saveSession({
      access_token: makeFakeJwtC7("mob-c7-a"),
      refresh_token: "r-a",
      user: { id: "mob-c7-a", email: "a@mob.test" },
    });
    let rejectSlowNet = null;
    globalThis.fetch = () => new Promise((_res, rej) => { rejectSlowNet = rej; });

    const pendingApi = apiFetch("/api/items", { method: "POST", body: { url: "https://a.mob/1" } });
    await new Promise((r) => setTimeout(r, 10));
    await saveSession({
      access_token: makeFakeJwtC7("mob-c7-b"),
      refresh_token: "r-b",
      user: { id: "mob-c7-b", email: "b@mob.test" },
    });
    rejectSlowNet(new TypeError("Network request failed"));
    const apiRes = await pendingApi;
    assert.equal(apiRes.ok, false);
    assert.equal(apiRes.status, 401, "apiFetch network error after session switch must map to status 401 instead of status 0");

    // 3. saveLinkItem while User A is signed in -> network drops after switch to User C -> User C queue stays empty
    await saveSession({
      access_token: makeFakeJwtC7("mob-c7-c0"),
      refresh_token: "r-c0",
      user: { id: "mob-c7-c0", email: "c0@mob.test" },
    });
    let rejectSaveNet = null;
    globalThis.fetch = () => new Promise((_res, rej) => { rejectSaveNet = rej; });
    const pendingSave = saveLinkItem({ url: "https://a.mob/poison", title: "Should Not Poison" });
    await new Promise((r) => setTimeout(r, 10));
    await saveSession({
      access_token: makeFakeJwtC7("mob-c7-c1"),
      refresh_token: "r-c1",
      user: { id: "mob-c7-c1", email: "c1@mob.test" },
    });
    rejectSaveNet(new TypeError("Socket hangup"));
    const saveRes = await pendingSave;
    assert.equal(saveRes.ok, false);
    assert.equal(saveRes.status, 401);
    assert.equal(saveRes.queued, undefined);
    assert.equal((await loadOfflineQueue()).length, 0, "Stale saveLinkItem must not enqueue User A link into User C offline queue");

    // Verify storage identity still points cleanly to active user via exported getActiveUserScope or queue isolation
    assert.equal((await storageMod.loadOfflineQueue("mob-c7-c0")).length, 0);

    // 4. Verify (tabs)/index.tsx & all 5 sibling mobile screens guard async state setters on authGeneration
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const here = path.dirname(fileURLToPath(import.meta.url));
    const appDir = path.resolve(here, "../../app");
    const screenChecks = [
      ["(tabs)/index.tsx", /const loadAll = useCallback[\s\S]{0,1400}getAuthGeneration\(\) !== startGen/],
      ["(tabs)/folders.tsx", /const loadData = useCallback[\s\S]{0,900}getAuthGeneration\(\) !== startGen/],
      ["(tabs)/favorites.tsx", /const loadData = useCallback[\s\S]{0,900}getAuthGeneration\(\) !== startGen/],
      ["(tabs)/profile.tsx", /const loadProfile = useCallback[\s\S]{0,1200}getAuthGeneration\(\) !== startGen/],
      ["folder/[id].tsx", /const loadFolder = useCallback[\s\S]{0,1200}getAuthGeneration\(\) !== startGen/],
      ["item/[id].tsx", /const loadItem = useCallback[\s\S]{0,600}getAuthGeneration\(\) !== startGen/],
    ];
    for (const [rel, pattern] of screenChecks) {
      const code = fs.readFileSync(path.join(appDir, rel), "utf8");
      assert.match(code, pattern, `Expected authGeneration guard in mobile/app/${rel}`);
    }
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("Cycle 8 [MED-3, MED-4]: apiFetch mid-parseJsonSafe abort and fetchWorkspace 401 fail-closed without cached leak", async () => {
  const makeFakeJwtC8 = (sub) => {
    const body = btoa(JSON.stringify({ sub })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
  };
  const { fetchWorkspace } = await import("../api.ts");
  const origFetch = globalThis.fetch;

  try {
    // 1. Account switch while resp.text() (parseJsonSafe) is resolving must NOT return User A HTTP 200 payload
    await saveSession({
      access_token: makeFakeJwtC8("mob-c8-json-a"),
      refresh_token: "",
      user: { id: "mob-c8-json-a", email: "ja@mob.test" },
    });
    let resolveBodyText = null;
    globalThis.fetch = async () => ({
      ok: true,
      status: 200,
      text: () => new Promise((r) => { resolveBodyText = r; }),
    });
    const pendingParse = apiFetch("/api/items");
    await new Promise((r) => setTimeout(r, 10));
    await saveSession({
      access_token: makeFakeJwtC8("mob-c8-json-b"),
      refresh_token: "",
      user: { id: "mob-c8-json-b", email: "jb@mob.test" },
    });
    resolveBodyText('{"items":[{"id":"stale-a"}]}');
    const parsedRes = await pendingParse;
    assert.equal(parsedRes.ok, false);
    assert.equal(parsedRes.status, 401, "apiFetch switching accounts during resp.text() must abort with status 401");
    assert.equal(parsedRes.data, null);

    // 2. fetchWorkspace HTTP 401 on /api/workspace must fail closed (never leak cached items)
    await saveSession({
      access_token: makeFakeJwtC8("mob-c8-401"),
      refresh_token: "",
      user: { id: "mob-c8-401", email: "w401@mob.test" },
    });
    await saveCachedWorkspace({
      user_id: "mob-c8-401",
      items: [{ id: "cached-secret", url: "https://cached.test", title: "Cached" }],
      folders: [{ id: "f-secret", name: "Secret Folder" }],
      reminders: [],
    });
    globalThis.fetch = async () => ({
      ok: false,
      status: 401,
      text: async () => '{"detail":"expired"}',
    });
    const ws401 = await fetchWorkspace();
    assert.equal(ws401.items.length, 0, "fetchWorkspace 401 on /api/workspace must not return cached items");
    assert.equal(ws401.folders.length, 0);

    // 3. fetchWorkspace HTTP 401 on 404 legacy fallback itemsRes must also fail closed
    await saveSession({
      access_token: makeFakeJwtC8("mob-c8-fb401"),
      refresh_token: "",
      user: { id: "mob-c8-fb401", email: "fb401@mob.test" },
    });
    await saveCachedWorkspace({
      user_id: "mob-c8-fb401",
      items: [{ id: "fb-cached", url: "https://fb.test", title: "Fallback Cached" }],
      folders: [],
      reminders: [],
    });
    globalThis.fetch = async (url) => {
      if (String(url).includes("/api/workspace")) {
        return { ok: false, status: 404, text: async () => '{"detail":"not found"}' };
      }
      return { ok: false, status: 401, text: async () => '{"detail":"expired"}' };
    };
    const wsFallback401 = await fetchWorkspace();
    assert.equal(wsFallback401.items.length, 0, "fetchWorkspace legacy 401 fallback must fail closed");
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("Cycle 9 [HIGH-1, MED-1, MED-2, MED-3, MED-4]: partial 401 fallback, cursor page-2 401, logoutAccount race, saveSession expectedGen race, and action handler guards", async () => {
  const makeFakeJwtC9 = (sub) => {
    const body = btoa(JSON.stringify({ sub })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
  };
  const { fetchWorkspace, logoutAccount } = await import("../api.ts");
  const { loadSession } = await import("../storage.ts");
  const origFetch = globalThis.fetch;

  try {
    // 1. MED-1: legacy 404 fallback with itemsRes=200 but foldersRes=401 must fail closed without overwriting cache
    await saveSession({
      access_token: makeFakeJwtC9("mob-c9-part"),
      refresh_token: "",
      user: { id: "mob-c9-part", email: "part@mob.test" },
    });
    await saveCachedWorkspace({
      user_id: "mob-c9-part",
      items: [{ id: "keep-c9", url: "https://keep.test", title: "Keep" }],
      folders: [{ id: "keep-f", name: "Keep Folder" }],
      reminders: [],
    });
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/api/workspace")) return { ok: false, status: 404, text: async () => "{}" };
      if (u.includes("/api/folders")) return { ok: false, status: 401, text: async () => "{}" };
      if (u.includes("/api/items")) return { ok: true, status: 200, text: async () => '{"items":[{"id":"new-1"}]}' };
      return { ok: true, status: 200, text: async () => '{"reminders":[]}' };
    };
    const wsPartial401 = await fetchWorkspace();
    assert.equal(wsPartial401.items.length, 0, "Fallback 401 on foldersRes must fail closed");
    assert.equal(await loadSession(), null, "Unrecoverable fallback 401 must clear revoked session cleanly");
    assert.equal((await loadCachedWorkspace()).folders.length, 0, "Cleared session after fallback 401 must not expose cached folders");

    // 2. MED-1: cursor pagination page 2 returning 401 must fail closed instead of persisting truncated page 1
    await saveSession({
      access_token: makeFakeJwtC9("mob-c9-cur"),
      refresh_token: "",
      user: { id: "mob-c9-cur", email: "cur@mob.test" },
    });
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/api/workspace")) {
        return {
          ok: true,
          status: 200,
          text: async () => '{"items":[{"id":"p1-only","url":"https://p1.test"}],"folders":[],"reminders":[],"next_cursor":"c2"}',
        };
      }
      if (u.includes("cursor=c2")) {
        return { ok: false, status: 401, text: async () => '{"detail":"expired"}' };
      }
      return { ok: true, status: 200, text: async () => "{}" };
    };
    const wsCur401 = await fetchWorkspace();
    assert.equal(wsCur401.items.length, 0, "Page 2 cursor 401 must fail closed without persisting truncated page 1");
    assert.equal((await loadCachedWorkspace()).items.length, 0);

    // 3. MED-2: logoutAccount mid-flight OAuth switch to User B must NOT clear User B
    await saveSession({
      access_token: makeFakeJwtC9("mob-c9-log-a"),
      refresh_token: "",
      user: { id: "mob-c9-log-a", email: "la@mob.test" },
    });
    let resolveLogout = null;
    globalThis.fetch = () => new Promise((r) => { resolveLogout = r; });
    const logoutTask = logoutAccount();
    await new Promise((r) => setTimeout(r, 10));
    await saveSession({
      access_token: makeFakeJwtC9("mob-c9-log-b"),
      refresh_token: "",
      user: { id: "mob-c9-log-b", email: "lb@mob.test" },
    });
    resolveLogout({ ok: true, status: 200, text: async () => "{}" });
    await logoutTask;
    assert.equal((await loadSession())?.user?.id, "mob-c9-log-b", "logoutAccount must preserve User B signed in mid-flight");

    // 4. MED-3 / Cycle 10 [MED-1]: saveSession({ expectedGen }) handles !shouldBumpGen AND shouldBumpGen paths cleanly without self-aborting, while failing closed on clearSession()
    await saveSession({
      access_token: makeFakeJwtC9("mob-c9-res"),
      refresh_token: "r-res",
      user: { id: "mob-c9-res", email: "res@mob.test" },
    });
    const refreshGen = getAuthGeneration();
    const pendingRefreshSave = saveSession(
      {
        access_token: makeFakeJwtC9("mob-c9-res"),
        refresh_token: "r-res-2",
        user: { id: "mob-c9-res", email: "res@mob.test" },
      },
      { expectedGen: refreshGen },
    );
    await clearSession();
    const abortedSave = await pendingRefreshSave;
    assert.equal(abortedSave, false, "saveSession aborted by clearSession must return false");
    assert.equal(await loadSession(), null, "saveSession with stale expectedGen must never resurrect cleared session");

    // 4b. shouldBumpGen=true (opaque session upgrading to decoded UID) succeeds when expectedGen matches
    await saveSession({ access_token: "opaque-old", refresh_token: "r-opq", user: null });
    const opqGen = getAuthGeneration();
    const upgradedOk = await saveSession(
      {
        access_token: makeFakeJwtC9("mob-c10-upg"),
        refresh_token: "r-upg",
        user: { id: "mob-c10-upg", email: "upg@mob.test" },
      },
      { expectedGen: opqGen },
    );
    assert.equal(upgradedOk, true, "saveSession({ expectedGen }) with shouldBumpGen must commit cleanly instead of self-aborting");
    assert.equal((await loadSession())?.user?.id, "mob-c10-upg");

    // 4c. refreshSession returns false when saveSession aborts due to concurrent clearSession()
    await clearSession();
    await saveSession({
      access_token: makeFakeJwtC9("mob-c10-ref"),
      refresh_token: "r-ref-live",
      user: { id: "mob-c10-ref", email: "ref@mob.test" },
    });
    let resolveSlowRefresh = null;
    globalThis.fetch = async (url) => {
      if (String(url).includes("/auth/v1/token?grant_type=refresh_token")) {
        return new Promise((r) => { resolveSlowRefresh = r; });
      }
      return { ok: true, status: 200, text: async () => "{}" };
    };
    const refreshTask = refreshSession();
    await new Promise((r) => setTimeout(r, 10));
    await clearSession();
    resolveSlowRefresh({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        access_token: makeFakeJwtC9("mob-c10-ref"),
        refresh_token: "r-ref-next",
        user: { id: "mob-c10-ref", email: "ref@mob.test" },
      }),
    });
    assert.equal(await refreshTask, false, "refreshSession invalidated by concurrent clearSession must return false");

    // 5. Cycle 10 [MED-2, MED-3, LOW-1]: Real runtime tests for runGuardedBusyAction & shouldNavigateAfterLogout
    await saveSession({
      access_token: makeFakeJwtC9("mob-guard-a"),
      refresh_token: "r-ga",
      user: { id: "mob-guard-a", email: "ga@mob.test" },
    });
    const seqRef = { current: 0 };
    let busyState = false;
    let mutatedStale = false;
    let resolveActionA = null;
    const actionATask = runGuardedBusyAction(
      seqRef,
      (b) => { busyState = b; },
      async (isStale) => {
        await new Promise((r) => { resolveActionA = r; });
        if (isStale()) return "ignored";
        mutatedStale = true;
        return "done";
      },
    );
    assert.equal(busyState, true);
    await saveSession({
      access_token: makeFakeJwtC9("mob-guard-b"),
      refresh_token: "r-gb",
      user: { id: "mob-guard-b", email: "gb@mob.test" },
    });
    resolveActionA();
    const actionARes = await actionATask;
    assert.equal(actionARes.aborted, true, "Auth switch mid-action must mark guarded action aborted");
    assert.equal(mutatedStale, false, "Stale guarded action must not mutate post-await state");
    assert.equal(busyState, false, "Stale guarded action must still release UI busy state in finally");

    // Overlapping action B keeps busy=true even when older stale action settles first
    let resolveOld = null;
    let resolveNew = null;
    const oldTask = runGuardedBusyAction(seqRef, (b) => { busyState = b; }, () => new Promise((r) => { resolveOld = r; }));
    const newTask = runGuardedBusyAction(seqRef, (b) => { busyState = b; }, () => new Promise((r) => { resolveNew = r; }));
    resolveOld();
    await oldTask;
    assert.equal(busyState, true, "Older settling action must not reset newer action's busy state");
    resolveNew();
    await newTask;
    assert.equal(busyState, false, "Latest action completion resets busy state cleanly");

    // Stale thrown error is suppressed cleanly and unlocks busy; active error rethrows and unlocks busy
    let rejectStale = null;
    const staleErrTask = runGuardedBusyAction(seqRef, (b) => { busyState = b; }, () => new Promise((_, rej) => { rejectStale = rej; }));
    await clearSession();
    rejectStale(new Error("stale err"));
    const staleErrRes = await staleErrTask;
    assert.equal(staleErrRes.aborted, true);
    assert.equal(busyState, false);
    await assert.rejects(
      runGuardedBusyAction(seqRef, (b) => { busyState = b; }, async () => { throw new Error("live err"); }),
      /live err/,
    );
    assert.equal(busyState, false);

    // shouldNavigateAfterLogout blocks /login navigation if new user signs in during async loadSession (LOW-1)
    let resolveDelayedRead = null;
    const blockedNav = shouldNavigateAfterLogout(
      async () => { await clearSession(); },
      getAuthGeneration,
      () => new Promise((r) => { resolveDelayedRead = r; }),
    );
    await new Promise((r) => setTimeout(r, 10));
    await saveSession({
      access_token: makeFakeJwtC9("mob-c10-late"),
      refresh_token: "r-late",
      user: { id: "mob-c10-late", email: "late@mob.test" },
    });
    resolveDelayedRead(null);
    assert.equal(await blockedNav, false, "Late sign-in during async loadSession must suppress /login navigation");
    assert.equal(
      await shouldNavigateAfterLogout(async () => { await clearSession(); }, getAuthGeneration, loadSession),
      true,
      "Normal logout with no concurrent login must allow /login navigation",
    );

    // 6. HIGH-1 wiring checks: all 5 mobile screens bind actionGuards / gen guards cleanly
    const fs = await import("node:fs");
    const path = await import("node:path");
    const { fileURLToPath } = await import("node:url");
    const here = path.dirname(fileURLToPath(import.meta.url));
    const appDir = path.resolve(here, "../../app");
    const actionChecks = [
      ["(tabs)/profile.tsx", /async function handleEnablePush[\s\S]{0,200}runGuardedBusyAction/],
      ["(tabs)/profile.tsx", /async function handleFlushQueue[\s\S]{0,200}runGuardedBusyAction/],
      ["(tabs)/profile.tsx", /async function handleDeleteAccount[\s\S]{0,700}deleteInFlightRef\.current[\s\S]{0,700}isPostClearSafeToNavigate/],
      ["(tabs)/profile.tsx", /deleteConfirmBtn[\s\S]{0,160}disabled=\{busyAction === "delete"\}/],
      ["(tabs)/profile.tsx", /async function handleLogout[\s\S]{0,250}shouldNavigateAfterLogout/],
      ["item/[id].tsx", /async function handleToggleSeen[\s\S]{0,550}getAuthGeneration\(\) !== startGen/],
      ["item/[id].tsx", /async function handleAiSummarize[\s\S]{0,200}runGuardedBusyAction/],
      ["item/[id].tsx", /async function handleSaveEdits[\s\S]{0,200}runGuardedBusyAction/],
      ["item/[id].tsx", /async function handleQuickReminder[\s\S]{0,200}runGuardedBusyAction/],
      ["item/[id].tsx", /async function handleClearReminder[\s\S]{0,200}runGuardedBusyAction/],
      ["item/[id].tsx", /function confirmDelete[\s\S]{0,500}getAuthGeneration\(\) !== modalGen/],
      ["(tabs)/folders.tsx", /async function handleSaveFolder[\s\S]{0,450}runGuardedBusyAction/],
      ["folder/[id].tsx", /async function handleCreateInvite[\s\S]{0,650}runGuardedBusyAction/],
      ["(tabs)/index.tsx", /async function handleQuickSave[\s\S]{0,300}runGuardedBusyAction/],
      ["(tabs)/index.tsx", /async function toggleFavorite[\s\S]{0,500}getAuthGeneration\(\) !== startGen/],
      ["(tabs)/favorites.tsx", /async function removeFavorite[\s\S]{0,400}getAuthGeneration\(\) !== startGen[\s\S]{0,200}if \(!res\.ok\)/],
    ];
    for (const [rel, pattern] of actionChecks) {
      const code = fs.readFileSync(path.join(appDir, rel), "utf8");
      assert.match(code, pattern, `Expected guard in mobile/app/${rel} matching ${pattern}`);
    }
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("Cycle 13: FIFO auth storage serialization, simulated IPC jitter, cache/queue isolation, login epoch fencing, expectedRefreshToken CAS, and logoutAccount skipRetry", async () => {
  const { loadSession, __setStorageBackendsForTests } = await import("../storage.ts");
  const { loginWithPassword, logoutAccount } = await import("../api.ts");
  const makeFakeJwtC13 = (sub) => {
    const body = btoa(JSON.stringify({ sub })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
  };
  const origFetch = globalThis.fetch;
  const stdMap = new Map();
  const secMap = new Map();
  let tick = 0;
  const jitter = () => new Promise((r) => setTimeout(r, ((tick++ % 3) + 1) * 4));
  const makeDelayedBackend = (map) => ({
    async getItem(k) {
      await jitter();
      return map.has(k) ? map.get(k) : null;
    },
    async setItem(k, v) {
      await jitter();
      map.set(k, v);
    },
    async removeItem(k) {
      await jitter();
      map.delete(k);
    },
  });

  try {
    __setStorageBackendsForTests({
      standard: makeDelayedBackend(stdMap),
      secure: makeDelayedBackend(secMap),
    });
    await clearSession();

    // 1. Concurrent saveSession(B) + stale saveSession(A, { expectedGen }) -> User B and cache/queue stay intact
    await saveSession({
      access_token: makeFakeJwtC13("mob-c13-a"),
      refresh_token: "ref-c13-a1",
      user: { id: "mob-c13-a", email: "c13a@mob.test" },
    });
    await saveCachedWorkspace({
      user_id: "mob-c13-a",
      items: [{ id: "leak-a-1", url: "https://a.test/1", title: "Secret A" }],
      folders: [],
      reminders: [],
    });
    await enqueueOfflineItem({ url: "https://a.test/q1", title: "QA1" });
    const genA = getAuthGeneration();
    const [okB, okStaleA] = await Promise.all([
      saveSession({
        access_token: makeFakeJwtC13("mob-c13-b"),
        refresh_token: "ref-c13-b1",
        user: { id: "mob-c13-b", email: "c13b@mob.test" },
      }),
      saveSession(
        {
          access_token: makeFakeJwtC13("mob-c13-a"),
          refresh_token: "ref-c13-a2",
          user: { id: "mob-c13-a", email: "c13a@mob.test" },
        },
        { expectedGen: genA },
      ),
    ]);
    assert.equal(okB, true);
    assert.equal(okStaleA, false, "Serialized stale saveSession(A) behind User B must abort cleanly");
    assert.equal((await loadSession())?.user?.id, "mob-c13-b");
    assert.equal((await loadCachedWorkspace()).items.length, 0, "User A cache must be cleared cleanly");
    assert.equal((await loadOfflineQueue()).length, 0, "User A queue must be cleared cleanly");
    assert.equal(getMemoryCachedWorkspace(), null);

    // Seed B cache & queue then verify stale same-user/foreign expectedGen never wipes B cache/queue
    await saveCachedWorkspace({
      user_id: "mob-c13-b",
      items: [{ id: "keep-b-1", url: "https://b.test/1", title: "Keep B" }],
      folders: [],
      reminders: [],
    });
    await enqueueOfflineItem({ url: "https://b.test/q1", title: "QB1" });
    const okStaleB = await saveSession(
      {
        access_token: makeFakeJwtC13("mob-c13-a"),
        refresh_token: "ref-c13-a2x",
        user: { id: "mob-c13-a", email: "c13a@mob.test" },
      },
      { expectedGen: genA },
    );
    assert.equal(okStaleB, false);
    assert.equal((await loadCachedWorkspace()).items[0]?.id, "keep-b-1");
    assert.equal((await loadOfflineQueue()).length, 1);

    // 2. Concurrent saveSession(B) followed by clearSession() -> aborts save and wipes cache/queue cleanly
    const [okSaveBeforeClear] = await Promise.all([
      saveSession({
        access_token: makeFakeJwtC13("mob-c13-b"),
        refresh_token: "ref-c13-b2",
        user: { id: "mob-c13-b", email: "c13b@mob.test" },
      }),
      clearSession(),
    ]);
    assert.equal(okSaveBeforeClear, false, "saveSession raced by synchronous clearSession must abort cleanly");
    assert.equal(await loadSession(), null, "Concurrent saveSession + clearSession must end cleared");
    assert.equal(stdMap.get("jsi_mobile_cache"), undefined, "Cache key must be deleted after concurrent clearSession");
    assert.equal(stdMap.get("jsi_mobile_offline_queue"), undefined, "Queue key must be deleted after concurrent clearSession");
    assert.equal(getMemoryCachedWorkspace(), null);

    // 3. Concurrent clearSession() followed by saveSession(B) -> User B survives
    const [, okBAfterClear] = await Promise.all([
      clearSession(),
      saveSession({
        access_token: makeFakeJwtC13("mob-c13-b"),
        refresh_token: "ref-c13-b3",
        user: { id: "mob-c13-b", email: "c13b@mob.test" },
      }),
    ]);
    assert.equal(okBAfterClear, true);
    assert.equal((await loadSession())?.user?.id, "mob-c13-b", "Concurrent clearSession + saveSession(B) must keep User B");

    // 4. Stale User A submitted first under Promise.all followed immediately by User B -> User B finishes intact
    await clearSession();
    await saveSession({
      access_token: makeFakeJwtC13("mob-c13-a"),
      refresh_token: "ref-c13-a3",
      user: { id: "mob-c13-a", email: "c13a@mob.test" },
    });
    const genA2 = getAuthGeneration();
    const [okA2, okB2] = await Promise.all([
      saveSession(
        {
          access_token: makeFakeJwtC13("mob-c13-a"),
          refresh_token: "ref-c13-a4",
          user: { id: "mob-c13-a", email: "c13a@mob.test" },
        },
        { expectedGen: genA2 },
      ),
      saveSession({
        access_token: makeFakeJwtC13("mob-c13-b"),
        refresh_token: "ref-c13-b4",
        user: { id: "mob-c13-b", email: "c13b@mob.test" },
      }),
    ]);
    assert.equal(okA2, true);
    assert.equal(okB2, true);
    assert.equal((await loadSession())?.user?.id, "mob-c13-b");

    // 5. HIGH-1: concurrent enqueueOfflineItem RMW safety & saveCachedWorkspace vs clearSession / cross-user isolation
    await Promise.all([
      enqueueOfflineItem({ url: "https://rmw.mob/1", title: "R1" }),
      enqueueOfflineItem({ url: "https://rmw.mob/2", title: "R2" }),
    ]);
    assert.equal((await loadOfflineQueue("mob-c13-b")).length, 2, "Concurrent enqueueOfflineItem calls must not lose items");

    await Promise.all([
      saveCachedWorkspace({
        user_id: "mob-c13-b",
        items: [{ id: "resurrect-check", url: "https://rc.mob", title: "RC" }],
        folders: [],
        reminders: [],
      }),
      clearSession(),
    ]);
    assert.equal(stdMap.get("jsi_mobile_cache"), undefined, "Concurrent saveCachedWorkspace + clearSession must not resurrect cache");
    assert.equal(getMemoryCachedWorkspace(), null);

    // 6. HIGH-2: slow loginWithPassword & completeOAuthWithTokens aborted cleanly by clearSession / newer login
    let resolveSlowPwd = null;
    globalThis.fetch = (url) => {
      if (String(url).includes("/auth/v1/token?grant_type=password")) {
        return new Promise((r) => { resolveSlowPwd = r; });
      }
      return Promise.resolve({ ok: true, status: 200, text: async () => "{}" });
    };
    const pwdTask = loginWithPassword("slow@mob.test", "secret123");
    await new Promise((r) => setTimeout(r, 15));
    await clearSession();
    resolveSlowPwd({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        access_token: makeFakeJwtC13("mob-resurrect-pwd"),
        refresh_token: "r-res",
        user: { id: "mob-resurrect-pwd", email: "slow@mob.test" },
      }),
    });
    const pwdRes = await pwdTask;
    assert.equal(pwdRes.ok, false, "Slow loginWithPassword raced by clearSession must fail closed");
    assert.equal(await loadSession(), null);

    let resolveSlowOauthUser = null;
    globalThis.fetch = () => new Promise((r) => { resolveSlowOauthUser = r; });
    const oauthSlowTask = completeOAuthWithTokens(makeFakeJwtC13("mob-slow-oauth"), "ref-so");
    await new Promise((r) => setTimeout(r, 15));
    globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => "{}" });
    await loginWithPassword("b@mob.test", "pw");
    resolveSlowOauthUser({ ok: true, status: 200, text: async () => '{"id":"mob-slow-oauth","email":"so@mob.test"}' });
    const oauthSlowRes = await oauthSlowTask;
    assert.equal(oauthSlowRes.ok, false, "Slow OAuth completion superseded by newer login must fail closed");

    // 7. MEDIUM-1: refreshSession passes expectedRefreshToken so same-user re-login token is never overwritten
    await clearSession();
    await saveSession({
      access_token: makeFakeJwtC13("mob-same-u"),
      refresh_token: "ref-same-old",
      user: { id: "mob-same-u", email: "same@mob.test" },
    });
    let resolveSlowRefSame = null;
    globalThis.fetch = (url) => {
      if (String(url).includes("grant_type=refresh_token")) {
        return new Promise((r) => { resolveSlowRefSame = r; });
      }
      return Promise.resolve({ ok: true, status: 200, text: async () => "{}" });
    };
    const sameRefTask = refreshSession();
    await new Promise((r) => setTimeout(r, 15));
    await saveSession({
      access_token: makeFakeJwtC13("mob-same-u"),
      refresh_token: "ref-same-new",
      user: { id: "mob-same-u", email: "same@mob.test" },
    });
    resolveSlowRefSame({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        access_token: makeFakeJwtC13("mob-same-u"),
        refresh_token: "ref-same-stale-rotated",
        user: { id: "mob-same-u", email: "same@mob.test" },
      }),
    });
    assert.equal(await sameRefTask, false, "Stale refreshSession must abort behind newer same-user refresh_token");
    assert.equal((await loadSession())?.refresh_token, "ref-same-new");

    // 8. LOW-1: logoutAccount on opaque session uses skipRetry (zero refresh attempt) and clears cleanly on 401
    await clearSession();
    await saveSession({
      access_token: "opaque-broken-token",
      refresh_token: "ref-opaque-live",
      user: null,
    });
    let refreshAttemptedDuringLogout = false;
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("grant_type=refresh_token")) {
        refreshAttemptedDuringLogout = true;
      }
      if (u.includes("/api/auth/logout")) {
        return { ok: false, status: 401, text: async () => '{"detail":"expired"}' };
      }
      return { ok: true, status: 200, text: async () => "{}" };
    };
    await logoutAccount();
    assert.equal(refreshAttemptedDuringLogout, false, "logoutAccount must pass skipRetry: true and never refresh during logout");
    assert.equal(await loadSession(), null, "logoutAccount must clear opaque session even after 401");

    // 9. Cycle 14 CHRIS HIGH-1: logoutAccount clears session after mid-flight same-user rotation,
    // while preserving cross-user (identified -> opaque user:null & signed-out -> opaque user:null) switches
    await clearSession();
    const makeJwtSeq = (sub, seq) => {
      const body = btoa(JSON.stringify({ sub, seq })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
      return `eyJhbGciOiJIUzI1NiJ9.${body}.sig${seq}`;
    };
    const setupDeferredLogoutFetch = () => {
      let resolveResp = null;
      let notifyStarted = null;
      const started = new Promise((r) => { notifyStarted = r; });
      globalThis.fetch = (url) => {
        if (String(url).includes("/api/auth/logout")) {
          if (notifyStarted) notifyStarted();
          return new Promise((r) => { resolveResp = r; });
        }
        return Promise.resolve({ ok: true, status: 200, text: async () => "{}" });
      };
      return { started, resolve: (res) => resolveResp(res) };
    };

    await saveSession({
      access_token: makeJwtSeq("mob-rot-a", 1),
      refresh_token: "ref-rot-1",
      user: { id: "mob-rot-a", email: "rota@mob.test" },
    });
    const rotFetch = setupDeferredLogoutFetch();
    const rotLogoutTask = logoutAccount();
    await rotFetch.started;
    await saveSession({
      access_token: makeJwtSeq("mob-rot-a", 2),
      refresh_token: "ref-rot-2",
      user: { id: "mob-rot-a", email: "rota@mob.test" },
    });
    rotFetch.resolve({ ok: false, status: 401, text: async () => '{"detail":"old token rotated"}' });
    await rotLogoutTask;
    assert.equal(await loadSession(), null, "Same-user token rotation mid-logout must still clear session cleanly");

    // Identified user switching mid-logout to opaque user:null B must preserve B
    await saveSession({
      access_token: makeFakeJwtC13("mob-id-a"),
      refresh_token: "ref-ida",
      user: { id: "mob-id-a", email: "ida@mob.test" },
    });
    const opaqueFetch = setupDeferredLogoutFetch();
    const opaqueSwitchTask = logoutAccount();
    await opaqueFetch.started;
    await saveSession({ access_token: "opaque-switch-b", refresh_token: "ref-opb", user: null });
    opaqueFetch.resolve({ ok: true, status: 200, text: async () => "{}" });
    await opaqueSwitchTask;
    assert.equal((await loadSession())?.access_token, "opaque-switch-b", "Identified -> opaque B mid-logout must preserve opaque User B");

    // Signed-out logout racing opaque user:null B sign-in must preserve B
    await clearSession();
    const guestOpaqueFetch = setupDeferredLogoutFetch();
    const guestOpaqueTask = logoutAccount();
    await guestOpaqueFetch.started;
    await saveSession({ access_token: "opaque-guest-b", refresh_token: "ref-ogb", user: null });
    guestOpaqueFetch.resolve({ ok: false, status: 401, text: async () => "{}" });
    await guestOpaqueTask;
    assert.equal((await loadSession())?.access_token, "opaque-guest-b", "Signed-out -> opaque B mid-logout must preserve opaque User B");

    // 10. Cycle 17 CHRIS CRITICAL-1 & MEDIUM-1: unrecoverable 401 clears session + notifies session-expired listeners,
    // while createFolder sends `emoji` (matching backend schema) and screens fall back cleanly
    const { createFolder, subscribeSessionExpired } = await import("../api.ts");
    const fsMob = await import("node:fs");
    const pathMob = await import("node:path");
    const { fileURLToPath: f2p } = await import("node:url");
    let expiredEvents = 0;
    const unsubExp = subscribeSessionExpired(() => {
      expiredEvents += 1;
    });
    try {
      // Case A: refresh fails on 401 -> clears session + emits expired
      await clearSession();
      await saveSession({
        access_token: makeFakeJwtC13("mob-del-u1"),
        refresh_token: "ref-del-1",
        user: { id: "mob-del-u1", email: "del1@mob.test" },
      });
      await saveCachedWorkspace({
        user_id: "mob-del-u1",
        items: [{ id: "it-del-1", url: "https://del.mob/1", title: "Del" }],
        folders: [],
        reminders: [],
      });
      globalThis.fetch = async (url) => {
        if (String(url).includes("grant_type=refresh_token")) {
          return { ok: false, status: 400, text: async () => '{"error":"invalid_grant"}' };
        }
        return { ok: false, status: 401, text: async () => '{"detail":"deleted"}' };
      };
      const deadWs = await fetchWorkspace();
      assert.equal(deadWs.items.length, 0);
      assert.equal(await loadSession(), null, "Failed refresh after 401 must clear session");
      assert.equal(getMemoryCachedWorkspace(), null);
      assert.ok(expiredEvents >= 1, "Unrecoverable 401 must notify subscribeSessionExpired listeners");

      // Case B: retry still returns 401 after refresh -> clears session + emits expired
      const countBeforeB = expiredEvents;
      await saveSession({
        access_token: makeFakeJwtC13("mob-del-u2"),
        refresh_token: "ref-del-2",
        user: { id: "mob-del-u2", email: "del2@mob.test" },
      });
      globalThis.fetch = async (url) => {
        if (String(url).includes("grant_type=refresh_token")) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify({
              access_token: makeFakeJwtC13("mob-del-u2"),
              refresh_token: "ref-del-2-next",
              user: { id: "mob-del-u2", email: "del2@mob.test" },
            }),
          };
        }
        return { ok: false, status: 401, text: async () => '{"detail":"deleted on backend"}' };
      };
      const deadApiRes = await apiFetch("/api/items");
      assert.equal(deadApiRes.status, 401);
      assert.equal(await loadSession(), null, "401 even after refresh retry must clear deleted user session");
      assert.ok(expiredEvents > countBeforeB);

      // Case C: createFolder sends `emoji` instead of `icon` and skipClearOn401 preserves session
      await saveSession({
        access_token: makeFakeJwtC13("mob-fld-ok"),
        refresh_token: "",
        user: { id: "mob-fld-ok", email: "fld@mob.test" },
      });
      let capturedFolderBody = null;
      globalThis.fetch = async (_url, init) => {
        capturedFolderBody = init?.body ? JSON.parse(String(init.body)) : null;
        return { ok: true, status: 201, text: async () => '{"id":"f-new","name":"Projects","emoji":"🚀"}' };
      };
      const fldRes = await createFolder("Projects", "🚀");
      assert.equal(fldRes.ok, true);
      assert.equal(capturedFolderBody?.emoji, "🚀");
      assert.equal("icon" in (capturedFolderBody || {}), false);

      globalThis.fetch = async () => ({ ok: false, status: 401, text: async () => "{}" });
      const skipClearRes = await apiFetch("/api/test", { skipClearOn401: true });
      assert.equal(skipClearRes.status, 401);
      assert.equal((await loadSession())?.user?.id, "mob-fld-ok", "skipClearOn401 must preserve active session");

      const appRootMob = pathMob.resolve(pathMob.dirname(f2p(import.meta.url)), "../../app");
      for (const rel of ["(tabs)/folders.tsx", "(tabs)/index.tsx", "folder/[id].tsx"]) {
        const src = fsMob.readFileSync(pathMob.join(appRootMob, rel), "utf8");
        assert.match(src, /Ionicons/, `Expected vector Ionicons in mobile/app/${rel}`);
        assert.doesNotMatch(src, /📁/, `Expected zero folder emoji icons in mobile/app/${rel}`);
      }
    } finally {
      unsubExp();
    }
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
    __setStorageBackendsForTests(null);
  }
});

test("19. Cycle 18 LOW-3: signupWithPassword email confirmation yields empty access_token and login.tsx requires non-empty token before tab redirect", async () => {
  const { signupWithPassword } = await import("../api.ts");
  const { clearSession, loadSession, __setStorageBackendsForTests } = await import("../storage.ts");
  const mem = new Map();
  const memBackend = {
    getItem: async (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: async (k, v) => { mem.set(k, String(v)); },
    removeItem: async (k) => { mem.delete(k); },
  };
  __setStorageBackendsForTests({ standard: memBackend, secure: memBackend });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ user: { id: "u-confirm-1", email: "confirm@mob.test" }, access_token: "" }),
  });
  try {
    await clearSession();
    const res = await signupWithPassword("confirm@mob.test", "Secret123!", "ConfirmUser");
    assert.equal(res.ok, true);
    assert.equal(res.data?.access_token, "");
    assert.equal(await loadSession(), null, "Empty access_token signup must not persist a session");
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
    __setStorageBackendsForTests(null);
  }

  const fsMob = await import("node:fs");
  const pathMob = await import("node:path");
  const { fileURLToPath: f2p } = await import("node:url");
  const loginSrc = fsMob.readFileSync(
    pathMob.resolve(pathMob.dirname(f2p(import.meta.url)), "../../app/login.tsx"),
    "utf8",
  );
  assert.match(
    loginSrc,
    /typeof res\.data\?\.access_token === "string" && res\.data\.access_token\.trim\(\)\.length > 0/,
    "mobile/app/login.tsx must require non-empty access_token before redirecting into /(tabs)",
  );
});

test("20. Set A fixes: thumb fallback, social/image/x filters, dynamic reminder time/local-sync, push deactivation, and iOS UI/entitlement guards", async () => {
  const {
    formatRemindTimeAndZone,
    inferMobileContentType,
    matchesItemSearch,
    matchesPlatformFilter,
    resolveMobileThumbUrl,
  } = await import("../itemHelpers.ts");
  const {
    logoutAccount,
    registerPushDevice,
    saveReminder,
    syncRemindersFromServer,
  } = await import("../api.ts");
  const {
    __setStorageBackendsForTests,
    clearSession,
    loadCachedWorkspace,
    loadRegisteredPushDevice,
    saveCachedWorkspace,
    saveSession,
    upsertCachedLinkItem,
  } = await import("../storage.ts");

  // 1. Thumbnail fallback: thumbnail_url -> image_url -> media_items[0], blocking unsafe URLs
  assert.equal(resolveMobileThumbUrl({ image_url: "https://cdn.test/cover.webp" }), "https://cdn.test/cover.webp");
  assert.equal(
    resolveMobileThumbUrl({ media_items: [{ media_url: "https://cdn.test/slide1.jpg" }] }),
    "https://cdn.test/slide1.jpg",
  );
  assert.equal(resolveMobileThumbUrl({ image_url: "javascript:alert(1)" }), "");

  // 2. Content type & platform filter parity with backend/web
  assert.equal(inferMobileContentType({ url: "https://instagram.com/p/abc", platform: "instagram", content_type: "post" }), "social");
  assert.equal(inferMobileContentType({ url: "https://x.com/user/status/1", platform: "twitter", content_type: "link" }), "social");
  assert.equal(
    inferMobileContentType({ url: "https://blog.example/post", platform: "web", embed_type: "none", media_items: ["https://cdn.test/pic.png"] }),
    "image",
  );
  assert.equal(inferMobileContentType({ url: "https://youtu.be/xyz", platform: "youtube", content_type: "link" }), "video");
  assert.equal(matchesPlatformFilter({ platform: "twitter", url: "https://twitter.com/a" }, "x"), true);
  assert.equal(matchesPlatformFilter({ platform: "medium.com", url: "https://medium.com/a" }, "web"), true);
  assert.equal(matchesPlatformFilter({ platform: "instagram", url: "https://instagram.com/a" }, "web"), false);
  assert.equal(
    matchesItemSearch(
      { url: "https://ex.com", title: "Alpha", description: "Bangkok coffee guide", tag_names: ["cafe"] },
      "coffee",
      "Travel",
    ),
    true,
  );
  assert.equal(matchesItemSearch({ url: "https://ex.com", title: "Alpha" }, "Travel", "Travel"), true);

  // 3. planIosLocalNotifications handles LocalSyncOccurrence (`occurrence_at`, `item_url`) and skips done items
  const futureOcc = new Date(Date.now() + 3600_000).toISOString();
  const plannedOcc = planIosLocalNotifications([
    {
      reminder_id: "r-occ-1",
      item_id: "it-occ-1",
      title: "Read later",
      item_url: "https://example.com/read",
      occurrence_at: futureOcc,
      schedule_type: "once",
    },
    {
      id: "r-done",
      item_id: "it-done",
      item_title: "Completed",
      item_status: "done",
      remind_at: futureOcc,
      schedule_type: "once",
    },
  ]);
  assert.equal(plannedOcc.length, 1);
  assert.equal(plannedOcc[0].itemId, "it-occ-1");
  assert.equal(plannedOcc[0].url, "https://example.com/read");

  // 4. Dynamic remind_time & timezone calculation (not hardcoded 18:00:00)
  const testDt = new Date("2026-11-18T02:15:30.000Z");
  const formattedTz = formatRemindTimeAndZone(testDt, "Asia/Bangkok");
  assert.equal(formattedTz.remind_time, "09:15:30");
  assert.equal(formattedTz.timezone, "Asia/Bangkok");

  // 5. Network behaviors: saveReminder dynamic time, syncRemindersFromServer, upsertCachedLinkItem, logout push deactivation
  const mem = new Map();
  const memBackend = {
    getItem: async (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: async (k, v) => { mem.set(k, String(v)); },
    removeItem: async (k) => { mem.delete(k); },
  };
  __setStorageBackendsForTests({ standard: memBackend, secure: memBackend });
  const origFetch = globalThis.fetch;
  const makeJwt = (sub) => {
    const body = btoa(JSON.stringify({ sub })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
  };

  try {
    await clearSession();
    await saveSession({
      access_token: makeJwt("mob-seta-u1"),
      refresh_token: "",
      user: { id: "mob-seta-u1", email: "seta@mob.test" },
    });
    await saveCachedWorkspace({
      user_id: "mob-seta-u1",
      items: [{ id: "it-1", url: "https://example.com/1", title: "Old" }],
      folders: [],
      reminders: [],
    });
    await upsertCachedLinkItem({
      id: "it-1",
      url: "https://example.com/1",
      title: "Refreshed Title",
      image_url: "https://cdn.test/new-cover.webp",
    });
    const afterUpsert = await loadCachedWorkspace();
    assert.equal(afterUpsert.items[0].title, "Refreshed Title");
    assert.equal(afterUpsert.items[0].image_url, "https://cdn.test/new-cover.webp");

    let capturedReminderBody = null;
    const calledPaths = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      calledPaths.push(u);
      if (u.includes("/api/reminders/local-sync")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            ios_remote_push_active: false,
            max_slots: 64,
            total_active_rules: 1,
            notifications: [
              {
                reminder_id: "rem-1",
                item_id: "it-1",
                occurrence_at: new Date(Date.now() + 7200_000).toISOString(),
                schedule_type: "once",
                timezone: "Asia/Bangkok",
                title: "Refreshed Title",
                item_url: "https://example.com/1",
              },
            ],
            overdue: [],
            truncated: false,
          }),
        };
      }
      if (u.includes("/api/reminders/it-1") && init?.method === "PUT") {
        capturedReminderBody = JSON.parse(String(init.body));
        return { ok: true, status: 200, text: async () => JSON.stringify({ id: "rem-1", item_id: "it-1" }) };
      }
      return { ok: true, status: 200, text: async () => "{}" };
    };

    const remSaveRes = await saveReminder("it-1", {
      schedule_type: "every_n_days",
      remind_at: "2026-11-18T02:15:30.000Z",
      timezone: "Asia/Bangkok",
      repeat_every_days: 3,
    });
    assert.equal(remSaveRes.ok, true);
    assert.equal(capturedReminderBody?.remind_time, "09:15:30");
    assert.equal(capturedReminderBody?.timezone, "Asia/Bangkok");

    const syncRes = await syncRemindersFromServer();
    assert.equal(syncRes.fromLocalSync, true);
    assert.equal(syncRes.occurrences.length, 1);

    await registerPushDevice({ platform: "ios", delivery_mode: "remote", push_token: "ExponentPushToken[abc]" });
    assert.equal((await loadRegisteredPushDevice())?.push_token, "ExponentPushToken[abc]");

    calledPaths.length = 0;
    await logoutAccount();
    assert.ok(calledPaths.some((p) => p.includes("/api/devices/deactivate")), "logoutAccount must deactivate registered push device");
    assert.ok(calledPaths.some((p) => p.includes("/api/auth/logout")), "logoutAccount must call /api/auth/logout");
    assert.equal(await loadRegisteredPushDevice(), null);
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
    __setStorageBackendsForTests(null);
  }

  // 6. Source checks for UI/iOS guards
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

  const itemDetailSrc = fs.readFileSync(path.join(mobileRoot, "app/item/[id].tsx"), "utf8");
  assert.match(itemDetailSrc, /resolveMobileThumbUrl\(item\)/);
  assert.match(itemDetailSrc, /st !== "failed"/);
  assert.match(itemDetailSrc, /async function handleClearReminder[\s\S]{0,600}syncRemindersFromServer/);
  assert.match(itemDetailSrc, /KeyboardAvoidingView/);

  const homeSrc = fs.readFileSync(path.join(mobileRoot, "app/(tabs)/index.tsx"), "utf8");
  assert.match(homeSrc, /resolveMobileThumbUrl\(item\)/);
  assert.match(homeSrc, /โฟลเดอร์ของฉัน/);
  assert.match(homeSrc, /(?:ยังไม่ได้ดู|t\("filterUnviewed"\))/);
  assert.match(homeSrc, /KeyboardAvoidingView/);

  const tabsLayoutSrc = fs.readFileSync(path.join(mobileRoot, "app/(tabs)/_layout.tsx"), "utf8");
  assert.match(tabsLayoutSrc, /useSafeAreaInsets/);

  const profileSrc = fs.readFileSync(path.join(mobileRoot, "app/(tabs)/profile.tsx"), "utf8");
  assert.match(profileSrc, /Platform\.select\(\{\s*ios:\s*"Menlo"/);

  const rootLayoutSrc = fs.readFileSync(path.join(mobileRoot, "app/_layout.tsx"), "utf8");
  assert.match(rootLayoutSrc, /syncRemindersFromServer\(Array\.isArray\(ws\.reminders\)/);

  const entPath = path.join(mobileRoot, "ios/SharelyJustSaveIt/SharelyJustSaveIt.entitlements");
  if (fs.existsSync(entPath)) {
    const entSrc = fs.readFileSync(entPath, "utf8");
    assert.equal(entSrc.includes("aps-environment"), false, "SharelyJustSaveIt.entitlements must not include aps-environment for Free Apple ID builds");
  }
});

test("21. SHARE_AND_DISPLAY_ISSUES_SUMMARY parity: title/caption cleaning, feed link warning, album dedup, video resolver, and Android ACTION_SEND plugin", async () => {
  const {
    deriveVideoEmbedInfo,
    formatCardDisplayTitle,
    formatPostDetailTitleAndDesc,
    getPreviewMediaImages,
    getSocialPostLinkWarning,
    isGenericOrNoisyTitle,
    resolveAllowlistedDirectVideoUrl,
    resolveMobilePlayUrl,
    stripBalancedCaptionQuotes,
  } = await import("../itemHelpers.ts");
  const { previewLinkUrl, resolveItemVideo } = await import("../api.ts");

  // 1. (2.2 & 2.3) Clean generic/noisy titles, YouTube notification prefix, FB stats, and IG trailing `".`
  assert.equal(stripBalancedCaptionQuotes('"คาเฟ่เปิดใหม่ย่านอารีย์".'), "คาเฟ่เปิดใหม่ย่านอารีย์");
  assert.equal(isGenericOrNoisyTitle("Instagram", "instagram", "https://www.instagram.com/reel/ABC/"), true);
  assert.equal(isGenericOrNoisyTitle("Watch trending videos for you | TikTok", "tiktok", "https://www.tiktok.com/@a/video/1"), true);

  const ytFormatted = formatPostDetailTitleAndDesc({
    url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
    platform: "youtube",
    title: "(584) สรุปเทคนิคจัดโต๊ะทำงาน 2026 - YouTube",
    description: "คลิปสอนจัดโต๊ะทำงานสไตล์มินิมอล",
  });
  assert.equal(ytFormatted.displayTitle, "สรุปเทคนิคจัดโต๊ะทำงาน 2026");

  const igFormatted = formatPostDetailTitleAndDesc({
    url: "https://www.instagram.com/reel/DfzabQmDTBe/",
    platform: "instagram",
    title: "Instagram",
    description: '1,240 likes, 18 comments - bkkcafe on November 15, 2026: "ร้านกาแฟเปิดใหม่สุขุมวิท! มุมถ่ายรูปสวยมาก\nเปิดทุกวัน 08:00-17:00".',
  });
  assert.equal(igFormatted.displayTitle, "ร้านกาแฟเปิดใหม่สุขุมวิท!");
  assert.equal(igFormatted.displayDesc.endsWith('".'), false);

  const fbDupFormatted = formatPostDetailTitleAndDesc({
    url: "https://www.facebook.com/share/p/1CT7y7W7h3/",
    platform: "facebook",
    title: "1.2 หมื่น ยอดดู · 540 ความรู้สึก | แจกพิกัดที่เที่ยวหน้าหนาวเชียงใหม่ ครบจบในโพสต์เดียว | TravelTH | Facebook",
    description: "แจกพิกัดที่เที่ยวหน้าหนาวเชียงใหม่ ครบจบในโพสต์เดียว",
  });
  assert.equal(fbDupFormatted.displayTitle, "แจกพิกัดที่เที่ยวหน้าหนาวเชียงใหม่ ครบจบในโพสต์เดียว");
  assert.equal(formatCardDisplayTitle({ url: "https://x.com/u/status/1", title: "x.com", description: "อัปเดตข่าวเทคโนโลยีวันนี้!" }), "อัปเดตข่าวเทคโนโลยีวันนี้!");

  // 2. (1.2 & 1.4) Feed link warning & generic shared title scrubbing
  assert.ok(getSocialPostLinkWarning("https://www.instagram.com/"));
  assert.ok(getSocialPostLinkWarning("https://www.facebook.com/"));
  assert.ok(getSocialPostLinkWarning("https://www.tiktok.com/foryou"));
  assert.equal(getSocialPostLinkWarning("https://www.instagram.com/reel/DYowlO2v1ww/"), null);
  assert.equal(getSocialPostLinkWarning("https://www.facebook.com/share/p/1CT7y7W7h3/"), null);
  assert.equal(getSocialPostLinkWarning("https://vt.tiktok.com/ZS12345/"), null);

  const genericShared = extractSharedUrlFromIntent("Instagram https://www.instagram.com/reel/DYowlO2v1ww/");
  assert.equal(genericShared?.url, "https://www.instagram.com/reel/DYowlO2v1ww/");
  assert.equal(genericShared?.title, "", "Generic platform title in share text must be scrubbed to empty");

  // 3. (3.1, 3.3, 3.4) Multi-image album deduplication, uncropped replacement, and non-video FB post.php rejection
  const igSingleDedup = getPreviewMediaImages({
    media_items: [
      "https://scontent.cdninstagram.com/v/t51.29350-15/465001122_111_222_n.jpg?stp=c0.180.720.720a_dst-jpg_s640x640",
      "https://instagram.fbkk5-1.fna.fbcdn.net/v/t51.29350-15/465001122_111_222_n.jpg?stp=dst-jpg_e35_p1080x1080",
    ],
  });
  assert.equal(igSingleDedup.length, 1, "Same Meta asset across CDN hosts must deduplicate to 1 image");
  assert.equal(igSingleDedup[0].includes("stp=c0.180"), false, "Uncropped Meta image must replace cropped og:image");

  const legacyWebpDedup = getPreviewMediaImages({
    media_items: [
      "https://pnqjamwhgzqzvpiytcln.supabase.co/storage/v1/object/public/thumbnails/a1b2c3d4e5f600112233.webp",
      "https://scontent.cdninstagram.com/v/t51.2885-15/999_111_222_n.jpg?stp=c0.120.640.640_s640x640",
      "https://lookaside.fbsbx.com/lookaside/crawler/media/?media_id=123",
    ],
  });
  assert.equal(legacyWebpDedup.length, 1, "Legacy cropped s640x640 and lookaside duplicates behind .webp cover must be filtered");

  const fbAlbumVideoInfo = deriveVideoEmbedInfo({
    url: "https://www.facebook.com/share/p/1CT7y7W7h3/",
    platform: "facebook",
    content_type: "post",
    embed_url: "https://www.facebook.com/plugins/post.php?href=https%3A%2F%2Fwww.facebook.com%2Fshare%2Fp%2F1CT7y7W7h3%2F",
  });
  assert.equal(fbAlbumVideoInfo.embedUrl, null, "Facebook plugins/post.php photo album must not be treated as playable video");

  // 4. (4.1 & 4.2) IG /reels/ & direct .mp4 video resolver
  const igReelsVideoInfo = deriveVideoEmbedInfo({
    url: "https://www.instagram.com/reels/DYowlO2v1ww/",
    platform: "instagram",
    content_type: "video",
  });
  assert.equal(igReelsVideoInfo.embedUrl, "https://www.instagram.com/reel/DYowlO2v1ww/embed");
  assert.equal(igReelsVideoInfo.isVertical, true);
  assert.equal(
    resolveAllowlistedDirectVideoUrl("https://scontent.cdninstagram.com/v/t66.30100-16/reel.mp4"),
    "https://scontent.cdninstagram.com/v/t66.30100-16/reel.mp4",
  );
  assert.equal(resolveAllowlistedDirectVideoUrl("https://evil.example.com/reel.mp4"), null);

  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/api/items/it-reel-1/video")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            item_id: "it-reel-1",
            video_url: "https://scontent.cdninstagram.com/v/t66.30100-16/1000_n.mp4",
          }),
        };
      }
      if (u.includes("/api/preview")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            url: "https://www.instagram.com/p/DfwmFqjEuGf/",
            title: "อัลบั้มคาเฟ่เชียงใหม่",
            platform: "instagram",
            media_items: ["https://cdn.test/1.jpg", "https://cdn.test/2.jpg"],
          }),
        };
      }
      return { ok: true, status: 200, text: async () => "{}" };
    };
    const vidRes = await resolveItemVideo("it-reel-1");
    assert.equal(vidRes.ok, true);
    assert.equal(vidRes.data?.video_url, "https://scontent.cdninstagram.com/v/t66.30100-16/1000_n.mp4");

    const pvRes = await previewLinkUrl("https://www.instagram.com/p/DfwmFqjEuGf/");
    assert.equal(pvRes.ok, true);
    assert.equal(pvRes.data?.media_items?.length, 2);
  } finally {
    globalThis.fetch = origFetch;
  }

  // 5. Android Share Intent Config Plugin verification
  const { createRequire } = await import("node:module");
  const req = createRequire(import.meta.url);
  const pluginMod = req("../../plugins/withAndroidShareIntent.js");
  const sampleMainActivity = `package com.woraset.justsaveit
import android.os.Bundle
import com.facebook.react.ReactActivity

class MainActivity : ReactActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(null)
  }
}
`;
  const injected = pluginMod.injectAndroidShareIntentIntoKotlin(sampleMainActivity);
  assert.ok(injected.includes("intent = rewriteShareSendIntent(intent)"));
  assert.ok(injected.includes("android.content.Intent.ACTION_SEND"));
  assert.ok(injected.includes('Uri.parse("sharely://share")'));
  assert.equal(
    pluginMod.injectAndroidShareIntentIntoKotlin(injected),
    injected,
    "Android share intent injection must be idempotent",
  );

  // 6. Mobile Error 153 fix (resolveMobilePlayUrl) & always-visible Folder selector + inline creation in Quick Save
  assert.equal(
    resolveMobilePlayUrl(
      { url: "https://youtu.be/oGllKRE1oFA" },
      "https://www.youtube.com/embed/oGllKRE1oFA?feature=oembed",
    ),
    "https://www.youtube.com/watch?v=oGllKRE1oFA",
    "YouTube embed URL must convert to watch?v= when opened in SFSafariViewController to prevent Error 153",
  );
  assert.equal(
    resolveMobilePlayUrl(
      { url: "https://www.youtube.com/shorts/dQw4w9WgXcQ" },
      "https://www.youtube.com/embed/dQw4w9WgXcQ",
    ),
    "https://www.youtube.com/shorts/dQw4w9WgXcQ",
  );
  assert.equal(
    resolveMobilePlayUrl(
      { url: "https://vimeo.com/123456" },
      "https://player.vimeo.com/video/123456",
    ),
    "https://vimeo.com/123456",
  );
  assert.equal(
    resolveMobilePlayUrl(
      { url: "https://www.instagram.com/reels/DYowlO2v1ww/" },
      "https://www.instagram.com/reel/DYowlO2v1ww/embed",
      "https://scontent.cdninstagram.com/v/t66.30100-16/1000_n.mp4",
    ),
    "https://scontent.cdninstagram.com/v/t66.30100-16/1000_n.mp4",
  );
  assert.equal(
    resolveMobilePlayUrl(
      { url: "https://www.instagram.com/reels/DfzqfsjyQkb/" },
      "https://www.instagram.com/reel/DfzqfsjyQkb/embed",
      null,
    ),
    "https://www.instagram.com/reels/DfzqfsjyQkb/",
  );
  assert.equal(
    resolveMobilePlayUrl(
      { url: "https://www.tiktok.com/@creator/video/7703529186639547656" },
      "https://www.tiktok.com/embed/v2/7703529186639547656",
    ),
    "https://www.tiktok.com/player/v1/7703529186639547656?autoplay=1&music_info=0&description=0&rel=0",
  );

  const fs = await import("node:fs");
  const indexSrc = fs.readFileSync(new URL("../../app/(tabs)/index.tsx", import.meta.url), "utf8");
  assert.equal(indexSrc.includes("folders.length > 0 ?"), false, "Quick Save folder section must remain visible when 0 folders exist");
  assert.ok(indexSrc.includes("+ สร้างโฟลเดอร์ใหม่"));
  assert.ok(indexSrc.includes("handleInlineCreateFolder"));

  // 7. EXPO_PUBLIC_API_BASE_URL override (for local LAN backend testing) with safe Render fallback
  const prevEnvBase = process.env.EXPO_PUBLIC_API_BASE_URL;
  try {
    process.env.EXPO_PUBLIC_API_BASE_URL = "http://10.44.163.236:8000/";
    const apiLocalMod = await import(`../api.ts?case=local_${Date.now()}`);
    assert.equal(apiLocalMod.API_BASE, "http://10.44.163.236:8000");

    delete process.env.EXPO_PUBLIC_API_BASE_URL;
    const apiDefaultMod = await import(`../api.ts?case=default_${Date.now()}`);
    assert.equal(apiDefaultMod.API_BASE, "https://just-save-it-api.onrender.com");
  } finally {
    if (prevEnvBase === undefined) delete process.env.EXPO_PUBLIC_API_BASE_URL;
    else process.env.EXPO_PUBLIC_API_BASE_URL = prevEnvBase;
  }

  // 8. Profiles/pages saveable & non-video YT post / TT photo contentType classification
  const { inferMobileContentType, isPlayableVideoEmbed } = await import("../itemHelpers.ts");
  assert.equal(getSocialPostLinkWarning("https://www.facebook.com/Google"), null);
  assert.equal(getSocialPostLinkWarning("https://www.facebook.com/profile.php?id=1000123456"), null);
  assert.equal(getSocialPostLinkWarning("https://www.instagram.com/instagram/"), null);
  assert.equal(getSocialPostLinkWarning("https://www.tiktok.com/@tiktok"), null);
  assert.ok(getSocialPostLinkWarning("https://www.facebook.com/watch"));
  assert.ok(getSocialPostLinkWarning("https://www.instagram.com/explore/"));

  assert.equal(inferMobileContentType({ url: "https://www.youtube.com/post/Ugkx123", platform: "youtube" }), "social");
  assert.equal(inferMobileContentType({ url: "https://www.youtube.com/@Google", platform: "youtube" }), "social");
  assert.equal(inferMobileContentType({ url: "https://www.youtube.com/@Google/shorts", platform: "youtube" }), "social");
  assert.equal(inferMobileContentType({ url: "https://www.youtube.com/shorts/AbCdEf12345", platform: "youtube" }), "video");
  assert.equal(inferMobileContentType({ url: "https://www.tiktok.com/@creator/photo/738811", platform: "tiktok" }), "social");
  assert.equal(
    inferMobileContentType({
      url: "https://vt.tiktok.com/ZSr999/",
      canonical_url: "https://www.tiktok.com/@creator/photo/738811",
      content_type: "post",
      platform: "tiktok",
    }),
    "social",
  );
  assert.equal(
    isPlayableVideoEmbed("https://www.tiktok.com/embed/v2/738811", {
      url: "https://vt.tiktok.com/ZSr999/",
      canonical_url: "https://www.tiktok.com/@creator/photo/738811",
    }),
    false,
  );
  assert.equal(inferMobileContentType({ url: "https://www.tiktok.com/@creator", platform: "tiktok" }), "social");
  assert.equal(inferMobileContentType({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", platform: "youtube" }), "video");

  const mobFbProf = formatPostDetailTitleAndDesc({
    url: "https://www.facebook.com/Google",
    platform: "facebook",
    title: "Google",
    description: "Google. 29M likes · 100K talking about this. Organizing the world's information.",
  });
  assert.equal(mobFbProf.displayTitle, "Google");
  assert.equal(mobFbProf.displayDesc, "Organizing the world's information.");

  const mobIgProf = formatPostDetailTitleAndDesc({
    url: "https://www.instagram.com/travel_th/",
    platform: "instagram",
    title: "Travel TH (@travel_th) • รูปและวิดีโอ Instagram",
    description: "ผู้ติดตาม 120K คน, กำลังติดตาม 50 คน, 310 โพสต์ - ดูรูปภาพและวิดีโอบน Instagram จาก Travel TH (@travel_th)",
  });
  assert.equal(mobIgProf.displayTitle, "Travel TH (@travel_th)");
  assert.equal(mobIgProf.displayDesc, "ผู้ติดตาม 120K คน, กำลังติดตาม 50 คน, 310 โพสต์");

  assert.equal(
    formatCardDisplayTitle({
      url: "https://www.tiktok.com/@creator",
      platform: "tiktok",
      title: "Cafe Guide TH (@creator)",
      description: "Daily coffee & cafe reviews in Thailand for fellow coffee lovers",
    }),
    "Cafe Guide TH (@creator)",
  );
});

test("Sherlink Figma: saveAiConfig/loadAiConfig clearing on clearSession and Discord buildMobileInvitePayload", async () => {
  const {
    clearSession,
    loadAiConfig,
    saveAiConfig,
    saveSession,
    __setStorageBackendsForTests,
  } = await import("../storage.ts");
  const { API_BASE, buildMobileInvitePayload, resolveFolderCoverUrl } = await import("../api.ts");

  const stdMem = new Map();
  const secMem = new Map();
  __setStorageBackendsForTests({
    standard: {
      getItem: async (k) => (stdMem.has(k) ? stdMem.get(k) : null),
      setItem: async (k, v) => {
        stdMem.set(k, String(v));
      },
      removeItem: async (k) => {
        stdMem.delete(k);
      },
    },
    secure: {
      getItem: async (k) => (secMem.has(k) ? secMem.get(k) : null),
      setItem: async (k, v) => {
        secMem.set(k, String(v));
      },
      removeItem: async (k) => {
        secMem.delete(k);
      },
    },
  });

  try {
    await clearSession();
    await saveAiConfig({
      provider: "byok",
      vendor: "openai",
      model: "gpt-4o-mini",
      base_url: "https://api.openai.com/v1",
      api_key: "sk-test-mobile-secret",
    });

    const loaded = await loadAiConfig();
    assert.equal(loaded.provider, "byok");
    assert.equal(loaded.vendor, "openai");
    assert.equal(loaded.model, "gpt-4o-mini");
    assert.equal(loaded.base_url, "https://api.openai.com/v1");
    assert.equal(loaded.api_key, "sk-test-mobile-secret");

    await clearSession();
    const afterClear = await loadAiConfig();
    assert.equal(afterClear.provider, "built-in");
    assert.equal(afterClear.api_key, "");
    assert.equal(afterClear.base_url, "");

    // Direct cross-account switch via saveSession() must also wipe previous user's BYOK key (CHRIS H-2)
    await saveSession({
      access_token: "tok-a",
      refresh_token: "ref-a",
      user: { id: "uid-user-a", email: "a@sherlink.app" },
    });
    await saveAiConfig({
      provider: "byok",
      vendor: "openai",
      model: "gpt-4o-mini",
      base_url: "https://api.openai.com/v1",
      api_key: "sk-user-a-secret",
    });
    await saveSession({
      access_token: "tok-b",
      refresh_token: "ref-b",
      user: { id: "uid-user-b", email: "b@sherlink.app" },
    });
    const afterSwitch = await loadAiConfig();
    assert.equal(afterSwitch.provider, "built-in");
    assert.equal(afterSwitch.api_key, "");
  } finally {
    await clearSession();
    __setStorageBackendsForTests(null);
  }

  assert.equal(resolveFolderCoverUrl("/local-media/thumbnails/abc.webp"), `${API_BASE}/local-media/thumbnails/abc.webp`);
  assert.equal(resolveFolderCoverUrl("./assets/covers/coffee.png"), "https://just-save-it-web.onrender.com/assets/covers/coffee.png");
  assert.equal(resolveFolderCoverUrl("javascript:alert(1)"), "");

  assert.deepEqual(buildMobileInvitePayload("viewer"), {
    role: "viewer",
    expires_in_days: 7,
  });
  assert.deepEqual(buildMobileInvitePayload("editor"), {
    role: "editor",
    expires_in_days: 7,
  });
  assert.deepEqual(
    buildMobileInvitePayload({
      role: "viewer",
      expires_in_minutes: 30,
      max_uses: 5,
    }),
    {
      role: "viewer",
      expires_in_minutes: 30,
      max_uses: 5,
    },
  );
  assert.deepEqual(
    buildMobileInvitePayload({
      role: "editor",
      never_expires: true,
    }),
    {
      role: "editor",
      never_expires: true,
    },
  );
  assert.deepEqual(
    buildMobileInvitePayload({
      role: "editor",
      never_expires: false,
      expires_in_days: 1,
      max_uses: null,
    }),
    {
      role: "editor",
      expires_in_days: 1,
    },
  );
});

test("23. Sherlink Figma 1:1 Mobile UI: rasterized assets, theme presets, and zero legacy #880808 chrome", async () => {
  const {
    APPEARANCE_MODE_OPTIONS,
    FIGMA_INK,
    FIGMA_INK_DARK,
    getFigmaTheme,
    resolveIsDarkMode,
  } = await import("../figmaTheme.ts");
  assert.equal(getFigmaTheme("sharely").accent, "#C72D2D");
  assert.equal(getFigmaTheme("unknown").accent, "#C72D2D");
  assert.deepEqual(
    APPEARANCE_MODE_OPTIONS.map((o) => o.id),
    ["light", "dark"],
  );
  assert.deepEqual(Object.keys(FIGMA_INK_DARK).sort(), Object.keys(FIGMA_INK).sort());
  assert.equal(FIGMA_INK_DARK.bgApp, "#111318");
  assert.equal(FIGMA_INK_DARK.bgCard, "#1A1E28");
  assert.equal(resolveIsDarkMode("dark", "light"), true);
  assert.equal(resolveIsDarkMode("light", "dark"), false);

  const testDir = dirname(fileURLToPath(import.meta.url));
  const figmaDir = resolve(testDir, "../../assets/figma");
  const expectedAssets = [
    "cherry-selected.png",
    "cherry-unselected.png",
    "google-logo.png",
    "home-cherry-mascot.png",
    "login-cherry-illustration.png",
    "login-lavender-wave.png",
    "login-red-corner.png",
    "login-wordmark-accent.png",
  ];
  for (const fn of expectedAssets) {
    assert.equal(existsSync(resolve(figmaDir, fn)), true, `Expected rasterized Figma asset mobile/assets/figma/${fn}`);
  }

  for (const rel of ["../../app/_layout.tsx", "../../app/login.tsx"]) {
    const src = readFileSync(resolve(testDir, rel), "utf8");
    assert.equal(src.includes("#880808"), false, `Legacy maroon #880808 must not remain in ${rel}`);
  }
});

test("24. Round 3 CHRIS fixes: saveAiConfig race vs clearSession, CSV formula injection + BOM + cap, deleteFolder API, and quota parsing", async () => {
  const kv = new Map();
  const delayedBackend = {
    async getItem(k) {
      await new Promise((r) => setTimeout(r, 8));
      return kv.has(k) ? kv.get(k) : null;
    },
    async setItem(k, v) {
      await new Promise((r) => setTimeout(r, 15));
      kv.set(k, v);
    },
    async removeItem(k) {
      await new Promise((r) => setTimeout(r, 8));
      kv.delete(k);
    },
  };
  __setStorageBackendsForTests({ standard: delayedBackend, secure: delayedBackend });
  try {
    await saveSession({
      access_token: "tok-race-a",
      refresh_token: "ref-race-a",
      user: { id: "uid-race-a", email: "race@sherlink.app" },
    });
    const savePromise = saveAiConfig({
      provider: "byok",
      vendor: "openai",
      model: "gpt-4o-mini",
      base_url: "https://api.openai.com/v1",
      api_key: "sk-must-not-leak-after-clear",
    });
    await clearSession();
    await savePromise;
    const postClearAi = await loadAiConfig();
    assert.equal(postClearAi.api_key, "", "Stale saveAiConfig racing against clearSession must not leak BYOK key");
  } finally {
    await clearSession();
    __setStorageBackendsForTests(null);
  }

  assert.equal(csvCell("=CMD()"), "'=CMD()");
  assert.equal(csvCell("+1+2"), "'+1+2");
  assert.equal(csvCell("-2+3"), "'-2+3");
  assert.equal(csvCell("@SUM(A1)"), "'@SUM(A1)");
  const csvRes = buildBoundedCsvExport(
    [
      { id: "1", url: "https://example.com/1", title: "=1+1", note: "สวัสดี", tags: ["a", "b"], is_favorite: true },
      { id: "2", url: "https://example.com/2", title: "Second", note: "x".repeat(300) },
    ],
    220,
  );
  assert.equal(csvRes.csv.startsWith("\uFEFFtitle,url,"), true);
  assert.ok(csvRes.csv.includes("'=1+1"));
  assert.equal(csvRes.truncated, true);
  assert.equal(csvRes.exportedCount, 1);
  assert.equal(csvRes.totalCount, 2);

  const { deleteFolder } = await import("../api.ts");
  const origFetch = globalThis.fetch;
  let delUrl = "";
  let delMethod = "";
  try {
    globalThis.fetch = async (url, init) => {
      delUrl = String(url);
      delMethod = String(init?.method || "GET");
      return { ok: true, status: 200, text: async () => "{}" };
    };
    const delRes = await deleteFolder("fld-99");
    assert.equal(delRes.ok, true);
    assert.equal(delMethod, "DELETE");
    assert.match(delUrl, /\/api\/folders\/fld-99$/);
  } finally {
    globalThis.fetch = origFetch;
  }

  const testDir = dirname(fileURLToPath(import.meta.url));
  const aiSrc = readFileSync(resolve(testDir, "../../app/(tabs)/ai.tsx"), "utf8");
  assert.match(aiSrc, /meRes\?\.data\?\.ai_quota/);
  assert.match(aiSrc, /runGuardedBusyAction/);
  const notifSrc = readFileSync(resolve(testDir, "../notifications.ts"), "utf8");
  assert.equal(notifSrc.includes("Sharely"), false, "notifications.ts must use Sherlink branding");
});

test("25. Round 4 CHRIS fixes: loadAiConfig/summarize/testAiConnection auth-transition fence, folders non-owner edit gate, and computeFolderShareState", async () => {
  const { computeFolderShareState, summarizeLinkItem, testAiConnection } = await import("../api.ts");
  const kv = new Map();
  const delayedBackend = {
    async getItem(k) {
      await new Promise((r) => setTimeout(r, 15));
      return kv.has(k) ? kv.get(k) : null;
    },
    async setItem(k, v) {
      await new Promise((r) => setTimeout(r, 5));
      kv.set(k, v);
    },
    async removeItem(k) {
      await new Promise((r) => setTimeout(r, 5));
      kv.delete(k);
    },
  };
  const origFetch = globalThis.fetch;
  let fetchCount = 0;
  __setStorageBackendsForTests({ standard: delayedBackend, secure: delayedBackend });
  try {
    await saveSession({
      access_token: "tok-r4-a",
      refresh_token: "ref-r4-a",
      user: { id: "uid-r4-a", email: "r4a@sherlink.app" },
    });
    await saveAiConfig({
      provider: "byok",
      vendor: "openai",
      model: "gpt-4o-mini",
      base_url: "https://api.openai.com/v1",
      api_key: "sk-secret-r4",
    });

    // M-1a: loadAiConfig raced by clearSession must fail closed with empty key
    const loadPromise = loadAiConfig();
    await clearSession();
    const racedCfg = await loadPromise;
    assert.equal(racedCfg.api_key, "", "loadAiConfig raced by clearSession must never leak BYOK key");

    // Seed session + BYOK again, then race summarizeLinkItem / testAiConnection against clearSession
    await saveSession({
      access_token: "tok-r4-a2",
      refresh_token: "ref-r4-a2",
      user: { id: "uid-r4-a2", email: "r4a2@sherlink.app" },
    });
    await saveAiConfig({
      provider: "byok",
      vendor: "openai",
      model: "gpt-4o-mini",
      base_url: "https://api.openai.com/v1",
      api_key: "sk-secret-r4-2",
    });
    globalThis.fetch = async () => {
      fetchCount += 1;
      return { ok: true, status: 200, text: async () => "{}" };
    };
    const sumPromise = summarizeLinkItem("itm-r4-1", false);
    const testPromise = testAiConnection();
    await clearSession();
    const [sumRes, testRes] = await Promise.all([sumPromise, testPromise]);
    assert.equal(sumRes.ok, false);
    assert.equal(sumRes.status, 401);
    assert.equal(testRes.ok, false);
    assert.equal(testRes.status, 401);
    assert.equal(fetchCount, 0, "Stale summarizeLinkItem/testAiConnection after auth change must not send HTTP fetch");
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
    __setStorageBackendsForTests(null);
  }

  // M-2: folders.tsx must hide edit button & guard openEditModal for shared folders
  const testDir = dirname(fileURLToPath(import.meta.url));
  const foldersSrc = readFileSync(resolve(testDir, "../../app/(tabs)/folders.tsx"), "utf8");
  assert.match(foldersSrc, /if\s*\(card\.isVirtual\s*\|\|\s*card\.isShared\)\s*return;/);
  assert.match(foldersSrc, /!item\.isVirtual\s*&&\s*!item\.isShared/);

  // M-3: computeFolderShareState accurate for non-owner peers, owner, explicit owner row, and cold-load null
  assert.deepEqual(
    computeFolderShareState({
      isVirtualInbox: false,
      folder: { owner_id: "alice", role: "editor" },
      members: [{ user_id: "bob", role: "editor" }],
      ownerId: "alice",
      callerRole: "editor",
      selfUserId: "bob",
    }),
    { isOwner: false, sharedPeerCount: 1, hasExplicitOwnerRow: false },
  );
  assert.deepEqual(
    computeFolderShareState({
      isVirtualInbox: false,
      folder: { owner_id: "alice", role: "viewer" },
      members: [
        { user_id: "bob", role: "editor" },
        { user_id: "carol", role: "viewer" },
      ],
      ownerId: "alice",
      callerRole: "viewer",
      selfUserId: "bob",
    }),
    { isOwner: false, sharedPeerCount: 2, hasExplicitOwnerRow: false },
  );
  assert.deepEqual(
    computeFolderShareState({
      isVirtualInbox: false,
      folder: null,
      members: [],
      ownerId: "",
      callerRole: "",
      selfUserId: "bob",
    }),
    { isOwner: false, sharedPeerCount: 0, hasExplicitOwnerRow: false },
  );
  assert.deepEqual(
    computeFolderShareState({
      isVirtualInbox: false,
      folder: { owner_id: "alice", role: "owner" },
      members: [
        { user_id: "alice", role: "owner" },
        { user_id: "bob", role: "editor" },
      ],
      ownerId: "alice",
      callerRole: "owner",
      selfUserId: "alice",
    }),
    { isOwner: true, sharedPeerCount: 1, hasExplicitOwnerRow: true },
  );
  assert.deepEqual(
    computeFolderShareState({
      isVirtualInbox: false,
      folder: { owner_id: "alice", role: "owner" },
      members: [],
      ownerId: "alice",
      callerRole: "owner",
      selfUserId: "alice",
    }),
    { isOwner: true, sharedPeerCount: 0, hasExplicitOwnerRow: false },
  );
});

test("26. Sherlink Mobile P0+P1 Parity: calendar/time helpers, full description resolver, member/feedback APIs, and UI confirm guards", async () => {
  const {
    buildCustomReminderDate,
    buildMobileMonthCalendar,
    resolveOriginalDescription,
    shiftYearMonth,
  } = await import("../itemHelpers.ts");
  const { removeFolderMember, submitBetaFeedback, updateFolderMemberRole } = await import("../api.ts");

  // 1. resolveOriginalDescription picks fuller description like Web links.js
  assert.equal(
    resolveOriginalDescription({
      url: "https://example.com/p/1",
      title: "Short Cafe",
      description: "Short Cafe",
    }),
    "Short Cafe",
  );
  assert.equal(
    resolveOriginalDescription({
      url: "https://www.youtube.com/watch?v=abc123def45",
      title: "Coffee V60 Guide",
      description: "Full chapters 00:00 Intro 02:00 Pouring",
    }),
    "Full chapters 00:00 Intro 02:00 Pouring",
  );

  // 2. shiftYearMonth, buildMobileMonthCalendar & buildCustomReminderDate
  assert.equal(shiftYearMonth("2026-12", 1), "2027-01");
  assert.equal(shiftYearMonth("2027-01", -1), "2026-12");
  const feb2024 = buildMobileMonthCalendar("2024-02", new Date(2024, 1, 15, 10, 0, 0));
  assert.equal(feb2024.monthLabel, "กุมภาพันธ์ 2567");
  assert.equal(feb2024.days.length, 29);
  assert.equal(feb2024.days[13].isPast, true);
  assert.equal(feb2024.days[14].isToday, true);
  assert.equal(feb2024.days[14].isPast, false);
  const validDt = buildCustomReminderDate("2027-03", 15, 20, 30);
  assert.ok(validDt instanceof Date);
  assert.equal(validDt.getFullYear(), 2027);
  assert.equal(validDt.getMonth(), 2);
  assert.equal(validDt.getDate(), 15);
  assert.equal(validDt.getHours(), 20);
  assert.equal(validDt.getMinutes(), 30);
  assert.equal(buildCustomReminderDate("2026-02", 30, 12, 0), null, "Must reject Feb 30");

  // 3. HTTP contracts for updateFolderMemberRole, removeFolderMember & submitBetaFeedback
  const calls = [];
  const origFetch = globalThis.fetch;
  try {
    await saveSession({
      access_token: "tok-p1-api",
      refresh_token: "ref-p1-api",
      user: { id: "uid-p1", email: "p1@sherlink.app" },
    });
    globalThis.fetch = async (url, init) => {
      calls.push({
        url: String(url),
        method: String(init?.method || "GET"),
        body: init?.body ? JSON.parse(String(init.body)) : null,
      });
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    };

    const roleRes = await updateFolderMemberRole("fld-1", "mem-2", "editor");
    assert.equal(roleRes.ok, true);
    assert.equal(calls[0].method, "PATCH");
    assert.match(calls[0].url, /\/api\/folders\/fld-1\/members\/mem-2$/);
    assert.deepEqual(calls[0].body, { role: "editor" });

    const delRes = await removeFolderMember("fld-1", "mem-2");
    assert.equal(delRes.ok, true);
    assert.equal(calls[1].method, "DELETE");
    assert.match(calls[1].url, /\/api\/folders\/fld-1\/members\/mem-2$/);

    const shortFb = await submitBetaFeedback({ topic: "ab", detail: "" });
    assert.equal(shortFb.ok, false);
    assert.equal(shortFb.status, 400);
    assert.equal(calls.length, 2, "Must validate >=3 chars before fetch");

    const fbRes = await submitBetaFeedback({
      topic: "UI Bug",
      detail: "Button clipped on small screen",
      contactEmail: "p1@sherlink.app",
    });
    assert.equal(fbRes.ok, true);
    assert.equal(calls[2].method, "POST");
    assert.match(calls[2].url, /\/api\/feedback$/);
    assert.equal(calls[2].body.allow_contact, true);
    assert.match(calls[2].body.message, /UI Bug/);
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }

  // 4. Static screen wiring assertions
  const testDir = dirname(fileURLToPath(import.meta.url));
  const detailSrc = readFileSync(resolve(testDir, "../../app/item/[id].tsx"), "utf8");
  assert.match(detailSrc, /ยืนยันการสรุปด้วย AI/);
  assert.match(detailSrc, /buildMobileMonthCalendar/);
  assert.match(detailSrc, /handleSaveCustomReminder/);
  assert.ok(
    detailSrc.indexOf("คำอธิบายจากโพสต์ต้นฉบับ") < detailSrc.indexOf("โน้ตของฉัน"),
    "Detail screen must render Description above Note",
  );

  const folderSrc = readFileSync(resolve(testDir, "../../app/folder/[id].tsx"), "utf8");
  assert.match(folderSrc, /updateFolderMemberRole/);
  assert.match(folderSrc, /removeFolderMember/);
  assert.match(folderSrc, /นำออกจากโฟลเดอร์/);
  assert.match(folderSrc, /addToFolderId=/);

  const indexSrc = readFileSync(resolve(testDir, "../../app/(tabs)/index.tsx"), "utf8");
  assert.match(indexSrc, /QUICK_SAVE_TAGS/);
  assert.match(indexSrc, /saveReminderPreset/);
  assert.match(indexSrc, /addToFolderId/);

  const profileSrc = readFileSync(resolve(testDir, "../../app/(tabs)/profile.tsx"), "utf8");
  assert.match(profileSrc, /ออกจากระบบใช่ไหม\?/);
  assert.match(profileSrc, /sendPasswordResetEmail/);
  assert.match(profileSrc, /submitBetaFeedback/);
  assert.match(profileSrc, /exportFolderId/);
});

test("27. Round 6 fixes: reminder cache sync on save/local-sync/delete, social description cleanup, and UI guards", async () => {
  const { resolveOriginalDescription } = await import("../itemHelpers.ts");
  const { deleteReminder, saveReminder, syncRemindersFromServer } = await import("../api.ts");
  const {
    __setStorageBackendsForTests,
    clearSession,
    loadCachedWorkspace,
    saveCachedWorkspace,
    saveSession,
  } = await import("../storage.ts");

  // 1) resolveOriginalDescription strips IG stats noise while preserving YouTube description
  const igDesc = resolveOriginalDescription({
    url: "https://www.instagram.com/p/C8test/",
    platform: "Instagram",
    title: "Hidden Gem",
    description: '842 likes, 12 comments - foodie_bkk on November 10, 2026: "Matcha latte review in Silom".',
  });
  assert.doesNotMatch(igDesc, /842 likes, 12 comments/);
  assert.match(igDesc, /Matcha latte review in Silom/);

  const ytDesc = resolveOriginalDescription({
    url: "https://www.youtube.com/watch?v=abc123def45",
    platform: "YouTube",
    title: "Guide",
    description: "Full chapters 00:00 Intro 02:15 Recipe",
  });
  assert.equal(ytDesc, "Full chapters 00:00 Intro 02:15 Recipe");

  // 2) saveReminder / syncRemindersFromServer (non-truncated + truncated) / deleteReminder update cached reminders
  const mem = new Map();
  const memBackend = {
    getItem: async (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: async (k, v) => { mem.set(k, String(v)); },
    removeItem: async (k) => { mem.delete(k); },
  };
  __setStorageBackendsForTests({ standard: memBackend, secure: memBackend });
  const origFetch = globalThis.fetch;
  const makeJwt = (sub) => {
    const body = btoa(JSON.stringify({ sub })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
  };
  let localSyncPayload = null;

  try {
    await clearSession();
    await saveSession({
      access_token: makeJwt("mob-r6-u1"),
      refresh_token: "",
      user: { id: "mob-r6-u1", email: "r6@sherlink.app" },
    });
    await saveCachedWorkspace({
      user_id: "mob-r6-u1",
      items: [{ id: "it-1", url: "https://example.com/1", title: "One" }],
      folders: [],
      reminders: [{ id: "rem-old", item_id: "it-old", remind_at: new Date(Date.now() + 9000_000).toISOString() }],
    });

    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.includes("/api/reminders/local-sync")) {
        return { ok: true, status: 200, text: async () => JSON.stringify(localSyncPayload) };
      }
      if (u.includes("/api/reminders/it-1") && init?.method === "PUT") {
        const body = JSON.parse(String(init.body || "{}"));
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ id: "rem-1", item_id: "it-1", remind_at: body.remind_at, is_enabled: true }),
        };
      }
      if (u.includes("/api/reminders/it-1") && init?.method === "DELETE") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ deleted: true }) };
      }
      return { ok: true, status: 200, text: async () => "{}" };
    };

    const futureIso1 = new Date(Date.now() + 3600_000).toISOString();
    const saveRes = await saveReminder("it-1", { schedule_type: "once", remind_at: futureIso1 });
    assert.equal(saveRes.ok, true);
    let cached = await loadCachedWorkspace();
    assert.ok(cached.reminders.some((r) => r.item_id === "it-1"), "saveReminder must upsert into cached reminders");

    // Non-truncated local-sync replaces list & deduplicates earliest occurrence per item_id
    const tEarly = new Date(Date.now() + 7200_000).toISOString();
    const tLate = new Date(Date.now() + 14400_000).toISOString();
    localSyncPayload = {
      ios_remote_push_active: false,
      max_slots: 64,
      total_active_rules: 1,
      notifications: [
        { reminder_id: "rem-sync-1", item_id: "it-sync-1", occurrence_at: tLate, schedule_type: "every_n_days", repeat_every_days: 3, title: "Sync Item" },
        { reminder_id: "rem-sync-1", item_id: "it-sync-1", occurrence_at: tEarly, schedule_type: "every_n_days", repeat_every_days: 3, title: "Sync Item" },
      ],
      overdue: [],
      truncated: false,
    };
    const syncFull = await syncRemindersFromServer();
    assert.equal(syncFull.reminders.length, 1);
    assert.equal(syncFull.reminders[0].remind_at, tEarly);
    cached = await loadCachedWorkspace();
    assert.equal(cached.reminders.length, 1);
    assert.equal(cached.reminders[0].item_id, "it-sync-1");

    // Truncated local-sync merges instead of wiping existing cached items not in batch
    const tExtra = new Date(Date.now() + 10800_000).toISOString();
    localSyncPayload = {
      ios_remote_push_active: false,
      max_slots: 64,
      total_active_rules: 2,
      notifications: [
        { reminder_id: "rem-1", item_id: "it-1", occurrence_at: tExtra, schedule_type: "once", title: "Extra" },
      ],
      overdue: [],
      truncated: true,
    };
    await syncRemindersFromServer();
    cached = await loadCachedWorkspace();
    assert.ok(cached.reminders.some((r) => r.item_id === "it-sync-1"), "truncated local-sync must preserve unrelated reminders");
    assert.ok(cached.reminders.some((r) => r.item_id === "it-1"), "truncated local-sync must merge incoming reminders");

    const delRes = await deleteReminder("it-1");
    assert.equal(delRes.ok, true);
    cached = await loadCachedWorkspace();
    assert.equal(cached.reminders.some((r) => r.item_id === "it-1"), false, "deleteReminder must remove item from cache");
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
    __setStorageBackendsForTests(null);
  }

  // 3) Static source assertions for Round 6 mobile UI fixes
  const testDir = dirname(fileURLToPath(import.meta.url));
  const detailSrc = readFileSync(resolve(testDir, "../../app/item/[id].tsx"), "utf8");
  assert.match(detailSrc, /function handleShiftReminderMonth/);
  assert.match(detailSrc, /actionSeqRef\.current \+= 1[\s\S]{0,80}setVideoLoading\(false\)/);
  assert.match(detailSrc, /activeIdRef\.current !== targetId/);

  const indexSrc = readFileSync(resolve(testDir, "../../app/(tabs)/index.tsx"), "utf8");
  assert.match(indexSrc, /function closeQuickSaveModal\(\)[\s\S]{0,80}saveSeqRef\.current \+= 1/);
  assert.match(indexSrc, /บันทึกลิงก์แล้ว แต่ตั้งเตือนไม่สำเร็จ/);

  const profileSrc = readFileSync(resolve(testDir, "../../app/(tabs)/profile.tsx"), "utf8");
  assert.match(profileSrc, /disabled=\{exportFilteredItems\.length === 0\}/);
  assert.match(profileSrc, /Platform\.OS === "ios"[\s\S]{0,180}exportTimerRef/);

  const foldersTabSrc = readFileSync(resolve(testDir, "../../app/(tabs)/folders.tsx"), "utf8");
  assert.match(foldersTabSrc, /resolveFolderCoverUrl\(coverDraft\) \|\| coverDraft/);
});

test("28. Round 7 CHRIS fixes: ios_remote_push_active preserves future reminders & runGuardedBusyAction honors seqRef staleness", async () => {
  const { runGuardedBusyAction } = await import("../actionGuards.ts");
  const { syncRemindersFromServer } = await import("../api.ts");
  const {
    __setStorageBackendsForTests,
    clearSession,
    loadCachedWorkspace,
    saveCachedWorkspace,
    saveSession,
  } = await import("../storage.ts");

  const mem = new Map();
  const memBackend = {
    getItem: async (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: async (k, v) => { mem.set(k, String(v)); },
    removeItem: async (k) => { mem.delete(k); },
  };
  __setStorageBackendsForTests({ standard: memBackend, secure: memBackend });
  const origFetch = globalThis.fetch;
  const makeJwt = (sub) => {
    const body = btoa(JSON.stringify({ sub })).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
  };

  try {
    await clearSession();
    await saveSession({
      access_token: makeJwt("mob-r7-u1"),
      refresh_token: "",
      user: { id: "mob-r7-u1", email: "r7@sherlink.app" },
    });
    const futureIso = new Date(Date.now() + 86400_000).toISOString();
    await saveCachedWorkspace({
      user_id: "mob-r7-u1",
      items: [{ id: "it-ios-1", url: "https://example.com/ios", title: "iOS Remote" }],
      folders: [],
      reminders: [{ id: "rem-ios-1", item_id: "it-ios-1", remind_at: futureIso, is_enabled: true }],
    });

    const fetchedUrls = [];
    globalThis.fetch = async (url) => {
      const u = String(url);
      fetchedUrls.push(u);
      if (u.includes("/api/reminders/local-sync")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            ios_remote_push_active: true,
            max_slots: 64,
            total_active_rules: 1,
            notifications: [],
            overdue: [],
            truncated: false,
          }),
        };
      }
      if (u.endsWith("/api/reminders")) {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({
            reminders: [{ id: "rem-ios-1", item_id: "it-ios-1", remind_at: futureIso, is_enabled: true }],
          }),
        };
      }
      return { ok: true, status: 200, text: async () => "{}" };
    };

    const syncRemote = await syncRemindersFromServer();
    assert.equal(syncRemote.iosRemoteActive, true);
    assert.equal(syncRemote.reminders.length, 1);
    assert.equal(syncRemote.reminders[0].item_id, "it-ios-1");
    assert.ok(fetchedUrls.some((u) => u.endsWith("/api/reminders")), "iosRemoteActive must refresh from /api/reminders instead of wiping cache");
    const cachedAfter = await loadCachedWorkspace();
    assert.equal(cachedAfter.reminders.length, 1, "Future reminder must remain cached when ios_remote_push_active is true");

    // runGuardedBusyAction marks isStale() true & aborts when seqRef.current changes mid-flight (even w/ same authGen)
    const seqRef = { current: 0 };
    let busy = false;
    let resolveInFlight = null;
    let mutatedAfterCancel = false;
    const inflightTask = runGuardedBusyAction(
      seqRef,
      (b) => { busy = b; },
      async (isStale) => {
        await new Promise((r) => { resolveInFlight = r; });
        if (isStale()) return "aborted";
        mutatedAfterCancel = true;
        return "committed";
      },
    );
    assert.equal(busy, true);
    seqRef.current += 1; // Simulate modal close / A->B->A item switch
    resolveInFlight();
    const res = await inflightTask;
    assert.equal(res.aborted, true, "seqRef bump mid-flight must mark runGuardedBusyAction aborted");
    assert.equal(mutatedAfterCancel, false, "Stale action must not mutate post-await state after seqRef bump");
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
    __setStorageBackendsForTests(null);
  }

  // Static screen assertions for Round 7 fixes
  const testDir = dirname(fileURLToPath(import.meta.url));
  const favSrc = readFileSync(resolve(testDir, "../../app/(tabs)/favorites.tsx"), "utf8");
  assert.match(favSrc, /!syncRes\.data\.ios_remote_push_active/);

  const indexSrc = readFileSync(resolve(testDir, "../../app/(tabs)/index.tsx"), "utf8");
  assert.match(indexSrc, /function showPostModalAlert/);
  assert.match(indexSrc, /postModalAlertTimerRef/);
  assert.match(indexSrc, /function closeQuickSaveModal\(\)[\s\S]{0,120}previewSeqRef\.current \+= 1/);

  const detailSrc = readFileSync(resolve(testDir, "../../app/item/[id].tsx"), "utf8");
  assert.match(detailSrc, /const playSeq = actionSeqRef\.current/);
  assert.match(detailSrc, /!mountedRef\.current \|\|[\s\S]{0,120}actionSeqRef\.current !== playSeq/);
  assert.match(detailSrc, /resolveInlinePlayerSource\((?:derivedVideo\.embedUrl|activeEmbedUrl), directMp4\)/);
  assert.match(detailSrc, /<WebView[\s\S]{0,400}allowsInlineMediaPlayback/);

  const { resolveInlinePlayerSource } = await import("../itemHelpers.ts");
  const ytPlayer = resolveInlinePlayerSource("https://www.youtube.com/embed/oGllKRE1oFA");
  assert.equal(ytPlayer?.kind, "html");
  assert.ok(ytPlayer?.html.includes("https://www.youtube.com/embed/oGllKRE1oFA?autoplay=1&amp;playsinline=1"));
  const igDirectPlayer = resolveInlinePlayerSource(
    "https://www.instagram.com/reel/DYowlO2v1ww/embed",
    "https://scontent.cdninstagram.com/v/t66.30100-16/1000_n.mp4",
  );
  assert.equal(igDirectPlayer?.kind, "html");
  assert.ok(igDirectPlayer?.html.includes("<video src=\"https://scontent.cdninstagram.com/v/t66.30100-16/1000_n.mp4\""));
  const ttPlayer = resolveInlinePlayerSource("https://www.tiktok.com/embed/v2/7703529186639547656");
  assert.equal(ttPlayer?.kind, "html");
  assert.ok(
    ttPlayer?.html.includes(
      "https://www.tiktok.com/player/v1/7703529186639547656?autoplay=1&amp;music_info=0&amp;description=0&amp;rel=0",
    ),
  );
});

test("29. Shared iOS Keychain bidirectional sync + Share Extension Google OAuth guards", async () => {
  const {
    __setSharedAuthBackendForTests,
    __setStorageBackendsForTests,
    clearSession,
    loadCachedWorkspace,
    loadSession,
    saveCachedWorkspace,
    saveSession,
    syncSessionFromSharedAuth,
  } = await import("../storage.ts");

  const memStd = new Map();
  const memSec = new Map();
  const makeBackend = (map) => ({
    async getItem(k) { return map.has(k) ? map.get(k) : null; },
    async setItem(k, v) { map.set(k, v); },
    async removeItem(k) { map.delete(k); },
  });

  let sharedState = { status: "empty", session: null };
  let saveCalls = 0;
  let logoutCalls = 0;
  const mockShared = {
    async getSessionState() { return sharedState; },
    async saveSession(sess) {
      saveCalls += 1;
      sharedState = { status: "session", session: sess };
    },
    async markLoggedOut() {
      logoutCalls += 1;
      sharedState = { status: "logged_out", session: null };
    },
  };

  __setStorageBackendsForTests({ standard: makeBackend(memStd), secure: makeBackend(memSec) });
  __setSharedAuthBackendForTests(mockShared);

  try {
    // 1. Upgrade migration: existing local session migrates to shared Keychain when shared is empty
    const legacySess = {
      access_token: "acc-legacy",
      refresh_token: "ref-legacy",
      user: { id: "user-legacy", email: "legacy@example.com" },
    };
    memSec.set("jsi_mobile_session", JSON.stringify(legacySess));
    const migrated = await loadSession();
    assert.equal(migrated?.user?.id, "user-legacy");
    assert.equal(sharedState.status, "session");
    assert.equal(sharedState.session?.access_token, "acc-legacy");
    assert.equal(saveCalls, 1);

    // 2. Main App clearSession marks shared Keychain logged_out
    await clearSession();
    assert.equal(sharedState.status, "logged_out");
    assert.equal(logoutCalls, 1);
    assert.equal(await loadSession(), null);

    // 3. Login in Share Sheet -> Main App picks it up on foreground sync without re-login
    sharedState = {
      status: "session",
      session: {
        access_token: "acc-share-google",
        refresh_token: "ref-share-google",
        user: { id: "user-g1", email: "g1@gmail.com", display_name: "G1" },
      },
    };
    const syncIn = await syncSessionFromSharedAuth();
    assert.equal(syncIn.changed, true);
    assert.equal(syncIn.signedOut, false);
    assert.equal(syncIn.session?.user?.id, "user-g1");
    assert.equal((await loadSession())?.access_token, "acc-share-google");

    await saveCachedWorkspace({
      user_id: "user-g1",
      items: [{ id: "item-g1", url: "https://example.com/1" }],
      folders: [],
      reminders: [],
    });

    // 4. Account switch in Share Sheet -> Main App clears User A cache & adopts User B
    sharedState = {
      status: "session",
      session: {
        access_token: "acc-share-b",
        refresh_token: "ref-share-b",
        user: { id: "user-b", email: "b@gmail.com" },
      },
    };
    const syncSwitch = await syncSessionFromSharedAuth();
    assert.equal(syncSwitch.changed, true);
    assert.equal(syncSwitch.switchedAccount, true);
    assert.equal(syncSwitch.session?.user?.id, "user-b");
    const wsAfterSwitch = await loadCachedWorkspace();
    assert.equal(wsAfterSwitch.items.length, 0, "Previous user's workspace cache must be cleared on shared account switch");

    // 5. Sign out in Share Sheet -> Main App detects logged_out on foreground resume
    sharedState = { status: "logged_out", session: null };
    const syncOut = await syncSessionFromSharedAuth();
    assert.equal(syncOut.changed, true);
    assert.equal(syncOut.signedOut, true);
    assert.equal(await loadSession(), null);

    // 6. Login in Main App -> mirrors to shared Keychain for Share Sheet
    await saveSession({
      access_token: "acc-main-2",
      refresh_token: "ref-main-2",
      user: { id: "user-main-2", email: "main2@example.com" },
    });
    assert.equal(sharedState.status, "session");
    assert.equal(sharedState.session?.access_token, "acc-main-2");
  } finally {
    __setSharedAuthBackendForTests(undefined);
    __setStorageBackendsForTests(null);
  }

  const testDir = dirname(fileURLToPath(import.meta.url));
  const appEnt = readFileSync(resolve(testDir, "../../ios/SharelyJustSaveIt/SharelyJustSaveIt.entitlements"), "utf8");
  const extEnt = readFileSync(resolve(testDir, "../../ios/SherlinkShareExtension/SherlinkShareExtension.entitlements"), "utf8");
  assert.equal(appEnt.includes("aps-environment"), false);
  assert.ok(appEnt.includes("$(AppIdentifierPrefix)com.chanisa.justsaveit.shared"));
  assert.ok(extEnt.includes("$(AppIdentifierPrefix)com.chanisa.justsaveit.shared"));

  const shareClientSrc = readFileSync(resolve(testDir, "../../ios/SherlinkShareExtension/ShareApiClient.swift"), "utf8");
  assert.match(shareClientSrc, /ASWebAuthenticationSession/);
  assert.match(shareClientSrc, /func loginWithGoogle/);
  assert.match(shareClientSrc, /grant_type=pkce/);

  const shareViewSrc = readFileSync(resolve(testDir, "../../ios/SherlinkShareExtension/ShareSheetView.swift"), "utf8");
  assert.match(shareViewSrc, /ดำเนินการต่อด้วย Google/);
  assert.match(shareViewSrc, /signInWithGoogle/);

  const layoutSrc = readFileSync(resolve(testDir, "../../app/_layout.tsx"), "utf8");
  assert.match(layoutSrc, /AppState\.addEventListener\("change"/);
  assert.match(layoutSrc, /syncSessionFromSharedAuth/);

  const storageSrc = readFileSync(resolve(testDir, "../storage.ts"), "utf8");
  const notifSrc = readFileSync(resolve(testDir, "../notifications.ts"), "utf8");
  assert.equal(/import\(\s*["']react-native["']\s*\)/.test(storageSrc), false, "storage.ts must not dynamic-import react-native");
  assert.equal(/import\(\s*["']react-native["']\s*\)/.test(notifSrc), false, "notifications.ts must not dynamic-import react-native");
});

test("30) TikTok canonical video embed resolution, lookaside cover preference, and inline WebView guards", async () => {
  const { deriveVideoEmbedInfo, resolveMobileThumbUrl } = await import("../itemHelpers.ts");

  const ttFromCanonical = deriveVideoEmbedInfo({
    url: "https://vt.tiktok.com/ZSmabcd12/",
    canonical_url: "https://www.tiktok.com/@creator/video/7481234567890123456",
  });
  assert.equal(ttFromCanonical.platform, "TikTok");
  assert.equal(ttFromCanonical.isVertical, true);
  assert.equal(
    ttFromCanonical.embedUrl,
    "https://www.tiktok.com/embed/v2/7481234567890123456",
  );
  const { resolveInlinePlayerSource } = await import("../itemHelpers.ts");
  const ttIframe = resolveInlinePlayerSource(ttFromCanonical.embedUrl);
  assert.equal(ttIframe?.kind, "html");
  assert.ok(ttIframe?.html.includes("https://www.tiktok.com/player/v1/7481234567890123456"));

  const preferredFbThumb = resolveMobileThumbUrl({
    thumbnail_url: "https://lookaside.fbsbx.com/lookaside/crawler/media/?media_id=1467294488863132",
    media_items: [
      "https://lookaside.fbsbx.com/lookaside/crawler/media/?media_id=1467294488863132",
      "https://example.supabase.co/storage/v1/object/public/covers/fb_cover.webp",
    ],
  });
  assert.equal(
    preferredFbThumb,
    "https://example.supabase.co/storage/v1/object/public/covers/fb_cover.webp",
  );

  const testDir = dirname(fileURLToPath(import.meta.url));
  const detailSrc = readFileSync(resolve(testDir, "../../app/item/[id].tsx"), "utf8");
  assert.match(detailSrc, /originWhitelist=\{\["\*"\]\}/);
  assert.match(detailSrc, /onShouldStartLoadWithRequest=/);
  assert.match(detailSrc, /isTikTokVideoTarget/);
  assert.match(detailSrc, /isTtVideo && !loaded\.embed_url/);
  assert.match(detailSrc, /containerStyle=\{styles\.webViewContainer\}/);
  assert.match(
    detailSrc,
    /webViewContainer:\s*\{[\s\S]*width:\s*"100%"[\s\S]*alignSelf:\s*"stretch"/,
  );
});

test("31) VideoPreviewMode storage defaults to inline, persists & notifies subscribers, and wires Profile + Detail toggle", async () => {
  const {
    __setStorageBackendsForTests,
    loadVideoPreviewMode,
    saveVideoPreviewMode,
    subscribeVideoPreviewMode,
  } = await import("../storage.ts");

  const mem = new Map();
  const memBackend = {
    getItem: async (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: async (k, v) => { mem.set(k, String(v)); },
    removeItem: async (k) => { mem.delete(k); },
  };
  __setStorageBackendsForTests({ standard: memBackend, secure: memBackend });

  try {
    assert.equal(await loadVideoPreviewMode(), "inline");

    mem.set("jsi_mobile_video_preview_mode", "unexpected-value");
    assert.equal(await loadVideoPreviewMode(), "inline");

    const observed = [];
    const unsub = subscribeVideoPreviewMode((mode) => observed.push(mode));
    await saveVideoPreviewMode("sheet");
    assert.equal(await loadVideoPreviewMode(), "sheet");
    await saveVideoPreviewMode("inline");
    assert.equal(await loadVideoPreviewMode(), "inline");
    unsub();

    await saveVideoPreviewMode("sheet");
    assert.deepEqual(observed, ["sheet", "inline"]);
  } finally {
    __setStorageBackendsForTests(null);
  }

  const testDir = dirname(fileURLToPath(import.meta.url));
  const profileSrc = readFileSync(resolve(testDir, "../../app/(tabs)/profile.tsx"), "utf8");
  assert.match(profileSrc, /VIDEO_PREVIEW_MODE_OPTIONS/);
  assert.match(profileSrc, /โหมดพรีวิววิดีโอ/);
  assert.match(profileSrc, /saveVideoPreviewMode/);
  assert.match(profileSrc, /subscribeVideoPreviewMode/);

  const detailSrc = readFileSync(resolve(testDir, "../../app/item/[id].tsx"), "utf8");
  assert.match(detailSrc, /WebBrowser\.openBrowserAsync/);
  assert.match(detailSrc, /resolveMobilePlayUrl/);
  assert.match(detailSrc, /handleToggleVideoPreviewMode/);
  assert.match(detailSrc, /videoPreviewMode === "sheet"/);
  // FIX-02: mode switcher is accessible outside canPlayVideo and privateBox has direct Safari Sheet CTA
  assert.match(detailSrc, /styles\.previewModeRow/);
  assert.match(detailSrc, /เปิดด้วย Safari Sheet/);
  assert.match(detailSrc, /openInSafariSheetDirect/);

  // FIX-01: Lemon8 platform inference & display label
  const { inferMobilePlatform, formatMobilePlatformLabel } = await import("../itemHelpers.ts");
  assert.equal(inferMobilePlatform({ url: "https://www.lemon8-app.com/@creator/7332020887006544385" }), "lemon8");
  assert.equal(
    formatMobilePlatformLabel({ platform: "lemon8", url: "https://www.lemon8-app.com/@creator/7332020887006544385" }),
    "Lemon8",
  );
});

test("Wave 3 FEAT-01, FEAT-04, FEAT-03: Mobile edit title, duplicate pre/post warnings, iOS Share Extension deduplicated, and folder pinning", async () => {
  const {
    canEditMobileItemTitle,
    canPinMobileItem,
    formatCardDisplayTitle,
    formatPostDetailTitleAndDesc,
    normalizeUrlForDuplicateCheck,
    findDuplicateLinkItem,
    findDuplicateLinkItems,
    sortFolderItemsPinnedFirst,
  } = await import("../itemHelpers.ts");

  // HIGH #1: Short user-edited title on long IG/FB/TikTok caption post is NOT overwritten
  const editedMobItem = {
    id: "m-edited",
    url: "https://www.instagram.com/reel/CafeAri99/",
    platform: "instagram",
    title: "ร้านชาเขียวอารีย์",
    description:
      "พาไปนั่งชิลล์คาเฟ่เปิดใหม่ย่านอารีย์ แสงธรรมชาติสวยมาก มีทั้งเมนู Dirty Coffee สูตรเฉพาะของร้านและเค้กโฮมเมด เปิดทุกวัน 08:30-18:00 น.",
  };
  assert.equal(formatCardDisplayTitle(editedMobItem), "ร้านชาเขียวอารีย์");
  assert.equal(formatPostDetailTitleAndDesc(editedMobItem).displayTitle, "ร้านชาเขียวอารีย์");

  // MEDIUM #3: canPinMobileItem guards uncategorized & viewer roles
  assert.equal(canPinMobileItem({ folder_id: null }, []), false);
  assert.equal(canPinMobileItem({ folder_id: "f-v" }, [{ id: "f-v", role: "viewer" }]), false);
  assert.equal(canPinMobileItem({ folder_id: "f-e" }, [{ id: "f-e", role: "editor" }]), true);

  // FEAT-04: URL normalization & duplicate matching
  assert.equal(
    normalizeUrlForDuplicateCheck("https://www.instagram.com/p/Cafe123/?utm_source=ig_web&fbclid=xyz#top"),
    "https://www.instagram.com/p/Cafe123",
  );
  const sampleItems = [
    {
      id: "m-1",
      url: "https://www.instagram.com/p/Cafe123/",
      canonical_url: "https://www.instagram.com/p/Cafe123",
      title: "คาเฟ่เดิม",
      folder_id: "fld-1",
      is_pinned: false,
      pinned_at: null,
    },
    {
      id: "m-2",
      url: "https://www.tiktok.com/@demo/video/888",
      title: "คลิปปักหมุดเก่ากว่า",
      folder_id: "fld-1",
      is_pinned: true,
      pinned_at: "2026-12-09T09:00:00.000Z",
    },
    {
      id: "m-3",
      url: "https://www.tiktok.com/@demo/video/999",
      title: "คลิปปักหมุดใหม่กว่า",
      folder_id: "fld-1",
      is_pinned: true,
      pinned_at: "2026-12-09T11:00:00.000Z",
    },
  ];
  const dup = findDuplicateLinkItem("https://www.instagram.com/p/Cafe123/?igsh=abc", sampleItems);
  assert.equal(dup?.id, "m-1");
  const dupList = findDuplicateLinkItems("https://www.instagram.com/p/Cafe123/?igsh=abc", [
    ...sampleItems,
    { id: "m-1b", url: "https://www.instagram.com/p/Cafe123/?utm_source=fb", title: "Copy 2", folder_id: "fld-1" },
  ]);
  assert.equal(dupList.count, 2);
  assert.deepEqual(dupList.items.map((x) => x.id), ["m-1", "m-1b"]);
  assert.equal(findDuplicateLinkItem("https://example.com/new-post", sampleItems), null);

  // Viewer cannot edit title in shared folder unless item owner
  assert.equal(canEditMobileItemTitle({ folder_id: "fld-v", owner_id: "alice" }, [{ id: "fld-v", role: "viewer" }], "bob"), false);
  assert.equal(canEditMobileItemTitle({ folder_id: "fld-v", owner_id: "bob" }, [{ id: "fld-v", role: "viewer" }], "bob"), true);
  assert.equal(canEditMobileItemTitle({ folder_id: "fld-e", owner_id: "alice" }, [{ id: "fld-e", role: "editor" }], "bob"), true);
  assert.equal(canEditMobileItemTitle({ folder_id: null, owner_id: "alice" }, [], "alice"), true);

  // FEAT-03: Pinned sorting puts newest pinned first, then unpinned in original order
  const sorted = sortFolderItemsPinnedFirst(sampleItems);
  assert.deepEqual(sorted.map((x) => x.id), ["m-3", "m-2", "m-1"]);

  // Screen & iOS Share Extension contract checks
  const testDir = dirname(fileURLToPath(import.meta.url));
  const detailSrc = readFileSync(resolve(testDir, "../../app/item/[id].tsx"), "utf8");
  assert.match(detailSrc, /handleSaveTitle/);
  assert.match(detailSrc, /canEditMobileItemTitle/);
  assert.match(detailSrc, /titleModalOpen/);
  assert.match(detailSrc, /patchLinkItem\(targetId, \{ title: trimmed \}\)/);
  assert.match(detailSrc, /handleTogglePin/);
  assert.match(detailSrc, /pinInFlightRef/);
  assert.match(detailSrc, /canPinMobileItem/);
  assert.match(detailSrc, /patchLinkItem\(targetId, \{ is_pinned: nextPinned \}\)/);

  const folderSrc = readFileSync(resolve(testDir, "../../app/folder/[id].tsx"), "utf8");
  assert.match(folderSrc, /sortFolderItemsPinnedFirst/);
  assert.match(folderSrc, /togglePin/);
  assert.match(folderSrc, /pinnedPill/);
  assert.match(folderSrc, /ย้ายไปโฟลเดอร์อื่น/);
  assert.match(folderSrc, /ลบโพสต์/);
  assert.match(folderSrc, /const isWatchLater =\s*isVirtualInbox/);
  assert.match(folderSrc, /\{!isWatchLater \? \(\s*<View style=\{styles\.sharedBar\}>/);

  const homeSrc = readFileSync(resolve(testDir, "../../app/(tabs)/index.tsx"), "utf8");
  assert.match(homeSrc, /findDuplicateLinkItems/);
  assert.match(homeSrc, /ลิงก์นี้เคยบันทึกไว้แล้ว/);
  assert.match(homeSrc, /สร้างเป็นอีกรายการแยกกัน/);
  assert.match(homeSrc, /wasDuplicate/);
  assert.match(homeSrc, /บันทึกซ้ำเป็นรายการใหม่แล้ว/);

  const iosModelsSrc = readFileSync(resolve(testDir, "../../ios/SherlinkShareExtension/ShareModels.swift"), "utf8");
  const iosViewSrc = readFileSync(resolve(testDir, "../../ios/SherlinkShareExtension/ShareSheetView.swift"), "utf8");
  assert.match(iosModelsSrc, /struct ShareDuplicateSummary/);
  assert.match(iosModelsSrc, /let existing_count: Int\?/);
  assert.match(iosModelsSrc, /let is_duplicate: Bool\?/);
  assert.match(iosViewSrc, /didSaveIsDuplicate/);
  assert.match(iosViewSrc, /existing_count/);
  assert.match(iosViewSrc, /สร้างเป็นอีกรายการแยกกัน/);
  assert.match(iosViewSrc, /บันทึกซ้ำเป็นรายการใหม่แล้ว/);
});

test("F20: Shared folder comments, IG-style standard emoji reactions, viewer guard & zero Buffer/FIGMA_INK", async () => {
  assert.deepEqual(QUICK_REACTION_EMOJIS, ["❤️", "👍", "🔥", "😂", "👀", "🎉"]);
  assert.equal(EMOJI_PICKER_CATEGORIES.length, 4);
  assert.equal(extractFirstStandardEmoji("🧋"), "🧋");
  assert.equal(extractFirstStandardEmoji("❤"), "❤️");
  assert.equal(extractFirstStandardEmoji("🔥👍"), "🔥");
  assert.equal(extractFirstStandardEmoji("‼️"), "‼️");
  assert.equal(extractFirstStandardEmoji("👍🏽"), "👍🏽");
  assert.equal(extractFirstStandardEmoji("🇹🇭"), "🇹🇭");
  assert.equal(extractFirstStandardEmoji("1\u20E3"), "1\uFE0F\u20E3");
  assert.equal(extractFirstStandardEmoji("👍\uFE0F"), "👍");
  assert.equal(extractFirstStandardEmoji("hello"), "");
  assert.equal(extractFirstStandardEmoji("<script>"), "");

  const testDir = dirname(fileURLToPath(import.meta.url));
  const apiSrc = readFileSync(resolve(testDir, "../engagementApi.ts"), "utf8");
  for (const fn of [
    "fetchItemEngagement",
    "createItemComment",
    "updateItemComment",
    "deleteItemComment",
    "toggleItemReaction",
  ]) {
    assert.match(apiSrc, new RegExp(`export async function ${fn}`));
  }
  assert.match(apiSrc, /\/engagement`/);
  assert.match(apiSrc, /\/comments`/);
  assert.match(apiSrc, /\/reactions\/toggle`/);
  assert.doesNotMatch(apiSrc, /\bBuffer\b/);

  const {
    resolveMobileEngagementControlState,
    resolveMobileEngagementRealtimeOutcome,
  } = await import("../engagementApi.ts");

  const loadingControls = resolveMobileEngagementControlState(null, true, "");
  assert.equal(loadingControls.isEngLoading, true);
  assert.equal(loadingControls.engControlsDisabled, true);

  const errControls = resolveMobileEngagementControlState(null, false, "โหลดความคิดเห็นไม่สำเร็จ");
  assert.equal(errControls.isEngLoading, false);
  assert.equal(errControls.engControlsDisabled, true);

  const loadedControls = resolveMobileEngagementControlState(
    {
      item_id: "i-mob",
      is_shared_folder: false,
      role: "owner",
      can_comment: true,
      can_react: true,
      has_more_comments: true,
      comment_count: 505,
      comments: [{ id: "c1", item_id: "i-mob", user_id: "u1", author_name: "เมย์", body: "hi", created_at: "2026-12-10T00:00:00Z", can_edit: true, can_delete: true }],
      reactions: [],
    },
    false,
    "",
  );
  assert.equal(loadedControls.isEngLoading, false);
  assert.equal(loadedControls.engControlsDisabled, false);
  assert.equal(loadedControls.engCommentCount, 505);
  assert.equal(loadedControls.engHasMoreComments, true);

  assert.equal(resolveMobileEngagementRealtimeOutcome({ ok: false, status: 403, data: null, error: "Forbidden" }).kind, "revoke");
  assert.equal(resolveMobileEngagementRealtimeOutcome({ ok: false, status: 500, data: null, error: "Server" }).kind, "error");

  assert.match(apiSrc, /engagement\?\.is_shared_folder/);
  const detailSrc = readFileSync(resolve(testDir, "../../app/item/[id].tsx"), "utf8");
  assert.doesNotMatch(detailSrc, /\{\s*engagement\?\.is_shared_folder\s*\?\s*\(/);
  assert.match(detailSrc, /engagementLoadingOverlay/);
  assert.match(detailSrc, /engagementErrorBanner/);
  assert.match(detailSrc, /engagementRetryBtn/);
  assert.match(detailSrc, /engagementSeqByItemRef/);
  assert.match(detailSrc, /resolveMobileEngagementControlState/);
  assert.match(detailSrc, /resolveMobileEngagementRealtimeOutcome/);
  assert.match(detailSrc, /กำลังโหลดความคิดเห็น\.\.\./);
  assert.match(detailSrc, /engagement\?\.can_comment|engCanComment/);
  assert.match(detailSrc, /engagement\?\.can_react|engCanReact/);
  assert.match(detailSrc, /คุณมีสิทธิ์ดูอย่างเดียว/);
  assert.match(detailSrc, /emojiPickerOpen/);
  assert.match(detailSrc, /editCommentTarget/);
  assert.match(detailSrc, /const itemId = String\(loaded\.id \|\| targetId\);[\s\S]{0,160}loadItemEngagement\(itemId,\s*loaded\)/);
  assert.match(detailSrc, /reactionInFlightRef/);
  assert.match(detailSrc, /commentDeleteInFlightRef/);
  assert.match(detailSrc, /applySingleReactionDelta/);
  assert.match(detailSrc, /subscribeItemEngagementRealtime/);
  assert.match(detailSrc, /setEngagement\(null\)/);
  assert.match(detailSrc, /hitSlop=\{\{\s*top:\s*4,\s*bottom:\s*4,\s*left:\s*4,\s*right:\s*4\s*\}\}/);
  assert.doesNotMatch(detailSrc, /FIGMA_INK\./);
  assert.doesNotMatch(detailSrc, /\bBuffer\b/);

  const rtSrc = readFileSync(resolve(testDir, "../realtimeEngagement.ts"), "utf8");
  assert.match(rtSrc, /export function subscribeItemEngagementRealtime/);
  assert.match(rtSrc, /table:\s*"item_comments"/);
  assert.match(rtSrc, /table:\s*"item_reactions"/);
  assert.match(rtSrc, /item_id=eq\.\$\{cleanItemId\}/);
  assert.doesNotMatch(rtSrc, /\bas\s+any\b/);
  assert.doesNotMatch(rtSrc, /:\s*any\b/);
  assert.doesNotMatch(rtSrc, /\bBuffer\b/);

  const folderSrc = readFileSync(resolve(testDir, "../../app/folder/[id].tsx"), "utf8");
  assert.match(folderSrc, /engagementBadgeRow/);
  assert.match(folderSrc, /comment_count/);
  assert.match(folderSrc, /reaction_summary/);
  assert.doesNotMatch(folderSrc, /FIGMA_INK\./);
});

test("F20 Mobile Scoped Realtime: WebSocket phx_join, debounce coalescing, single reconnect, and clean unsubscribe", async () => {
  const { subscribeItemEngagementRealtime } = await import("../realtimeEngagement.ts");
  const origWs = globalThis.WebSocket;
  const sockets = [];
  class MockWebSocket {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      this.closed = false;
      this.onopen = null;
      this.onmessage = null;
      this.onerror = null;
      this.onclose = null;
      sockets.push(this);
    }
    send(data) {
      this.sent.push(JSON.parse(data));
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
  }

  globalThis.WebSocket = MockWebSocket;
  let eventCount = 0;
  let unsubscribe = () => {};
  try {
    unsubscribe = subscribeItemEngagementRealtime({
      itemId: "item-rt-1",
      accessToken: "jwt-rt-tok",
      onEvent: () => {
        eventCount += 1;
      },
    });
    assert.equal(sockets.length, 1);
    const sock = sockets[0];
    assert.match(sock.url, /\/realtime\/v1\/websocket\?apikey=/);
    sock.onopen();

    // Verify phx_join filters both item_comments and item_reactions by item_id, plus access_token
    assert.equal(sock.sent.length, 2);
    assert.equal(sock.sent[0].event, "phx_join");
    const pgChanges = sock.sent[0].payload.config.postgres_changes;
    assert.equal(pgChanges.length, 2);
    assert.equal(pgChanges[0].filter, "item_id=eq.item-rt-1");
    assert.equal(pgChanges[1].filter, "item_id=eq.item-rt-1");
    assert.equal(sock.sent[1].event, "access_token");
    assert.equal(sock.sent[1].payload.access_token, "jwt-rt-tok");

    // Multiple postgres_changes frames coalesce into 1 debounced onEvent call
    sock.onmessage({ data: JSON.stringify({ event: "postgres_changes" }) });
    sock.onmessage({ data: JSON.stringify({ event: "INSERT" }) });
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(eventCount, 1);

    // onerror + onclose only schedules a single reconnect attempt
    sock.onerror();
    sock.onclose();
    await new Promise((r) => setTimeout(r, 1150));
    assert.equal(sockets.length, 2);

    // Unsubscribe closes active socket and stops pending debounced callbacks
    const sock2 = sockets[1];
    sock2.onopen();
    sock2.onmessage({ data: JSON.stringify({ event: "DELETE" }) });
    unsubscribe();
    assert.equal(sock2.closed, true);
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(eventCount, 1);
  } finally {
    unsubscribe();
    globalThis.WebSocket = origWs;
  }
});

test("Wave 2 & Wave 3 Mobile: workspace realtime, token refresh reconnect, Export JSON, Pin icon parity, TH/EN i18n, and Back+Retry recovery", async () => {
  const { subscribeWorkspaceRealtime } = await import("../realtimeWorkspace.ts");
  const { subscribeItemEngagementRealtime } = await import("../realtimeEngagement.ts");
  const { getAvatarInitial, translate } = await import("../i18n.ts");

  // 1. i18n TH/EN & Thai getAvatarInitial (U1)
  assert.equal(getAvatarInitial("เก้า"), "ก");
  assert.equal(getAvatarInitial("แอม"), "อ");
  assert.equal(getAvatarInitial("โอ๊ต"), "อ");
  assert.equal(getAvatarInitial("alice", "a@b.com"), "A");
  assert.equal(translate("en", "brandSlogan"), "Save what you love. Come back to it anytime.");
  assert.equal(translate("en", "savedLinks"), "Saved links");
  assert.equal(translate("th", "brandSlogan"), "เซฟลิงก์ที่ชอบ กลับมาดูได้ทุกเมื่อ");

  // 2. Pin icon parity (MaterialCommunityIcons), Back+Retry (!item H10), Alert rollback (H12), Export JSON (F16), and clean AI presets (U3)
  const folderSrc = readFileSync(new URL("../../app/folder/[id].tsx", import.meta.url), "utf8");
  const itemSrc = readFileSync(new URL("../../app/item/[id].tsx", import.meta.url), "utf8");
  const profileSrc = readFileSync(new URL("../../app/(tabs)/profile.tsx", import.meta.url), "utf8");
  const aiSrc = readFileSync(new URL("../../app/(tabs)/ai.tsx", import.meta.url), "utf8");
  const loginSrc = readFileSync(new URL("../../app/login.tsx", import.meta.url), "utf8");

  assert.match(folderSrc, /<MaterialCommunityIcons[^>]+name=\{item\.is_pinned \? "pin" : "pin-outline"\}/);
  assert.doesNotMatch(folderSrc, /<Ionicons[^>]+name=\{item\.is_pinned \? "pin" : "pin-outline"\}/);
  assert.match(itemSrc, /<MaterialCommunityIcons[^>]+name=\{item\.is_pinned \? "pin" : "pin-outline"\}/);
  assert.doesNotMatch(itemSrc, /<Ionicons[^>]+name=\{item\.is_pinned \? "pin" : "pin-outline"\}/);

  assert.match(itemSrc, /itemLoadError/);
  assert.match(itemSrc, /router\.canGoBack\(\)/);
  assert.match(itemSrc, /Alert\.alert\((?:tr\()?"อัปเดตสถานะไม่สำเร็จ"/);
  assert.match(itemSrc, /Alert\.alert\((?:tr\()?"อัปเดตรายการโปรดไม่สำเร็จ"/);
  assert.match(folderSrc, /Alert\.alert\((?:tr\()?"อัปเดตรายการโปรดไม่สำเร็จ"/);
  assert.match(profileSrc, /exportWorkspaceJson/);
  assert.match(profileSrc, /handleExportJson/);
  assert.doesNotMatch(aiSrc, /X-AI-Provider:\s*byok/);
  assert.match(loginSrc, /setLang\("en"\)/);

  // 3. subscribeWorkspaceRealtime joins 4 workspace tables & getAccessToken refreshes on reconnect
  const sockets = [];
  class MockWs {
    constructor(url) {
      this.url = url;
      this.readyState = 1;
      this.sent = [];
      this.closed = false;
      sockets.push(this);
    }
    send(msg) {
      this.sent.push(JSON.parse(msg));
    }
    close() {
      this.closed = true;
      this.readyState = 3;
    }
  }
  const origWs = globalThis.WebSocket;
  globalThis.WebSocket = MockWs;
  let unsubWs = () => {};
  let unsubEng = () => {};
  try {
    let wsEvents = 0;
    unsubWs = subscribeWorkspaceRealtime({
      accessToken: "ws-jwt-1",
      debounceMs: 50,
      onEvent: () => {
        wsEvents += 1;
      },
    });
    assert.equal(sockets.length, 1);
    sockets[0].onopen();
    const joinTables = sockets[0].sent[0].payload.config.postgres_changes.map((c) => c.table);
    assert.deepEqual(joinTables, ["items", "folders", "folder_members", "reminders"]);
    sockets[0].onmessage({ data: JSON.stringify({ event: "postgres_changes" }) });
    await new Promise((r) => setTimeout(r, 90));
    assert.equal(wsEvents, 1);

    let tokenCalls = 0;
    unsubEng = subscribeItemEngagementRealtime({
      itemId: "item-rec-1",
      accessToken: "old-tok",
      getAccessToken: async () => {
        tokenCalls += 1;
        return "fresh-tok-2";
      },
      onEvent: () => {},
    });
    assert.equal(sockets.length, 2);
    sockets[1].onopen();
    sockets[1].onclose();
    await new Promise((r) => setTimeout(r, 1150));
    assert.equal(tokenCalls, 1);
    assert.equal(sockets.length, 3);
    sockets[2].onopen();
    assert.equal(sockets[2].sent[1].payload.access_token, "fresh-tok-2");
  } finally {
    unsubWs();
    unsubEng();
    globalThis.WebSocket = origWs;
  }
});

test("S1-S6 Mobile & Web Parity: detailNavContext scoping, F7 filters, virtual-inbox/viewer guards, Watch Later dedup, MCP UI, Favorites realtime & i18n", async () => {
  // 1. detailNavContext.ts direct unit tests
  clearDetailNavContext();
  assert.equal(getDetailNavContext(), null);

  const sampleItems = [
    { id: "i1", url: "https://youtube.com/watch?v=1", platform: "youtube", content_type: "video", status: "inbox", is_favorite: true, folder_id: "f1", is_pinned: false },
    { id: "i2", url: "https://tiktok.com/@a/video/2", platform: "tiktok", content_type: "video", status: "done", is_favorite: false, folder_id: "f1", is_pinned: true, pinned_at: "2026-12-10T00:00:00Z" },
    { id: "i3", url: "https://x.com/user/status/3", platform: "twitter", content_type: "social", status: "inbox", is_favorite: true, folder_id: null },
    { id: "i4", url: "https://lemon8-app.com/p/4", platform: "lemon8", content_type: "image", status: "inbox", is_favorite: false, folder_id: null },
    { id: "i5", url: "https://example.com/blog", platform: "example.com", content_type: "article", status: "done", is_favorite: false, folder_id: "f2" },
  ];
  const sampleFolders = [
    { id: "f1", name: "Videos" },
    { id: "f2", name: "Reading" },
  ];

  // Home filtered context (dedupes IDs, drops deleted items, keeps targetId)
  setDetailNavContext({
    ids: ["i1", "i3", "i1", "deleted-id"],
    label: "Filtered",
    authGeneration: 7,
  });
  const homeScoped = resolveScopedDetailNav({
    targetId: "i1",
    allCachedItems: sampleItems,
    allFolders: sampleFolders,
    context: getDetailNavContext(),
    currentAuthGeneration: 7,
    defaultLabel: "Recently saved",
    watchLaterLabel: "Watch Later",
  });
  assert.deepEqual(homeScoped.navIds, ["i1", "i3"]);
  assert.equal(homeScoped.contextLabel, "Filtered");

  // Deleted targetId is preserved if currently open
  setDetailNavContext({
    ids: ["deleted-target", "i3"],
    label: "Favorites",
    authGeneration: 7,
  });
  const deletedTargetScoped = resolveScopedDetailNav({
    targetId: "deleted-target",
    allCachedItems: sampleItems,
    allFolders: sampleFolders,
    context: getDetailNavContext(),
    currentAuthGeneration: 7,
    defaultLabel: "Recently saved",
    watchLaterLabel: "Watch Later",
  });
  assert.deepEqual(deletedTargetScoped.navIds, ["deleted-target", "i3"]);

  // Auth generation mismatch invalidates previous user's context and falls back cleanly
  const authMismatchScoped = resolveScopedDetailNav({
    targetId: "i1",
    folderId: "f1",
    allCachedItems: sampleItems,
    allFolders: sampleFolders,
    context: getDetailNavContext(),
    currentAuthGeneration: 8,
    defaultLabel: "Recently saved",
    watchLaterLabel: "Watch Later",
  });
  assert.deepEqual(authMismatchScoped.navIds, ["i2", "i1"], "Cold-start folder fallback must sort pinned first");
  assert.equal(authMismatchScoped.contextLabel, "Videos");

  // Cold-start virtual-inbox fallback
  const inboxColdScoped = resolveScopedDetailNav({
    targetId: "i3",
    folderId: "virtual-inbox",
    allCachedItems: sampleItems,
    allFolders: sampleFolders,
    context: null,
    currentAuthGeneration: 8,
    defaultLabel: "Recently saved",
    watchLaterLabel: "Watch Later",
  });
  assert.deepEqual(inboxColdScoped.navIds, ["i3", "i4"]);
  assert.equal(inboxColdScoped.contextLabel, "Watch Later");

  // Cold-start real owned Watch Later ("ยังไม่จัดหมวด") merges unfoldered + folder items
  const legacyWatchLaterFolders = [
    ...sampleFolders,
    { id: "f-uncat", name: "ยังไม่จัดหมวด", role: "owner", is_shared: false },
  ];
  const legacyWatchLaterItems = [
    ...sampleItems,
    { id: "i6", url: "https://example.com/uncat", title: "Uncat Row", status: "inbox", folder_id: "f-uncat" },
  ];
  const legacyColdScoped = resolveScopedDetailNav({
    targetId: "i6",
    folderId: "f-uncat",
    allCachedItems: legacyWatchLaterItems,
    allFolders: legacyWatchLaterFolders,
    context: null,
    currentAuthGeneration: 8,
    defaultLabel: "Recently saved",
    watchLaterLabel: "Watch Later",
  });
  assert.deepEqual(legacyColdScoped.navIds, ["i3", "i4", "i6"]);
  assert.equal(legacyColdScoped.contextLabel, "Watch Later");

  // clearDetailNavContext and runtime clearSession() wipe memory state on logout
  clearDetailNavContext();
  assert.equal(getDetailNavContext(), null);
  setDetailNavContext({
    ids: ["i1", "i2"],
    label: "Videos",
    authGeneration: 99,
    folderId: "f1",
  });
  assert.ok(getDetailNavContext());
  await clearSession();
  assert.equal(getDetailNavContext(), null, "clearSession() must wipe detailNavContext at runtime");

  // 2. F7 Filter Engine direct unit tests
  assert.deepEqual([...MOBILE_PLATFORM_FILTERS], ["all", "youtube", "tiktok", "instagram", "facebook", "x", "lemon8", "website"]);
  assert.deepEqual([...MOBILE_CONTENT_TYPE_FILTERS], ["all", "video", "image", "social", "article"]);

  assert.equal(matchesPlatformFilter(sampleItems[2], "x"), true);
  assert.equal(matchesPlatformFilter(sampleItems[3], "lemon8"), true);
  assert.equal(matchesPlatformFilter(sampleItems[3], "website"), false, "lemon8 must be excluded from website");
  assert.equal(matchesPlatformFilter(sampleItems[4], "website"), true);
  assert.equal(matchesContentTypeFilter(sampleItems[0], "video"), true);
  assert.equal(matchesContentTypeFilter(sampleItems[3], "image"), true);
  assert.equal(matchesContentTypeFilter(sampleItems[2], "social"), true);
  assert.equal(matchesContentTypeFilter(sampleItems[4], "article"), true);
  // Real Postgres DB shapes: 'post' and null content_type must classify accurately via inferMobileContentType
  assert.equal(
    matchesContentTypeFilter({ url: "https://www.instagram.com/p/C123/", platform: "instagram", content_type: "post" }, "social"),
    true,
  );
  assert.equal(
    matchesContentTypeFilter({ url: "https://www.facebook.com/share/p/123", platform: "facebook", content_type: null }, "social"),
    true,
  );
  assert.equal(
    matchesContentTypeFilter({ url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", platform: "youtube", content_type: null }, "video"),
    true,
  );
  assert.equal(
    matchesContentTypeFilter({ url: "https://cdn.example.com/photo.jpg", platform: "web", content_type: null }, "image"),
    true,
  );

  // Owned vs shared Watch Later classification (viewer on shared folder named "รวมไว้ดูทีหลัง" must NOT bypass viewer guard)
  assert.equal(isOwnedWatchLaterFolder({ name: "ยังไม่จัดหมวด", role: "owner", is_shared: false }), true);
  assert.equal(isOwnedWatchLaterFolder({ name: "รวมไว้ดูทีหลัง", role: "viewer", is_shared: true }), false);
  assert.equal(isOwnedWatchLaterFolder({ name: "ยังไม่จัดหมวด", role: "editor", is_shared: true }), false);
  assert.equal(isOwnedWatchLaterFolder({ name: "รวมไว้ดูทีหลัง", role: "owner", is_shared: true }), false);

  const filtered = filterMobileLinkItems(sampleItems, {
    statusFilter: "unread",
    searchText: "",
    platformFilter: "x",
    contentTypeFilter: "social",
  });
  assert.deepEqual(filtered.map((it) => it.id), ["i3"]);

  const mcpCfg = JSON.parse(buildMcpClientConfigJson("jsi_live_abc", "https://api.example.com/"));
  assert.equal(mcpCfg.mcpServers.sherlink.url, "https://api.example.com/mcp");
  assert.equal(mcpCfg.mcpServers.sherlink.headers.Authorization, "Bearer jsi_live_abc");

  // 3. Source-level assertions across Mobile screens
  const folderSrc = readFileSync(new URL("../../app/folder/[id].tsx", import.meta.url), "utf8");
  const indexSrc = readFileSync(new URL("../../app/(tabs)/index.tsx", import.meta.url), "utf8");
  const foldersSrc = readFileSync(new URL("../../app/(tabs)/folders.tsx", import.meta.url), "utf8");
  const profileSrc = readFileSync(new URL("../../app/(tabs)/profile.tsx", import.meta.url), "utf8");
  const aiSrc = readFileSync(new URL("../../app/(tabs)/ai.tsx", import.meta.url), "utf8");
  const favSrc = readFileSync(new URL("../../app/(tabs)/favorites.tsx", import.meta.url), "utf8");
  const storageSrc = readFileSync(new URL("../storage.ts", import.meta.url), "utf8");

  // S1 storage clearSession clears detail nav context
  assert.match(storageSrc, /clearDetailNavContext\(\)/);

  // S2 virtual-inbox & viewer guards & Watch Later dedup
  assert.match(folderSrc, /canPinFolderItems\s*=\s*!isWatchLater/);
  assert.match(folderSrc, /if \(isVirtualInbox\)\s*\{\s*router\.push\("\/\(tabs\)\?openQuickSave=1"/);
  assert.doesNotMatch(folderSrc, /addToFolderId=virtual-inbox/);
  assert.match(indexSrc, /!canEditMobileItemContent\(item,\s*folders,\s*selfUserId\)\)\s*return;/);
  assert.match(indexSrc, /\{canEditItem \?/);
  assert.match(indexSrc, /!canEditItem && \{ opacity: 0\.35 \}/);
  assert.match(indexSrc, /!canDeleteMobileItem\(menuItem,\s*folders,\s*selfUserId\) && \{ opacity: 0\.45 \}/);
  assert.match(foldersSrc, /const uncatFolder = folders\.find/);
  assert.match(foldersSrc, /const regularFolders = folders\.filter/);

  // S4/W24 Security separation (Email only in Profile Security) + dedicated /mcp-integrations routing
  assert.match(profileSrc, /updateAccountEmail/);
  assert.match(profileSrc, /resetSecurityStateForAuthChange/);
  assert.match(profileSrc, /emailSeqRef/);
  assert.doesNotMatch(profileSrc, /listMcpTokens|createMcpToken|revokeMcpToken|openSecurity=1/);
  assert.match(profileSrc, /router\.push\("\/mcp-integrations"\)/);
  assert.match(aiSrc, /router\.push\("\/mcp-integrations"\)/);
  assert.doesNotMatch(aiSrc, /openSecurity=1/);

  const apiSrc = readFileSync(new URL("../api.ts", import.meta.url), "utf8");
  assert.match(apiSrc, /updateAccountEmail[\s\S]*?ensureFreshSession\(60\)[\s\S]*?refreshSessionDetailed\(\)/);

  // 4. Runtime updateAccountEmail test: validation, 401->refresh->retry, and mid-flight auth clear abort
  const { updateAccountEmail } = await import("../api.ts");
  const mem = new Map();
  const memBackend = {
    getItem: async (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: async (k, v) => { mem.set(k, String(v)); },
    removeItem: async (k) => { mem.delete(k); },
  };
  __setStorageBackendsForTests({ standard: memBackend, secure: memBackend });
  const origFetch = globalThis.fetch;
  const makeFreshJwt = (sub, tag = "1") => {
    const body = btoa(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 3600, tag }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig${tag}`;
  };
  try {
    const invalidRes = await updateAccountEmail("not-an-email");
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.status, 400);

    await clearSession();
    const tok1 = makeFreshJwt("u-email-1", "1");
    const tok2 = makeFreshJwt("u-email-1", "2");
    await saveSession({
      access_token: tok1,
      refresh_token: "rt-1",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: "u-email-1", email: "old@test.local" },
    });

    const authHeadersSeen = [];
    let putCount = 0;
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      if (u.endsWith("/auth/v1/user") && init?.method === "PUT") {
        putCount += 1;
        const headers = init.headers || {};
        authHeadersSeen.push(headers.Authorization);
        assert.ok(headers.apikey, "apikey header must be set from SUPABASE_ANON_KEY");
        if (putCount === 1) {
          return { ok: false, status: 401, text: async () => JSON.stringify({ msg: "expired" }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ email: "new@test.local" }) };
      }
      if (u.includes("/auth/v1/token?grant_type=refresh_token")) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              access_token: tok2,
              refresh_token: "rt-2",
              expires_at: Math.floor(Date.now() / 1000) + 3600,
              user: { id: "u-email-1", email: "old@test.local" },
            }),
        };
      }
      return { ok: false, status: 500, text: async () => "{}" };
    };

    const retryOk = await updateAccountEmail("new@test.local");
    assert.equal(retryOk.ok, true);
    assert.deepEqual(authHeadersSeen, [`Bearer ${tok1}`, `Bearer ${tok2}`]);

    // Mid-flight clearSession aborts updateAccountEmail with 401
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/auth/v1/user") && init?.method === "PUT") {
        await clearSession();
        return { ok: true, status: 200, text: async () => JSON.stringify({ email: "race@test.local" }) };
      }
      return { ok: false, status: 500, text: async () => "{}" };
    };
    const abortedRes = await updateAccountEmail("race@test.local");
    assert.equal(abortedRes.ok, false);
    assert.equal(abortedRes.status, 401);
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
    __setStorageBackendsForTests(null);
  }

  // S5 Favorites Realtime
  assert.match(favSrc, /subscribeWorkspaceRealtime/);
});

test("Workstream C: Mobile carousel and lightbox handle slide image errors with loading, auto-refresh, and fallback UI", async () => {
  const fs = await import("node:fs");
  const itemSrc = fs.readFileSync(new URL("../../app/item/[id].tsx", import.meta.url), "utf8");
  const indexSrc = fs.readFileSync(new URL("../../app/(tabs)/index.tsx", import.meta.url), "utf8");
  assert.match(itemSrc, /failedSlideUris/);
  assert.match(itemSrc, /slideLoadingDetail/);
  assert.match(itemSrc, /slideLoadingLightbox/);
  assert.match(itemSrc, /loadedSlideUrisRef/);
  assert.match(itemSrc, /handleSlideImageError/);
  assert.match(itemSrc, /onError=\{\(\)\s*=>\s*handleSlideImageError\(activeSlideUri\)\}/);
  assert.match(itemSrc, /slideFallbackBox/);
  assert.match(indexSrc, /previewSeqRef\.current \+= 1/);
});

function findTranslationCallSpans(src, fnNames) {
  const spans = [];
  const callRe = new RegExp(`\\b(?:${fnNames.join("|")})\\s*\\(`, "g");
  const n = src.length;

  function skipQuoted(quote, startIdx) {
    let j = startIdx + 1;
    while (j < n) {
      const ch = src[j];
      if (ch === "\\") {
        j += 2;
        continue;
      }
      if (quote === "`" && ch === "$" && src[j + 1] === "{") {
        j = skipBalanced("{", "}", j + 1);
        continue;
      }
      if (ch === quote) return j + 1;
      j += 1;
    }
    return n;
  }

  function skipBalanced(openCh, closeCh, startIdx) {
    let depth = 1;
    let j = startIdx + 1;
    while (j < n && depth > 0) {
      const ch = src[j];
      if (ch === "'" || ch === '"' || ch === "`") {
        j = skipQuoted(ch, j);
        continue;
      }
      if (ch === "/" && src[j + 1] === "/") {
        const nl = src.indexOf("\n", j + 2);
        j = nl === -1 ? n : nl + 1;
        continue;
      }
      if (ch === "/" && src[j + 1] === "*") {
        const end = src.indexOf("*/", j + 2);
        j = end === -1 ? n : end + 2;
        continue;
      }
      if (ch === openCh) depth += 1;
      else if (ch === closeCh) depth -= 1;
      j += 1;
    }
    return j;
  }

  let m;
  while ((m = callRe.exec(src)) !== null) {
    const lineStart = src.lastIndexOf("\n", m.index) + 1;
    const beforeOnLine = src.slice(lineStart, m.index).trim();
    if (beforeOnLine.startsWith("//") || beforeOnLine.startsWith("*")) continue;
    const openIdx = src.indexOf("(", m.index);
    const endIdx = skipBalanced("(", ")", openIdx);
    spans.push([m.index, endIdx]);
  }
  return spans;
}

test("Workstream D: Mobile & iOS Share Extension have no untranslated hardcoded Thai UI strings", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const thaiRe = /[\u0E00-\u0E7F]/g;

  function walkTs(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "__tests__" || entry.name === "node_modules") continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...walkTs(full));
      else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) out.push(full);
    }
    return out;
  }

  const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const tsFiles = [
    ...walkTs(path.resolve(mobileRoot, "app")),
    ...walkTs(path.resolve(mobileRoot, "src")),
  ].filter((f) => path.basename(f) !== "i18n.ts");

  const allowedLine = (line, filePath, lines, i) => {
    const normPath = filePath.replace(/\\/g, "/");
    const t = line.trim();
    const nextLine = lines[i + 1] || "";
    if (!t || t.startsWith("//") || t.startsWith("/*") || t.startsWith("*")) return true;
    // Paired bilingual table fields where EN sibling sits on the adjacent line
    if (/^\s*description:\s*".*[\u0E00-\u0E7F].*"/.test(line) && /^\s*descriptionEn:\s*"/.test(nextLine)) return true;
    if (/^\s*subtitle:\s*".*[\u0E00-\u0E7F].*"/.test(line) && /^\s*subtitleEn:\s*"/.test(nextLine)) return true;
    if (/(?:^\s*|[,{]\s*)label:\s*"[^"\n]*[\u0E00-\u0E7F][^"\n]*"/.test(line) && (/,\s*labelEn:\s*"/.test(line) || /^\s*labelEn:\s*"/.test(nextLine))) return true;
    if (/^\s*nameTh:\s*".*[\u0E00-\u0E7F].*"/.test(line) && /^\s*nameEn:\s*"/.test(nextLine)) return true;
    if (/^\s*subtitleTh:\s*".*[\u0E00-\u0E7F].*"/.test(line) && /^\s*subtitleEn:\s*"/.test(nextLine)) return true;
    if (/^(?:const )?(?:QUICK_SAVE_TAGS_TH|QUICK_TAG_SUGGESTIONS_TH)\b/.test(t)) return true;
    // System folder internal canonical key checks
    if (/(?:===|!==)\s*["'](?:ยังไม่จัดหมวด|รวมไว้ดูทีหลัง)["']/.test(line)) return true;

    if (normPath.endsWith("itemHelpers.ts")) {
      const lookback = lines.slice(Math.max(0, i - 14), i + 1).join(" ");
      if (
        /\/.*[\u0E00-\u0E7F].*\//.test(line) ||
        /["']ยังไม่จัดหมวด["']|["']รวมไว้ดูทีหลัง["']|เข้าสู่ระบบ\s*(?:•\s*instagram|instagram|facebook|[\|]\s*tiktok)|facebook - เข้าสู่ระบบหรือสมัครใช้งาน|startsWith\("โพสต์จาก "\)/.test(line) ||
        /THAI_MONTH_NAMES/.test(lookback)
      ) {
        return true;
      }
    }
    if (
      normPath.endsWith("item/[id].tsx") &&
      (/descStr\.startsWith\("วิดีโอ YouTube"\)/.test(line) || /lang === "en" \? \[.*\] : \["อา",/.test(line))
    ) {
      return true;
    }
    if (normPath.endsWith("profile.tsx") && /pushStatus === "รับการแจ้งเตือนเมื่อถึงเวลาที่ตั้งไว้"/.test(line)) {
      return true;
    }
    return false;
  };

  const violations = [];
  for (const filePath of tsFiles) {
    const src = fs.readFileSync(filePath, "utf8");
    const spans = findTranslationCallSpans(src, ["tr", "pickMobileLang", "_apiTr"]);
    const lines = src.split(/\r?\n/);
    let offset = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const lineEnd = offset + line.length;
      if (!allowedLine(line, filePath, lines, i)) {
        thaiRe.lastIndex = 0;
        let match;
        let uncovered = false;
        while ((match = thaiRe.exec(line)) !== null) {
          const absIdx = offset + match.index;
          if (!spans.some(([s, e]) => absIdx >= s && absIdx < e)) {
            uncovered = true;
            break;
          }
        }
        if (uncovered) {
          violations.push(`${path.relative(process.cwd(), filePath)}:${i + 1}: ${line.trim()}`);
        }
      }
      offset = lineEnd + (src[lineEnd] === "\r" ? 2 : 1);
    }
  }
  assert.deepEqual(violations, [], `Found untranslated Thai UI strings in Mobile:\n${violations.join("\n")}`);

  // Mobile S7b runtime/template assertions
  const itemDetailSrc = fs.readFileSync(path.resolve(mobileRoot, "app/item/[id].tsx"), "utf8");
  assert.match(itemDetailSrc, /tr\(cat\.label,\s*cat\.labelEn\)/);
  assert.doesNotMatch(itemDetailSrc, />\{cat\.label\}</);
  const layoutSrc = fs.readFileSync(path.resolve(mobileRoot, "app/(tabs)/_layout.tsx"), "utf8");
  assert.match(layoutSrc, /title:\s*t\("navFavorites"\)/);
  const mobileApiSrc = fs.readFileSync(path.resolve(mobileRoot, "src/api.ts"), "utf8");
  assert.match(mobileApiSrc, /summary_language:\s*getCachedLanguage\(\) === "en" \? "en" : "th"/);

  // iOS Share Extension language sync & ShareL10n guardrail (all Swift files)
  const storageSrc = fs.readFileSync(path.resolve(mobileRoot, "src/storage.ts"), "utf8");
  assert.match(storageSrc, /sharedAuth\.saveLanguage\(next\)/);
  const keychainSwift = fs.readFileSync(path.resolve(mobileRoot, "ios/SherlinkShareExtension/ShareKeychainStore.swift"), "utf8");
  assert.match(keychainSwift, /static func loadLanguage\(\) -> String/);
  assert.match(keychainSwift, /enum ShareL10n/);

  for (const swiftFile of [
    "ShareSheetView.swift",
    "ShareApiClient.swift",
    "ShareViewController.swift",
    "ShareModels.swift",
  ]) {
    const swiftSrc = fs.readFileSync(path.resolve(mobileRoot, "ios/SherlinkShareExtension", swiftFile), "utf8");
    const sLines = swiftSrc.split(/\r?\n/);
    for (let i = 0; i < sLines.length; i += 1) {
      const l = sLines[i];
      if (/[\u0E00-\u0E7F]/.test(l) && !l.trim().startsWith("//") && !/ShareL10n\.tr\(/.test(l)) {
        assert.fail(`Untranslated Thai in ${swiftFile}:${i + 1}: ${l.trim()}`);
      }
    }
    if (swiftFile === "ShareSheetView.swift") {
      assert.match(swiftSrc, /\.environment\(\\.locale,\s*Locale\(identifier:\s*ShareL10n\.isEnglish \? "en_US" : "th_TH"\)\)/);
    }
  }
});

test("S2/S3a/S3b: Mobile Web skips SecureStore, saveSession trims session < 1500 bytes, and Home renders all items without 6-cap", async () => {
  const fs = await import("node:fs");
  const path = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  const mobileRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

  const {
    clearSession,
    saveSession,
    loadSession,
    toSecureStorageBackend,
    __setStorageBackendsForTests,
    __setSharedAuthBackendForTests,
  } = await import("../storage.ts");

  const origWindow = globalThis.window;
  const origDocument = globalThis.document;
  try {
    // 1. toSecureStorageBackend skips SecureStore when running in web runtime (window + document present)
    globalThis.window = {};
    globalThis.document = {};
    const mockSecureMod = {
      getItemAsync: async () => null,
      setItemAsync: async () => {},
      deleteItemAsync: async () => {},
    };
    assert.equal(
      toSecureStorageBackend(mockSecureMod),
      null,
      "Mobile Web PWA must return null from toSecureStorageBackend and fall back to AsyncStorage",
    );
  } finally {
    if (origWindow === undefined) delete globalThis.window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete globalThis.document;
    else globalThis.document = origDocument;
  }

  // 2. saveSession drops bulky metadata / long fields so SecureStore payload stays < 1500 bytes
  const stdMap = new Map();
  const secMap = new Map();
  const makeMapBackend = (m) => ({
    async getItem(k) {
      return m.get(k) ?? null;
    },
    async setItem(k, v) {
      m.set(k, v);
    },
    async removeItem(k) {
      m.delete(k);
    },
  });
  __setStorageBackendsForTests({ standard: makeMapBackend(stdMap), secure: makeMapBackend(secMap) });
  __setSharedAuthBackendForTests(null);
  try {
    await clearSession();
    const oversizedUser = {
      id: "usr-slim-1",
      email: "slim@example.com",
      display_name: "A".repeat(2500),
      avatar_url: "https://example.com/" + "x".repeat(2000),
      user_metadata: { bio: "y".repeat(2000) },
    };
    const ok = await saveSession({
      access_token: "acc-slim-jwt",
      refresh_token: "ref-slim-tok",
      expires_at: 1893456000,
      user: oversizedUser,
    });
    assert.equal(ok, true);
    const rawStored = secMap.get("jsi_mobile_session");
    assert.ok(rawStored && rawStored.length < 1500, `Expected slim session < 1500 bytes, got ${rawStored?.length}`);
    const loaded = await loadSession();
    assert.equal(loaded?.user?.id, "usr-slim-1");
    assert.equal(loaded?.access_token, "acc-slim-jwt");
    await clearSession();
  } finally {
    __setStorageBackendsForTests(null);
    __setSharedAuthBackendForTests(undefined);
  }

  // 3. Mobile Home index.tsx removes .slice(0, 6) cap on "all" filter and memoizes ListHeaderComponent
  const homeSrc = fs.readFileSync(path.resolve(mobileRoot, "app/(tabs)/index.tsx"), "utf8");
  assert.doesNotMatch(homeSrc, /filteredItems\.slice\(0,\s*6\)/, "Mobile Home must not truncate items to 6");
  assert.match(homeSrc, /const displayedItems = filteredItems;/);
  assert.match(homeSrc, /ListHeaderComponent=\{homeHeaderElement\}/);

  // 4. Mobile apiFetch maps transient refresh failure to 503 & fetchWorkspace preserves fuller cache on partialError
  const { apiFetch, fetchWorkspace } = await import("../api.ts");
  const { saveCachedWorkspace } = await import("../storage.ts");
  const apiStdMap = new Map();
  const apiSecMap = new Map();
  __setStorageBackendsForTests({ standard: makeMapBackend(apiStdMap), secure: makeMapBackend(apiSecMap) });
  __setSharedAuthBackendForTests(null);
  const origFetch = globalThis.fetch;
  try {
    await clearSession();
    await saveSession({
      access_token: "mob-acc-transient",
      refresh_token: "mob-rt-transient",
      user: { id: "usr-mob-t", email: "mobt@example.com" },
    });
    await saveCachedWorkspace({
      user_id: "usr-mob-t",
      items: [
        { id: "c1", url: "https://ex.com/1", title: "C1" },
        { id: "c2", url: "https://ex.com/2", title: "C2" },
        { id: "c3", url: "https://ex.com/3", title: "C3" },
      ],
      folders: [],
      reminders: [],
    });

    // 4a. Transient refresh 503 causes apiFetch to return status 503 (never 401) and keep session
    globalThis.fetch = async (url) => {
      if (String(url).includes("/token?grant_type=refresh_token")) {
        return new Response(JSON.stringify({ error: "unavailable" }), { status: 503 });
      }
      return new Response(JSON.stringify({ detail: "expired" }), { status: 401 });
    };
    const tRes = await apiFetch("/api/workspace?limit=100");
    assert.equal(tRes.status, 503, "Transient refresh failure must return 503 instead of 401");
    assert.equal((await loadSession())?.access_token, "mob-acc-transient");

    // 4b. Page-2 permanent/5xx partialError preserves fuller 3-item cache over 1-item page-1 fetch
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.includes("/api/workspace")) {
        return new Response(
          JSON.stringify({
            id: "usr-mob-t",
            items: [{ id: "p1", url: "https://ex.com/p1", title: "P1" }],
            folders: [],
            reminders: [],
            next_cursor: "2026-12-10T00:00:00Z|p1",
          }),
          { status: 200 },
        );
      }
      if (u.includes("cursor=")) {
        return new Response(JSON.stringify({ detail: "Page 2 outage" }), { status: 502 });
      }
      return new Response("{}", { status: 200 });
    };
    const ws = await fetchWorkspace();
    assert.equal(ws.offline, true);
    assert.equal(ws.items.length, 3, "partialError on page 2+ must preserve fuller 3-item cached workspace");
    await clearSession();
  } finally {
    globalThis.fetch = origFetch;
    __setStorageBackendsForTests(null);
    __setSharedAuthBackendForTests(undefined);
  }
});

test("Mobile sharely://share route exists and extracts URL from route params before fallback URL", () => {
  const fromTextParams = extractSharedPayloadFromRoute(
    { text: "https://youtu.be/abc123XYZ", title: "How One Dev" },
    "sharely://share?text=https%3A%2F%2Fexample.com%2Fold",
  );
  assert.deepEqual(
    { url: fromTextParams?.url, title: fromTextParams?.title },
    { url: "https://youtu.be/abc123XYZ", title: "How One Dev" },
  );

  const fromFallback = extractSharedPayloadFromRoute(
    {},
    "sharely://share?text=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&title=Test+Video",
  );
  assert.equal(fromFallback?.url, "https://www.youtube.com/watch?v=dQw4w9WgXcQ");
  assert.equal(fromFallback?.title, "Test Video");

  assert.equal(extractSharedPayloadFromRoute({}, "sharely:///share"), null);

  const here = dirname(fileURLToPath(import.meta.url));
  const shareRouteSrc = readFileSync(resolve(here, "../../app/share.tsx"), "utf8");
  assert.match(shareRouteSrc, /extractSharedPayloadFromRoute/);
  assert.match(shareRouteSrc, /pathname:\s*hasSession\s*\?\s*"\/\(tabs\)"\s*:\s*"\/login"/);

  const layoutSrc = readFileSync(resolve(here, "../../app/_layout.tsx"), "utf8");
  assert.match(layoutSrc, /<Stack\.Screen\s+name="share"/);
  assert.match(layoutSrc, /routeHead === "share"/);

  const homeSrc = readFileSync(resolve(here, "../../app/(tabs)/index.tsx"), "utf8");
  assert.match(homeSrc, /router\.setParams\(\{\s*sharedUrl:\s*undefined,\s*sharedTitle:\s*undefined\s*\}\)/);
});

test("W24: Dedicated Mobile MCP Integrations screen parity, guards, and runtime API calls", async () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const layoutSrc = readFileSync(resolve(here, "../../app/_layout.tsx"), "utf8");
  const mcpScreenSrc = readFileSync(resolve(here, "../../app/mcp-integrations.tsx"), "utf8");
  const i18nSrc = readFileSync(resolve(here, "../i18n.ts"), "utf8");

  // 1. Route registration & dedicated screen parity contracts
  assert.match(layoutSrc, /<Stack\.Screen\s+name="mcp-integrations"/);
  assert.match(mcpScreenSrc, /listMcpConnections/);
  assert.match(mcpScreenSrc, /revokeMcpConnection/);
  assert.match(mcpScreenSrc, /listMcpTokens/);
  assert.match(mcpScreenSrc, /createMcpToken/);
  assert.match(mcpScreenSrc, /revokeMcpToken/);
  assert.match(mcpScreenSrc, /createManualMcpOAuthClient/);
  assert.match(mcpScreenSrc, /revokeManualMcpOAuthClient/);
  assert.match(mcpScreenSrc, /buildMcpClientConfigJson/);
  assert.match(mcpScreenSrc, /useAppColors\(\)/);
  assert.match(mcpScreenSrc, /useI18n\(\)/);
  assert.match(mcpScreenSrc, /getAuthGeneration\(\)/);
  assert.match(mcpScreenSrc, /mcpLoadSeqRef/);
  assert.match(mcpScreenSrc, /mcpCreateSeqRef/);
  assert.match(mcpScreenSrc, /manualCreateSeqRef/);
  assert.match(mcpScreenSrc, /manualExpanded/);
  assert.match(i18nSrc, /mcpTitle:/);
  assert.match(i18nSrc, /mcpConnectedAppsTitle:/);
  assert.match(i18nSrc, /mcpManualTitle:/);

  // 2. Enforce repo guardrails on mcp-integrations.tsx (no FIGMA_INK., Buffer, or any)
  assert.doesNotMatch(mcpScreenSrc, /FIGMA_INK\./);
  assert.doesNotMatch(mcpScreenSrc, /\bBuffer\b/);
  assert.doesNotMatch(mcpScreenSrc, /\bas\s+any\b|:\s*any\b/);

  // 3. Runtime API tests for MCP OAuth 2.1 connections & manual OAuth clients
  const {
    listMcpConnections,
    revokeMcpConnection,
    createManualMcpOAuthClient,
    revokeManualMcpOAuthClient,
  } = await import("../api.ts");

  const mem = new Map();
  const memBackend = {
    getItem: async (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: async (k, v) => {
      mem.set(k, String(v));
    },
    removeItem: async (k) => {
      mem.delete(k);
    },
  };
  __setStorageBackendsForTests({ standard: memBackend, secure: memBackend });

  const origFetch = globalThis.fetch;
  const makeFreshJwt = (sub) => {
    const body = btoa(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + 3600 }))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "");
    return `eyJhbGciOiJIUzI1NiJ9.${body}.sig`;
  };

  try {
    await clearSession();
    await saveSession({
      access_token: makeFreshJwt("u-mcp-1"),
      refresh_token: "rt-mcp-1",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      user: { id: "u-mcp-1", email: "mcp@test.local" },
    });

    const seenCalls = [];
    globalThis.fetch = async (url, init) => {
      const u = String(url);
      const method = String(init?.method || "GET").toUpperCase();
      const hdrs = init?.headers && typeof init.headers === "object" ? init.headers : {};
      const authHeader = String(hdrs.Authorization || hdrs.authorization || "");
      seenCalls.push({ url: u, method, body: init?.body ? String(init.body) : "", hasAuth: authHeader.startsWith("Bearer ") });
      if (!authHeader.startsWith("Bearer ")) {
        return new Response(JSON.stringify({ detail: "Unauthorized" }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (u.endsWith("/api/mcp/connections") && method === "GET") {
        return new Response(
          JSON.stringify({
            mcp_url: "https://api.example.com/mcp",
            connections: [{ family_id: "fam-1", client_name: "Gemini Web", client_id: "cid-1" }],
            oauth_clients: [{ client_id: "cid-1", client_name: "Custom", redirect_uris: ["https://claude.ai/cb"] }],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/api/mcp/connections/fam%2F1") && method === "DELETE") {
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (u.endsWith("/api/mcp/oauth-clients") && method === "POST") {
        return new Response(
          JSON.stringify({ client_id: "cid-manual", client_secret: "sec-1", client_name: "Cursor" }),
          { status: 201, headers: { "Content-Type": "application/json" } },
        );
      }
      if (u.includes("/api/mcp/oauth-clients/cid%201") && method === "DELETE") {
        return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({ detail: "unexpected" }), { status: 500 });
    };

    const listRes = await listMcpConnections();
    assert.equal(listRes.ok, true);
    assert.equal(listRes.data?.connections?.length, 1);

    const revConnRes = await revokeMcpConnection("fam/1");
    assert.equal(revConnRes.ok, true);

    const createClientRes = await createManualMcpOAuthClient("  Cursor  ", " https://cursor.sh/oauth ");
    assert.equal(createClientRes.ok, true);
    assert.equal(createClientRes.data?.client_id, "cid-manual");

    const revClientRes = await revokeManualMcpOAuthClient("cid 1");
    assert.equal(revClientRes.ok, true);

    assert.equal(seenCalls.length, 4);
    assert.ok(seenCalls.every((c) => c.hasAuth));
    assert.deepEqual(
      JSON.parse(seenCalls[2].body),
      { name: "Cursor", redirect_uri: "https://cursor.sh/oauth" },
    );

    // After clearSession, no Bearer header is sent and 401 is surfaced cleanly
    await clearSession();
    const afterLogout = await listMcpConnections();
    assert.equal(afterLogout.ok, false);
    assert.equal(afterLogout.status, 401);
    assert.equal(seenCalls.at(-1)?.hasAuth, false);
  } finally {
    globalThis.fetch = origFetch;
    await clearSession();
  }
});

test("Invite deep-link route, pending token resume, and separated Android App Links config", async () => {
  const {
    extractSharedUrlFromIntent,
    setPendingInviteToken,
    getPendingInviteToken,
    consumePendingInviteToken,
  } = await import("../shareIntent.ts");

  // Invite URLs must never be misclassified as bookmark share payloads on cold start
  assert.equal(
    extractSharedUrlFromIntent("https://just-save-it-web.onrender.com/invite/tok_trip_99"),
    null,
  );
  assert.equal(extractSharedUrlFromIntent("sharely://invite/tok_trip_99"), null);

  setPendingInviteToken("  inv_tok_trip_99  ");
  assert.equal(getPendingInviteToken(), "inv_tok_trip_99");
  assert.equal(consumePendingInviteToken(), "inv_tok_trip_99");
  assert.equal(getPendingInviteToken(), "");

  const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const inviteRoutePath = resolve(mobileRoot, "app", "invite", "[token].tsx");
  assert.equal(existsSync(inviteRoutePath), true, "mobile/app/invite/[token].tsx route must exist");
  const inviteRouteSrc = readFileSync(inviteRoutePath, "utf8");
  assert.match(inviteRouteSrc, /previewFolderInvite/);
  assert.match(inviteRouteSrc, /acceptFolderInvite/);
  assert.match(inviteRouteSrc, /setPendingInviteToken/);

  const appJson = JSON.parse(readFileSync(resolve(mobileRoot, "app.json"), "utf8"));
  assert.ok(
    Array.isArray(appJson.expo?.ios?.associatedDomains) &&
      appJson.expo.ios.associatedDomains.includes("applinks:just-save-it-web.onrender.com"),
    "ios.associatedDomains must include applinks:just-save-it-web.onrender.com",
  );
  const autoVerifyFilters = (appJson.expo?.android?.intentFilters || []).filter((f) => f.autoVerify === true);
  assert.equal(autoVerifyFilters.length, 1);
  const schemes = (autoVerifyFilters[0].data || []).map((d) => d.scheme);
  assert.deepEqual(schemes, ["https"], "autoVerify intentFilter must only declare https scheme (not custom sharely scheme)");
});

test("W28 Mobile IG profile handle extraction & no-preview fallback card parity", () => {
  assert.equal(
    extractMobileInstagramProfileHandle("https://www.instagram.com/chumchumgrocery/?igsh=123"),
    "@chumchumgrocery",
  );
  assert.equal(extractMobileInstagramProfileHandle("https://instagram.com/bunny.shoot.film"), "@bunny.shoot.film");
  for (const reserved of ["p/C9xyz", "reel/Abc123", "reels/Abc123", "explore", "stories", "direct", "api", "static"]) {
    assert.equal(extractMobileInstagramProfileHandle(`https://www.instagram.com/${reserved}/`), "");
  }
  assert.equal(extractMobileInstagramProfileHandle("https://www.sculpturebangkok.com/"), "");
  assert.equal(extractMobileInstagramProfileHandle(null), "");

  const mobileRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
  const itemDetailSrc = readFileSync(resolve(mobileRoot, "app", "item", "[id].tsx"), "utf8");
  assert.match(itemDetailSrc, /extractMobileInstagramProfileHandle/);
  assert.match(itemDetailSrc, /noPreviewBox/);
  assert.match(itemDetailSrc, /noPreviewHandlePill/);
  assert.match(itemDetailSrc, /ไม่มีตัวอย่างลิงก์/);
  assert.match(itemDetailSrc, /No link preview/);
  assert.doesNotMatch(itemDetailSrc, /FIGMA_INK\./);
});



