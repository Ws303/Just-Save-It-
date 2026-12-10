# Sherlink (Just-Save-It-) — Mobile & Web Parity Execution Plan (Handoff to Hydrogen)

- **Date:** 2026-12-11
- **Target Repo:** `C:\Projects\Just-Save-It-`
- **Target Branch:** `comment-react` (base commit `561c1f5`)
- **Primary Trigger:** Friend's commit `7788c2f` (`fix: scope desktop web post navigation to active folder`) fixed detail prev/next navigation scoping on Web (`frontend/src/main.js`) only, leaving Mobile (`mobile/`) out of sync, plus 6 additional verified Web-vs-Mobile parity bugs/gaps uncovered during full codebase audit.

---

## Non-Negotiable Invariants & Rules (Read First — Do NOT Violate)

1. **Zero Forbidden Patterns (`.nous/rules.json`):**
   - NO `as any` and NO `: any` in `mobile/**/*.ts(x)`.
   - NO `HACK` / `WORKAROUND` comments anywhere.
   - NO runtime `\bBuffer\b` in `mobile/app/`, `mobile/src/` (outside `__tests__`), or `extension/`.
   - NO static `FIGMA_INK.` references in `mobile/app/**/*.tsx` — always use dynamic `ink` from `useAppColors()`.
   - NO runtime emoji in Pin UI (use `MaterialCommunityIcons` `pin` / `pin-outline`).
   - NO hardcoded secrets/tokens.
2. **Hermes / Package Lock Invariant:**
   - NEVER modify `"query-string": "7.1.3"` in `mobile/package.json` (`dependencies` or `overrides`).
   - Do NOT install new native Expo packages (note: `expo-clipboard` is NOT installed; use `navigator.clipboard` on web + `Share.share` & `<Text selectable>` on native).
3. **Architecture & Safety:**
   - Keep pure-TS logic (`mobile/src/detailNavContext.ts`, `mobile/src/itemHelpers.ts`, `mobile/src/i18n.ts`) free of top-level `react-native` imports so `node --test mobile/src/__tests__/mobile_core.test.mjs` can import and unit-test them directly.
   - Guard all async screen mutations/fetches with `getAuthGeneration()` / `runGuardedBusyAction`.
   - Maintain minimum `44x44px` interactive touch targets (`minHeight`/`minWidth` or `hitSlop`) on mobile controls.
   - Do NOT `git push` unless explicitly instructed by CEO.
4. **PowerShell 5.1 Rules (Windows Host):**
   - Chain commands with `;` (never `&&`).
   - Quote Expo routes containing parentheses (e.g. `"mobile/app/(tabs)/index.tsx"`).
   - Use `C:\Projects\Nous\.venv\Scripts\python.exe` when running Nous `verify.py`.

---

## Execution Slices Overview

| Slice | Priority | Scope | Files Touched |
| :--- | :--- | :--- | :--- |
| **S1** | P0 | Scoped Item-by-Item Detail Navigation (`detailNavContext`) across Mobile + Web notification/preview edge cases | `mobile/src/detailNavContext.ts` (new), `mobile/src/storage.ts`, `mobile/app/item/[id].tsx`, `mobile/app/(tabs)/index.tsx`, `mobile/app/folder/[id].tsx`, `mobile/app/(tabs)/favorites.tsx`, `frontend/src/main.js` |
| **S2** | P0 | Fix `virtual-inbox` hidden Favorite/Add buttons + Home `viewer` role guard + Watch Later / `"ยังไม่จัดหมวด"` folder dedup | `mobile/app/folder/[id].tsx`, `mobile/app/(tabs)/index.tsx`, `mobile/app/(tabs)/folders.tsx` |
| **S3** | P1 | F7 Advanced Filters (Platform + Content Type + Reset button) on Mobile Home & Folder Detail (1:1 with Web) | `mobile/src/itemHelpers.ts`, `mobile/app/(tabs)/index.tsx`, `mobile/app/folder/[id].tsx` |
| **S4** | P1 | MCP Tokens Management UI + Change Account Email on Mobile (`profile.tsx` Security Modal + shortcut in `ai.tsx`) | `mobile/src/api.ts`, `mobile/app/(tabs)/profile.tsx`, `mobile/app/(tabs)/ai.tsx` |
| **S5** | P2 | Workspace Realtime subscription on Mobile Favorites/Reminders screen | `mobile/app/(tabs)/favorites.tsx` |
| **S6** | P2 | Mobile TH/EN `i18n` completeness pass (remove remaining hardcoded Thai UI strings) | `mobile/src/i18n.ts`, `mobile/app/item/[id].tsx`, `mobile/app/(tabs)/profile.tsx`, `mobile/app/(tabs)/index.tsx`, `mobile/app/(tabs)/folders.tsx`, `mobile/app/folder/[id].tsx`, `mobile/app/(tabs)/favorites.tsx` |
| **S7** | Gate | Regression Tests, Full `verify.py`, Android Bundle Export, Read-Only Diff Audit & `.nous/STATUS.md` update | `mobile/src/__tests__/mobile_core.test.mjs`, `frontend/tests/ui_parity_and_fixes.test.mjs`, `.nous/STATUS.md` |

---

## Detailed Slice Specifications

### Slice S1 (P0): Scoped Item-by-Item Detail Navigation (Mobile + Web Edge Cases)

#### Root Cause
- **Web (`7788c2f`):** `buildDetailNavContext(targetId)` in `frontend/src/main.js` (`L567-L595`) builds `detailNavIds` & `detailContextLabel` from the active folder/filter/favorites list and passes them to `navigateToLinkDetail`.
  - *Remaining Web edge cases:*
    1. `open-notification-item` (`frontend/src/main.js#L1185-L1186`) calls `navigateToLinkDetail(n.linkId)` without updating `detailNavIds`, leaving stale IDs from the previous folder/filter.
    2. Clicking an item title inside `savedPreview` (`frontend/src/screens/links.js#L1834` `data-open-link`) hits `buildDetailNavContext` while `ui.screen === "savedPreview"`, falling into the `else` branch (Home filters) instead of the unread pool.
- **Mobile:** `mobile/app/item/[id].tsx#L1657-L1662` only knows about `folderId`:
  ```ts
  const scopedItems = folderId
    ? folderId === "virtual-inbox"
      ? allCachedItems.filter((it) => !it.folder_id)
      : sortFolderItemsPinnedFirst(allCachedItems.filter((it) => it.folder_id === folderId))
    : allCachedItems;
  ```
  1. `mobile/app/(tabs)/index.tsx#L863` passes no filter/search list -> cycles through ALL `allCachedItems`.
  2. `mobile/app/(tabs)/index.tsx#L615` (`handleResumeUnread`) passes no unread list -> cycles through read + unread items.
  3. `mobile/app/folder/[id].tsx#L797` passes only `?folderId=` -> ignores folder `query` & `statusFilter` (and upcoming F7 filters).
  4. `mobile/app/(tabs)/favorites.tsx#L175`, `#L217` and Home bell reminder modal (`index.tsx#L1074`) pass no scope -> cycles through ALL `allCachedItems`.

#### Implementation Steps

1. **Create pure-TS module `mobile/src/detailNavContext.ts`** (ZERO `react-native` imports):
   ```ts
   export interface DetailNavContext {
     ids: string[];
     label: string;
     authGeneration: number;
     folderId?: string | null;
   }
   ```
   Export:
   - `setDetailNavContext(input: { ids: string[]; label?: string; authGeneration: number; folderId?: string | null }): void`
     - Deduplicate non-empty string IDs preserving order.
   - `getDetailNavContext(): DetailNavContext | null`
   - `clearDetailNavContext(): void`
   - `resolveScopedDetailNav(params: { targetId?: string; folderId?: string; allCachedItems: MobileLinkItem[]; allFolders: MobileFolderItem[]; context: DetailNavContext | null; currentAuthGeneration: number; defaultLabel: string; watchLaterLabel: string }): { navIds: string[]; contextLabel: string }`
     - **Resolution rules:**
       1. If `context` exists AND `context.authGeneration === currentAuthGeneration` AND `targetId` AND `context.ids.includes(targetId)`:
          - If `allCachedItems.length > 0`, drop any ID no longer present in `allCachedItems` (deleted item), EXCEPT keep `targetId` so the currently open screen never breaks.
          - Return `{ navIds, contextLabel: context.label || fallbackLabel }`.
       2. Otherwise (cold start / deep link / auth changed):
          - If `folderId === "virtual-inbox"`: `allCachedItems.filter((it) => !it.folder_id)` + `watchLaterLabel`.
          - Else if `folderId`: `sortFolderItemsPinnedFirst(allCachedItems.filter((it) => it.folder_id === folderId))` + matched folder name.
          - Else: `allCachedItems` + matched item folder name or `defaultLabel`.
       3. Ensure if `targetId` is non-empty and not in `navIds`, prepend `[targetId, ...navIds]` (mirrors `frontend/src/main.js#L593`).

2. **Clear nav context on logout/session wipe in `mobile/src/storage.ts`:**
   - Inside `clearSession()` (`mobile/src/storage.ts#L712`), call `clearDetailNavContext()`.

3. **Wire every Mobile entry point to `setDetailNavContext(...)` before `router.push(...)`:**
   - `mobile/app/(tabs)/index.tsx`:
     - **Card click (`L863`):** Pass `ids: filteredItems.map((it) => it.id)` (note: use `filteredItems`, NOT `displayedItems.slice(0, 6)`, so tapping any card lets the user browse the full matching filtered/search result set), `label`: dynamic label based on active filters (e.g. if search/status/F7 active -> `tr("ผลการกรอง", "Filtered")` or status label like `tr("ยังไม่ได้ดู", "Unviewed")` / `tr("ชื่นชอบ", "Favorites")`; else `""`), `authGeneration: getAuthGeneration()`.
     - **`handleResumeUnread` (`L612-L619`):** Collect `const unreadItems = items.filter((it) => !isReadStatus(it.status));` -> `setDetailNavContext({ ids: unreadItems.map((it) => it.id), label: t("filterUnviewed"), authGeneration: getAuthGeneration() })` -> `router.push(...)`.
     - **Bell Reminder Modal (`L1074`):** Collect unique `item_id`s from `activeReminders` -> `setDetailNavContext({ ids: reminderItemIds, label: tr("เตือนความจำ", "Reminders"), authGeneration: getAuthGeneration() })` -> `router.push(...)`.
   - `mobile/app/folder/[id].tsx`:
     - **Card click (`L795-L799`):** `setDetailNavContext({ ids: visibleItems.map((it) => it.id), label: folder?.name || "", folderId: String(id || ""), authGeneration: getAuthGeneration() })` AND keep `?folderId=${encodeURIComponent(String(id || ""))}` in the URL as cold-start fallback.
   - `mobile/app/(tabs)/favorites.tsx`:
     - **Favorites card click (`L175`):** `setDetailNavContext({ ids: favorites.map((it) => it.id), label: tr("ชื่นชอบ", "Favorites"), authGeneration: getAuthGeneration() })`.
     - **Reminders card click (`L217`):** Collect unique non-empty `itemId`s from `plannedNotifications` -> `setDetailNavContext({ ids: remItemIds, label: tr("เตือนความจำ", "Reminders"), authGeneration: getAuthGeneration() })`.

4. **Update `mobile/app/item/[id].tsx`:**
   - Replace `L1657-L1662` with `resolveScopedDetailNav({ targetId: id, folderId, allCachedItems, allFolders, context: getDetailNavContext(), currentAuthGeneration: getAuthGeneration(), defaultLabel: tr("บันทึกล่าสุด", "Recently saved"), watchLaterLabel: tr("รวมไว้ดูทีหลัง", "Watch Later") })`.
   - Use the returned `contextLabel` in `L1920`: `{contextLabel || matchedFolderName || tr("บันทึกล่าสุด", "Recently saved")}`.
   - In `goToAdjacentItem` (`L1681`), `router.setParams({ id: targetId })` preserves `detailNavContext` in memory seamlessly because `targetId` is already in `context.ids`.
   - Also check `useNativeDriver: Platform.OS !== "web"` on `pageSlideY` (`L418` and `L1677`) so Expo Web doesn't emit native-driver warnings or stall slide transitions.

5. **Fix remaining 2 Web edge cases in `frontend/src/main.js`:**
   - In `buildDetailNavContext(targetId)` (`L567-L595`): add branch `else if (ui.screen === "savedPreview")` that uses unread links (`const unread = list.filter((l) => l.status === "unread"); list = unread.length ? unread : list; detailContextLabel = pickLang("ยังไม่ได้ดู", "Unviewed");`).
   - In `open-notification-item` (`L1185-L1186`): pass `{ detailNavIds: [n.linkId], detailContextLabel: pickLang("การแจ้งเตือน", "Notifications") }` to `navigateToLinkDetail(n.linkId, ...)`, so opening a notification never inherits stale `detailNavIds` from a previously visited folder.

---

### Slice S2 (P0): `virtual-inbox` Edit/Favorite Fix, Home `viewer` Role Guard & Watch Later Folder Dedup

#### Implementation Steps

1. **Fix `virtual-inbox` in `mobile/app/folder/[id].tsx`:**
   - Around `L640`, split permissions cleanly:
     ```ts
     const canEditFolderItems = isVirtualInbox || Boolean(folder && (isOwner || effectiveRole === "editor"));
     const canPinFolderItems = !isVirtualInbox && Boolean(folder && (isOwner || effectiveRole === "editor"));
     ```
   - Update Pin button (`L852`) and `togglePin` (`L336`) to check `canPinFolderItems`.
   - Keep Favorite cherry button (`L877`) and "+ เพิ่มลิงก์" (`L755`) gated by `canEditFolderItems` -> now both work inside `"รวมไว้ดูทีหลัง"` (`virtual-inbox`) while Pin remains strictly blocked on uncategorized items!
   - **CRITICAL FIX for "+ เพิ่มลิงก์" inside `virtual-inbox` (`L759`):**
     - When `isVirtualInbox` is `true`, do NOT pass `addToFolderId=virtual-inbox` (not a valid UUID!). Instead navigate to `/(tabs)?openQuickSave=1` (and in `mobile/app/(tabs)/index.tsx`, handle `openQuickSave === "1"` by setting `setSaveFolderId(null); setModalOpen(true); router.setParams({ openQuickSave: undefined });`).

2. **Fix Home `viewer` guard in `mobile/app/(tabs)/index.tsx`:**
   - Inside `renderItem` (`L853-L914`), compute `const canEditItem = canEditMobileItemContent(item, folders, selfUserId);`.
   - Guard the cherry Favorite button (`L886-L899`): only render it when `canEditItem` is `true` (matches `folder/[id].tsx` and Web `common.js`), AND also guard inside `toggleFavorite(item)` (`L515`) with `if (!canEditMobileItemContent(item, folders, selfUserId)) return;`.
   - On the `ellipsis-vertical` button (`L900-L911`): add `!canEditItem && { opacity: 0.35 }` to its style (matches `folder/[id].tsx#L896`).
   - On the Action Sheet Modal (`L937-L957`): add `!canDeleteMobileItem(menuItem, folders, selfUserId) && { opacity: 0.45 }` to both Move and Delete rows (matches `folder/[id].tsx` `4ad6a28`).

3. **Deduplicate `"รวมไว้ดูทีหลัง"` vs `"ยังไม่จัดหมวด"` in `mobile/app/(tabs)/folders.tsx`:**
   - Around `L309-L347`:
     - Check if `folders` already contains a real folder with `f.name === "ยังไม่จัดหมวด" || f.name === "รวมไว้ดูทีหลัง"`.
     - Exclude that folder from the mapped regular folders list OR merge its items + `unfolderedItems` (`!it.folder_id`) into a single `"รวมไว้ดูทีหลัง"` card (matching `frontend/src/screens/folders.js#L95-L115`), so users NEVER see two duplicate uncategorized cards.
     - Keep `id: "virtual-inbox"` when no real folder exists, or if a real `"ยังไม่จัดหมวด"` folder exists and has items, make sure `folder/[id].tsx` treats `isWatchLater` consistently (displays `"รวมไว้ดูทีหลัง"` and hides `sharedBar` / `Invite` / `Pin`).

---

### Slice S3 (P1): F7 Advanced Filters (Platform + Content Type + Reset) on Mobile

#### Implementation Steps

1. **Add pure-TS F7 filter engine to `mobile/src/itemHelpers.ts`:**
   - Export filter option arrays matching Web (`frontend/src/screens/common.js#L43-L59`):
     - `MOBILE_PLATFORM_FILTERS`: `all`, `youtube`, `tiktok`, `instagram`, `facebook`, `x`, `lemon8`, `website`
     - `MOBILE_CONTENT_TYPE_FILTERS`: `all`, `video`, `image`, `social`, `article`
   - Export `matchesPlatformFilter(item: ThumbSourceLike, platformFilter: string): boolean`:
     - Normalize `platformFilter`; if `"all"` or empty return `true`.
     - Resolve item platform via `String(item.platform || "").trim().toLowerCase() || inferMobilePlatform(item.url || "")`.
     - Match `"x"` against `x` / `twitter`; match `"website"` / `"web"` against non-major platforms (`!["youtube", "tiktok", "instagram", "facebook", "x", "twitter", "reddit", "lemon8"].includes(itemPlat)`).
   - Export `matchesContentTypeFilter(item: ThumbSourceLike, contentTypeFilter: string): boolean`:
     - Normalize `contentTypeFilter`; if `"all"` or empty return `true`.
     - Resolve `String(item.content_type || item.contentType || "").trim().toLowerCase() || "article"` and compare.
   - Export `filterMobileLinkItems(items: MobileLinkItem[], opts: { statusFilter: "all" | "unread" | "read" | "favorite"; searchText: string; platformFilter?: string; contentTypeFilter?: string; getFolderName?: (item: MobileLinkItem) => string }): MobileLinkItem[]`.

2. **Wire F7 Filter Drawer into `mobile/app/(tabs)/index.tsx`:**
   - Add state: `platformFilter` (`"all"`), `contentTypeFilter` (`"all"`), `filterDrawerOpen` (`false`).
   - Update `filteredItems` (`L341-L351`) to call `filterMobileLinkItems(...)`.
   - Update `displayedItems` (`L353-L358`) and `showBanner` (`L624`) so active `platformFilter !== "all"` or `contentTypeFilter !== "all"` counts as active filter (shows full filtered list & hides resume banner).
   - Add a `"ตัวกรอง"` / `"Filters"` pill button (`minHeight: 36`, `hitSlop: 6`, badge count `(1)` or `(2)` when active, `Ionicons` `options-outline`) at the end of the horizontal `filterRow` (`L770-L810`).
   - When `filterDrawerOpen` is true, render two compact horizontal `ScrollView` rows (Platform pills + Content Type pills) directly beneath `filterRow`, styled with dynamic `ink` and `theme`.
   - In `ListEmptyComponent` (`L836-L852`): when any filter is active (`hasActiveFilters`), render a `"ล้างตัวกรอง"` / `"Reset filters"` button that resets `searchText`, `statusFilter`, `platformFilter`, `contentTypeFilter`, and `filterDrawerOpen`.

3. **Wire F7 Filter Drawer into `mobile/app/folder/[id].tsx`:**
   - Mirror the exact same `platformFilter`, `contentTypeFilter`, `filterDrawerOpen` states (resetting them in the `useEffect([id])` block at `L171-L179`).
   - Update `visibleItems` (`L317-L326`) to run `sortFolderItemsPinnedFirst(filterMobileLinkItems(...))`.
   - Add the filter toggle pill + 2-row collapsible drawer + `"ล้างตัวกรอง"` reset button on empty filtered results.
   - Because Slice S1 passes `visibleItems.map(it => it.id)` into `setDetailNavContext`, F7 filtering automatically scopes item-by-item detail navigation too!

---

### Slice S4 (P1): MCP Tokens Management UI & Change Account Email on Mobile

#### API Layer (`mobile/src/api.ts`)
1. Update `listMcpTokens()` (`L1701-L1703`) to call `/api/auth/tokens?active_only=true` (matches Web `apiClient.js#L3004`).
2. Add `updateAccountEmail(newEmail: string): Promise<ApiResult<JsonRecord>>` right after `sendPasswordResetEmail` (`L1260`):
   - Validate non-empty email containing `@`.
   - Load current session via `loadSession()`; require `access_token`.
   - Call `PUT ${SUPABASE_URL}/auth/v1/user` with headers `{ apikey: SUPABASE_ANON_KEY, Authorization: \`Bearer ${sess.access_token}\`, "Content-Type": "application/json" }` and body `JSON.stringify({ email: cleanEmail })`.
   - Parse response safely with `parseJsonSafe`; return `{ ok: true, status: resp.status, data: data ?? { email: cleanEmail } }` or `{ ok: false, status: resp.status, data: null, error }`.
3. Add a pure-TS helper `buildMcpClientConfigJson(rawToken: string, apiOrigin?: string): string` (in `mobile/src/api.ts` or `mobile/src/itemHelpers.ts`) returning formatted JSON for Claude Desktop / Cursor MCP config (matching Web `frontend/src/main.js#L1055-L1077` — check exact Web config format before writing!).

#### UI Layer (`mobile/app/(tabs)/profile.tsx` & `mobile/app/(tabs)/ai.tsx`)
1. **In `mobile/app/(tabs)/profile.tsx`:**
   - Read optional route param `openSecurity` via `useLocalSearchParams<{ openSecurity?: string }>()` -> if `openSecurity === "1"`, open `securityModalOpen` and clear the param (`router.setParams({ openSecurity: undefined })`).
   - Add state: `newEmailDraft`, `mcpTokens` (`McpTokenRecord[]`), `mcpTokenName`, `latestMcpRawToken`, `loadingMcpTokens`.
   - Fetch `listMcpTokens()` whenever `securityModalOpen` becomes `true` (guarded with `getAuthGeneration()`).
   - Wrap the Security Modal (`L824-L891`) body in a `<ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>` (with `KeyboardAvoidingView` on iOS and `maxHeight: "88%"`) so all sections fit cleanly on 390×844 screens.
   - Add **Account Email Update section**: show current email + `TextInput` (`newEmailDraft`) + button `"บันทึกอีเมลใหม่"` / `"Save new email"` calling `updateAccountEmail`.
   - Add **MCP Tokens section** (mirrors `frontend/src/screens/profile.js#L263-L304`):
     - Header + `"รีเฟรช"` / `"Refresh"` button.
     - Input (`"เช่น Claude Desktop"`) + `"สร้าง Token"` / `"Create Token"` button calling `createMcpToken(mcpTokenName)`.
     - One-time raw token banner when `latestMcpRawToken` is set: `<Text selectable>{latestMcpRawToken}</Text>` + two buttons: `"คัดลอก / แชร์ Token"` and `"คัดลอก / แชร์ Config (JSON)"` (on `Platform.OS === "web"` use `navigator.clipboard?.writeText(...)` + Alert; on native use `Share.share({ title, message })` — zero new packages).
     - Active tokens list (`mcpTokens.filter((t) => !t.revoked_at)`): show `name`, `token_prefix…`, and `"เพิกถอน"` / `"Revoke"` button (`minHeight: 36`, `hitSlop: 6`) with confirmation Alert calling `revokeMcpToken(tok.id)`.
2. **In `mobile/app/(tabs)/ai.tsx`:**
   - Add a bottom card/row matching Web `frontend/src/screens/ai.js#L167-L178`:
     `"เชื่อมต่อ AI ภายนอก (MCP Tokens)"` -> `router.push("/(tabs)/profile?openSecurity=1" as never)`.

---

### Slice S5 (P2): Workspace Realtime Subscription on `favorites.tsx`

- In `mobile/app/(tabs)/favorites.tsx`:
  - Import `subscribeWorkspaceRealtime` from `../../src/realtimeWorkspace`.
  - Inside `useFocusEffect` (`L90-L94`), mirror the exact pattern from `mobile/app/(tabs)/folders.tsx#L120-L160`:
    - Maintain `active = true`, `cleanupSocket`, `startGen = getAuthGeneration()`.
    - Subscribe to `subscribeWorkspaceRealtime({ accessToken, getAccessToken, onEvent: () => { if (active && getAuthGeneration() === startGen) void loadData(); } })`.
    - Also listen to `AppState` `"active"` transitions if needed, and cleanly tear down `cleanupSocket()` on blur/unmount.

---

### Slice S6 (P2): Mobile TH/EN `i18n` Completeness Pass

1. Extend `MOBILE_STRINGS` in `mobile/src/i18n.ts` with missing keys for:
   - Detail edge navigation hints (`prevPost`, `nextPost`, `releaseForPrev`, `releaseForNext`, `pullMorePrev`, `pullMoreNext`, `atFirstPost`, `atLatestPost`)
   - Filter drawer labels (`filters`, `allPlatforms`, `allTypes`, `resetFilters`, `typeVideo`, `typeImage`, `typeSocial`, `typeArticle`, `website`)
   - Profile modals (Display, Security, MCP Tokens, Help/Feedback, Edit Nickname, Export descriptions)
   - Empty states & folder/card subtitles (`allFolders`, `uncategorized`, `watchLater`, `noMatchingLinks`, `noMatchingFolders`, `noMatchingFolderLinks`, `itemsCount`)
2. Replace hardcoded Thai strings across:
   - `mobile/app/item/[id].tsx` (`L1800-L1818`, `L1955`, etc.)
   - `mobile/app/(tabs)/profile.tsx` (`L699-L950`, `L960-L1060`)
   - `mobile/app/(tabs)/index.tsx` (`L691`, `L702`, `L841-L850`, `L857`, `L881`)
   - `mobile/app/(tabs)/folders.tsx` (`L380`, `L409`, `L416-L418`)
   - `mobile/app/folder/[id].tsx` (`L657`, `L667`, `L783`)
   - `mobile/app/(tabs)/favorites.tsx` (verify zero leftover hardcoded Thai)

---

### Slice S7 (Mandatory Verification & Audit Gate)

#### 1. Add Regression Tests
- **`mobile/src/__tests__/mobile_core.test.mjs`:**
  1. Direct unit tests for `detailNavContext.ts`:
     - Scoped Home filtered IDs (status + search + F7 platform/contentType)
     - Scoped Folder filtered IDs
     - Unread resume scope & Favorites scope
     - Cold-start fallback (`folderId === "virtual-inbox"`, regular `folderId`, no `folderId`)
     - Auth generation mismatch invalidates previous user's context & `clearDetailNavContext()` wipes state
     - Deleted item removed from `navIds` while preserving `targetId`
  2. Direct unit tests for `filterMobileLinkItems` / `matchesPlatformFilter` / `matchesContentTypeFilter` (including `x`/`twitter`, `website` excluding major social platforms, `lemon8`, `video`/`image`/`social`/`article`).
  3. Source-level assertions verifying:
     - `folder/[id].tsx` enables Favorite & Add Link in `virtual-inbox` while keeping Pin blocked, and never passes `addToFolderId=virtual-inbox`.
     - `index.tsx` guards Favorite cherry button with `canEditMobileItemContent` and applies disabled opacity to kebab/menu rows.
     - `folders.tsx` deduplicates `"ยังไม่จัดหมวด"` against `"virtual-inbox"`.
     - `profile.tsx` renders MCP Tokens UI (create/list/revoke) + email update + `ai.tsx` links to MCP Tokens.
     - `favorites.tsx` subscribes to `subscribeWorkspaceRealtime`.
- **`frontend/tests/ui_parity_and_fixes.test.mjs`:**
  - Test `buildDetailNavContext` for `savedPreview` and `open-notification-item` resetting stale `detailNavIds`.

#### 2. Verification Commands (All Must Exit `0`)
Run in PowerShell 5.1:
```powershell
# 1. Nous full verification gate (ruff + mobile tsc + nous rules + extension lint + pytest + frontend tests + mobile tests)
C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --diff

# 2. Explicit runtime invariant checks (must return 0 matches)
git -C C:\Projects\Just-Save-It- grep -n "\bBuffer\b" -- mobile/app mobile/src ":!mobile/src/__tests__" extension/
git -C C:\Projects\Just-Save-It- grep -n "FIGMA_INK\." -- "mobile/app/"

# 3. Mobile Android production bundle export check (then remove .tmp_dist)
Set-Location C:\Projects\Just-Save-It-\mobile; npx expo export --platform android --output-dir .tmp_dist --clear
Remove-Item -Recurse -Force C:\Projects\Just-Save-It-\mobile\.tmp_dist
```

#### 3. Post-Implementation Steps
- Run an independent Read-Only Diff Audit (`EnableWriteTools: false`) checking auth/generation fencing, viewer permissions, `query-string: 7.1.3` preservation, touch targets, and dark/light theme parity.
- Update `.nous/STATUS.md` Progress & CEO Fix Log with updated test counts and verification results.
- Leave clean `git status` (no `.tmp_dist`, no untracked scratch files); commit on `comment-react` only if requested, and do NOT push without CEO confirmation.
