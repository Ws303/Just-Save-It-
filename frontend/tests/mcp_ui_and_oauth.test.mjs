import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");
const repoRoot = path.resolve(frontendRoot, "..");

import { getLang, setLang, t } from "../src/i18n/index.js";
import { store } from "../src/state/store.js";
import { renderProfileBody, renderSecurityBody } from "../src/screens/profile.js";
import { renderAiPanelBody } from "../src/screens/ai.js";
import { renderMcpBody, renderMcpScreen, renderMcpConsentScreen } from "../src/screens/mcp.js";
import { isProtectedScreen, PROTECTED_SCREENS } from "../src/services/routeGuard.js";
import { buildAuthRedirectUrl } from "../src/services/supabaseAuth.js";
import { apiClient } from "../src/services/apiClient.js";

const THAI_CHAR = /[\u0E00-\u0E7F]/;

function assertZeroThaiLeak(html, label) {
  assert.equal(THAI_CHAR.test(html), false, `Thai characters leaked in EN mode: ${label}`);
}

function seedMcpState(state, lang) {
  state.ui.mcpConnections = [
    { family_id: "fam-1", client_name: "Gemini Web", last_used_at: "2026-12-12T10:00:00Z" },
  ];
  state.ui.mcpTokens = [
    { id: "tok-1", name: "Claude Desktop", token_prefix: "jsi_live_abc", revoked_at: null },
  ];
  state.ui.latestMcpRawToken = "";
  state.ui.mcpOAuthClients = [];
  state.ui.latestMcpOAuthClient = null;
  state.ui.mcpOAuthRequest = null;
  state.ui.mcpOAuthLoading = false;
  state.ui.mcpOAuthSubmitting = false;
  state.ui.mcpOAuthError = "";
  void lang;
}

test("S4: isProtectedScreen('mcp') is true and mcp/mcpConsent are in PROTECTED_SCREENS", () => {
  assert.equal(isProtectedScreen("mcp"), true);
  assert.equal(isProtectedScreen("mcpConsent"), true);
  assert.ok(PROTECTED_SCREENS.includes("mcp"));
  assert.ok(PROTECTED_SCREENS.includes("mcpConsent"));
});

test("S4: renderProfileBody shows dedicated MCP row below Connect AI on mobile & PC", () => {
  const prevLang = getLang();
  try {
    setLang("th");
    // Mobile-width: MCP row uses data-go-screen="mcp" and appears after the ai row
    store.state.ui.viewportMode = "mobile";
    const mobileHtml = renderProfileBody(store.state);
    assert.match(mobileHtml, /data-go-screen="mcp"/);
    const aiIdx = mobileHtml.indexOf('data-nav="ai"');
    const mcpIdx = mobileHtml.indexOf('data-go-screen="mcp"');
    assert.ok(aiIdx !== -1, "ai row missing on mobile profile");
    assert.ok(mcpIdx > aiIdx, "MCP row must come after the Connect AI row");

    // PC/Web: MCP row uses data-pc-section="mcp"
    store.state.ui.viewportMode = "web";
    const pcHtml = renderProfileBody(store.state);
    assert.match(pcHtml, /data-pc-section="mcp"/);
    const pcAiIdx = pcHtml.indexOf('data-pc-section="ai"');
    const pcMcpIdx = pcHtml.indexOf('data-pc-section="mcp"');
    assert.ok(pcAiIdx !== -1, "ai row missing on PC profile");
    assert.ok(pcMcpIdx > pcAiIdx, "MCP row must come after the Connect AI row");
  } finally {
    setLang(prevLang);
    store.state.ui.viewportMode = "mobile";
  }
});

test("S4: renderSecurityBody keeps account controls but has ZERO MCP markup", () => {
  const prevLang = getLang();
  try {
    setLang("th");
    store.state.ui.viewportMode = "mobile";
    const secHtml = renderSecurityBody(store.state);
    // Security retains its core account controls
    assert.match(secHtml, /data-update-account-email="1"/);
    assert.match(secHtml, /data-send-password-reset="1"/);
    assert.match(secHtml, /data-action="open-delete-account"/);
    // MCP controls must NOT live in Account & Security
    assert.doesNotMatch(secHtml, /create-mcp-token/);
    assert.doesNotMatch(secHtml, /mcpTokenNameInput/);
    assert.doesNotMatch(secHtml, /MCP Tokens/);
  } finally {
    setLang(prevLang);
  }
});

test("S4: renderAiPanelBody shortcut points to mcp (NOT security)", () => {
  const prevLang = getLang();
  try {
    setLang("th");
    store.state.ui.viewportMode = "mobile";
    const aiHtml = renderAiPanelBody(store.state);
    assert.match(aiHtml, /data-go-screen="mcp"/);
    assert.doesNotMatch(aiHtml, /data-go-screen="security"/);

    store.state.ui.viewportMode = "web";
    const aiPcHtml = renderAiPanelBody(store.state);
    assert.match(aiPcHtml, /data-pc-section="mcp"/);
    assert.doesNotMatch(aiPcHtml, /data-pc-section="security"/);
  } finally {
    setLang(prevLang);
    store.state.ui.viewportMode = "mobile";
  }
});

test("S4: renderMcpScreen & renderMcpBody render all 4 sections in TH and EN", () => {
  const prevLang = getLang();
  try {
    // --- TH mode ---
    setLang("th");
    store.state.ui.viewportMode = "mobile";
    seedMcpState(store.state, "th");
    const thBody = renderMcpBody(store.state);
    // Section 1: 1-Click OAuth URL & Guide
    assert.match(thBody, /id="mcpCanonicalUrlCode"/);
    assert.match(thBody, /data-action="copy-mcp-url"/);
    assert.match(thBody, /OAuth 2\.1/);
    // Section 2: Connected AI Apps + Disconnect (attributes render on separate lines)
    assert.match(thBody, /data-action="revoke-mcp-connection"[\s\S]*?data-id="fam-1"/);
    assert.match(thBody, /Gemini Web/);
    // Section 3: PATs + Copy JSON
    assert.match(thBody, /id="mcpTokenNameInput"/);
    assert.match(thBody, /data-action="create-mcp-token"/);
    assert.match(thBody, /data-action="revoke-mcp-token" data-id="tok-1"/);
    // Section 4: Collapsible Manual OAuth Client
    assert.match(thBody, /<details/);
    assert.match(thBody, /id="mcpManualClientNameInput"/);
    assert.match(thBody, /id="mcpManualRedirectUriInput"/);
    assert.match(thBody, /data-action="create-mcp-oauth-client"/);

    const thScreen = renderMcpScreen(store.state);
    assert.match(thScreen, /data-nav="profile"/);
    assert.match(thScreen, /id="mcpCanonicalUrlCode"/);

    // --- EN mode: same 4 sections, zero Thai leakage ---
    setLang("en");
    seedMcpState(store.state, "en");
    const enBody = renderMcpBody(store.state);
    assert.match(enBody, /id="mcpCanonicalUrlCode"/);
    assert.match(enBody, /data-action="copy-mcp-url"/);
    assert.match(enBody, /data-action="revoke-mcp-connection"[\s\S]*?data-id="fam-1"/);
    assert.match(enBody, /id="mcpTokenNameInput"/);
    assert.match(enBody, /data-action="create-mcp-token"/);
    assert.match(enBody, /data-action="revoke-mcp-token" data-id="tok-1"/);
    assert.match(enBody, /<details/);
    assert.match(enBody, /id="mcpManualClientNameInput"/);
    assert.match(enBody, /id="mcpManualRedirectUriInput"/);
    assert.match(enBody, /data-action="create-mcp-oauth-client"/);
    assertZeroThaiLeak(enBody, "renderMcpBody EN");

    const enScreen = renderMcpScreen(store.state);
    assert.match(enScreen, /data-nav="profile"/);
    assertZeroThaiLeak(enScreen, "renderMcpScreen EN");
  } finally {
    setLang(prevLang);
    store.state.ui.viewportMode = "mobile";
  }
});

test("S4: PAT one-time raw token box & manual OAuth client reveal render in EN", () => {
  const prevLang = getLang();
  try {
    setLang("en");
    store.state.ui.viewportMode = "mobile";
    seedMcpState(store.state, "en");
    store.state.ui.latestMcpRawToken = "jsi_live_onetime_token_123";
    store.state.ui.latestMcpOAuthClient = { client_id: "jsi_cli_1234", client_secret: "secret_abc" };

    const enBody = renderMcpBody(store.state);
    // One-time PAT reveal + Copy JSON config
    assert.match(enBody, /jsi_live_onetime_token_123/);
    assert.match(enBody, /data-action="copy-mcp-raw-token"/);
    assert.match(enBody, /data-action="copy-mcp-config"/);
    // One-time manual OAuth Client ID & Secret reveal
    assert.match(enBody, /jsi_cli_1234/);
    assert.match(enBody, /secret_abc/);
    assert.match(enBody, /data-action="copy-mcp-oauth-client-id"/);
    assert.match(enBody, /data-action="copy-mcp-oauth-client-secret"/);
    assertZeroThaiLeak(enBody, "renderMcpBody EN (reveals)");
  } finally {
    setLang(prevLang);
  }
});

test("S4: renderMcpConsentScreen renders client name, redirect host, Allow & Deny in TH & EN", () => {
  const prevLang = getLang();
  try {
    const consentReq = {
      request_id: "req-1",
      client_name: "Gemini Web",
      redirect_host: "gemini.google.com",
      scope: "mcp:tools",
      expires_at: "2026-12-12T10:10:00Z",
    };

    // --- TH ---
    setLang("th");
    store.state.ui.viewportMode = "mobile";
    store.state.ui.mcpOAuthRequest = consentReq;
    store.state.ui.mcpOAuthLoading = false;
    store.state.ui.mcpOAuthSubmitting = false;
    store.state.ui.mcpOAuthError = "";
    const thConsent = renderMcpConsentScreen(store.state);
    assert.match(thConsent, /Gemini Web/);
    assert.match(thConsent, /gemini\.google\.com/);
    assert.match(thConsent, /mcp:tools/);
    assert.match(thConsent, /data-action="mcp-oauth-approve"/);
    assert.match(thConsent, /data-action="mcp-oauth-deny"/);
    assert.match(thConsent, new RegExp(t("mcpConsentAllow")));
    assert.match(thConsent, new RegExp(t("mcpConsentDeny")));

    // --- EN: same actions + zero Thai leakage ---
    setLang("en");
    store.state.ui.mcpOAuthRequest = consentReq;
    const enConsent = renderMcpConsentScreen(store.state);
    assert.match(enConsent, /Gemini Web/);
    assert.match(enConsent, /gemini\.google\.com/);
    assert.match(enConsent, /mcp:tools/);
    assert.match(enConsent, /data-action="mcp-oauth-approve"/);
    assert.match(enConsent, /data-action="mcp-oauth-deny"/);
    assert.match(enConsent, /Allow Access/);
    assert.match(enConsent, /Deny/);
    assertZeroThaiLeak(enConsent, "renderMcpConsentScreen EN");

    // Web (PC) variant also renders the consent card
    store.state.ui.viewportMode = "web";
    const webConsent = renderMcpConsentScreen(store.state);
    assert.match(webConsent, /data-action="mcp-oauth-approve"/);
    assert.match(webConsent, /data-action="mcp-oauth-deny"/);
    assertZeroThaiLeak(webConsent, "renderMcpConsentScreen EN (web)");
  } finally {
    setLang(prevLang);
    store.state.ui.viewportMode = "mobile";
    store.state.ui.mcpOAuthRequest = null;
  }
});

test("S4: extension popup + i18n expose openMcpBtn with TH and EN translations", () => {
  const popupHtml = fs.readFileSync(path.join(repoRoot, "extension", "popup.html"), "utf8");
  assert.match(popupHtml, /id="openMcpBtn"/);
  assert.match(popupHtml, /data-i18n="openMcpBtn"/);

  const i18nSrc = fs.readFileSync(path.join(repoRoot, "extension", "i18n.js"), "utf8");
  const thMatch = i18nSrc.match(/openMcpBtn:\s*"([^"]*)"/);
  assert.ok(thMatch, "openMcpBtn TH translation missing in extension/i18n.js");
  assert.match(thMatch[1], /MCP/);
  assert.ok(THAI_CHAR.test(thMatch[1]), "openMcpBtn first (TH) translation should contain Thai text");

  const enMatch = i18nSrc.match(/openMcpBtn:\s*"([^"]*External[^"]*)"/);
  assert.ok(enMatch, "openMcpBtn EN translation missing in extension/i18n.js");
  assert.match(enMatch[1], /External AI \(MCP\)/);
  assert.equal(THAI_CHAR.test(enMatch[1]), false, "openMcpBtn EN translation must be pure English");
});

test("S4: OAuth pending state cleanup, ?section=mcp Google redirect, and Web confirm/stale guards", async () => {
  const origSessionStorage = globalThis.sessionStorage;
  const origFetch = globalThis.fetch;
  const origMode = store.state.api.mode;
  const origToken = store.state.api.bearerToken;
  const ssMap = new Map();
  globalThis.sessionStorage = {
    getItem: (k) => (ssMap.has(k) ? ssMap.get(k) : null),
    setItem: (k, v) => ssMap.set(k, String(v)),
    removeItem: (k) => ssMap.delete(k),
  };

  try {
    // 1. clearSession clears pending MCP OAuth state + sessionStorage
    ssMap.set("sherlink_pending_mcp_oauth_v1", "req-stale-1");
    store.state.ui.mcpOAuthPendingId = "req-stale-1";
    store.state.ui.mcpOAuthRequest = { request_id: "req-stale-1", client_name: "Old App" };
    store.state.ui.mcpOAuthError = "prev error";
    store.state.ui.mcpOAuthLoading = true;
    store.state.ui.mcpOAuthSubmitting = true;

    store.clearSession({ redirectToLogin: false, clearWorkspace: false });

    assert.equal(store.state.ui.mcpOAuthPendingId, "");
    assert.equal(store.state.ui.mcpOAuthRequest, null);
    assert.equal(store.state.ui.mcpOAuthError, "");
    assert.equal(store.state.ui.mcpOAuthLoading, false);
    assert.equal(store.state.ui.mcpOAuthSubmitting, false);
    assert.equal(ssMap.has("sherlink_pending_mcp_oauth_v1"), false);

    // 2. buildAuthRedirectUrl preserves section=mcp across Google OAuth redirects
    const redirUrl = buildAuthRedirectUrl({
      location: { href: "https://app.sherlink.test/?section=mcp&foo=bar", origin: "https://app.sherlink.test", pathname: "/" },
    });
    assert.equal(redirUrl, "https://app.sherlink.test/?section=mcp");

    // 3. fetchMcpOAuthRequest clears pending ID & sessionStorage on 404/410
    ssMap.set("sherlink_pending_mcp_oauth_v1", "req-expired-410");
    store.state.ui.mcpOAuthPendingId = "req-expired-410";
    store.state.api.mode = "live";
    store.state.api.bearerToken = "live-jwt-test";
    globalThis.fetch = async () =>
      new Response(JSON.stringify({ detail: "Request expired" }), {
        status: 410,
        headers: { "Content-Type": "application/json" },
      });

    const expRes = await apiClient.fetchMcpOAuthRequest("req-expired-410");
    assert.equal(expRes.ok, false);
    assert.equal(expRes.status, 410);
    assert.equal(store.state.ui.mcpOAuthPendingId, "");
    assert.equal(ssMap.has("sherlink_pending_mcp_oauth_v1"), false);

    // 4. main.js + mcp.js wiring contracts for clean boot, double-submit, confirm, dismiss
    const mainSrc = fs.readFileSync(path.join(frontendRoot, "src", "main.js"), "utf8");
    const mcpSrc = fs.readFileSync(path.join(frontendRoot, "src", "screens", "mcp.js"), "utf8");
    assert.match(mainSrc, /else if \(oauthCode \|\| hasOAuthHash\) \{\s*mcpOAuthId = loadPendingMcpOAuthId\(\) \|\| null;\s*\} else \{\s*savePendingMcpOAuthId\(null\);/s);
    assert.match(mainSrc, /if \(ui\.mcpOAuthSubmitting\) return;/);
    assert.match(mainSrc, /async function _runConfirmedMcpAction\(/);
    assert.match(mainSrc, /window\.confirm\(confirmMessage\)/);
    assert.match(mainSrc, /if \(res\?\.stale\) return;/);
    assert.match(mainSrc, /if \(redirect\.screen === "mcp"\)/);
    assert.match(mcpSrc, /data-action="dismiss-mcp-raw-token"/);
    assert.match(mcpSrc, /data-action="dismiss-mcp-oauth-client"/);
  } finally {
    globalThis.sessionStorage = origSessionStorage;
    globalThis.fetch = origFetch;
    store.state.api.mode = origMode;
    store.state.api.bearerToken = origToken;
    store.state.ui.mcpOAuthPendingId = "";
    store.state.ui.mcpOAuthRequest = null;
    store.state.ui.mcpOAuthError = "";
  }
});

test("Invite regression: previewInvite retries on authGeneration bump, landing never leaks folders[0], and native app URLs + assetlinks are valid", async () => {
  const { renderInviteLandingScreen, buildInviteNativeAppUrls } = await import("../src/screens/auth.js");
  const origFetch = globalThis.fetch;
  const origMode = store.state.api.mode;
  const origFolders = store.state.data.folders;
  const origActiveFolderId = store.state.ui.activeFolderId;
  const origPendingToken = store.state.ui.pendingInviteToken;
  const origPreview = store.state.ui.invitePreview;
  const origLoading = store.state.ui.invitePreviewLoading;
  const origErr = store.state.ui.invitePreviewError;

  try {
    // 1. Live invite token landing MUST NOT fall back to folders[0] while loading or on error
    store.state.data.folders = [
      { id: "own-folder-1", name: "โฟลเดอร์ส่วนตัวที่ไม่เกี่ยว", cover: null, role: "owner" },
    ];
    store.state.ui.activeFolderId = "own-folder-1";
    store.state.ui.pendingInviteToken = "tok-pattaya-123";
    store.state.ui.invitePreview = null;
    store.state.ui.invitePreviewLoading = true;
    store.state.ui.invitePreviewError = "";

    const loadingHtml = renderInviteLandingScreen(store.state);
    assert.doesNotMatch(loadingHtml, /โฟลเดอร์ส่วนตัวที่ไม่เกี่ยว/);
    assert.match(loadingHtml, /data-open-invite-in-app="tok-pattaya-123"/);
    assert.match(loadingHtml, /data-accept-invite=""\s+disabled/);

    // Once preview arrives, exact invited folder name renders (still never folders[0])
    store.state.ui.invitePreviewLoading = false;
    store.state.ui.invitePreview = {
      token: "tok-pattaya-123",
      valid: true,
      folder_id: "fld-pattaya",
      folder_name: "ทริปเที่ยวพัทยา",
      inviter_name: "ปป",
      item_count: 5,
      member_count: 2,
      role: "viewer",
    };
    const loadedHtml = renderInviteLandingScreen(store.state);
    assert.match(loadedHtml, /ทริปเที่ยวพัทยา/);
    assert.doesNotMatch(loadedHtml, /โฟลเดอร์ส่วนตัวที่ไม่เกี่ยว/);
    assert.match(loadedHtml, /data-open-invite-in-app="tok-pattaya-123"/);

    // 2. previewInvite retries automatically if authGeneration bumps mid-flight
    store.state.api.mode = "live";
    let fetchCount = 0;
    globalThis.fetch = async () => {
      fetchCount += 1;
      if (fetchCount === 1) {
        store.state.api.authGeneration = (store.state.api.authGeneration || 0) + 1;
      }
      return new Response(
        JSON.stringify({
          token: "tok-pattaya-123",
          valid: true,
          folder_id: "fld-pattaya",
          folder_name: "ทริปเที่ยวพัทยา",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    const pvRes = await apiClient.previewInvite("tok-pattaya-123");
    assert.equal(pvRes.ok, true);
    assert.equal(pvRes.data?.folder_name, "ทริปเที่ยวพัทยา");
    assert.equal(fetchCount, 2, "previewInvite must retry once after stale authGeneration bump");

    // 3. Native app handoff URL builder produces valid sharely:// and Android intent:// with ?web=1 fallback
    const urls = buildInviteNativeAppUrls("tok-pattaya-123", "https://just-save-it-web.onrender.com/invite/tok-pattaya-123");
    assert.equal(urls.customSchemeUrl, "sharely://invite/tok-pattaya-123");
    assert.match(urls.androidIntentUrl, /^intent:\/\/invite\/tok-pattaya-123#Intent;scheme=sharely;package=com\.woraset\.justsaveit;S\.browser_fallback_url=/);
    assert.match(urls.fallbackWebUrl, /[?&]web=1/);

    // 4. Android App Links assetlinks.json exists and targets com.woraset.justsaveit
    const assetLinksRaw = fs.readFileSync(path.join(frontendRoot, ".well-known", "assetlinks.json"), "utf8");
    const assetLinks = JSON.parse(assetLinksRaw);
    assert.ok(Array.isArray(assetLinks) && assetLinks.length >= 1);
    assert.equal(assetLinks[0]?.target?.package_name, "com.woraset.justsaveit");

    // 5. Out-of-order pre-join hydrateWorkspace cannot clobber newer force: true hydrateWorkspace
    const origAuth = store.state.data.user.isAuthenticated;
    const origBearer = store.state.api.bearerToken;
    store.state.data.user.isAuthenticated = true;
    store.state.api.bearerToken = "live-jwt-race-test";
    let resolveSlowPreJoin;
    let callIdx = 0;
    globalThis.fetch = async () => {
      callIdx += 1;
      if (callIdx === 1) {
        await new Promise((r) => {
          resolveSlowPreJoin = r;
        });
        return new Response(
          JSON.stringify({ folders: [{ id: "old-f1", name: "Old Only" }], items: [], tags: [], reminders: [] }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({
          folders: [
            { id: "old-f1", name: "Old Only" },
            { id: "joined-f2", name: "ทริปเที่ยวพัทยา" },
          ],
          items: [],
          tags: [],
          reminders: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    };
    try {
      const slowTask = apiClient.hydrateWorkspace();
      const fastForced = await apiClient.hydrateWorkspace({ force: true });
      assert.equal(fastForced.ok, true);
      assert.ok(store.state.data.folders.some((f) => f.id === "joined-f2"));
      resolveSlowPreJoin();
      const slowResult = await slowTask;
      assert.equal(slowResult.stale, true);
      assert.ok(
        store.state.data.folders.some((f) => f.id === "joined-f2"),
        "Stale pre-join hydrate must not overwrite newly joined folder",
      );
    } finally {
      store.state.data.user.isAuthenticated = origAuth;
      store.state.api.bearerToken = origBearer;
    }
  } finally {
    globalThis.fetch = origFetch;
    store.state.api.mode = origMode;
    store.state.data.folders = origFolders;
    store.state.ui.activeFolderId = origActiveFolderId;
    store.state.ui.pendingInviteToken = origPendingToken;
    store.state.ui.invitePreview = origPreview;
    store.state.ui.invitePreviewLoading = origLoading;
    store.state.ui.invitePreviewError = origErr;
  }
});
