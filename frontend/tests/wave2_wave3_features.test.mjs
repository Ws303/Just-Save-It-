import test from "node:test";
import assert from "node:assert/strict";

import { getAvatarInitial, getLang, pickLang, setLang, t } from "../src/i18n/index.js";
import { AI_PROVIDER_PRESETS, MCP_TOOLS_CATALOG } from "../src/data/seed.js";
import { store } from "../src/state/store.js";
import { renderLoginScreen, renderWebAuthView } from "../src/screens/auth.js";
import { renderHomeScreen } from "../src/screens/home.js";
import { renderProfileBody, renderSecurityBody } from "../src/screens/profile.js";
import { renderMcpBody } from "../src/screens/mcp.js";
import { renderAiPanelBody } from "../src/screens/ai.js";
import { renderSaveAndReminderSheets } from "../src/screens/links.js";
import { noteLocalMutation, isRecentLocalEcho } from "../src/services/realtimeClient.js";

test("Wave 3 [i18n + U6]: TH/EN switching renders official Figma EN strings cleanly and restores TH", () => {
  const prevLang = getLang();
  try {
    setLang("th");
    assert.equal(getLang(), "th");
    assert.equal(t("brandSlogan"), "เซฟลิงก์ที่ชอบ กลับมาดูได้ทุกเมื่อ");

    const loginTh = renderLoginScreen(store.state);
    assert.match(loginTh, /เซฟลิงก์ที่ชอบ กลับมาดูได้ทุกเมื่อ/);
    assert.match(loginTh, /เข้าสู่ระบบด้วยอีเมล/);
    assert.match(loginTh, /data-action="set-ui-lang" data-lang="en"/);

    const pcAuthTh = renderWebAuthView(store.state);
    assert.match(pcAuthTh, /เซฟลิงก์ที่ชอบ/);

    setLang("en");
    assert.equal(getLang(), "en");
    assert.equal(pickLang("ไทย", "English"), "English");

    const loginEn = renderLoginScreen(store.state);
    assert.match(loginEn, /Save what you love\. Come back to it anytime\./);
    assert.match(loginEn, /Sign in with email/);
    assert.match(loginEn, /Continue with Google/);

    const pcAuthEn = renderWebAuthView(store.state);
    assert.match(pcAuthEn, /Sign in/);
    assert.match(pcAuthEn, /Open your library of saved links, folders, and favorites\./);

    const homeEn = renderHomeScreen(store.state);
    assert.match(homeEn, /Add link/);
    assert.match(homeEn, /Search links, notes, or tags/);
    assert.match(homeEn, /My folders/);
    assert.match(homeEn, /Recently saved/);

    const profileEn = renderProfileBody(store.state);
    assert.match(profileEn, /Settings/);
    assert.match(profileEn, /Language/);
    assert.match(profileEn, /Export saved data/);
    assert.match(profileEn, /Sign out/);

    const aiEn = renderAiPanelBody(store.state);
    assert.match(aiEn, /Connect AI/);
    assert.match(aiEn, /Connect and test/);
  } finally {
    setLang(prevLang);
  }
});

test("Wave 3 [U1]: getAvatarInitial skips Thai leading vowels and combining marks cleanly", () => {
  assert.equal(getAvatarInitial("เก้า"), "ก");
  assert.equal(getAvatarInitial("แอม"), "อ");
  assert.equal(getAvatarInitial("โอ๊ต"), "อ");
  assert.equal(getAvatarInitial("ไบร์ท"), "บ");
  assert.equal(getAvatarInitial("ใบบัว"), "บ");
  assert.equal(getAvatarInitial("เมย์"), "ม");
  assert.equal(getAvatarInitial("alice", "alice@example.com"), "A");
  assert.equal(getAvatarInitial("", "may@example.com"), "M");
  assert.equal(getAvatarInitial("", ""), "U");
});

test("Wave 2/3 [C3, H4, H7, F7, U3, U4]: MCP Tokens UI, recurring reminder, F7 filter drawer, clean presets & empty states", () => {
  setLang("th");
  // U3: No internal backend path or raw HTTP header names in user-facing AI descriptions
  assert.equal(AI_PROVIDER_PRESETS.every((p) => !/backend\/Ai|X-AI-Provider/i.test(p.description)), true);
  assert.equal(MCP_TOOLS_CATALOG.length, 22);

  // C3: MCP Tokens management rendered cleanly in the dedicated MCP screen (S4: NOT inside Security)
  store.state.ui.latestMcpRawToken = "jsi_live_test_token_123";
  store.state.ui.mcpTokens = [
    { id: "tok-1", name: "Claude Desktop", token_prefix: "jsi_live_abc", revoked_at: null },
  ];
  const mcpHtml = renderMcpBody(store.state);
  assert.match(mcpHtml, /id="mcpTokenNameInput"/);
  assert.match(mcpHtml, /data-action="create-mcp-token"/);
  assert.match(mcpHtml, /data-action="copy-mcp-raw-token"/);
  assert.match(mcpHtml, /data-action="revoke-mcp-token" data-id="tok-1"/);
  // Negative: Account & Security no longer contains any MCP controls
  const secHtml = renderSecurityBody(store.state);
  assert.doesNotMatch(secHtml, /create-mcp-token/);
  assert.doesNotMatch(secHtml, /mcpTokenNameInput/);

  // H4 + H7 + U2: Reminder sheet renders recurring controls & 24h time input
  const firstLink = store.state.data.links[0];
  store.state.ui.activeSheet = {
    type: "reminder",
    itemId: firstLink.id,
    yearMonth: "2026-12",
    day: 25,
    time: "18:00",
    scheduleType: "every_n_days",
    repeatEveryDays: 3,
  };
  const remHtml = renderSaveAndReminderSheets(store.state);
  assert.match(remHtml, /class="figma-recurrence-row"/);
  assert.match(remHtml, /type="time"[\s\S]*lang="en-GB"/);

  // F7: Filter drawer toggle & chips render on Home when open
  store.state.ui.filterDrawerOpen = true;
  const homeFilteredHtml = renderHomeScreen(store.state);
  assert.match(homeFilteredHtml, /data-filter-drawer="home"/);
  assert.match(homeFilteredHtml, /data-set-platform-filter="youtube"/);
  store.state.ui.filterDrawerOpen = false;

  // U4: Empty library hides Resume banner and shows primary CTA; active filter empty shows Reset filters button
  const savedLinksBackup = store.state.data.links;
  try {
    store.state.data.links = [];
    const emptyHome = renderHomeScreen(store.state);
    assert.doesNotMatch(emptyHome, /class="figma-resume-banner"/);
    assert.match(emptyHome, /\+ เพิ่มลิงก์แรกของฉัน/);

    store.state.data.links = savedLinksBackup;
    store.state.ui.homeSearch = "___non_existent_query_xyz___";
    const noMatchHome = renderHomeScreen(store.state);
    assert.match(noMatchHome, /data-action="reset-home-filters"/);
  } finally {
    store.state.data.links = savedLinksBackup;
    store.state.ui.homeSearch = "";
    store.state.ui.activeSheet = null;
    store.state.ui.latestMcpRawToken = "";
    store.state.ui.mcpTokens = [];
  }
});

test("Wave 2 [H5]: realtimeClient per-entity self-echo suppresses only the mutated entity", () => {
  noteLocalMutation("items", "item-echo-1");
  assert.equal(isRecentLocalEcho({ table: "items", record: { id: "item-echo-1" } }), true);
  assert.equal(isRecentLocalEcho({ table: "items", record: { id: "item-other-2" } }), false);
  assert.equal(isRecentLocalEcho({ table: "folders", record: { id: "item-echo-1" } }), false);
});
