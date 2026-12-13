# Handoff Plan: iPhone Shortcut Share-Target Flow (Web App Upgrade)

**Target Agent:** Gemini Hydrogen  
**Date:** 2026-12-13  
**Branch:** `comment-react` (base commit `59ca06e`)  
**Production Web URL:** `https://just-save-it-web.onrender.com`

---

## 1. Objective & Background

The user wants an **iPhone Apple Shortcut** that saves links from any iOS app (Safari, TikTok, Instagram, Facebook, YouTube, X, LINE, etc.) directly into the Sherlink Web App with full Share Sheet parity:
- Uses the user's existing Web App login session (including **Google Login**)
- Shows a **rich link preview** (thumbnail, platform, title, domain) for the shared URL
- Supports **selecting a folder** and **creating a new folder** inline
- Supports duplicate link warnings, tags, notes, and reminders (same as the in-app Share Sheet)

### Why the previous iPhone Shortcut failed
- `Show Web View` inside Apple Shortcuts opens an isolated `WKWebView` that **does not share cookies/`localStorage` with Safari** and is **blocked by Google OAuth (`403 disallowed_useragent`)**.
- Pure `Get Contents of URL` API calls cannot perform Google Login or render the interactive preview + folder picker UI.

### Chosen Architecture: Apple Shortcut (`Open URLs`) → Safari `/?share_target=1`
The iPhone Shortcut extracts the URL from iOS Share Sheet input, URL-encodes it, and calls **`Open URLs`** (real Safari) pointing to:
```text
https://just-save-it-web.onrender.com/?share_target=1&url=<EncodedURL>&text=<EncodedText>&title=<EncodedTitle>
```
Because this runs in **real Safari**:
1. Existing Safari login sessions work immediately without re-login.
2. Google OAuth Login works 100% natively.
3. The Web App opens the `saveLink` sheet prefilled with the shared URL.

---

## 2. Current Codebase State (What Already Exists vs. Gaps)

### Already implemented
- `frontend/manifest.webmanifest` (L24–32): declares `share_target` at `/?share_target=1` with `title`, `text`, `url`.
- `frontend/src/main.js` (L3723–3765): `parseInitialRouteParams()` already parses `share_target=1`, `url`, `text` (via `extractFirstHttpUrl`), and `title` into `_pendingShareDraft`.
- `frontend/src/main.js` (L3793–3824): `applyPendingDeepLinks()` opens `openSaveSheet(draft)` and calls `apiClient.previewUrl(draft.url)` to populate `draft.title`, `draft.description`, `draft.platform`, `draft.coverUrl`, `draft.media_items`, `draft.embed_url`, `draft.embed_type`, `draft.preview_status`, `draft.existingCount`, `draft.existingItems`.
- `frontend/src/screens/links.js` (L2064–2250): `saveLink` sheet already has:
  - URL input + Paste button + Duplicate URL warning banner
  - Folder Picker (`data-action="open-folder-picker-sheet"`)
  - Inline Create New Folder (`data-action="open-create-folder-sheet"` → `data-action="create-folder-inline"`)
  - Tags, Note, More options (Title / Quick reminder), and Save button (`data-submit-save-link="1"`).

### Gaps to fix (Scope of this Handoff)
1. **Pending share draft is lost during Google OAuth redirect:** `_pendingShareDraft` in `frontend/src/main.js` (L3761) is only in-memory. If the user is logged out, triggers the Shortcut, and signs in with Google, the redirect wipes `_pendingShareDraft`.
2. **No Link Preview Card inside `saveLink` sheet:** `apiClient.previewUrl()` fetches `coverUrl`, `title`, `platform`, etc. into `sheet.draft`, but `frontend/src/screens/links.js` (L2148–2248) does **not** render a preview card or loading state for the link.
3. **No login context banner when arriving via Shortcut while logged out:** If a logged-out user arrives with `?share_target=1&url=...`, they see the normal login screen with no confirmation that their shared link is queued to save right after login.
4. **Manual URL paste / edit preview consistency:** Ensure `previewLoading` state works cleanly both when opened from `?share_target=1` and when pasting a URL in `saveLink`.

---

## 3. Detailed Implementation Tasks

### Task 1: Persist Pending Share Draft Across Google OAuth / Login
**File:** `frontend/src/main.js`

1. Near `PENDING_INVITE_STORAGE_KEY` / `PENDING_MCP_OAUTH_STORAGE_KEY` (around L873), add:
   - Storage key: `const PENDING_SHARE_DRAFT_STORAGE_KEY = "sherlink_pending_share_v1";`
   - TTL constant: `const PENDING_SHARE_DRAFT_TTL_MS = 15 * 60 * 1000;` (15 minutes)
   - Helpers modeled after `savePendingInvite` / `loadPendingInvite` (L930–949):
     ```js
     function savePendingShareDraft(draft) {
       try {
         if (typeof localStorage === "undefined") return;
         if (draft && (draft.url || draft.title)) {
           localStorage.setItem(
             PENDING_SHARE_DRAFT_STORAGE_KEY,
             JSON.stringify({
               url: String(draft.url || "").trim(),
               title: String(draft.title || "").trim(),
               savedAt: Date.now(),
             })
           );
         } else {
           localStorage.removeItem(PENDING_SHARE_DRAFT_STORAGE_KEY);
         }
       } catch {}
     }

     function loadPendingShareDraft() {
       try {
         if (typeof localStorage === "undefined") return null;
         const raw = localStorage.getItem(PENDING_SHARE_DRAFT_STORAGE_KEY);
         if (!raw) return null;
         const parsed = JSON.parse(raw);
         if (!parsed || (!parsed.url && !parsed.title)) return null;
         if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > PENDING_SHARE_DRAFT_TTL_MS) {
           localStorage.removeItem(PENDING_SHARE_DRAFT_STORAGE_KEY);
           return null;
         }
         return { url: String(parsed.url || "").trim(), title: String(parsed.title || "").trim() };
       } catch {
         return null;
       }
     }
     ```
2. In `parseInitialRouteParams()` / boot initialization (L3723–3765):
   - If `bootParams.shareTarget && (bootParams.sharedUrl || bootParams.sharedTitle)`:
     - Set `_pendingShareDraft = { url: bootParams.sharedUrl || "", title: bootParams.sharedTitle || "" }`
     - Call `savePendingShareDraft(_pendingShareDraft)` so it survives OAuth redirects!
     - Also clean `share_target`, `url`, `text`, `title` from the URL bar once safely persisted (or keep until consumed, ensuring reload doesn't lose it).
   - Else if `(bootParams.oauthCode || hasOAuthHash)` (returning from Google OAuth):
     - Restore `_pendingShareDraft = loadPendingShareDraft()`.
   - Else (normal cold visit without `share_target` and without OAuth callback):
     - Do **not** unexpectedly pop up an old draft unless returning from login; clear stale draft if needed or only restore on auth completion (verify email/password login flow too: if user opens `?share_target=1&url=...`, `_pendingShareDraft` is already in memory AND in `localStorage`, so both email/password login and Google OAuth redirect will restore it).
3. In `d.oauthGoogle` handler (around L2188):
   - Before initiating Google OAuth redirect, if `_pendingShareDraft`, call `savePendingShareDraft(_pendingShareDraft)`.
4. In `applyPendingDeepLinks()` (L3793–3824):
   - If `!_pendingShareDraft`, check `const restored = loadPendingShareDraft(); if (restored) _pendingShareDraft = restored;`.
   - Once consumed (`openSaveSheet(draft)`), call `savePendingShareDraft(null)` and set `store.state.ui.pendingShareBannerUrl = null`.
   - Set `draft.previewLoading = Boolean(draft.url)` before calling `apiClient.previewUrl(draft.url)`.
   - In `.then(...)` and `.finally(...)` (checking `reqSeq === _savePreviewReqSeq` and matching URL), set `store.state.ui.activeSheet.draft.previewLoading = false` and `store.emit()`.
5. On explicit logout / account delete:
   - Call `savePendingShareDraft(null)` and `_pendingShareDraft = null` so a previous user's shared link never leaks to another account.

---

### Task 2: Render Link Preview Card in `saveLink` Sheet
**Files:** `frontend/src/screens/links.js`, `frontend/src/main.js`, `frontend/styles/app.css`

1. In `openSaveSheet(prefill = {})` (`frontend/src/main.js`, L425–472):
   - Add `previewLoading: Boolean(prefill.previewLoading)` and `preview_status: prefill.preview_status || "ok"` to `draft`.
2. In `frontend/src/screens/links.js` (inside `if (sheet.type === "saveLink")`, around L2163 right after `<div data-dup-warning-host="1">...</div>`):
   - When `d.url` is non-empty (or `d.previewLoading`), render a compact **Link Preview Card** (`.figma-save-preview-card`):
     - **Loading state (`d.previewLoading`):** subtle skeleton/spinner + localized label `pickLang("กำลังดึงพรีวิวลิงก์...", "Fetching link preview...")`.
     - **Loaded state:**
       - Left thumbnail (`64x64` rounded): if `safeImgUrl(d.coverUrl)` exists, render `<img src="..." alt="" referrerpolicy="no-referrer" />`; otherwise render platform/link icon placeholder.
       - Right metadata:
         - Platform pill (`d.platform || "Website"`) + domain (`d.domain || ...`)
         - Title (`d.title || d.domain || d.url`, clamped to 2 lines, escaped with `escHtml`)
         - If `d.preview_status === "private_or_restricted"`, show a compact hint `pickLang("ลิงก์ส่วนตัว · บันทึกได้ปกติ", "Private link · Still saveable")`.
   - Keep **all existing Share Sheet controls** intact:
     - Select folder (`open-folder-picker-sheet`)
     - `+ สร้างโฟลเดอร์ใหม่` / `+ New folder` (`open-create-folder-sheet` → `create-folder-inline`)
     - Tags, Note, More options (Title / Quick reminder), Submit button.
3. In `frontend/styles/app.css`:
   - Style `.figma-save-preview-card`, `.figma-save-preview-thumb`, `.figma-save-preview-meta`, `.figma-save-preview-title`, `.figma-save-preview-domain`, `.figma-save-preview-skeleton` using existing CSS variables (`--bg-surface`, `--bg-soft`, `--border-card`, `--ink-primary`, `--ink-secondary`, `--theme-soft`, `--theme-accent-text`) so both Light and Dark themes look consistent with Figma.
4. Also wire `previewLoading` in `d.runUnfurl` / paste-clipboard-url / URL input unfurl in `frontend/src/main.js` if applicable, respecting `_savePreviewReqSeq` so stale preview responses never overwrite a newer URL.

---

### Task 3: Login Screen Contextual Banner for Pending Share
**Files:** `frontend/src/main.js`, `frontend/src/screens/auth.js` (check where login screen renders)

- When the user is NOT authenticated and `_pendingShareDraft` (or `store.state.ui.pendingShareUrl`) is set:
  - Display a small, reassuring info banner on the Login screen:
    - TH: `"ล็อกอินเพื่อบันทึกลิงก์ที่เลือกต่อได้ทันที"`
    - EN: `"Sign in to continue saving your shared link"`
  - Show the truncated domain/URL below it (escaped with `escHtml`).
- Remember **Workstream D i18n rule**: Never hardcode Thai-only UI strings; always use `pickLang(th, en)` or `t(...)`!

---

## 4. Verification & Testing Plan

1. **Add unit/regression tests** (e.g., in `frontend/tests/wave2_wave3_features.test.mjs` or a new `frontend/tests/share_target_shortcut.test.mjs`):
   - `savePendingShareDraft` / `loadPendingShareDraft`: stores `{ url, title, savedAt }`, returns `null` after 15m TTL, clears cleanly on `null`.
   - `renderLinkSheets` for `saveLink` sheet:
     - Renders loading preview state when `draft.previewLoading === true`.
     - Renders thumbnail, platform badge, escaped title, and domain when `draft.coverUrl` / `draft.title` are populated.
     - Escapes XSS payloads in `draft.title` / `draft.url` and blocks unsafe `coverUrl` schemes via `safeImgUrl`.
     - Preserves folder selector (`data-action="open-folder-picker-sheet"`) and create folder button (`data-action="open-create-folder-sheet"`).
   - Both TH and EN strings render without untranslated Thai in EN mode.
2. **Run existing frontend test suites:**
   ```bash
   node --test frontend/tests/cycle2_regressions.test.mjs \
     frontend/tests/shared_comments_reactions.test.mjs \
     frontend/tests/wave1_auth_and_roles.test.mjs \
     frontend/tests/wave2_wave3_features.test.mjs \
     frontend/tests/mcp_ui_and_oauth.test.mjs \
     frontend/tests/security_and_state.test.mjs
   ```
   *(Note: `frontend/tests/ui_parity_and_fixes.test.mjs:523` has a pre-existing unrelated `ENOENT` path issue for `extension/popup.html`; all other tests should pass 100%.)*
3. **Manual E2E checklist (iPhone Safari + Shortcut):**
   - Already logged in on Safari → trigger Shortcut from TikTok/YouTube/Safari → opens Save Sheet immediately with preview card → select folder or create new folder → save succeeds.
   - Logged out on Safari → trigger Shortcut → sees "Sign in to continue saving your shared link" → tap **Continue with Google** → returns to Web App → Save Sheet auto-opens with the original shared URL + preview card → save succeeds.

---

## 5. iPhone Apple Shortcut Recipe (For User After Deploy)

Create a Shortcut named **`Save to Sherlink`**, enable **Show in Share Sheet** (accepting: `URLs`, `Safari web pages`, `Text`, `Rich Text`):

1. **Get URLs from** `Shortcut Input`
2. **Get Item from List** → `First Item` from step 1
3. **If** `Item from List` **has any value**:
   - **URL Encode** `Item from List`
   - **URL:** `https://just-save-it-web.onrender.com/?share_target=1&url=[URL Encoded Text]`
   - **Open URLs** *(must use `Open URLs` in Safari — do NOT use `Show Web View`)*
4. **Otherwise**:
   - **URL Encode** `Shortcut Input`
   - **URL:** `https://just-save-it-web.onrender.com/?share_target=1&text=[URL Encoded Text]`
   - **Open URLs**
5. **End If**
