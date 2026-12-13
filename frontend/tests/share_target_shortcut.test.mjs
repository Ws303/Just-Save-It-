import test from "node:test";
import assert from "node:assert/strict";

import { getLang, setLang } from "../src/i18n/index.js";
import {
  store,
  PENDING_SHARE_DRAFT_STORAGE_KEY,
  PENDING_SHARE_DRAFT_TTL_MS,
  savePendingShareDraft,
  loadPendingShareDraft,
} from "../src/state/store.js";
import { renderSaveAndReminderSheets } from "../src/screens/links.js";
import { renderLoginScreen, renderWebAuthView } from "../src/screens/auth.js";

function createMockLocalStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(k, String(v));
    },
    removeItem(k) {
      map.delete(k);
    },
  };
}

test("Share Target: savePendingShareDraft / loadPendingShareDraft persists, expires after 15m TTL, and clears on null", () => {
  const prevStorage = globalThis.localStorage;
  const prevNow = Date.now;
  const mockStorage = createMockLocalStorage();
  globalThis.localStorage = mockStorage;
  let now = 1_700_000_000_000;
  Date.now = () => now;

  try {
    savePendingShareDraft({ url: " https://www.tiktok.com/@demo/video/123 ", title: " Demo Video " });
    const raw = mockStorage.getItem(PENDING_SHARE_DRAFT_STORAGE_KEY);
    assert.ok(raw, "draft should be persisted to localStorage");
    const parsed = JSON.parse(raw);
    assert.equal(parsed.url, "https://www.tiktok.com/@demo/video/123");
    assert.equal(parsed.title, "Demo Video");
    assert.equal(parsed.savedAt, now);

    const loaded = loadPendingShareDraft();
    assert.deepEqual(loaded, { url: "https://www.tiktok.com/@demo/video/123", title: "Demo Video" });

    // Advance just past 15-minute TTL
    now += PENDING_SHARE_DRAFT_TTL_MS + 1;
    assert.equal(loadPendingShareDraft(), null);
    assert.equal(mockStorage.getItem(PENDING_SHARE_DRAFT_STORAGE_KEY), null);

    // Save again and clear explicitly with null
    savePendingShareDraft({ url: "https://example.com/post", title: "Example" });
    assert.ok(loadPendingShareDraft());
    savePendingShareDraft(null);
    assert.equal(loadPendingShareDraft(), null);
  } finally {
    Date.now = prevNow;
    globalThis.localStorage = prevStorage;
  }
});

test("Share Target: saveLink sheet renders preview loading, populated card, XSS/scheme safety, and folder controls in TH & EN", () => {
  const prevLang = getLang();
  const prevSheet = store.state.ui.activeSheet;
  const prevSimulated = store.state.ui.simulatedSourceApp;

  try {
    store.state.ui.simulatedSourceApp = null;

    // 1. Loading state in TH & EN
    store.state.ui.activeSheet = {
      type: "saveLink",
      draft: {
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        platform: "youtube",
        domain: "youtube.com",
        title: "",
        coverUrl: null,
        folderId: null,
        tags: [],
        note: "",
        previewLoading: true,
        preview_status: "ok",
      },
    };
    setLang("th");
    const loadingTh = renderSaveAndReminderSheets(store.state);
    assert.match(loadingTh, /figma-save-preview-card is-loading/);
    assert.match(loadingTh, /กำลังดึงพรีวิวลิงก์/);

    setLang("en");
    const loadingEn = renderSaveAndReminderSheets(store.state);
    assert.match(loadingEn, /Fetching link preview\.\.\./);
    assert.doesNotMatch(loadingEn, /[ก-ฮ]/);

    // 2. Populated preview card + private hint + folder controls
    store.state.ui.activeSheet = {
      type: "saveLink",
      draft: {
        url: "https://www.instagram.com/reel/abc123/",
        platform: "instagram",
        domain: "instagram.com",
        title: "Matcha Cafe Guide",
        coverUrl: "https://cdn.example.com/thumb.jpg",
        folderId: null,
        tags: [],
        note: "",
        previewLoading: false,
        preview_status: "private_or_restricted",
      },
    };
    const loadedEn = renderSaveAndReminderSheets(store.state);
    assert.match(loadedEn, /figma-save-preview-card/);
    assert.match(loadedEn, /https:\/\/cdn\.example\.com\/thumb\.jpg/);
    assert.match(loadedEn, /Instagram/);
    assert.match(loadedEn, /instagram\.com/);
    assert.match(loadedEn, /Matcha Cafe Guide/);
    assert.match(loadedEn, /Private link · Still saveable/);
    assert.match(loadedEn, /data-action="open-folder-picker-sheet"/);
    assert.match(loadedEn, /data-action="open-create-folder-sheet"/);
    assert.doesNotMatch(loadedEn, /[ก-ฮ]/);

    setLang("th");
    const loadedTh = renderSaveAndReminderSheets(store.state);
    assert.match(loadedTh, /ลิงก์ส่วนตัว · บันทึกได้ปกติ/);

    // 3. XSS escaping & unsafe coverUrl scheme blocking
    store.state.ui.activeSheet = {
      type: "saveLink",
      draft: {
        url: "https://example.com/?q=<script>alert(1)</script>",
        platform: "website",
        domain: "example.com",
        title: "<img src=x onerror=alert(1)>",
        coverUrl: "javascript:alert(1)",
        folderId: null,
        tags: [],
        note: "",
        previewLoading: false,
        preview_status: "ok",
      },
    };
    const xssHtml = renderSaveAndReminderSheets(store.state);
    assert.doesNotMatch(xssHtml, /<script>alert\(1\)<\/script>/);
    assert.doesNotMatch(xssHtml, /<img src=x onerror=alert\(1\)>/);
    assert.doesNotMatch(xssHtml, /javascript:alert\(1\)/);
    assert.match(xssHtml, /&lt;img src=x onerror=alert\(1\)&gt;/);
  } finally {
    setLang(prevLang);
    store.state.ui.activeSheet = prevSheet;
    store.state.ui.simulatedSourceApp = prevSimulated;
  }
});

test("Share Target: Login screen renders contextual pending share banner in TH & EN with XSS escaping", () => {
  const prevLang = getLang();
  const prevPending = store.state.ui.pendingShareUrl;
  const prevAuthMode = store.state.ui.authMode;
  const prevScreen = store.state.ui.screen;

  try {
    store.state.ui.authMode = "login";
    store.state.ui.screen = "login";
    store.state.ui.pendingShareUrl = "https://www.tiktok.com/@creator/video/987654";

    setLang("th");
    const loginTh = renderLoginScreen(store.state);
    assert.match(loginTh, /figma-auth-share-banner/);
    assert.match(loginTh, /ล็อกอินเพื่อบันทึกลิงก์ที่เลือกต่อได้ทันที/);
    assert.match(loginTh, /tiktok\.com\/@creator\/video\/987654/);

    setLang("en");
    const loginEn = renderLoginScreen(store.state);
    assert.match(loginEn, /Sign in to continue saving your shared link/);
    assert.match(loginEn, /tiktok\.com\/@creator\/video\/987654/);
    assert.doesNotMatch(loginEn, /[ก-ฮ]/);

    const pcAuthEn = renderWebAuthView(store.state);
    assert.match(pcAuthEn, /Sign in to continue saving your shared link/);

    // XSS payload in pendingShareUrl
    store.state.ui.pendingShareUrl = "<script>alert(1)</script>";
    const xssLogin = renderLoginScreen(store.state);
    assert.doesNotMatch(xssLogin, /<script>alert\(1\)<\/script>/);
    assert.match(xssLogin, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  } finally {
    setLang(prevLang);
    store.state.ui.pendingShareUrl = prevPending;
    store.state.ui.authMode = prevAuthMode;
    store.state.ui.screen = prevScreen;
  }
});
