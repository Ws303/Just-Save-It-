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
});
