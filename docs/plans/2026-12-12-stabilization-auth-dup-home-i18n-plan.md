# Sherlink (`Just-Save-It-`) Stabilization, Auth Longevity, Duplicate Save, Home Scroll & Full i18n Plan

- **Date:** 2026-12-12
- **Repo:** `C:\Projects\Just-Save-It-`
- **Branch:** `comment-react` (base commit `9493a54`)
- **Governance:** `project-lead` (3-layer black boxes, 5-Point Pre-Run Lock, test-first, deterministic `verify.py`, `ui_eye.py` visual QA, Independent Read-Only Auditor, 3 CEO Checkpoints)
- **Execution Mode:** Native single-chat Project Lead execution (using native file/terminal tools and `invoke_subagent` where helpful for parallel independent slices or read-only audits; no external CLI dispatch).

---

## 1. 5-Point Pre-Run CEO Lock

### 1.1 Data Model & Schema (`.nous/layers/3-data.md`)
1. **Apply & Harden `0015_canonicalize_url_c_collation.sql` on Live Supabase Cloud (`pnqjamwhgzqzvpiytcln`):**
   - Verified NOT yet applied on live Supabase Cloud (`private.canonicalize_url` still lacks `collate "C"`).
   - Ensure SQL tracking-param filtering handles trimmed/lowercased keys consistently and backfill stale `canonical_url` / `url_hash` rows in `public.items` if any differ.
2. **New Migration `supabase/migrations/0016_allow_duplicate_user_items.sql` (synced with `backend/Database/schema.sql` & `backend/Database/local_db.py`):**
   - `ALTER TABLE public.items DROP CONSTRAINT IF EXISTS uniq_owner_url;`
   - `DROP INDEX IF EXISTS public.uniq_owner_url;`
   - `CREATE INDEX IF NOT EXISTS idx_items_owner_url_hash ON public.items (owner_id, url_hash);`
   - All child tables (`item_tags`, `reminders`, `item_comments`, `item_reactions`) and RLS policies already key off `items.id`, so separate rows naturally have isolated notes, folders, tags, reminders, comments, and reactions.
   - `delete_item_for_user` does NOT delete Storage objects (`thumbnails/{url_hash}*.webp`), so deleting one copy never breaks sibling copies.
3. **API Payload Additions (Backward-Compatible):**
   - `POST /api/auth/extension-session` (new, authenticated via Bearer JWT): mints an **independent** Supabase session (`access_token`, `refresh_token`, `expires_in`, `expires_at`, `user`) for Chrome Extension without copying Web's refresh token.
   - `AuthTokenResponse`: include real `expires_in: int` and `expires_at: Optional[int]` from Supabase session instead of hardcoded `3600`.
   - `POST /api/preview` response: add optional `existing_count: int = 0` and `existing_items: List[{id, title, folder_id, folder_name, saved_at}]` (max 5 newest matches for current user by `url_hash` / `canonical_url`), plus `GET /api/items/duplicates?url=...` helper for surfaces that check duplicates without re-unfurling.
   - `POST /api/items` response: always inserts a new row (`id` unique); keeps `deduplicated: False` for newly created rows and adds `duplicate_count: int` (number of existing sibling items for same user & URL prior to insert) for telemetry/toast feedback.

### 1.2 Module Boundaries & Public Interfaces
- **Auth (`backend/Login/` -> `frontend/src/services/` -> `extension/` -> `mobile/src/` -> `mobile/ios/`):**
  - `backend/Login/service.py`:
    - `refresh_supabase_session(refresh_token: str) -> AuthTokenResponse` (returns `401` ONLY on permanent GoTrue auth rejection; returns `503` on timeout/network/429/5xx)
    - `logout_supabase_session(access_token: str) -> None` (uses `POST /auth/v1/logout?scope=local`)
    - `mint_independent_extension_session(current_user: CurrentUser) -> AuthTokenResponse` (admin `generate_link(magiclink)` -> anon `verify_otp` for a separate refresh-token family; LocalDev fallback mints isolated opaque token)
  - `backend/Login/auth_dep.py`:
    - `verify_supabase_jwt(token: str)` raises `503` (not `401`) when both JWKS lookup and `get_user` fail due to transient network/timeout/5xx errors.
  - `frontend/src/services/supabaseAuth.js`: single-flight `_getClientPromise`, `signOut({ scope: "local" })`, GoTrue `/logout?scope=local`, synchronized token persistence (`sb-*-auth-token` <-> `sharely_auth_session_v1`).
  - `frontend/src/services/apiClient.js`: propagates `transientAuthError: true` (and `status: 0` or `503`, never `401`) when refresh fails transiently so `hydrateWorkspace()` never wipes storage.
  - `frontend/src/services/routeGuard.js`: `guardNavigation(state, screen)` accepts `hasRefreshableSession(state)`.
  - `extension/api.js`: cross-context refresh lease lock in `chrome.storage.local` (`jsi_refresh_lock_v1`) + re-read check + `err.transient = true` propagation + `mintExtensionSessionFromAccessToken(accessToken)`.
  - `mobile/src/storage.ts`: `toSecureStorageBackend()` returns `null` on `Platform.OS === "web"` (or unavailable SecureStore); `_serializeSlimSession()` strips heavy metadata to keep SecureStore payload strictly `< 1,500` bytes.
  - `mobile/ios/SherlinkShareExtension/ShareApiClient.swift`: on refresh `401`, re-reads `ShareKeychainStore.loadSession()` to detect rotation by main app before clearing; never clears on `503`/timeout/network error.
- **Items & Unfurl (`backend/Database/`, `backend/Unfurl/`, `backend/Ai/mcp_server.py`):**
  - `backend/Database/schemas.py`: `_validate_folder_id_optional` does not break non-UUID mock tests (`mock_db` / `LocalDevDatabase`), validating UUID at the DB boundary or only when `db` is live Supabase (not just `.env` presence).
  - `backend/Database/repository.py`: `create_item_for_user` (keep `create_or_bump_item` alias for compatibility) inserts separate row, returns `duplicate_count`; `find_duplicate_items_for_user(db, user_id, url, limit=5)`; `update_item_for_user` uses `_execute_item_write_with_column_fallback`; `_auto_provision_profile` distinguishes deleted `auth.users` (`401`) vs missing profile (`23503`).
  - `backend/Unfurl/service.py`: `_resolve_media_with_existing` preserves `existing_media[1:]` when `force_refresh=True` returns fewer slides (`<= 1`) than existing valid slides; cache-hit branch passes `is_initial_enrich=True` when item was newly created; viewer-safe or safe auto-heal for expired IG slides.
- **UI & i18n (`frontend/`, `mobile/`, `extension/`, `mobile/ios/`):**
  - `mobile/app/(tabs)/index.tsx` & `frontend/src/screens/home.js`: "ทั้งหมด" ("All") displays all saved items with full scrolling (no forced 6-item or 2-item truncation).
  - `extension/i18n.js`: lightweight TH/EN translation module synced via `chrome.storage.local` (`jsi_ui_lang`) + `web_bridge.js` from Web `localStorage.sherlink_ui_lang`.

### 1.3 Invariants & Negative Constraints (`DO NOT WANT` & `AI Blind-Spots`)
- **DO NOT** copy or share Web's `refresh_token` into Chrome Extension (`localStorage` scraping of `refreshToken` MUST be removed permanently).
- **DO NOT** call Supabase `/auth/v1/logout` without `?scope=local`.
- **DO NOT** call `clearSession()` / `clearAuthSession()` / `ShareKeychainStore.clearSession()` on transient network errors, `502`/`503`/`504`, `429`, timeouts, or Render cold starts.
- **DO NOT** use `as any`, `: any`, `except: pass`, `HACK`/`WORKAROUND`, runtime `Buffer` in Mobile/Extension, static `FIGMA_INK.` in `mobile/app/`, or emoji in runtime Pin UI.
- **DO NOT** modify `"query-string": "7.1.3"` in `mobile/package.json` (`dependencies` or `overrides`).
- **DO NOT** overwrite `item.note` when summarizing with AI (`save_to_note: false` default).
- **DO NOT** commit `.env`, API keys, `.qa_users.json`, or `.tmp_dist/`, and do NOT `git push` without explicit CEO approval.
- **AI Blind-Spots to Guard:**
  - `frontend/src/services/supabaseAuth.js:12` has `DEFAULT_SUPABASE_KEY` (public Supabase anon key) currently flagged by `.nous/rules.json` `no-hardcoded-secrets` — keep security hygiene clean without breaking zero-config web boot (either verify rule allowlist or load cleanly; do NOT weaken secret scanning for service-role keys or OpenAI keys).
  - `mobile/src/__tests__/mobile_core.test.mjs:4115` runs on Windows PowerShell where `path.join()` uses `\` — normalize paths with `.replace(/\\/g, "/")` in test assertions.

### 1.4 Acceptance Proof (`WANT` Matrix)
| ID | Want (Measurable Outcome) | How to Verify (Pass Proof) | Target Slice |
| :--- | :--- | :--- | :--- |
| **W13** | **Zero Baseline Test Failures & Cloud `0015` Live:** All 203+ backend pytest, 65+ frontend tests, 38+ mobile tests (on Windows), `tsc`, and `verify.py` exit `0`; `0015` applied on Supabase Cloud. | `pytest -q` (0 failed), `node --test` (0 failed on Windows), `verify.py --project C:\Projects\Just-Save-It-` Exit `0`, Supabase `pg_get_functiondef('private.canonicalize_url')` contains `collate "C"`. | S1 |
| **W14** | **Auth Session Longevity Across All Clients:** Web & Extension use separate refresh-token families; logout uses `?scope=local`; transient refresh/JWKS errors return `503` and never wipe sessions; Mobile Web PWA persists sessions without `SecureStore` crash; Web `guardNavigation` allows refreshable sessions; Extension has cross-context refresh lock; iOS Share Extension re-reads Keychain before clearing. | Failing-first unit/integration tests across `backend/tests/test_login.py`, `test_supabase_auth_routes.py`, `frontend/tests/wave1_auth_and_roles.test.mjs`, `mobile/src/__tests__/mobile_core.test.mjs`, plus `node --check extension/*.js`. | S1, S2, S3 |
| **W15** | **Mobile & Mobile-Web Home "All" Shows Full Library:** Tapping "ทั้งหมด" on Mobile Home (`index.tsx`) and Mobile Web (`home.js`) renders all saved items (e.g., 73–77+ items) with full scrolling; `ListHeaderComponent` memoized; Extension workspace/search supports >50 items. | Regression tests in `mobile_core.test.mjs` and `ui_parity_and_fixes.test.mjs` proving 75 items render without `.slice(0, 6)` / `.slice(0, 2)` truncation + `ui_eye.py` Mobile (`390x844`) PNG check. | S3 |
| **W16** | **Duplicate URL Save Creates Separate Items With Always-On Warning:** DB migration `0016` drops `uniq_owner_url`; saving an already-saved URL creates a new row with distinct `id`, separate notes/folder/reminders/comments; Web, Mobile, Chrome Extension, and iOS Share Extension all show pre-save duplicate warning before saving; offline queues do not overwrite duplicate URLs. | Live Supabase `0016` migration applied; `pytest` creating 2 separate items for same URL in 2 folders with 2 distinct notes; frontend/mobile/extension/iOS tests verifying warning banner + separate-row persistence + offline queue preservation. | S4, S5 |
| **W17** | **IG Carousel Slide 2+ & Description Isolation Hardened:** `force_refresh` never wipes `existing_media[1:]` when IG returns `<= 1` slide; Web images set `referrerpolicy="no-referrer"` + synced carousel count + single-cover fallback; Mobile lightbox `slideLoading` never sticks; Web `paste-clipboard-url`/`runUnfurl`/`applyPendingDeepLinks`, Mobile `saveUrl`, and Extension `[role="dialog"]` never leak descriptions/titles across posts. | Failing-first tests in `backend/tests/test_unfurl_engine.py`, `frontend/tests/ui_parity_and_fixes.test.mjs`, `mobile/src/__tests__/mobile_core.test.mjs`, and `extension/content_assist.js` DOM fixture test. | S6 |
| **W18** | **Complete TH/EN i18n Across All 5 Surfaces:** Zero untranslated Thai UI strings in English mode across Web (incl. fixing 5 missing `STRINGS` keys & live toggle re-derive), Mobile (incl. emoji tabs & `navFavorites`), Chrome Extension (full TH/EN + Web language sync), iOS Share Extension (`DatePicker` locale + Watch Later name), and Backend fallbacks + AI summary language sync. | Tightened zero-Thai-leak tests in `ui_parity_and_fixes.test.mjs` & `mobile_core.test.mjs` (working on Windows) + Extension i18n test + `ui_eye.py` Desktop (`1440x900`) & Mobile (`390x844`) EN-mode PNG verification. | S7 |
| **W19** | **Full Verification, Independent Read-Only Audit & Living Map Sync:** `verify.py` Exit `0`, Independent Read-Only Auditor (`EnableWriteTools: false`) `VERDICT: PASS`, Android Expo export clean, `.nous/STATUS.md` and `.nous/layers/*.md` synced. | `verify.py --project C:\Projects\Just-Save-It-` Exit `0`, Auditor report `VERDICT: PASS (0 BLOCKER / 0 CRITICAL / 0 HIGH)`, `.nous/` updated. | S7c |

---

## 2. Slice & Checkpoint Execution Plan

| Checkpoint | Slice ID | Title | Est. LOC | Autonomous Scope |
| :--- | :--- | :--- | :--- | :--- |
| **CP1** | **S1** | Baseline Unblock, Migration `0015` Cloud Apply & Backend Auth Hardening | ~280 | Fix 2 pytest + 1 Windows mobile test; apply `0015` on Supabase; fix Backend local logout, 503-vs-401 refresh/JWKS, real `expires_in`/`expires_at`, `POST /api/auth/extension-session`, `update_item_for_user` fallback |
| **CP1** | **S2** | Cross-Platform Auth Session Persistence (Web, Extension, Mobile, Mobile Web, iOS) | ~360 | Stop Extension stealing Web `refresh_token`; fix Web SDK/token desync + transient flag + `guardNavigation`; Extension cross-context refresh lock + transient guard; Mobile Web `SecureStore` bypass + slim payload; iOS `ShareApiClient` Keychain re-check |
| **CP1** | **S3a** | Mobile Home & Web Home "All" Full Scroll Fix | ~110 | Remove `.slice(0, 6)` / `.slice(0, 2)` cap on "All"; memoize `ListHeaderComponent`; harden page 2+ pagination & Extension pagination |
| **CP1** | **S3b** | S1–S3 Regression Test Suite & CP1 Gate | ~260 | Add failing-first / regression tests for S1–S3 across backend, frontend, mobile; run `verify.py --fast` + Independent Read-Only Auditor -> **PAUSE AT CEO CHECKPOINT 1** |
| **CP2** | **S4** | DB Migration `0016` & Backend Separate-Row Duplicate Save + Preview Warning API | ~260 | Create & apply `0016_allow_duplicate_user_items.sql`, sync `schema.sql`, insert separate rows in `repository.py` + `mcp_server.py`, add `existing_count`/`existing_items` to `/api/preview` + `GET /api/items/duplicates` |
| **CP2** | **S5a** | Cross-Surface Duplicate Save UX & Offline Queue Preservation (Web, Mobile, Ext, iOS) | ~280 | Update warning banners across Web/Mobile/Ext; wire server-side duplicate check in Ext & iOS `ShareSheetView.swift`; remove URL dedup from Mobile & Ext offline queues |
| **CP2** | **S5b** | S4–S5 Duplicate-Save Regression Test Updates & CP2 Gate | ~240 | Update old dedup-by-bump assertions and add separate-row + offline queue + pre-save warning tests; run `verify.py --fast` + Independent Read-Only Auditor -> **PAUSE AT CEO CHECKPOINT 2** |
| **CP3** | **S6** | IG Carousel Slide 2+ Hardening & Description Leak Elimination | ~290 | Protect `existing_media[1:]` during `force_refresh`; Web `referrerpolicy="no-referrer"`, carousel index sync, single-cover fallback; Mobile `slideLoading` fix; Web/Mobile/Extension description & title race/DOM fixes + targeted tests |
| **CP3** | **S7a** | Chrome Extension Complete TH/EN i18n & Web Language Sync | ~400 | Add `extension/i18n.js`, translate `popup.html`, `popup.js`, `api.js`, `background.js`, sync lang via `web_bridge.js`, dynamic `summary_language` |
| **CP3** | **S7b** | Web, Mobile, iOS & Backend Remaining i18n Fixes | ~320 | Fix all remaining Thai leaks & 5 missing `STRINGS` keys in Web; fix Mobile emoji tabs, `navFavorites`, Watch Later names, `pushStatus`, local notif reschedule; fix iOS `DatePicker` locale; neutralize Backend fallbacks & AI `summary_language` sync |
| **CP3** | **S7c** | Full Verification, `ui_eye.py` Visual QA, Final Read-Only Auditor & `.nous/` Sync | ~120 | Run tightened i18n tests, full `verify.py`, `ui_eye.py` (Desktop/Mobile TH+EN), Android Expo export, Independent Read-Only Auditor (`VERDICT: PASS`), update `.nous/STATUS.md` & `.nous/layers/*.md` -> **FINAL CEO SIGN-OFF** |

---

## 3. Detailed Slice Specifications

---

### Slice S1 — Baseline Unblock, Migration `0015` Cloud Deploy & Backend Auth Hardening
- **Target Files:**
  - `supabase/migrations/0015_canonicalize_url_c_collation.sql` (verify & apply via Supabase MCP)
  - `backend/Database/schemas.py`
  - `backend/Database/repository.py`
  - `backend/Login/schemas.py`
  - `backend/Login/service.py`
  - `backend/Login/router.py`
  - `backend/Login/auth_dep.py`
  - `mobile/src/__tests__/mobile_core.test.mjs` (line 4115 Windows path fix ONLY)
- **Instructions:**
  1. **Fix 2 Broken Backend Tests (Regression from `9493a54`):**
     - In `backend/Database/schemas.py:41-56` (`_validate_folder_id_optional`), remove the `is_supabase_configured()` env check from the Pydantic validator (which reads local `.env` even when tests inject `InMemoryDB`/`LocalDevDatabase`), keeping `"virtual-inbox"`/`"inbox"`/`""` -> `None` normalization. Enforce strict UUID validation inside `backend/Database/repository.py` ONLY when talking to a real Supabase client (i.e., `hasattr(db, "rpc")`), returning `422` for malformed UUIDs after/before permission checks consistently so `mock_db` tests expecting `403` / `PermissionError` pass without `.env` interference.
  2. **Fix Windows Path Bug in `mobile/src/__tests__/mobile_core.test.mjs:4115`:**
     - Normalize `const normPath = filePath.replace(/\\/g, "/");` before `.endsWith("item/[id].tsx")` (and also fix working-directory resolution using `new URL("../../app", import.meta.url)` instead of relative `"app"` so the test passes whether run from repo root or `mobile/`).
  3. **Apply `0015_canonicalize_url_c_collation.sql` to Live Supabase Cloud (`pnqjamwhgzqzvpiytcln`):**
     - First ensure `0015` trims whitespace around parameter keys (`btrim(lower(split_part(kv, '=', 1)))`).
     - Apply via Supabase MCP `apply_migration` (`0015_canonicalize_url_c_collation`).
     - Verify with read-only SQL that `pg_get_functiondef('private.canonicalize_url')` contains `collate "C"`.
  4. **Fix Remaining Backend Save/Update 500 Paths:**
     - `backend/Database/repository.py:1146-1154` (`update_item_for_user`): switch from `is_favorite`-only retry to `_execute_item_write_with_column_fallback(...)`.
     - `backend/Database/repository.py:483-495` (`_auto_provision_profile`): if inserting into `profiles` fails with FK `23503` on `auth.users`, raise `HTTPException(401, "Account session is no longer valid. Please sign in again.")` instead of letting `items.insert` crash with `500`.
  5. **Backend Auth Longevity Hardening (P0 #1 Backend, P0 #2, P0 #3):**
     - **Local Logout (`backend/Login/service.py:596-611`):** Append `?scope=local` to `{supabase_url}/auth/v1/logout?scope=local`.
     - **Refresh Error Classification (`backend/Login/service.py:549-573`):** Inspect exception/HTTP status from Supabase GoTrue. Raise `401` ONLY for permanent auth errors (`invalid_grant`, `refresh_token_not_found`, `refresh_token_already_used`, HTTP `400`/`401`/`403`). For timeouts, network errors, `429`, `500`/`502`/`503`/`504`, raise `HTTPException(status_code=503, detail="Auth service temporarily unavailable. Please retry.")`.
     - **Real Expiry Metadata (`backend/Login/schemas.py:65-72`, `service.py:562-566`):** Populate `expires_in` from `resp.session.expires_in` (fallback `3600`) and add optional `expires_at: Optional[int] = None`.
     - **JWT Verify Transient Classification (`backend/Login/auth_dep.py:322-345`):** If JWKS fetch failed transiently AND `db.auth.get_user(clean_token)` fails due to timeout/network/5xx (not explicit invalid-JWT/401/403), raise `HTTPException(status_code=503, detail="Authentication service temporarily unavailable.")` instead of `401`.
     - **Independent Extension Session Minter (`POST /api/auth/extension-session` in `backend/Login/router.py` & `service.py`):**
       - Authenticated via `Depends(get_current_user)`.
       - When `is_supabase_configured()`: call Supabase Admin GoTrue `POST {SUPABASE_URL}/auth/v1/admin/generate_link` (with `service_role` key, `{"type": "magiclink", "email": current_user.email}`) to obtain `hashed_token`, then immediately call `POST {SUPABASE_URL}/auth/v1/verify` (with `anon` key, `{"token_hash": hashed_token, "type": "magiclink"}`) to obtain a brand-new independent `(access_token, refresh_token, expires_in, expires_at)` session family. Return `AuthTokenResponse`.
       - When LocalDev (not configured): mint an isolated local dev session token pair for `current_user`.
       - On transient Supabase error: return `503` (never `401`).
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\backend"; C:\Projects\Nous\.venv\Scripts\python.exe -m pytest -q; Set-Location "C:\Projects\Just-Save-It-"; node --test mobile/src/__tests__/mobile_core.test.mjs
  ```

---

### Slice S2 — Cross-Platform Auth Session Persistence (Web, Extension, Mobile, Mobile Web PWA, iOS)
- **Target Files:**
  - `frontend/src/services/supabaseAuth.js`
  - `frontend/src/services/apiClient.js`
  - `frontend/src/services/routeGuard.js`
  - `frontend/src/main.js`
  - `extension/api.js`
  - `extension/popup.js`
  - `extension/background.js`
  - `extension/web_bridge.js`
  - `mobile/src/storage.ts`
  - `mobile/src/api.ts`
  - `mobile/ios/SherlinkShareExtension/ShareApiClient.swift`
  - `mobile/ios/SherlinkShareExtension/ShareKeychainStore.swift`
- **Instructions:**
  1. **Eliminate Web <-> Extension Refresh Token Theft (P0 #1):**
     - `frontend/src/main.js:1115-1137` (`connect-extension`): instead of posting Web's `refreshToken`, call `POST /api/auth/extension-session` via `apiClient` to mint a brand-new independent session, then post ONLY that minted session (`accessToken`, `refreshToken`, `expiresAt`, `user`) to `window.postMessage({ type: "SHERLINK_EXTENSION_CONNECT", ... })`. Never expose Web's `refreshToken`.
     - `extension/popup.js:1377-1413` (`handleWebConnect`): scrape ONLY `accessToken` (never `refreshToken`!) from the Web tab's `localStorage["sharely_auth_session_v1"]`, then immediately call `api.mintExtensionSessionFromAccessToken(webAccessToken)` (`POST /api/auth/extension-session`) to obtain Extension's own independent `(accessToken, refreshToken, expiresAt)`! If minting returns `503`/network error, show a retryable error; if Web has no valid token, prompt login in Extension.
     - `extension/popup.js:1506-1515` ("Paste Access Token"): attempt `api.mintExtensionSessionFromAccessToken(rawToken)` first so pasted tokens automatically upgrade to a persistent independent refreshable session (falling back to access-token-only mode with clear warning only if endpoint is unavailable on an old backend).
  2. **Web Auth Longevity (P0 #2, P0 #4, P1 #6, P1 #7, P2 #10):**
     - `frontend/src/services/supabaseAuth.js`:
       - Deduplicate `getSupabaseBrowserClient()` using a module-level `_clientInitPromise` so concurrent boot calls NEVER spawn 2 Supabase SDK instances.
       - Update `signOut` to use `client.auth.signOut({ scope: "local" })` and GoTrue fallback `/logout?scope=local`.
       - Keep `sb-*-auth-token` and `sharely_auth_session_v1` synchronized: when raw GoTrue fallback refreshes `RT_1 -> RT_2`, update or clear stale `sb-*-auth-token` (or call `client.auth.setSession({ access_token, refresh_token })` when SDK loads if store's token has a newer `expires_at` / different `refresh_token`). Never let SDK resurrect an older `RT_1` over a newer `RT_2`.
     - `frontend/src/services/apiClient.js:646-690, 2251-2386`:
       - When `refreshSession()` fails transiently (`status === 0 || 429 || >= 500`), return `{ ok: false, status: 503, transientAuthError: true, error: ... }` instead of `status: 401`.
       - In `hydrateWorkspace()` (all 4 `status === 401` checks at lines 2251, 2278, 2352, 2380), verify `!res.transientAuthError` before calling `clearSessionAndSdk({ redirectToLogin: true })`; on transient auth error, keep cached workspace + show non-destructive reconnecting/offline banner.
     - `frontend/src/services/routeGuard.js:100-119`: update `guardNavigation` to check `hasRefreshableSession(state)` instead of `hasValidSession(state)` so users navigating during cold-start token refresh are NOT bounced to `/login`.
     - `frontend/src/main.js:3400-3429`: coordinate proactive refresh with `supabaseAuth.js` (`exp - nowSec <= 180` single-flight; skip if SDK is healthy and `exp - nowSec > 180`).
  3. **Chrome Extension Auth Longevity (P0 #4, P1 #9):**
     - `extension/api.js`:
       - Implement a cross-context refresh lease in `chrome.storage.local` (`jsi_refresh_lock_v1 = { owner, expiresAt }`, TTL 15s): before calling `/api/auth/refresh`, check if another context (`popup` vs `background`) holds the lock; wait briefly and re-read `chrome.storage.local` to see if `accessToken` / `refreshToken` was already rotated!
       - Also re-read `chrome.storage.local` on refresh `401` — if `refreshToken` changed while our request was in flight, adopt the newer token and retry instead of clearing!
       - When refresh fails transiently (`503`/`5xx`/`429`/network), set `error.transient = true` and `error.status = 503` (NOT `401`).
       - In `extension/popup.js:50-75, 1249-1252, 1688-1690`: NEVER call `clearAuthSession()` or `enterAuthView()` when `err?.transient === true` or `err?.status === 503 || err?.status === 0`.
  4. **Mobile Web PWA & Mobile Native Persistence (P0 #5, P2 #11):**
     - `mobile/src/storage.ts:214-232`: in `toSecureStorageBackend()`, explicitly return `null` when running on web (`Platform.OS === "web"` or `(typeof window !== "undefined" && typeof document !== "undefined")`) so Mobile Web PWA cleanly uses `AsyncStorage` (`localStorage`) instead of crashing on `ExpoSecureStore.web.js` empty `{}` stub!
     - `mobile/src/storage.ts:446-468`: slim down the `StoredSession` written to `SecureStore` (keep `access_token`, `refresh_token`, `expires_at`, `user: { id, email, display_name }` — drop bulky `user_metadata`/avatar fields) so it stays safely under the 2,048-byte iOS/Android `SecureStore` limit.
  5. **iOS Share Extension Keychain Race Hardening (P1 #8):**
     - `mobile/ios/SherlinkShareExtension/ShareApiClient.swift:415-458`:
       - Only clear Shared Keychain on confirmed permanent `401`/`403` from `/api/auth/refresh` (NEVER on `503`, `429`, `5xx`, or URLSession network/timeout errors).
       - On `401`/`403`, first re-read `ShareKeychainStore.loadSession()`: if `latest.refreshToken != attemptedRefreshToken`, adopt `latest` and retry the request instead of calling `ShareKeychainStore.clearSession()`!
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\frontend"; node --test tests/security_and_state.test.mjs tests/wave1_auth_and_roles.test.mjs; Set-Location "C:\Projects\Just-Save-It-"; node --test mobile/src/__tests__/mobile_core.test.mjs; Set-Location "C:\Projects\Just-Save-It-\mobile"; npx tsc --noEmit; Set-Location "C:\Projects\Just-Save-It-"; node --check extension/api.js; node --check extension/background.js; node --check extension/popup.js; node --check extension/web_bridge.js
  ```

---

### Slice S3a — Mobile Home & Mobile-Web Home "All" Full Scroll Fix
- **Target Files:**
  - `mobile/app/(tabs)/index.tsx`
  - `mobile/src/api.ts`
  - `frontend/src/screens/home.js`
  - `frontend/src/main.js`
  - `extension/api.js`
  - `extension/popup.js`
- **Instructions:**
  1. **Mobile Home (`mobile/app/(tabs)/index.tsx`):**
     - Change default Home link list behavior so `"ทั้งหมด"` (`statusFilter === "all"`) displays **ALL `filteredItems`** immediately (remove the forced `filteredItems.slice(0, 6)` cap at lines 382–387, or default `showAllLinks` to `true` and ensure tapping `"ทั้งหมด"` always shows the complete list without truncating to 6). Keep the total count hint (`${filteredItems.length} รายการ` / `${filteredItems.length} items`) in the section header ([L752-L763](file:///C:/Projects/Just-Save-It-/mobile/app/%28tabs%29/index.tsx#L752-L763)) so users clearly see e.g. `73 รายการ` and can scroll through every single item smoothly.
     - Memoize `ListHeaderComponent` (extract JSX element via `useMemo` instead of passing unmemoized `renderHomeHeaderBlock` function at line 994) so RN `FlatList` never unmounts/remounts the header or resets horizontal folder scroll during scroll/state updates.
  2. **Mobile Pagination Hardening (`mobile/src/api.ts:878-905`):**
     - In `fetchCursorPaginatedItems`: retry a failed page `>= 2` once on transient `5xx`/`0` error before giving up, and do NOT overwrite a fuller `cachedWorkspace` with a truncated partial page-1 fetch if pagination broke due to a transient error.
  3. **Mobile Web Home (`frontend/src/screens/home.js:125-141` & `frontend/src/main.js`):**
     - Remove the forced `filteredLinks.slice(0, 2)` cap on `"ทั้งหมด"` so Mobile Web Home also shows all saved links with full scroll and displays the total item count cleanly.
  4. **Chrome Extension Workspace Cap (`extension/api.js:1017-1045`, `extension/popup.js:1240, 1668`):**
     - Increase `fetchWorkspace` limit to `100` and support cursor pagination (up to e.g. 5 pages / 500 items or "Load more") so Extension's "ล่าสุด & ค้นหา" tab isn't truncated at 50 items.
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\mobile"; npx tsc --noEmit; Set-Location "C:\Projects\Just-Save-It-\frontend"; node --test tests/ui_parity_and_fixes.test.mjs; Set-Location "C:\Projects\Just-Save-It-"; node --test mobile/src/__tests__/mobile_core.test.mjs
  ```

---

### Slice S3b — Regression Test Suite for S1–S3 (Auth Longevity & Home Full List)
- **Target Files:**
  - `backend/tests/test_login.py`
  - `backend/tests/test_supabase_auth_routes.py`
  - `frontend/tests/wave1_auth_and_roles.test.mjs`
  - `mobile/src/__tests__/mobile_core.test.mjs`
- **Reference Examples:**
  - `backend/tests/test_supabase_auth_routes.py` (existing GoTrue mock patterns & TestClient fixtures)
  - `frontend/tests/wave1_auth_and_roles.test.mjs` (existing `apiClient` / `supabaseAuth` / `routeGuard` Node test patterns)
- **Instructions:**
  Add focused, non-tautological unit/integration tests covering every S1–S3 fix:
  1. `backend/tests/test_login.py` & `test_supabase_auth_routes.py`:
     - `POST /api/auth/logout` sends `?scope=local` to GoTrue (not global logout).
     - `POST /api/auth/refresh` returns `503` on network timeout / 502 / 503 from Supabase, and `401` on `invalid_grant` / `refresh_token_already_used`; includes `expires_in` & `expires_at`.
     - `POST /api/auth/extension-session` mints an independent token pair for an authenticated user without reusing caller's refresh token (and rejects unauthenticated callers with `401`).
     - `verify_supabase_jwt` returns `503` when JWKS and `get_user` both fail with transient network timeout.
  2. `frontend/tests/wave1_auth_and_roles.test.mjs`:
     - `hydrateWorkspace()` does NOT clear session when refresh fails with transient `503`/`0` (`transientAuthError: true`).
     - `guardNavigation` allows navigation when `accessToken` is expired but `refreshToken` is present (`hasRefreshableSession`).
     - `supabaseAuth.js` uses `?scope=local` / `{ scope: "local" }` and deduplicates concurrent `getSupabaseBrowserClient()` calls.
     - `home.js` renders all 75 links on `"all"` filter without `.slice(0, 2)` truncation.
  3. `mobile/src/__tests__/mobile_core.test.mjs`:
     - `storage.ts` skips `expo-secure-store` on web (`Platform.OS === "web"`) and falls back to `AsyncStorage`, AND trims oversized `user_metadata` so stored session JSON stays `< 1,500` bytes.
     - `mobile/app/(tabs)/index.tsx` renders all items on `"all"` filter without `.slice(0, 6)` cap.
  - **DO NOT** touch any non-test files. **DO NOT** use `as any`, `: any`, `Buffer`, or `HACK`.
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\backend"; C:\Projects\Nous\.venv\Scripts\python.exe -m pytest tests/test_login.py tests/test_supabase_auth_routes.py -q; Set-Location "C:\Projects\Just-Save-It-\frontend"; node --test tests/wave1_auth_and_roles.test.mjs; Set-Location "C:\Projects\Just-Save-It-"; node --test mobile/src/__tests__/mobile_core.test.mjs; C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --fast
  ```
> **CEO CHECKPOINT 1 (Blocking Gate after S3b):**
> Invoke an Independent Read-Only Auditor (`EnableWriteTools: false`, `skills/project-lead/references/auditor-rubric.md`) over the S1–S3 diff, fix any BLOCKER/CRITICAL/HIGH findings, confirm `verify.py --fast` Exit `0`, and pause with a Thai CEO Checkpoint Brief before starting S4.

---

### Slice S4 — DB Migration `0016` & Backend Separate-Row Duplicate Save + Pre-Save Warning API
- **Target Files:**
  - `supabase/migrations/0016_allow_duplicate_user_items.sql` (new)
  - `backend/Database/schema.sql`
  - `backend/Database/schemas.py`
  - `backend/Database/repository.py`
  - `backend/Database/router.py`
  - `backend/Unfurl/router.py`
  - `backend/Ai/mcp_server.py`
- **Instructions:**
  1. **Migration `0016_allow_duplicate_user_items.sql` & `schema.sql` parity:**
     - Drop `uniq_owner_url` constraint/index on `public.items`; create non-unique index `idx_items_owner_url_hash on public.items (owner_id, url_hash)`.
     - Update `backend/Database/schema.sql:203` to match `0016` (replace `constraint uniq_owner_url unique (owner_id, url_hash)` with `idx_items_owner_url_hash`).
     - Apply `0016_allow_duplicate_user_items` to live Supabase Cloud via Supabase MCP `apply_migration` and verify with read-only SQL that `uniq_owner_url` is gone and `idx_items_owner_url_hash` exists.
  2. **Pre-Save Duplicate Lookup (`backend/Database/repository.py`, `router.py`, `Unfurl/router.py`):**
     - Add `find_duplicate_items_for_user(db: Any, user_id: str, raw_url: str, limit: int = 5) -> Dict[str, Any]` returning `{"existing_count": int, "existing_items": [{"id", "title", "folder_id", "folder_name", "saved_at"}]}` (queries accessible/owned items matching `url_hash` or `canonical_url`, capped at `limit`, ordered newest-first).
     - Add `GET /api/items/duplicates?url=...` endpoint in `backend/Database/router.py`.
     - Enrich `POST /api/preview` (`backend/Unfurl/router.py:90-98`) to attach `existing_count` and `existing_items` from `find_duplicate_items_for_user(db, user_id, req.url)` (fail-soft to `0` / `[]` on error so preview never fails).
  3. **Always Insert Separate Row on `POST /api/items` (`backend/Database/repository.py`, `backend/Ai/mcp_server.py`):**
     - In `create_or_bump_item(db, user_id, req)`:
       - Query `existing_count` via `find_duplicate_items_for_user` (for metadata only — do NOT bump/overwrite existing item!).
       - Always INSERT a brand-new row in `public.items` with a fresh `id`, independent `note`, `folder_id`, `tags`, `reminder`, `status`, and `saved_at`.
       - Set response metadata: `"deduplicated": False`, `"is_duplicate": existing_count > 0`, `"duplicate_count": existing_count` (and `"total_copies": existing_count + 1`).
       - Note: `enrich_item` will naturally pick up the 7-day unfurl cache (`find_recent_unfurl_cache`) for sibling rows so thumbnail/title/description hydrate instantly without hammering upstream sites.
     - Simplify `remove_folder_member()` (`repository.py:1980-2001`): now that `uniq_owner_url` is dropped, departing member's items in a shared folder can always transfer cleanly to `owner_id` without conflict.
     - Update `backend/Ai/mcp_server.py:324-421` (`create_item`): delegate directly to `create_or_bump_item(db, user_id, req)` so MCP gets identical separate-row behavior, column fallback, profile auto-provisioning, and duplicate counts.
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\backend"; C:\Projects\Nous\.venv\Scripts\python.exe -m pytest -q
  ```

---

### Slice S5a — Cross-Surface Duplicate Warning & Separate-Row Save UX (Web, Mobile, Extension, iOS)
- **Target Files:**
  - `frontend/src/state/store.js`
  - `frontend/src/screens/links.js`
  - `frontend/src/main.js`
  - `frontend/src/services/apiClient.js`
  - `mobile/src/itemHelpers.ts`
  - `mobile/src/api.ts`
  - `mobile/src/storage.ts`
  - `mobile/app/(tabs)/index.tsx`
  - `extension/api.js`
  - `extension/popup.js`
  - `mobile/ios/SherlinkShareExtension/ShareModels.swift`
  - `mobile/ios/SherlinkShareExtension/ShareSheetView.swift`
- **Instructions:**
  1. **Web (`frontend/`):**
     - Add `findDuplicateLinksInCollection(rawUrl, links)` in `store.js` returning `{ count, items }` (keep `findDuplicateLinkInCollection` returning first match for compat). Also merge server `previewData.existing_count` / `existing_items` when available so even uncached duplicates are detected.
     - Update `renderDuplicateUrlWarningBanner` (`links.js:20-34`): always display a clear amber warning whenever `count > 0` showing count & existing folder name(s), e.g. TH: `"ลิงก์นี้เคยบันทึกแล้ว (${count} รายการ — เช่นใน ${folderName}) หากบันทึกต่อจะสร้างเป็นอีกรายการแยกกัน"` / EN: `"Already saved (${count}x — e.g. in ${folderName}). Saving will create a separate copy."`.
     - Update post-save toast (`main.js:2284-2288, 2911-2915`): when `created.is_duplicate` is true, show `"บันทึกซ้ำเป็นรายการใหม่แล้ว (รวม ${totalCopies} รายการ)"` / `"Saved as a separate copy (${totalCopies} total)"`.
  2. **Mobile (`mobile/`):**
     - Update `findDuplicateLinkItems` in `itemHelpers.ts` + merge `previewData?.existing_count` / `existing_items` in `index.tsx:159, 1369-1381`.
     - Update warning banner copy to clearly state it's already saved AND saving will create a separate item (great for different notes/folders).
     - Update post-save toast/feedback (`index.tsx:496-531`) to reflect separate-row save (`is_duplicate` / `total_copies`).
     - **CRITICAL (`mobile/src/storage.ts:836`):** Remove `ownCurrent.filter((item) => item.url !== entry.url)` from offline queue enqueue so saving the same URL twice offline into different folders/notes preserves BOTH queued entries (dedupe only by `client_id`).
  3. **Chrome Extension (`extension/`):**
     - Merge server `existing_count` / `existing_items` from `/api/preview` (plus local `duplicateCheckItems` fallback) in `popup.js:656-683` so duplicates older than recent items are ALWAYS warned before saving!
     - Update `#dupLinkWarningCard` copy to explain separate-copy creation.
     - **CRITICAL (`extension/api.js:813`):** Remove `ownCurrent.filter((entry) => entry?.payload?.url !== payload.url)` from offline queue so duplicate offline saves are preserved.
  4. **iOS Share Extension (`mobile/ios/SherlinkShareExtension/`):**
     - Add `let existingCount: Int?`, `let existingItems: [ShareDuplicateSummary]?` to `SharePreviewResponse` and `let isDuplicate: Bool?`, `let duplicateCount: Int?` to `ShareItemCreateResponse` in `ShareModels.swift`.
     - Display a pre-save duplicate warning banner in `ShareSheetView.swift` whenever `preview.existingCount > 0` (using `ShareL10n.tr(...)` bilingual copy), and update post-save confirmation text when `isDuplicate == true`.
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\mobile"; npx tsc --noEmit; Set-Location "C:\Projects\Just-Save-It-"; node --check extension/api.js; node --check extension/popup.js
  ```

---

### Slice S5b — Duplicate-Save Regression Tests (Backend, Web, Mobile)
- **Target Files:**
  - `backend/tests/test_db_and_auth.py`
  - `backend/tests/test_parity_and_fixes.py`
  - `backend/tests/test_reminders_engine.py`
  - `backend/tests/test_shared_comments_reactions.py`
  - `frontend/tests/cycle2_regressions.test.mjs`
  - `frontend/tests/ui_parity_and_fixes.test.mjs`
  - `mobile/src/__tests__/mobile_core.test.mjs`
- **Reference Examples:**
  - `backend/tests/test_db_and_auth.py` (lines 285-375, 1474-1525)
  - `frontend/tests/ui_parity_and_fixes.test.mjs` (lines 1319-1367)
- **Instructions:**
  1. Update legacy assertions that previously expected `POST /api/items` on a duplicate URL to bump the same row (`deduplicated: True` / same `id`), replacing them with the new contract:
     - Saving the same URL twice for the same user creates **2 distinct item rows** (`id_1 != id_2`) with independent `note`, `folder_id`, `reminders`, and `comments/reactions`.
     - Second save returns `is_duplicate: True`, `duplicate_count: 1`, `total_copies: 2`.
     - `POST /api/preview` and `GET /api/items/duplicates?url=...` report `existing_count >= 1` and `existing_items` summary before save.
     - `schema.sql` parity test verifies `uniq_owner_url` is removed and `idx_items_owner_url_hash` exists.
  2. Add frontend & mobile tests verifying:
     - Warning banner shows duplicate count + "separate copy" messaging.
     - Mobile offline queue (`storage.ts`) keeps 2 separate queued entries when same URL is saved offline twice with different notes/folders.
     - iOS `ShareSheetView.swift` and `ShareModels.swift` static assertions verify pre-save duplicate warning UI & `existingCount` decoding.
  - **DO NOT** modify production files in this slice.
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\backend"; C:\Projects\Nous\.venv\Scripts\python.exe -m pytest -q; Set-Location "C:\Projects\Just-Save-It-\frontend"; node --test tests/security_and_state.test.mjs tests/ui_parity_and_fixes.test.mjs tests/cycle2_regressions.test.mjs tests/shared_comments_reactions.test.mjs tests/wave1_auth_and_roles.test.mjs tests/wave2_wave3_features.test.mjs; Set-Location "C:\Projects\Just-Save-It-"; node --test mobile/src/__tests__/mobile_core.test.mjs
  ```
> **CEO CHECKPOINT 2 (Blocking Gate after S5b):**
> Run an Independent Read-Only Auditor (`EnableWriteTools: false`) over S4–S5 diff + live `0016` migration verification, resolve any BLOCKER/CRITICAL/HIGH issues, confirm `verify.py --fast` Exit `0`, and pause for CEO review before starting S6.

---

### Slice S6 — IG Carousel Slide 2+ Hardening & Description Leak Elimination
- **Target Files:**
  - `backend/Unfurl/service.py`
  - `backend/Unfurl/extractors.py`
  - `backend/tests/test_unfurl_engine.py`
  - `frontend/src/screens/links.js`
  - `frontend/src/main.js`
  - `frontend/src/services/apiClient.js`
  - `frontend/tests/ui_parity_and_fixes.test.mjs`
  - `mobile/app/(tabs)/index.tsx`
  - `mobile/app/item/[id].tsx`
  - `mobile/src/__tests__/mobile_core.test.mjs`
  - `extension/content_assist.js`
  - `extension/popup.js`
- **Instructions:**
  1. **IG Carousel Slide 2+ Hardening:**
     - `backend/Unfurl/service.py:178-198` (`_resolve_media_with_existing`): when `force_refresh=True` yields `<= 1` slide while `existing_media` had `> 1` slides, NEVER wipe `existing_media[1:]`! Preserve existing slides (preferring already-stored Supabase URLs, and still attempting `process_and_upload_media_gallery` on any external slides).
     - `backend/Unfurl/service.py:427-495`: on 7-day cache hit, if donor `media_items` still contains external non-Supabase URLs on slide 2+, run `process_and_upload_media_gallery` to mirror up to 5 slides to Supabase Storage.
     - `backend/Unfurl/service.py:639`: allow shared-folder `viewer` to trigger `refresh_item_preview_for_user` strictly when healing broken/external media slides (or keep editor gate for full text overwrite while allowing non-destructive media re-mirroring).
     - `frontend/src/services/apiClient.js:1107-1122`: remove redundant immediate `refreshItemPreview` (`force_refresh=True`) right after `createLink` when backend `BackgroundTasks` is already enriching (`enrich_status === "pending"`), preventing race + quota burn.
     - `frontend/src/screens/links.js:923, 950-958, 1022-1028, 1100-1106`: add `referrerpolicy="no-referrer"` to all cover/carousel/poster/lightbox `<img>` tags; add `data-slide-img="1"`, `data-item-id`, and fallback UI to Case 3 single-cover images; add `.slice(0, 5)` in `getPreviewMediaImages`.
     - `frontend/src/main.js:1493-1505`: compute carousel `total` from `getPreviewMediaImages(item).length` (not raw `item.mediaItems.length`) and add `"slideImg"` to `PASSIVE_DATASET_KEYS`.
     - `mobile/app/item/[id].tsx:220, 743-745, 2156-2169, 2235-2254, 3318-3331`: separate `detailSlideLoading` vs `lightboxSlideLoading`, track loaded URIs in a `loadedSlideUrisRef` Set so cached slides NEVER get stuck under `slideLoadingOverlay`, and render `slideFallbackBox` cleanly on single-cover error instead of collapsing to generic empty box.
  2. **Description & Title Cross-Post Leak Elimination:**
     - `frontend/src/main.js`:
       - `paste-clipboard-url` (`L1288-L1308`): clear `title`, `description`, `coverUrl`, `media_items`, `embed_url`, `embed_type` immediately on paste; capture `reqSeq` + `reqUrl` before `await apiClient.previewUrl(...)`; discard stale response if URL/sheet changed; assign `pv.data.description || ""`.
       - `d.runUnfurl` (`L2235-L2253`): guard with `reqSeq` + `ui.activeSheet` null check + `ui.activeSheet.draft.url === reqUrl`; clear `title`, `embed_url`, `embed_type` on `bindSaveUrl` edit (`L680-L687`).
       - `applyPendingDeepLinks` (`L3344-L3356`) & `extUrl`/`extUnfurl` (`L714-L717, L2858-L2873`): clear stale description on URL edit and guard async preview against URL mismatch.
     - `extension/content_assist.js:321-338`: prioritize `[role="dialog"]` selectors BEFORE background feed `[data-ad-preview="message"]` / `[role="article"] div[dir="auto"]` when a Facebook/IG modal dialog is open; clear `state.domMeta`/`domMetaUrl` in `extension/popup.js:1316-1317`.
     - `mobile/app/(tabs)/index.tsx:1362-1367`: increment `previewSeqRef.current += 1` inside `saveUrl` `onChangeText` so in-flight preview A can never overwrite `saveTitle` or `previewData` of URL B.
     - `backend/Unfurl/service.py:485`: pass `is_initial_enrich=True` on cache-hit description merge when the target item is undergoing initial enrichment (`enrich_status == "pending"`).
  3. Add regression tests in `test_unfurl_engine.py`, `ui_parity_and_fixes.test.mjs`, and `mobile_core.test.mjs`.
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\backend"; C:\Projects\Nous\.venv\Scripts\python.exe -m pytest tests/test_unfurl_engine.py -q; Set-Location "C:\Projects\Just-Save-It-\frontend"; node --test tests/ui_parity_and_fixes.test.mjs; Set-Location "C:\Projects\Just-Save-It-"; node --test mobile/src/__tests__/mobile_core.test.mjs; node --check extension/content_assist.js; node --check extension/popup.js
  ```

---

### Slice S7a — Chrome Extension Complete TH/EN i18n & Web Language Sync
- **Target Files:**
  - `extension/i18n.js` (new)
  - `extension/popup.html`
  - `extension/popup.js`
  - `extension/api.js`
  - `extension/background.js`
  - `extension/web_bridge.js`
  - `frontend/src/main.js` (ONLY the `set-ui-lang` `postMessage` sync line)
- **Reference Examples:**
  - `frontend/src/i18n/index.js` (canonical TH/EN dictionary & `pickLang(th, en)` pattern)
  - `extension/popup.html` & `extension/popup.js` (existing DOM IDs and script load order)
- **Instructions:**
  1. Create `extension/i18n.js` (vanilla JS attaching `globalThis.SherlinkExtI18n` so it works in both popup `<script>` and MV3 service worker `importScripts("i18n.js")`):
     - Persists language (`"th"` | `"en"`) in `chrome.storage.local` key `"jsi_ui_lang"` (defaults to browser UI language or `"th"`).
     - Exposes `getLang()`, `setLang(lang)`, `loadLang()`, `pickLang(th, en)`, `t(key, vars)`, `formatMonthName(idx)`, `formatShortMonth(idx)`, `applyDomTranslations(rootDoc)` (translates `[data-i18n]`, `[data-i18n-placeholder]`, `[data-i18n-title]`, `[data-i18n-aria]`).
  2. Add language sync from Web -> Extension:
     - `frontend/src/main.js` (inside `act === "set-ui-lang"`): emit `window.postMessage({ type: "SHERLINK_EXTENSION_LANG", lang: nextLang }, window.location.origin)`.
     - `extension/web_bridge.js`: forward `SHERLINK_EXTENSION_LANG` to `chrome.runtime.sendMessage`.
     - `extension/background.js`: handle `SHERLINK_EXTENSION_LANG`, save `"jsi_ui_lang"`, and update Chrome context menus (`chrome.contextMenus.update`) to EN/TH (`"Save this page to Sherlink"` / `"Save this link to Sherlink"`), and localize reminder notification title/body (`"Sherlink Reminder"` / `"Time to revisit your saved link"`).
  3. Add an inline TH/EN toggle inside Extension Settings panel (`popup.html` + `popup.js`) so users can switch language directly inside the Extension too.
  4. Replace ALL hardcoded Thai UI text across `popup.html`, `popup.js`, `api.js` (errors & social URL hints — keep login-wall detection regexes untouched!), and `background.js` with `pickLang`/`t`/`data-i18n`.
  5. In `extension/popup.js:1732`, send `summary_language: getLang() === "en" ? "en" : "th"` instead of hardcoded `"th"`.
  - **DO NOT** break any DOM element IDs, CSS classes, or auth flows. **DO NOT** use `Buffer` or `HACK`/`WORKAROUND`.
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-"; node --check extension/i18n.js; node --check extension/api.js; node --check extension/background.js; node --check extension/popup.js; node --check extension/web_bridge.js; node --check extension/content_assist.js
  ```
### Slice S7b — Web, Mobile, iOS & Backend Remaining i18n Fixes
- **Target Files:**
  - `frontend/src/i18n/index.js`
  - `frontend/src/screens/folders.js`
  - `frontend/src/screens/webExtension.js`
  - `frontend/src/screens/auth.js`
  - `frontend/src/screens/links.js`
  - `frontend/src/screens/common.js`
  - `frontend/src/screens/home.js`
  - `frontend/src/screens/profile.js`
  - `frontend/src/services/apiClient.js`
  - `frontend/src/main.js`
  - `frontend/sw.js`
  - `mobile/app/item/[id].tsx`
  - `mobile/app/(tabs)/_layout.tsx`
  - `mobile/app/(tabs)/index.tsx`
  - `mobile/app/(tabs)/profile.tsx`
  - `mobile/app/(tabs)/folders.tsx`
  - `mobile/src/api.ts`
  - `mobile/src/storage.ts`
  - `mobile/ios/SherlinkShareExtension/ShareSheetView.swift`
  - `backend/Database/repository.py`
  - `backend/Unfurl/extractors.py`
- **Reference Examples:**
  - `frontend/src/i18n/index.js` (existing `STRINGS.th` / `STRINGS.en` and `pickLang`)
  - `mobile/src/i18n.ts` & `mobile/src/emojiCatalog.ts` (`label` + `labelEn` pattern)
- **Instructions:**
  1. **Web (`frontend/`):**
     - Add the 5 missing keys to both `STRINGS.th` and `STRINGS.en` in `frontend/src/i18n/index.js`: `save` (`"บันทึก"` / `"Save"`), `close` (`"ปิด"` / `"Close"`), `confirm` (`"ยืนยัน"` / `"Confirm"`), `favorites` (`"ชื่นชอบ"` / `"Favorites"`), `viewOnly` (`"ดูอย่างเดียว"` / `"View only"`).
     - Add a shared `localizeSystemFolderName(name)` helper in `frontend/src/i18n/index.js` that maps `"ยังไม่จัดหมวด"` -> `t("uncategorized")` and `"รวมไว้ดูทีหลัง"` -> `pickLang("รวมไว้ดูทีหลัง", "Watch Later")` and apply it across `folders.js:55,68,75,112,115`, `webExtension.js:86,182,472,958`, `common.js:246,282,300,399`, `home.js:183,301`, `links.js:1622,1688,1857,1949,2023`, `profile.js:438`.
     - Replace remaining hardcoded Thai strings: `folders.js:120` (`"ส่วนตัว"` -> `pickLang("ส่วนตัว", "Private")`), `folders.js:617` (`"นำออก"` -> `pickLang("นำออก", "Remove")`), `folders.js:734` (`"ลบโฟลเดอร์"` -> `pickLang("ลบโฟลเดอร์", "Delete folder")`), `main.js:2362` (reminder toast `every_n_days` / date label), `apiClient.js:913` (remove forced Thai `#บันทึกใหม่` tag -> `[]`), `apiClient.js:939` (`pickLang(\`โพสต์ใหม่จาก ${platform}\`, \`New post from ${platform}\`)`), `sw.js:109-110` (neutral English fallback when payload empty).
     - Fix hardcoded `"th-TH"` locale formatting: `auth.js:453` and `links.js:1351` -> use `getLang() === "en" ? "en-US" : "th-TH"`.
     - On live language toggle (`main.js:1226-1231`) and boot (`main.js:39`): update `document.title = pickLang("Sherlink — เก็บลิงก์ไว้ในที่เดียว", "Sherlink — Save all your links in one place")`, re-derive `savedAgo`/`reminder` display strings on loaded links, call `store.rebuildNotificationsFromWorkspace()`, and clear cached `sheet.monthLabel`.
     - In `apiClient.js:756-761` (`summarizeItem`): pass `summary_language: getLang() === "en" ? "en" : "th"` when caller did not specify one.
  2. **Mobile (`mobile/`):**
     - `mobile/app/item/[id].tsx:2820`: render `{tr(cat.label, cat.labelEn)}` instead of `{cat.label}` on emoji picker category tabs!
     - `mobile/app/(tabs)/_layout.tsx:143`: change `t("favorites")` to `t("navFavorites")`.
     - Localize Watch Later / Uncategorized folder names (`"ยังไม่จัดหมวด"`, `"รวมไว้ดูทีหลัง"`) in `index.tsx:343, 1462`, `profile.tsx:1434`, and `folders.tsx:348`.
     - `mobile/app/(tabs)/profile.tsx:748`: store `pushStatusKey` or re-derive `pushStatus` when `lang` changes; when `saveLanguage()` runs, reschedule local iOS reminder notifications in the new language.
     - `mobile/src/api.ts:1249-1257` (`summarizeLinkItem`): send `summary_language: getCachedLanguage() === "en" ? "en" : "th"` when not explicitly provided.
  3. **iOS Share Extension (`mobile/ios/SherlinkShareExtension/ShareSheetView.swift`):**
     - Line `608`: localize `"ยังไม่จัดหมวด"` / `"รวมไว้ดูทีหลัง"` via `ShareL10n.tr(...)`.
     - Line `778-785`: add `.environment(\.locale, Locale(identifier: ShareL10n.isEnglish ? "en_US" : "th_TH"))` to `DatePicker`.
  4. **Backend (`backend/Database/repository.py`, `backend/Unfurl/extractors.py`):**
     - `repository.py:1476, 1506, 2120, 2162, 2198`: use language-neutral English fallbacks (`"Sherlink Member"`, `"Shared Folder"`, `"Member"`) instead of hardcoded Thai `"สมาชิก"` (clients can still display localized label if desired).
     - `extractors.py:1470, 1830, 1832, 1834, 1878, 2556, 2660, 2667, 2677`: use clean English fallbacks (`"TikTok channel @..."`, `"YouTube video by ..."`, `"Post by @..."`) while keeping existing Thai placeholder detection regexes intact so old Thai-fallback rows still get cleaned/upgraded.
  - **DO NOT** touch any auth/security logic or `as any` / `: any` / `FIGMA_INK.` / `Buffer`.
- **Verify Command:**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-\backend"; C:\Projects\Nous\.venv\Scripts\python.exe -m pytest tests/test_unfurl_engine.py tests/test_shared_comments_reactions.py -q; Set-Location "C:\Projects\Just-Save-It-\frontend"; node --test tests/ui_parity_and_fixes.test.mjs; Set-Location "C:\Projects\Just-Save-It-\mobile"; npx tsc --noEmit; Set-Location "C:\Projects\Just-Save-It-"; node --test mobile/src/__tests__/mobile_core.test.mjs
  ```
### Slice S7c — Tightened i18n Guards, Full Verification, `ui_eye.py` Visual QA, Final Read-Only Auditor & `.nous/` Sync
- **Target Files:**
  - `frontend/tests/ui_parity_and_fixes.test.mjs` (tighten i18n zero-Thai-leak test & remove false-negative 5-line window loophole; add Extension i18n test)
  - `mobile/src/__tests__/mobile_core.test.mjs` (verify zero Thai in emoji tabs + `ShareModels.swift`)
  - `.nous/STATUS.md`
  - `.nous/layers/1-controller.md`
  - `.nous/layers/2-brain.md`
  - `.nous/layers/3-data.md`
  - `.nous/ARCHITECTURE.md`
- **Instructions:**
  1. Tighten `Workstream D` i18n tests so single-line Thai literals next to an unrelated `t()` call are caught (no 5-line `ctx` masking) and add an Extension i18n check (`extension/popup.html`, `popup.js`, `api.js`, `background.js`).
  2. Run full verification:
     - `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It-` (Exit `0` — note: check `no-hardcoded-secrets` rule on `frontend/src/services/supabaseAuth.js:12` public anon key and resolve cleanly without weakening secret protection).
     - `Set-Location C:\Projects\Just-Save-It-\mobile; npx expo export --platform android --output-dir .tmp_dist --clear` (Exit `0`, then remove `.tmp_dist`).
     - Run `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\ui_eye.py` against local Web frontend (Desktop `1440x900` + Mobile `390x844`, Light/Dark + EN mode) and visually inspect PNGs via `read_file`.
  3. Invoke an **Independent Read-Only Auditor** (`EnableWriteTools: false`, `skills/project-lead/references/auditor-rubric.md`) across the entire `git diff 9493a54..HEAD`. Fix any `BLOCKER`/`CRITICAL`/`HIGH` findings and re-audit until `VERDICT: PASS`.
  4. Sync `.nous/STATUS.md` (`W13..W19`, Supabase Cloud checklist for `0015` + `0016`, CEO Fix Log) and `.nous/layers/1-3.md` + `.nous/ARCHITECTURE.md`.
  5. Present final Thai CEO Briefing with 30-second trace, verification artifacts, and `explain-diff` nudge.
- **Verify Command:**
  ```powershell
  C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It-
  ```
