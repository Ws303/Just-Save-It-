import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  QUICK_REACTION_EMOJIS,
  EMOJI_PICKER_CATEGORIES,
  extractFirstStandardEmoji,
} from "../src/data/emojiCatalog.js";
import { renderSharedEngagementSection, isFolderSharedFlag } from "../src/screens/links.js";
import { renderLinkCard } from "../src/screens/common.js";
import { apiClient } from "../src/services/apiClient.js";
import { store } from "../src/state/store.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendRoot = path.resolve(__dirname, "..");

test("emojiCatalog provides Quick 6, 4 picker categories, and extracts single standard emoji", () => {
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
});

test("renderSharedEngagementSection always renders on private/inbox/shared items, locks viewer, escapes XSS, and shows frosted loading overlay + error retry", () => {
  const loadedPrivateState = {
    data: { folders: [{ id: "f-priv", name: "Private", is_shared: false, role: "owner" }] },
    ui: {
      itemEngagementById: {
        "i-1": {
          loaded: true,
          loading: false,
          isSharedFolder: false,
          role: "owner",
          canComment: true,
          canReact: true,
          reactions: [],
          comments: [],
        },
      },
    },
  };
  const privHtml = renderSharedEngagementSection(loadedPrivateState, { id: "i-1", folderId: "f-priv" });
  assert.match(privHtml, /data-submit-comment="i-1"/);
  assert.match(privHtml, /เขียนความคิดเห็นบนโพสต์นี้\.\.\./);
  assert.doesNotMatch(privHtml, /shared-engagement-loading-overlay/);

  // Unloaded / pending item still keeps the comment block visible with frosted translucent gray overlay
  const loadingInboxHtml = renderSharedEngagementSection(
    { data: { folders: [] }, ui: { itemEngagementById: {} } },
    { id: "i-inbox", folderId: null }
  );
  assert.match(loadingInboxHtml, /class="shared-engagement-block is-loading"/);
  assert.match(loadingInboxHtml, /aria-busy="true"/);
  assert.match(loadingInboxHtml, /shared-engagement-loading-overlay/);
  assert.match(loadingInboxHtml, /กำลังโหลดความคิดเห็น\.\.\./);
  assert.match(loadingInboxHtml, /data-submit-comment="i-inbox" disabled/);

  // Failed fetch displays error banner & retry button without hiding the section
  const errorState = {
    data: { folders: [] },
    ui: {
      itemEngagementById: {
        "i-err": {
          loaded: false,
          loading: false,
          error: "ไม่สามารถเชื่อมต่อ API",
          isSharedFolder: false,
          comments: [],
          reactions: [],
        },
      },
    },
  };
  const errorHtml = renderSharedEngagementSection(errorState, { id: "i-err", folderId: null });
  assert.match(errorHtml, /shared-engagement-error-banner/);
  assert.match(errorHtml, /ไม่สามารถเชื่อมต่อ API/);
  assert.match(errorHtml, /<button type="button" class="shared-engagement-retry-btn" data-retry-engagement="i-err">ลองใหม่<\/button>/);
  assert.match(errorHtml, /data-submit-comment="i-err" disabled/);
  assert.doesNotMatch(errorHtml, /shared-engagement-loading-overlay/);

  const truncatedHtml = renderSharedEngagementSection(
    {
      data: { folders: [] },
      ui: {
        itemEngagementById: {
          "i-trunc": {
            loaded: true,
            loading: false,
            isSharedFolder: false,
            role: "owner",
            canComment: true,
            canReact: true,
            hasMoreComments: true,
            commentCount: 505,
            reactions: [],
            comments: [{ id: "c-505", author_name: "มิน", body: "ล่าสุด", created_at: new Date().toISOString() }],
          },
        },
      },
    },
    { id: "i-trunc", folderId: null }
  );
  assert.match(truncatedHtml, /shared-engagement-count">505</);
  assert.match(truncatedHtml, /แสดง 500 ความคิดเห็นล่าสุดจากทั้งหมด 505 รายการ/);

  const sharedFolder = { id: "f-shared", name: "ทริปญี่ปุ่น", is_shared: true, role: "viewer" };
  const viewerState = {
    data: { folders: [sharedFolder] },
    ui: {
      itemEngagementById: {
        "i-2": {
          loaded: true,
          isSharedFolder: true,
          role: "viewer",
          canComment: false,
          canReact: false,
          reactions: [{ emoji: "🔥", count: 2, reacted_by_me: false, reactors: [{ display_name: "เมย์" }] }],
          comments: [
            {
              id: "c-1",
              author_name: "<img onerror=alert(1)>",
              body: "<script>alert('xss')</script>",
              created_at: new Date().toISOString(),
              edited_at: new Date().toISOString(),
              can_edit: false,
              can_delete: false,
            },
          ],
        },
      },
    },
  };
  const viewerHtml = renderSharedEngagementSection(viewerState, { id: "i-2", folderId: "f-shared" });
  assert.match(viewerHtml, /ความคิดเห็นและปฏิกิริยา/);
  assert.match(viewerHtml, /คุณมีสิทธิ์ดูอย่างเดียว/);
  assert.doesNotMatch(viewerHtml, /data-submit-comment/);
  assert.doesNotMatch(viewerHtml, /data-toggle-emoji-picker/);
  assert.doesNotMatch(viewerHtml, /<script>/);
  assert.doesNotMatch(viewerHtml, /<img onerror=/);
  assert.match(viewerHtml, /&lt;script&gt;/);
  assert.match(viewerHtml, /แก้ไขแล้ว/);

  const editorState = {
    data: { folders: [{ id: "f-shared", name: "ทริปญี่ปุ่น", is_shared: true, role: "editor" }] },
    ui: {
      emojiPickerOpenForItemId: "i-2",
      emojiPickerTab: "trip_food",
      itemEngagementById: {
        "i-2": {
          loaded: true,
          isSharedFolder: true,
          role: "editor",
          canComment: true,
          canReact: true,
          reactions: [],
          comments: [],
        },
      },
    },
  };
  const editorHtml = renderSharedEngagementSection(editorState, { id: "i-2", folderId: "f-shared" });
  assert.match(editorHtml, /data-submit-comment="i-2"/);
  assert.match(editorHtml, /data-toggle-emoji-picker="i-2"/);
  assert.match(editorHtml, /data-custom-emoji-input="i-2"/);
  assert.match(editorHtml, /🧋/);
});

test("renderLinkCard shows engagement badge on any item with >0 engagement and stays clean when 0", () => {
  assert.equal(isFolderSharedFlag({ id: "f1", is_shared: false, role: "owner", sharedCount: 0 }), false);
  assert.equal(isFolderSharedFlag({ id: "f2", is_shared: true, role: "owner" }), true);

  const zeroHtml = renderLinkCard(
    {
      id: "i-zero",
      folderId: "f-shared",
      title: "ไม่มีคอมเมนต์",
      url: "https://example.com",
      status: "unread",
      commentCount: 0,
      reactionSummary: [],
    },
    { folderContextId: "f-shared" }
  );
  assert.doesNotMatch(zeroHtml, /card-engagement-row/);

  const inboxCountHtml = renderLinkCard(
    {
      id: "i-inbox-cnt",
      folderId: null,
      title: "โน้ตคอมเมนต์",
      url: "https://example.com/inbox",
      status: "inbox",
      commentCount: 2,
      reactionSummary: [{ emoji: "❤️", count: 1 }],
    },
    {}
  );
  assert.match(inboxCountHtml, /card-engagement-row/);
  assert.match(inboxCountHtml, />2</);

  // Realtime client subscribes to item_comments and item_reactions
  const rtSrc = fs.readFileSync(path.join(frontendRoot, "src", "services", "realtimeClient.js"), "utf8");
  assert.match(rtSrc, /table:\s*"item_comments"/);
  assert.match(rtSrc, /table:\s*"item_reactions"/);

  // Desktop PC link detail embeds shared engagement section
  const webExtSrc = fs.readFileSync(path.join(frontendRoot, "src", "screens", "webExtension.js"), "utf8");
  assert.match(webExtSrc, /renderSharedEngagementSection\(state, item\)/);

  // Dynamic linkDetail transitions + render-time hydration guard exist in main.js
  const mainSrc = fs.readFileSync(path.join(frontendRoot, "src", "main.js"), "utf8");
  const rawNavMatches = mainSrc.match(/store\.navigate\("linkDetail"/g) || [];
  assert.equal(rawNavMatches.length, 1, "Only navigateToLinkDetail may call store.navigate('linkDetail')");
  assert.match(mainSrc, /ensureActiveLinkDetailEngagementLoaded\(state\)/);
  assert.match(mainSrc, /redirect\.screen === "linkDetail"[\s\S]{0,120}navigateToLinkDetail/);
  assert.match(mainSrc, /d\.quickJump === "linkDetail"[\s\S]{0,120}navigateToLinkDetail/);
  assert.match(mainSrc, /_commentSubmitInFlightIds/);
  assert.match(mainSrc, /_reactionInFlightKeys/);
  assert.match(mainSrc, /_commentDeleteInFlightIds/);
  assert.match(mainSrc, /window\.confirm\(/);
});

test("F20 hardening: failed fetch stays visible with error state, reaction delta rollback preserves concurrent toggles, and realtime delta skips full workspace reload", async () => {
  // Failed fetch keeps section visible with error and preserves loading=false without claiming false success
  const origModeFail = store.state.api.mode;
  const origTokenFail = store.state.api.bearerToken;
  const origBaseFail = store.state.api.baseUrl;
  const origFetchFail = globalThis.fetch;
  const origEngFail = { ...(store.state.ui.itemEngagementById || {}) };
  store.state.api.mode = "live";
  store.state.api.bearerToken = "tok-fail";
  store.state.api.baseUrl = "https://api.example.test";
  globalThis.fetch = async () => ({
    ok: false,
    status: 500,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify({ detail: "migration 0013 pending" }),
  });
  try {
    const failRes = await apiClient.fetchItemEngagement("i-fail-500");
    assert.equal(failRes.ok, false);
    const bucket = store.state.ui.itemEngagementById["i-fail-500"];
    assert.equal(bucket.loaded, false);
    assert.equal(bucket.loading, false);
    assert.ok(bucket.error);
    const html = renderSharedEngagementSection(store.state, { id: "i-fail-500", folderId: null });
    assert.match(html, /shared-engagement-error-banner/);
    assert.match(html, /data-retry-engagement="i-fail-500"/);
  } finally {
    globalThis.fetch = origFetchFail;
    store.state.api.mode = origModeFail;
    store.state.api.bearerToken = origTokenFail;
    store.state.api.baseUrl = origBaseFail;
    store.state.ui.itemEngagementById = origEngFail;
  }

  // Monotonic sequence guard: slow stale fetch #1 must NOT overwrite newer fetch #2
  const origModeSeq = store.state.api.mode;
  const origTokenSeq = store.state.api.bearerToken;
  const origBaseSeq = store.state.api.baseUrl;
  const origFetchSeq = globalThis.fetch;
  const origEngSeq = { ...(store.state.ui.itemEngagementById || {}) };
  store.state.api.mode = "live";
  store.state.api.bearerToken = "tok-seq";
  store.state.api.baseUrl = "https://api.example.test";
  let resolveSlowFetch;
  let resolveFastFetch;
  let seqCallCount = 0;
  globalThis.fetch = async () => {
    seqCallCount += 1;
    if (seqCallCount === 1) {
      return new Promise((resolve) => {
        resolveSlowFetch = resolve;
      });
    }
    return new Promise((resolve) => {
      resolveFastFetch = resolve;
    });
  };
  try {
    const p1 = apiClient.fetchItemEngagement("it-seq");
    const p2 = apiClient.fetchItemEngagement("it-seq");
    resolveFastFetch({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () =>
        JSON.stringify({
          item_id: "it-seq",
          is_shared_folder: false,
          role: "owner",
          can_comment: true,
          can_react: true,
          comment_count: 1,
          comments: [{ id: "c-new", body: "newer" }],
          reactions: [],
        }),
    });
    const r2 = await p2;
    assert.equal(r2.ok, true);
    resolveSlowFetch({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () =>
        JSON.stringify({
          item_id: "it-seq",
          is_shared_folder: false,
          role: "owner",
          can_comment: true,
          can_react: true,
          comment_count: 0,
          comments: [],
          reactions: [],
        }),
    });
    const r1 = await p1;
    assert.equal(r1.stale, true);
    assert.equal(store.state.ui.itemEngagementById["it-seq"].comments[0].id, "c-new");
  } finally {
    globalThis.fetch = origFetchSeq;
    store.state.api.mode = origModeSeq;
    store.state.api.bearerToken = origTokenSeq;
    store.state.api.baseUrl = origBaseSeq;
    store.state.ui.itemEngagementById = origEngSeq;
  }

  // Delta reaction helper rollback does not clobber concurrent reaction additions
  const initial = [{ emoji: "❤️", count: 1, reacted_by_me: true, reactors: [] }];
  const withFire = apiClient._applyReactionDelta(initial, "🔥", 1, { id: "u1", displayName: "เมย์" });
  const rolledBackHeart = apiClient._applyReactionDelta(withFire, "❤️", -1, { id: "u1", displayName: "เมย์" });
  assert.deepEqual(
    rolledBackHeart.map((r) => ({ emoji: r.emoji, count: r.count, reacted_by_me: r.reacted_by_me })),
    [{ emoji: "🔥", count: 1, reacted_by_me: true }]
  );

  // Realtime delta for item_comments / item_reactions handles delta without hydrateWorkspace()
  const origHydrate = apiClient.hydrateWorkspace;
  const origFetchEng = apiClient.fetchItemEngagement;
  const origAuth = store.state.data.user.isAuthenticated;
  const origActive = store.state.ui.activeLinkId;
  let hydrateCalls = 0;
  let engFetchIds = [];
  apiClient.hydrateWorkspace = async () => {
    hydrateCalls += 1;
    return { ok: true };
  };
  apiClient.fetchItemEngagement = async (id) => {
    engFetchIds.push(id);
    return { ok: true };
  };
  store.state.data.user.isAuthenticated = true;
  store.state.ui.activeLinkId = "item-active-rt";
  try {
    const res = await apiClient.applyRealtimeDelta({
      deltas: [
        { table: "item_comments", type: "INSERT", record: { item_id: "item-active-rt" } },
        { table: "item_reactions", type: "DELETE", oldRecord: { item_id: "item-active-rt" } },
      ],
    });
    assert.equal(res.mode, "delta");
    assert.equal(hydrateCalls, 0);
    assert.deepEqual(engFetchIds, ["item-active-rt"]);
  } finally {
    apiClient.hydrateWorkspace = origHydrate;
    apiClient.fetchItemEngagement = origFetchEng;
    store.state.data.user.isAuthenticated = origAuth;
    store.state.ui.activeLinkId = origActive;
  }
});

test("F20 concurrency: out-of-order toggleItemReaction preserves other in-flight emojis and item folder-change delta clears engagement cache", async () => {
  const origUser = { ...store.state.data.user };
  const origMode = store.state.api.mode;
  const origToken = store.state.api.bearerToken;
  const origBaseUrl = store.state.api.baseUrl;
  const origActive = store.state.ui.activeLinkId;
  const origLinks = [...(store.state.data.links || [])];
  const origFolders = [...(store.state.data.folders || [])];
  const origEngMap = { ...(store.state.ui.itemEngagementById || {}) };
  const origFetch = globalThis.fetch;

  store.state.data.user = { ...store.state.data.user, id: "u-conc", isAuthenticated: true, displayName: "เมย์" };
  store.state.api.mode = "live";
  store.state.api.bearerToken = "tok-conc";
  store.state.api.baseUrl = "https://api.example.test";
  store.state.ui.activeLinkId = "it-conc";
  store.state.ui.itemEngagementById = {
    "it-conc": {
      loaded: true,
      isSharedFolder: true,
      canComment: true,
      canReact: true,
      comments: [],
      reactions: [],
    },
  };
  store.state.data.folders = [
    { id: "f-sh-1", name: "Shared 1", is_shared: true, role: "owner" },
    { id: "f-sh-2", name: "Shared 2", is_shared: true, role: "editor" },
  ];
  store.state.data.links = [
    { id: "it-conc", folderId: "f-sh-1", title: "Conc", url: "https://example.com", commentCount: 0, reactionSummary: [] },
  ];

  const makeJsonResponse = (payload) => ({
    ok: true,
    status: 200,
    headers: new Headers({ "content-type": "application/json" }),
    text: async () => JSON.stringify(payload),
    json: async () => payload,
  });

  let resolveHeart;
  let resolveFire;
  globalThis.fetch = async (url, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.emoji === "❤️") {
      return new Promise((resolve) => {
        resolveHeart = resolve;
      });
    }
    return new Promise((resolve) => {
      resolveFire = resolve;
    });
  };

  try {
    const pHeart = apiClient.toggleItemReaction("it-conc", "❤️");
    const pFire = apiClient.toggleItemReaction("it-conc", "🔥");
    // Both optimistic emojis visible immediately
    assert.deepEqual(
      store.state.ui.itemEngagementById["it-conc"].reactions.map((r) => r.emoji),
      ["❤️", "🔥"]
    );

    // ❤️ resolves BEFORE 🔥 commits on server -> must NOT wipe 🔥
    resolveHeart(
      makeJsonResponse({
        item_id: "it-conc",
        emoji: "❤️",
        active: true,
        reactions: [{ emoji: "❤️", count: 1, reacted_by_me: true, reactors: [] }],
      })
    );
    await pHeart;
    assert.deepEqual(
      store.state.ui.itemEngagementById["it-conc"].reactions.map((r) => r.emoji),
      ["❤️", "🔥"]
    );

    resolveFire(
      makeJsonResponse({
        item_id: "it-conc",
        emoji: "🔥",
        active: true,
        reactions: [
          { emoji: "❤️", count: 1, reacted_by_me: true, reactors: [] },
          { emoji: "🔥", count: 1, reacted_by_me: true, reactors: [] },
        ],
      })
    );
    await pFire;
    assert.deepEqual(
      store.state.ui.itemEngagementById["it-conc"].reactions.map((r) => r.emoji),
      ["❤️", "🔥"]
    );

    // Realtime items UPDATE changing folderId clears stale engagement cache and refreshes active item
    let refreshedId = null;
    const origFetchEng = apiClient.fetchItemEngagement;
    apiClient.fetchItemEngagement = async (id) => {
      refreshedId = id;
      return { ok: true };
    };
    try {
      await apiClient.applyRealtimeDelta({
        deltas: [
          {
            table: "items",
            type: "UPDATE",
            record: { id: "it-conc", folder_id: "f-sh-2", title: "Conc", url: "https://example.com", status: "inbox" },
          },
        ],
      });
      assert.equal(store.state.ui.itemEngagementById["it-conc"], undefined);
      assert.equal(refreshedId, "it-conc");
    } finally {
      apiClient.fetchItemEngagement = origFetchEng;
    }
  } finally {
    globalThis.fetch = origFetch;
    store.state.data.user = origUser;
    store.state.api.mode = origMode;
    store.state.api.bearerToken = origToken;
    store.state.api.baseUrl = origBaseUrl;
    store.state.ui.activeLinkId = origActive;
    store.state.data.links = origLinks;
    store.state.data.folders = origFolders;
    store.state.ui.itemEngagementById = origEngMap;
  }
});
