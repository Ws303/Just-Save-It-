# Project Status — Sherlink (Just-Save-It-)

- **Core Goal:** Cross-platform social link saver, folder organizer, AI summarizer, and reminder manager (Backend FastAPI + MCP, Web/PC PWA, Expo Mobile + iOS Share Extension, Chrome MV3 Extension, Supabase PostgreSQL/Auth/Realtime).
- **Current Phase:** `Core` (Wave 1–3 + `F20` Hardening + Mobile Scoped Realtime + 22-Tool MCP Parity Verified)
- **Active Branch:** `comment-react` (branched from `feat/sherlink-unified` `9eb86d4`, pushed to `origin/comment-react`)
- **Last Updated:** 2026-12-11

## Progress vs Spec

| Surface / Area | Layer | Status | Verification Artifact |
| :--- | :--- | :--- | :--- |
| Backend API & Remote MCP (`backend/`) | All | `[x]` Verified | `pytest -q` (196 passed, 0 failed) + 22 MCP Tools + `GET`/`HEAD /health` 200 |
| DB Migrations & Schema (`0001..0014`, `schema.sql`, `local_db.py`) | Data | `[x]` Synced & Verified | `test_schema_sql_parity_with_migrations_0010_and_0011` + `test_schema_sql_parity_with_migrations_0012_and_0013` + `0014` live Supabase RLS smoke pass |
| Web & PC PWA (`frontend/`) | Controller / Brain / Data | `[x]` Verified | `node --test tests/*.mjs` (62 passed, 0 failed across 6 files) + `ui_eye.py` Light & Dark PNGs |
| Mobile App (`mobile/`) | Controller / Brain / Data | `[x]` Verified | `npx tsc --noEmit` (Exit 0), `mobile_core.test.mjs` (36 passed, 0 failed), Scoped Realtime, Android export (1,201 modules) |
| iOS Share Extension (`mobile/ios/SherlinkShareExtension/`) | Controller / Data | `[ ]` Pending macOS/Xcode Device QA | Static Swift audit passed (dedupe flag, Keychain group, PKCE, API endpoints); runtime device/simulator QA requires macOS/Xcode |
| Browser Extension (`extension/`) | Controller / Data | `[x]` Verified | `node --check extension/*.js` (Exit 0) + pre/post duplicate warning |
| Nous v3.1 Non-Breaking Rails (`.nous/`, `ruff.toml`) | Governance | `[x]` Active | `verify.py --project C:\Projects\Just-Save-It- --diff` (Exit 0) |

## WANT (Core Spec & Measurable Acceptance Criteria)

| ID | Want (What Must Exist) | How to Verify (Pass Proof) | Status |
| :--- | :--- | :--- | :--- |
| W1 | Auth & Security: fail-closed JWT/JWKS, transient-safe `supabaseAuth.js` (`status: 0` on network error), pure-JS JWT decode in `mobile/src/api.ts` (0 `Buffer`), SSRF guard, `save_to_note: false` default, folder-scoped cursor isolation | `pytest -q` + `security_and_state.test.mjs` + `git grep "\bBuffer\b"` == 0 | `[x]` |
| W2 | Schema Parity & Zero-Config LocalDev: `0001..0011` synced with `backend/Database/schema.sql`, `local_db.py` & `HEAD /health` work without `.env` | `test_schema_sql_parity_with_migrations_0010_and_0011` + `/health` `GET`/`HEAD` 200 | `[x]` |
| W3 | `FEAT-01` Edit Saved Link Title: non-blank 422 validation, Web/Mobile optimistic update + rollback, viewer role gate, preserved custom short titles | `test_wave3_feat01_edit_title_and_feat03_folder_pinning` + `ui_parity_and_fixes.test.mjs` + `mobile_core.test.mjs` | `[x]` |
| W4 | `FEAT-04` Duplicate Link Warning: pre-save canonical URL match + post-save `deduplicated: true` across Web, Mobile, Extension, and iOS Swift | `ui_parity_and_fixes.test.mjs` + `mobile_core.test.mjs` + `extension/popup.js` | `[x]` |
| W5 | `FEAT-03` Pin Post in Folder: `0011_item_pinning.sql`, pinned-first sorting, editor/owner permission + uncategorized 422 guard, SVG/Ionicons icons (no runtime emoji), 2-item post menu preserved | `pytest -q` + `ui_parity_and_fixes.test.mjs` + `mobile_core.test.mjs` | `[x]` |
| W6 | `FIX-01..FIX-08` Parity & Dark Mode: Lemon8 hydration fallback, Mobile 2-mode Safari Sheet + privateBox CTA, Watch Later Figma `401:2715`/`404:2952` parity, Light/Dark Mode (`0` `FIGMA_INK.`), PC 2-col `.pc-link-grid`, sticky `.pc-detail-arrow`, PC Login cream | `ui_eye.py` Light & Dark Desktop (`1440x900`) + Mobile (`390x844`) + `git grep "FIGMA_INK."` == 0 | `[x]` |
| W7 | Mobile Production Bundle Readiness: Hermes `query-string: 7.1.3` preserved, clean Android bundle export | `npx expo export --platform android --output-dir .tmp_dist --clear` Exit 0 (then `.tmp_dist` removed) | `[x]` |
| W8 | Non-Breaking Nous v3.1 Governance: `.nous/` docs + `rules.json` + `ruff.toml` + synced `DEVELOPER_GUIDE.md` | `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --diff` Exit 0 | `[x]` |
| W9 | Spec Pruning (`F13` Focus Mode, `F14` Daily Digest, Import Bookmarks HTML removed) & `F20` Shared Folder Comments + IG-Style Reactions (DB `0012`, FastAPI, Web/PC PWA, Expo Mobile, Realtime) | `verify.py --diff` Exit 0 (`178` pytest / `52` frontend / `33` mobile / `1,195` Android modules) + Read-Only Re-Audit `VERDICT: PASS (0/0/0/0/0)` | `[x]` |
| W10 | `F20` Security & Concurrency Hardening + Mobile Scoped Realtime: `comment_rate_limiter.enforce` (429), `reaction_rate_limiter.enforce` (429), keycap `1️⃣` canonicalization, latest-500 descending comment slice, `DELETE /api/auth/me` engagement cleanup, Web field-scoped & concurrent-reaction optimistic rollback + Realtime delta without full workspace reload + private-folder stale cache guard + delete confirmation, Mobile item-scoped Phoenix WebSocket (`mobile/src/realtimeEngagement.ts`) + `emojiTabPill` 44px `hitSlop` | `pytest -q` (189 passed) + `shared_comments_reactions.test.mjs` (54 frontend) + `mobile_core.test.mjs` (34 mobile) + `tsc` + Android export | `[x]` |
| W11 | Full User Data Parity MCP (`22` Tools in `backend/Ai/mcp_server.py`, excluding Auth/Tokens/Delete Account): added `get_item_engagement`, `manage_item_comment`, `toggle_item_reaction`, `list_reminders`, `manage_folder_members`, `handle_folder_invite`, `preview_url`, `refresh_item_preview`, `manage_account_data`; enhanced `search_and_list_items`, `get_item_detail`, `create_item` (auto-unfurl + pin/favorite + `deduplicated`), `update_item` (`is_pinned`/`is_favorite`), `summarize_item_to_note` (`save_to_note=False` default), `rename_or_delete_tag` (`create`/`color`), `manage_folder` (`cover_url`), `share_folder_link` (fixed `APP_URL`, `never_expires`/`max_uses`/`revoke_token`), `set_or_cancel_reminder` (`snooze_minutes`, `Asia/Bangkok` default) | `test_mcp_full_parity.py` + `test_ai_module.py` + `verify.py --diff` Exit 0 | `[x]` |
| W12 | Universal `F20` Engagement + Always-Visible Comment Box & Frosted Translucent Loading Overlay (`0013_universal_item_comments_reactions.sql`, Web & Mobile): enabled comments/reactions on Inbox & private folders while keeping moved-to-private collaborator revocation (`403`) and read-only `viewer` (`403`); kept Link Detail comment section always visible with frosted gray loading overlay (`กำลังโหลดความคิดเห็น...`) + inline error retry banner instead of silent hide | `pytest -q` + `shared_comments_reactions.test.mjs` + `mobile_core.test.mjs` + `ui_eye.py` | `[x]` |

## Supabase Cloud & Production Deployment Checklist (CEO Action Required)

1. ~~**Run `supabase/migrations/0011_item_pinning.sql` in Supabase Cloud SQL Editor**~~ — `[x]` Verified already applied on live Supabase Cloud (`2026-12-11`, `verify_supabase_rls_0010_0014.py`).
2. ~~**Run `supabase/migrations/0012_shared_folder_comments_reactions.sql` in Supabase Cloud SQL Editor**~~ — `[x]` Verified already applied on live Supabase Cloud (`2026-12-11`, `verify_supabase_rls_0010_0014.py`).
3. ~~**Run `supabase/migrations/0013_universal_item_comments_reactions.sql` in Supabase Cloud SQL Editor**~~ — `[x]` Verified already applied on live Supabase Cloud (`2026-12-11`, `verify_supabase_rls_0010_0014.py`).
4. ~~**Run `supabase/migrations/0014_permission_lifecycle_and_account_cleanup.sql` in Supabase Cloud SQL Editor**~~ — `[x]` Applied to live Supabase Cloud via Supabase MCP & verified (`2026-12-11`, `verify_supabase_rls_0010_0014.py` Groups A–F + clean teardown).
5. **Merge `comment-react` into deployment branch (`feat/sherlink-figma-redesign` / `main`) & rebuild Mobile APK** if promoting F20 & Wave 1–3 audit fixes to live Render Web/API and mobile store builds.
6. **Verify Supabase Auth Settings** (`Authentication -> Settings`): ensure Access Token expiry and Refresh Token Reuse Interval (`>= 10s`) match production session longevity targets, and keep `sharely://auth-callback` + `https://just-save-it-web.onrender.com/**` in Redirect URLs.
7. **Branch & PR:** `comment-react` is pushed to `origin/comment-react` and ready for PR/merge when CEO approves.

## AI Blind-Spots & Risks
- **Hermes Regex `/v` Crash:** Upgrading `query-string` beyond `7.1.3` breaks Hermes (`hermesc.exe`) while `expo-router@5.1.11` requires `query-string` at runtime without declaring it.
- **Cross-Folder Keyset Cursor Oracle:** `search_user_items_for_user` and `repository.py` cursor subqueries MUST filter `AND c.folder_id = p_folder_id` so foreign item IDs cannot leak or skew pinned pagination order.
- **Supabase SDK Auto-Refresh Token Reuse Race:** `supabaseAuth.js` must inspect `client.auth.getSession()` (`exp - nowSec > 120`) before calling `refreshSession()`, and map network/5xx errors to `status: 0` (never `401`).
- **Local Dev vs Cloud Parity:** `LocalDevDatabase` intentionally omits `.rpc()` to exercise Python fallback paths; schema changes must stay synced across `supabase/migrations/`, `backend/Database/schema.sql`, `local_db.py`, and `repository.py`.

## DO NOT WANT (Permanent Negative Constraints — Never Violate)
- Do NOT reorganize or move `backend/`, `frontend/`, `mobile/`, or `extension/` folder hierarchies in a breaking way.
- Do NOT touch `"query-string": "7.1.3"` in `mobile/package.json` (`dependencies` and `overrides`).
- Do NOT commit `.env`, API keys, `.qa_users.json`, or `.tmp_dist/`, and do NOT `git push` without explicit CEO instruction.
- Do NOT use `as any`, `: any`, `except: pass`, `HACK`/`WORKAROUND`, runtime `Buffer` in Mobile/Extension, static `FIGMA_INK.` in `mobile/app/`, or emoji in runtime Pin UI.
- Do NOT overwrite `item.note` (`โน้ตของฉัน`) when summarizing with AI (`save_to_note: false` default across Web/Mobile/Extension).

## CEO Fix & Decision Log

| Date | CEO Request / Finding | Structural Level (`L1-L5`) & Rule/Test Added | Status |
| :--- | :--- | :--- | :--- |
| 2026-12-09 | Wave 1–3: Dark Mode (`FIX-04`), Session longevity (`FIX-05`), Watch Later (`FIX-03`), PC 2-col (`FIX-08`), Safari Sheet (`FIX-02`), Lemon8 (`FIX-01`), Edit Title (`FEAT-01`), Duplicate Warning (`FEAT-04`), Folder Pinning (`FEAT-03`) | `L1–L4`: Semantic tokens/dynamic `createStyles`, `0011_item_pinning.sql`, regression tests across Backend/Web/Mobile | Active |
| 2026-12-09 | Principal Audit: Cross-folder cursor lookup isolation in `0011_item_pinning.sql` / `repository.py` / `schema.sql` | `L1 + L4`: Added `c.folder_id = p_folder_id` filter + `test_folder_cursor_lookup_isolated_from_foreign_pinned_items` | Active |
| 2026-12-09 | Principal Audit: `schema.sql` missing `0010_discord_invites.sql` parity + `0011` idempotent section | `L2 + L4`: Synced `schema.sql` + `test_schema_sql_parity_with_migrations_0010_and_0011` | Active |
| 2026-12-09 | Principal Audit: Extension pre-save duplicate warning, Viewer edit-title gate, Viewer read-only pin badge, Mobile Watch Later `sharedBar` removal, Dark Mode kebab token | `L1 + L3 + L4`: Surgical cross-surface fixes + `.nous/rules.json` + `ruff.toml` + regression tests | Active |
| 2026-12-10 | `F20` Hardening & Mobile Realtime: `check()`->`enforce()` 429, keycap normalization, latest-500 comments, Web delta rollback & Realtime storm fix, Mobile `realtimeEngagement.ts` | `L1 + L2 + L4`: Shared rate limiter enforcement, canonical emoji normalization, item-scoped WebSocket, regression tests | Active |
| 2026-12-10 | MCP AI Full User Parity (`22` Tools): F20 comments/reactions, pin/favorite, reminders/snooze, folder members/invites, preview/refresh, account data (Auth/Tokens/Delete excluded) | `L1 + L4`: Delegates to canonical `Database.repository` / `Reminders.service` / `Unfurl.service` + `test_mcp_full_parity.py` | Active |
| 2026-12-10 | Universal `F20` Engagement + Always-Visible Comment Box & Frosted Gray Loading Overlay (`0013`) across Backend/RLS/Web/Mobile | `L1 + L2 + L4`: Removed `is_shared` & `folder_id` gates in `repository.py`, `0013` RLS, Web/Mobile Link Detail + translucent overlay & retry | Active |
| 2026-12-10 | Full Deep Audit Waves 1–3 (`0014`, Permission/Account Lifecycle, Auth/Extension/Mobile Offline & Realtime, MCP Tokens UI, F7 Filter, F16 Export JSON, Pin Icon Parity, TH/EN i18n, U1–U7 Polish, M1–M7 Hygiene) | `L1–L5`: Backend/Web/Mobile/iOS/Extension fixes + full Playwright PNG inspection + regression test suites | Active |
| 2026-12-11 | Mobile & Web Parity S1–S7 (`detailNavContext` scoped prev/next + Web `savedPreview`/notification nav, `virtual-inbox` Favorite/Add + Home `viewer` guard + Watch Later dedup, F7 Filters, MCP Tokens UI + Account Email update, Favorites Realtime, TH/EN i18n) | `L1–L5`: `detailNavContext.ts`, `isOwnedWatchLaterFolder`, `inferMobileContentType`, auth-gen/seq isolation, Independent Read-Only Audit `VERDICT: PASS (0/0/0/2/3)` + all 5 polish items fixed (`folders`/`folder` Watch Later dedup & move view retention, `_clearUserScopedStorageUnlocked`, `closeSecurityModal` seq bump, runtime `clearSession` & legacy Watch Later tests), `verify.py --diff` Exit 0, Android export (1,201 modules) | Active |
