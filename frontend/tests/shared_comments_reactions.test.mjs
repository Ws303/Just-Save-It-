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

test("renderSharedEngagementSection hides on private folders, locks viewer, and escapes XSS", () => {
  const privateState = {
    data: { folders: [{ id: "f-priv", name: "Private", is_shared: false, role: "owner" }] },
    ui: { itemEngagementById: {} },
  };
  const privHtml = renderSharedEngagementSection(privateState, { id: "i-1", folderId: "f-priv" });
  assert.equal(privHtml, "");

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

test("renderLinkCard shows engagement badge only inside shared folders with >0 engagement", () => {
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

  // Realtime client subscribes to item_comments and item_reactions
  const rtSrc = fs.readFileSync(path.join(frontendRoot, "src", "services", "realtimeClient.js"), "utf8");
  assert.match(rtSrc, /table:\s*"item_comments"/);
  assert.match(rtSrc, /table:\s*"item_reactions"/);

  // Desktop PC link detail embeds shared engagement section
  const webExtSrc = fs.readFileSync(path.join(frontendRoot, "src", "screens", "webExtension.js"), "utf8");
  assert.match(webExtSrc, /renderSharedEngagementSection\(state, item\)/);

  // All linkDetail transitions in main.js route through navigateToLinkDetail + double-submit locks exist
  const mainSrc = fs.readFileSync(path.join(frontendRoot, "src", "main.js"), "utf8");
  const rawNavMatches = mainSrc.match(/store\.navigate\("linkDetail"/g) || [];
  assert.equal(rawNavMatches.length, 1, "Only navigateToLinkDetail may call store.navigate('linkDetail')");
  assert.match(mainSrc, /_commentSubmitInFlightIds/);
  assert.match(mainSrc, /_reactionInFlightKeys/);
  assert.match(mainSrc, /_commentDeleteInFlightIds/);
  assert.match(mainSrc, /window\.confirm\(/);
});

test("F20 hardening: private folder hides stale cache, reaction delta rollback preserves concurrent toggles, and realtime delta skips full workspace reload", async () => {
  const stalePrivateState = {
    data: { folders: [{ id: "f-priv", name: "Private", is_shared: false, role: "owner" }] },
    ui: {
      itemEngagementById: {
        "i-moved": {
          loaded: true,
          isSharedFolder: true,
          role: "owner",
          canComment: true,
          canReact: true,
          comments: [{ id: "c1", body: "stale", author_name: "เมย์" }],
          reactions: [{ emoji: "❤️", count: 1, reacted_by_me: true }],
        },
      },
    },
  };
  assert.equal(renderSharedEngagementSection(stalePrivateState, { id: "i-moved", folderId: "f-priv" }), "");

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
