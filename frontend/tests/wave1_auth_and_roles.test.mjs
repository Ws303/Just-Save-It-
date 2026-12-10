import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

import { store } from "../src/state/store.js";
import { apiClient } from "../src/services/apiClient.js";
import { renderLinkDetailScreen } from "../src/screens/links.js";
import { renderWebView } from "../src/screens/webExtension.js";
import { renderPostMenuAndDialog } from "../src/screens/common.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../..");

function mkResp(status, data) {
  const text = data === null || data === undefined ? "" : JSON.stringify(data);
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 401 ? "Unauthorized" : status === 502 ? "Bad Gateway" : "OK",
    async text() {
      return text;
    },
    async json() {
      return data;
    },
  };
}

test("C2: Interactive Web mutations redirect to login on confirmed 401 instead of leaving zombie session", async () => {
  const origFetch = globalThis.fetch;
  const snapshot = structuredClone({
    api: store.state.api,
    user: store.state.data.user,
    links: store.state.data.links,
    folders: store.state.data.folders,
    ui: store.state.ui,
  });

  try {
    store.state.api.mode = "live";
    store.state.api.baseUrl = "http://127.0.0.1:8000";
    store.state.api.bearerToken = "expired-jwt";
    store.state.api.refreshToken = "invalid-refresh";
    store.state.ui.authGuardEnabled = true;
    store.state.ui.screen = "linkDetail";
    store.state.ui.viewportMode = "mobile";
    store.state.ui.activeLinkId = "it-c2";
    store.state.data.user = {
      id: "usr-c2",
      email: "c2@example.com",
      displayName: "May",
      isAuthenticated: true,
    };
    store.state.data.links = [
      { id: "it-c2", url: "https://example.com/c2", title: "C2", favorite: false, status: "unread", tags: [] },
    ];

    // Case 1: Refresh returns 502 (transient Render cold start) -> keep session alive
    globalThis.fetch = async (url) => {
      const u = String(url);
      if (u.endsWith("/api/auth/refresh")) return mkResp(502, { detail: "Bad Gateway" });
      return mkResp(401, { detail: "Token expired" });
    };
    const transientRes = await apiClient.patchLink("it-c2", { favorite: true });
    assert.equal(transientRes, null);
    assert.equal(store.state.data.user.isAuthenticated, true, "502 during refresh must NOT clear session");
    assert.equal(store.state.ui.screen, "linkDetail");

    // Case 2: Confirmed 401 on refresh -> clears session and redirects to login
    globalThis.fetch = async () => mkResp(401, { detail: "Invalid refresh token" });
    const expiredRes = await apiClient.patchLink("it-c2", { favorite: true });
    assert.equal(expiredRes, null);
    assert.equal(store.state.data.user.isAuthenticated, false, "Confirmed 401 must end zombie session");
    assert.equal(store.state.ui.screen, "login", "Confirmed 401 on interactive mutation must redirect to login");
    assert.equal(store.state.ui.postAuthRedirect?.screen, "linkDetail");
  } finally {
    globalThis.fetch = origFetch;
    store.state.api = snapshot.api;
    store.state.data.user = snapshot.user;
    store.state.data.links = snapshot.links;
    store.state.data.folders = snapshot.folders;
    store.state.ui = snapshot.ui;
  }
});

test("H9: Chrome Extension preserves session & OFFLINE_QUEUE on 502/network refresh error, wipes on confirmed 401", async () => {
  const storeMap = new Map();
  const chromeMock = {
    runtime: { lastError: null },
    storage: {
      local: {
        get(keys, cb) {
          const out = {};
          const list = Array.isArray(keys) ? keys : typeof keys === "string" ? [keys] : Object.keys(keys || {});
          for (const k of list) if (storeMap.has(k)) out[k] = storeMap.get(k);
          cb(out);
        },
        set(values, cb) {
          for (const [k, v] of Object.entries(values || {})) storeMap.set(k, structuredClone(v));
          if (cb) cb();
        },
        remove(keys, cb) {
          const list = Array.isArray(keys) ? keys : [keys];
          for (const k of list) storeMap.delete(k);
          if (cb) cb();
        },
      },
    },
  };

  let refreshMode = "502";
  const apiCode = fs.readFileSync(path.join(repoRoot, "extension", "api.js"), "utf8");
  const sandbox = {
    globalThis: {},
    chrome: chromeMock,
    URL,
    Date,
    Math,
    console,
    setTimeout,
    clearTimeout,
    fetch: async (url) => {
      if (String(url).endsWith("/api/auth/refresh")) {
        if (refreshMode === "502") return mkResp(502, { detail: "Cold start" });
        if (refreshMode === "network") throw new TypeError("Failed to fetch");
        return mkResp(401, { detail: "Revoked" });
      }
      return mkResp(401, { detail: "Expired access token" });
    },
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;
  vm.runInNewContext(apiCode, sandbox, { filename: "extension/api.js" });
  const extApi = sandbox.JustSaveItApi;

  await extApi.saveAuthSession({
    access_token: "tok-h9",
    refresh_token: "ref-h9",
    user: { id: "usr-h9", email: "h9@example.com" },
  });
  await extApi.enqueueOfflineSave({ url: "https://example.com/keep-me", title: "Keep Offline" });

  // 1. 502 cold start during refresh -> preserves session & OFFLINE_QUEUE
  refreshMode = "502";
  await assert.rejects(() => extApi.apiRequest("/api/items", { method: "POST", body: { url: "https://example.com/x" } }));
  assert.equal((await extApi.getOfflineQueue("usr-h9")).length, 1, "502 refresh must keep OFFLINE_QUEUE");
  assert.equal((await extApi.getSessionState()).accessToken, "tok-h9");

  // 2. Network drop during refresh -> preserves session & OFFLINE_QUEUE
  refreshMode = "network";
  await assert.rejects(() => extApi.apiRequest("/api/items", { method: "POST", body: { url: "https://example.com/x" } }));
  assert.equal((await extApi.getOfflineQueue("usr-h9")).length, 1, "Network drop during refresh must keep OFFLINE_QUEUE");

  // 3. Confirmed 401 on refresh -> clears session & OFFLINE_QUEUE
  refreshMode = "401";
  await assert.rejects(() => extApi.apiRequest("/api/items", { method: "POST", body: { url: "https://example.com/x" } }));
  assert.equal(storeMap.has(extApi.STORAGE_KEYS.OFFLINE_QUEUE), false, "Confirmed 401 clears queue");
  assert.equal((await extApi.getSessionState()).accessToken, "");
});

test("H8: Viewer cannot see edit/delete/AI controls in Web Mobile, Web Desktop, or Post Menu", () => {
  const viewerState = {
    data: {
      user: { id: "usr-viewer", isAuthenticated: true },
      folders: [{ id: "fld-v", name: "Shared ReadOnly", role: "viewer" }],
      links: [
        {
          id: "it-v",
          ownerId: "usr-viewer", // Even if former owner before downgrade, viewer role blocks edit
          folderId: "fld-v",
          url: "https://example.com/v",
          title: "Viewer Post",
          status: "unread",
          tags: ["coffee"],
          note: "Read only note",
          aiSummary: "",
          favorite: false,
          isPinned: false,
          reminder: null,
        },
      ],
    },
    ui: {
      screen: "linkDetail",
      activeLinkId: "it-v",
      activeFolderId: "fld-v",
      itemEngagementById: {},
      activeSheet: { type: "postMenu", linkId: "it-v", folderContextId: "fld-v" },
    },
  };

  const mobHtml = renderLinkDetailScreen(viewerState);
  assert.doesNotMatch(mobHtml, /data-toggle-seen=/);
  assert.doesNotMatch(mobHtml, /data-action="remove-tag-inline"/);
  assert.doesNotMatch(mobHtml, /data-action="toggle-tag-popover"/);
  assert.doesNotMatch(mobHtml, /data-action="toggle-note-edit"/);
  assert.doesNotMatch(mobHtml, /data-action="open-ai-confirm"/);
  assert.doesNotMatch(mobHtml, /data-toggle-fav=/);
  assert.doesNotMatch(mobHtml, /data-toggle-pin=/);
  assert.match(mobHtml, /data-open-reminder=/, "Personal reminder stays available for viewers");
  assert.match(mobHtml, /ดูอย่างเดียว/);

  const pcHtml = renderWebView({
    ...viewerState,
    ui: { ...viewerState.ui, viewportMode: "web", pcSection: "linkDetail" },
  });
  assert.doesNotMatch(pcHtml, /data-toggle-seen=/);
  assert.doesNotMatch(pcHtml, /data-action="remove-tag-inline"/);
  assert.doesNotMatch(pcHtml, /data-action="open-ai-confirm"/);
  assert.doesNotMatch(pcHtml, /data-toggle-fav=/);
  assert.match(pcHtml, /data-open-reminder=/);

  const menuHtml = renderPostMenuAndDialog(
    viewerState.ui,
    viewerState.data.links,
    viewerState.data.folders,
    "usr-viewer",
  );
  assert.doesNotMatch(menuHtml, /data-confirm-delete-post=/);
  assert.doesNotMatch(menuHtml, /data-open-move-folder=/);
});
