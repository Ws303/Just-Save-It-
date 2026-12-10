# Execution Plan: Supabase Cloud Migrations (`0010`–`0014`) & Live RLS Smoke-Test

- **Target Repo:** `C:\Projects\Just-Save-It-` (branch `comment-react`)
- **Executor:** Hydrogen (fresh chat session)
- **Date:** 2026-12-11
- **Status Ref:** `HANDOVER_REPORT.md` Item #3 & `.nous/STATUS.md` ("Supabase Cloud & Production Deployment Checklist")
- **Goal:** Audit the live Supabase Cloud database, apply any unapplied migrations in strict order (`0010` → `0011` → `0012` → `0013` → `0014`), verify schema/triggers/RLS/Realtime/RPC privileges, and execute a full automated live RLS smoke test covering **Owner / Editor / Viewer / Outsider + Permission Revocation Lifecycle + Account Cleanup RPC**.

---

## 0. Merge-Safety & Production Guardrails (Read First)

A teammate is actively working on other parts of the codebase on another branch and will merge later. Follow these strict guardrails:

1. **Zero Merge-Conflict Scope:**
   - Do **NOT** modify `frontend/`, `mobile/`, `extension/`, `backend/Ai/`, `backend/Unfurl/`, `backend/Login/`, `backend/Database/repository.py`, or `supabase/migrations/0001..0014`.
   - If you discover a genuine SQL bug while applying a migration, **STOP** and report it to the CEO before editing any SQL file.
   - Put the new live smoke-test script in a **brand-new standalone file**: `backend/scripts/verify_supabase_rls_0010_0014.py` (do not heavily rewrite `verify_supabase_live.py` or shared backend modules).
2. **Production Data Safety:**
   - Never query, display, modify, or delete real users' data.
   - All live smoke tests MUST create ephemeral test accounts (`rls-smoke-<role>-<hex>@rls-test.justsaveit.app`) and delete every test account and row inside a `try ... finally` block.
3. **Secret Hygiene:**
   - `C:\Projects\Just-Save-It-\backend\.env` already contains live Supabase credentials (`SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_JWT_SECRET`).
   - **NEVER** print, echo, log, or commit `.env` values or JWTs.
4. **Git Hygiene:**
   - Do **NOT** touch or delete `Just-Save-It-/` (untracked nested folder) or `mobile/package.json`.
   - Do **NOT** run `git push` unless the CEO explicitly asks.

---

## 1. Environment Pre-Flight (Phase 0)

### 1.1 Python Runtime (Critical Windows Note)
- `C:\Projects\Nous\.venv\Scripts\python.exe` does **NOT** have `supabase` or `fastapi`.
- Use **bare `python`** (`C:\Users\woras\AppData\Local\Microsoft\WindowsApps\python.exe`, Microsoft Store Python 3.13) which ALREADY has `supabase 2.34.1`, `fastapi`, `pytest`, and `python-dotenv` installed.

Run this check first (PowerShell 5.1 — chain with `;`, never `&&`):
```powershell
python -c "import supabase, fastapi, pytest, dotenv; print('OK supabase=' + supabase.__version__)"
```

### 1.2 Local Schema-Parity Sanity Check (Optional Fast Baseline)
Confirm the local repo's migration parity tests pass before touching Supabase Cloud:
```powershell
Push-Location C:\Projects\Just-Save-It-\backend; python -m pytest -q tests/test_audit_wave1_security.py tests/test_shared_comments_reactions.py tests/test_parity_and_fixes.py; Pop-Location
```

---

## 2. Phase 1 — Read-Only Live Supabase Discovery

Before applying anything, determine which of `0010`–`0014` are already applied on the real Supabase Cloud project.

### 2.1 How to Access SQL Execution
> **Important:** `supabase-py` / PostgREST (`SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`) **cannot execute arbitrary DDL SQL** (`ALTER TABLE`, `CREATE POLICY`, `CREATE FUNCTION`). Choose one of the three paths below:

- **Path A (Preferred — Automated via Supabase MCP Plugin):**
  - Check if Supabase MCP tools (`execute_sql`, `apply_migration`, `list_migrations`) are available in your tool list.
  - If available, run the diagnostic SQL directly via `execute_sql`.
- **Path B (Manual / Collaborative via Supabase Dashboard SQL Editor):**
  - If Supabase MCP is NOT installed, do a fast non-destructive REST probe with `python` (Section 2.3), then give the CEO the exact SQL files (`0010`–`0014`) to run in **Supabase Dashboard → SQL Editor** (or use `browser` subagent ONLY if CEO explicitly approves logging in).
- **Path C (Supabase CLI / `psql` — Caution!):**
  - `supabase/config.toml` does NOT exist in this repo.
  - **DO NOT blindly run `npx supabase db push`!** Earlier migrations (`0001..0009`) were likely applied via Dashboard SQL Editor without recording rows in `supabase_migrations.schema_migrations`; a blind `db push` may attempt to replay `0001..0009`. Always inspect state first and apply only `0010..0014` explicitly.

### 2.2 Read-Only Diagnostic SQL (Run via Supabase MCP or Dashboard SQL Editor)
Run this single read-only query block to fingerprint `0009`–`0014` in one shot:

```sql
-- 1. Check 0010: folder_invites.expires_at nullable?
select '0010_expires_at_nullable' as check_name,
       is_nullable = 'YES' as ok
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'folder_invites'
   and column_name = 'expires_at';

-- 2. Check 0011: items.is_pinned / pinned_at + idx_items_folder_pinned
select '0011_pin_columns' as check_name,
       count(*) = 2 as ok
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'items'
   and column_name in ('is_pinned', 'pinned_at')
union all
select '0011_pin_index',
       exists (
         select 1 from pg_indexes
          where schemaname = 'public'
            and tablename = 'items'
            and indexname = 'idx_items_folder_pinned'
       );

-- 3. Check 0012: item_comments & item_reactions tables, RLS, REPLICA IDENTITY FULL, Realtime, RPCs
select '0012_tables_rls' as check_name,
       count(*) = 2 as ok
  from pg_tables
 where schemaname = 'public'
   and tablename in ('item_comments', 'item_reactions')
   and rowsecurity = true
union all
select '0012_replica_identity_full',
       count(*) = 2 as ok
  from pg_class c
  join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public'
   and c.relname in ('item_comments', 'item_reactions')
   and c.relreplident = 'f'
union all
select '0012_realtime_pub',
       count(*) = 6 as ok
  from pg_publication_tables
 where pubname = 'supabase_realtime'
   and schemaname = 'public'
   and tablename in ('items', 'folders', 'folder_members', 'reminders', 'item_comments', 'item_reactions')
union all
select '0012_rpcs',
       count(*) = 2 as ok
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('get_items_engagement_summary', 'toggle_item_reaction_atomic');

-- 4. Check 0013: item_comments / item_reactions RLS supports inbox (folder_id is null) and NOT is_shared = true
select '0013_universal_engagement_rls' as check_name,
       count(*) = 7 as ok
  from pg_policies
 where schemaname = 'public'
   and tablename in ('item_comments', 'item_reactions')
   and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) ilike '%folder_id is null%'
   and (coalesce(qual, '') || ' ' || coalesce(with_check, '')) not ilike '%is_shared%';

-- 5. Check 0014: strict items RLS, search RPC folder parity, delete_user_account_data RPC
select '0014_items_rls_strict' as check_name,
       count(*) = 3 as ok
  from pg_policies
 where schemaname = 'public'
   and tablename = 'items'
   and policyname in ('items_select', 'items_update', 'items_delete')
   and coalesce(qual, '') ilike '%folder_id is null%'
union all
select '0014_delete_account_rpc',
       exists (
         select 1 from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname = 'delete_user_account_data'
       )
union all
select '0014_search_rpc_strict',
       exists (
         select 1 from pg_proc p
         join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public'
           and p.proname = 'search_user_items_for_user'
           and pg_get_functiondef(p.oid) ilike '%i.folder_id is null and i.owner_id = p_user_id%'
       );

-- 6. Pre-0014 impact check (count only, zero PII): legacy folder items whose owner is no longer a folder member
select 'pre_0014_orphaned_folder_items_count' as check_name,
       count(*) as cnt
  from public.items i
  join public.folders f on f.id = i.folder_id
 where i.folder_id is not null
   and i.owner_id <> f.owner_id
   and not exists (
     select 1 from public.folder_members m
      where m.folder_id = i.folder_id and m.user_id = i.owner_id
   );
```

### 2.3 Fallback REST Probe (Only If No SQL Tool Yet)
If you do NOT have MCP SQL access yet, run a read-only Python probe (using `service_client` from `backend/.env`) to check:
- Does `items.select("id,is_pinned,pinned_at").limit(1)` succeed? (Checks `0011`)
- Do `item_comments.select("id").limit(1)` and `item_reactions.select("id").limit(1)` succeed? (Checks `0012`)
- Note: Do NOT invoke `delete_user_account_data` against any real UUID; only probe `get_items_engagement_summary({"p_item_ids": []})` (safe no-op read!).

---

## 3. Phase 2 — Apply Unapplied Migrations in Strict Numerical Order

All five files are designed to be **100% idempotent** (`IF NOT EXISTS`, `CREATE OR REPLACE`, `DROP POLICY IF EXISTS`). Apply them in **strict numerical order** (skip none if uncertain, or start from the earliest failing check in Phase 1):

| Order | File | What It Applies |
| :--- | :--- | :--- |
| 1 | `supabase/migrations/0010_discord_invites.sql` | Drops `NOT NULL` on `folder_invites.expires_at`; updates `accept_invite_for_user` for never-expiring invites; locks grant to `service_role`. |
| 2 | `supabase/migrations/0011_item_pinning.sql` | Adds `items.is_pinned`, `items.pinned_at`, `idx_items_folder_pinned`; updates `search_user_items_for_user` with pinned-first ordering and folder-scoped keyset cursor isolation. |
| 3 | `supabase/migrations/0012_shared_folder_comments_reactions.sql` | Creates `item_comments` & `item_reactions`, indexes, RLS, `REPLICA IDENTITY FULL`, `supabase_realtime` publication entries, and service-role RPCs `get_items_engagement_summary` & `toggle_item_reaction_atomic`. |
| 4 | `supabase/migrations/0013_universal_item_comments_reactions.sql` | Replaces `item_comments` & `item_reactions` RLS policies to allow Inbox (`folder_id IS NULL AND owner_id = auth.uid()`) and private/shared folders via `private.can_access_folder`, removing `is_shared = true` gate while keeping viewers read-only. |
| 5 | `supabase/migrations/0014_permission_lifecycle_and_account_cleanup.sql` | Replaces `items_select`, `items_update`, `items_delete` RLS with strict folder-role invariant + Owner item moderation; updates `search_user_items_for_user` with the same invariant; adds atomic `delete_user_account_data(p_user_id uuid)` RPC (`service_role` only). |

> **Critical Prerequisite Check:** If Phase 1 revealed that `0008` or `0009` was also not applied (e.g., `private` schema not revoked from `anon`/`PUBLIC`, or `items`/`folders`/`folder_members`/`reminders` missing from `supabase_realtime`), apply `0008` and `0009` BEFORE `0010`–`0014`.

After the last migration completes, always run:
```sql
notify pgrst, 'reload schema';
```

---

## 4. Phase 3 — Post-Apply Schema, RLS & Privilege Verification

Re-run the Diagnostic SQL from Section 2.2 PLUS this privilege audit query, and confirm **every single check passes**:

```sql
-- A. All 14 public tables must exist and have rowsecurity = true
select tablename, rowsecurity
  from pg_tables
 where schemaname = 'public'
   and tablename in (
     'profiles', 'folders', 'folder_members', 'folder_invites',
     'items', 'tags', 'item_tags', 'reminders',
     'devices', 'daily_ai_usage', 'api_tokens', 'beta_feedback',
     'item_comments', 'item_reactions'
   )
 order by tablename;

-- B. Service-role-only RPCs MUST NOT be executable by PUBLIC, anon, or authenticated
select routine_name, grantee, privilege_type
  from information_schema.routine_privileges
 where routine_schema = 'public'
   and routine_name in (
     'accept_invite_for_user',
     'claim_due_reminders',
     'increment_monthly_ai_usage',
     'search_user_items_for_user',
     'get_items_engagement_summary',
     'toggle_item_reaction_atomic',
     'delete_user_account_data'
   )
 order by routine_name, grantee;

-- C. accept_invite(text) MUST be executable by authenticated (and NOT anon/PUBLIC)
select routine_name, grantee, privilege_type
  from information_schema.routine_privileges
 where routine_schema = 'public'
   and routine_name = 'accept_invite'
 order by grantee;
```

**Pass Criteria for Phase 3:**
- Query A returns **14 rows**, all `rowsecurity = true`.
- Query B shows **ZERO** rows for `PUBLIC`, `anon`, or `authenticated` (only `service_role` / owner `postgres`).
- Query C shows `authenticated` (and NOT `anon` or `PUBLIC`).
- All checks in Section 2.2 (`0010`..`0014`) return `ok = true`.

---

## 5. Phase 4 — Live RLS & RPC Smoke Test (Owner / Editor / Viewer / Outsider)

### 5.1 Step 1 — Run Existing Baseline Verification Script
```powershell
Push-Location C:\Projects\Just-Save-It-\backend; python scripts/verify_supabase_live.py; Pop-Location
```
- Confirms baseline 12 tables, `thumbnails` Storage bucket, User A vs User B isolation, `accept_invite` RPC, and personal reminder isolation still pass.

### 5.2 Step 2 — Write & Run `backend/scripts/verify_supabase_rls_0010_0014.py`

Create a standalone verification script `C:\Projects\Just-Save-It-\backend\scripts\verify_supabase_rls_0010_0014.py` modeled after `verify_supabase_live.py` (reusing `Database.supabase_client.get_supabase_service_client`, `get_user_scoped_client`, `get_supabase_url`, `get_supabase_anon_key`).

#### Test Actors (4 Ephemeral Confirmed Users)
Create via `service_client.auth.admin.create_user(..., email_confirm=True)` and obtain real JWTs via `create_client(url, anon_key).auth.sign_in_with_password(...)`:
1. `owner` (`client_owner`) — owns `shared_folder` (`is_shared=True`), `private_folder` (`is_shared=False`), and an Inbox item (`folder_id=None`).
2. `editor` (`client_editor`) — invited to `shared_folder` with `role='editor'`.
3. `viewer` (`client_viewer`) — invited to `shared_folder` with `role='viewer'`.
4. `outsider` (`client_outsider`) — NOT a member of any of `owner`'s folders.

#### Mandatory Test Matrix (Every Case Must Have an Explicit Pass/Fail Assertion)

##### Group A — `0010` Never-Expiring Invites & Role Join
- [ ] `owner` inserts `folder_invites` row with `expires_at = None`, `role = 'editor'` → succeeds.
- [ ] `owner` inserts `folder_invites` row with `expires_at = None`, `role = 'viewer'` → succeeds.
- [ ] `editor` calls `client_editor.rpc("accept_invite", {"invite_token": ed_token})` → succeeds (`role == 'editor'`).
- [ ] `viewer` calls `client_viewer.rpc("accept_invite", {"invite_token": vw_token})` → succeeds (`role == 'viewer'`).
- [ ] `viewer` calling `client_viewer.rpc("accept_invite_for_user", ...)` directly → **MUST FAIL** (permission denied; `service_role` only).

##### Group B — `0011` Folder Pinning & Keyset Cursor Isolation
- [ ] `owner` inserts `shared_item_old` (`is_pinned=False`), `shared_item_pinned` (`is_pinned=True`, `pinned_at=now()`), `inbox_item` (`folder_id=None`), and `private_item` (`folder_id=private_folder_id`).
- [ ] `service_client.rpc("search_user_items_for_user", {"p_user_id": owner_id, "p_folder_id": shared_folder_id})` returns `shared_item_pinned` **before** `shared_item_old`.
- [ ] Cross-folder cursor isolation: calling `search_user_items_for_user` with `p_folder_id = shared_folder_id` and `p_cursor_id = private_item_id` does **NOT** leak `private_item`.
- [ ] `client_viewer.rpc("search_user_items_for_user", ...)` → **MUST FAIL** (`service_role` only).

##### Group C — `0014` Strict `items` RLS Matrix (`Owner` vs `Editor` vs `Viewer` vs `Outsider`)
| Target | Owner | Editor | Viewer | Outsider |
| :--- | :--- | :--- | :--- | :--- |
| **Owner Inbox item** (`folder_id IS NULL`) | SELECT / UPDATE / DELETE ✅ | SELECT=0, UPDATE=0, DELETE=0 ❌ | SELECT=0, UPDATE=0, DELETE=0 ❌ | SELECT=0, UPDATE=0, DELETE=0 ❌ |
| **Owner Private folder item** | SELECT / INSERT / UPDATE / DELETE ✅ | SELECT=0, INSERT fails, UPDATE=0, DELETE=0 ❌ | SELECT=0, INSERT fails, UPDATE=0, DELETE=0 ❌ | SELECT=0, INSERT fails, UPDATE=0, DELETE=0 ❌ |
| **Shared folder: Owner's item** | SELECT / UPDATE / DELETE ✅ | SELECT ✅, UPDATE title/pin ✅, **move folder/change `owner_id` raises trigger error** (`0009` `guard_item_ownership`) ❌, **DELETE=0** ❌ | SELECT ✅, INSERT fails ❌, UPDATE=0 ❌, DELETE=0 ❌ | SELECT=0, INSERT fails, UPDATE=0, DELETE=0 ❌ |
| **Shared folder: Editor's item** | SELECT ✅, UPDATE ✅, **DELETE ✅ (Owner Moderation `0014`)** | INSERT ✅, SELECT ✅, UPDATE ✅, **DELETE own item ✅** | SELECT ✅, UPDATE=0 ❌, DELETE=0 ❌ | SELECT=0, UPDATE=0, DELETE=0 ❌ |

*(Create dedicated items `editor_item_self_del`, `editor_item_owner_mod`, `editor_item_private_move`, and `editor_item_member_kick` so each mutation test is clean and isolated.)*

##### Group D — `0012` + `0013` Universal `item_comments` & `item_reactions` RLS + Atomic RPCs
- [ ] **Inbox item (`folder_id IS NULL`):**
  - `owner` INSERT/SELECT/UPDATE/DELETE comment & INSERT/SELECT/DELETE reaction → **PASS** (proves `0013` removed `is_shared` gate).
  - `editor`, `viewer`, `outsider` SELECT → **0 rows**; INSERT comment/reaction → **MUST FAIL** (RLS violation).
- [ ] **Private folder item (`is_shared = False`):**
  - `owner` INSERT/SELECT/UPDATE/DELETE comment & reaction → **PASS**.
  - `editor`, `viewer`, `outsider` SELECT → **0 rows**; INSERT → **MUST FAIL**.
- [ ] **Shared folder item:**
  - `owner`: INSERT/UPDATE/DELETE own comment, INSERT/DELETE own reaction, **DELETE `editor`'s comment (moderation)** → **PASS**.
  - `editor`: INSERT/SELECT/UPDATE/DELETE own comment & reaction → **PASS**; UPDATE/DELETE `owner`'s comment → **0 rows**; INSERT comment/reaction spoofing `user_id = owner_id` → **MUST FAIL** (RLS violation).
  - `viewer`: SELECT comments & reactions → **PASS** (sees existing comments & reactions); INSERT comment → **MUST FAIL**; UPDATE/DELETE any comment → **0 rows**; INSERT reaction → **MUST FAIL**; DELETE any reaction → **0 rows**.
  - `outsider`: SELECT comments & reactions → **0 rows**; INSERT comment/reaction → **MUST FAIL**.
- [ ] **Atomic Engagement RPCs (`0012`):**
  - `service_client.rpc("toggle_item_reaction_atomic", {"p_item_id": shared_item_id, "p_user_id": editor_id, "p_emoji": "🔥"})` → `active == True`, second call → `active == False`.
  - `service_client.rpc("get_items_engagement_summary", {"p_item_ids": [shared_item_id]})` → returns exact `comment_count` and `reaction_summary`.
  - `client_owner` / `client_editor` / `client_viewer` calling `toggle_item_reaction_atomic` or `get_items_engagement_summary` → **MUST FAIL** (`service_role` only).

##### Group E — `0014` Permission Revocation Lifecycle (Critical Security Tests)
1. **Owner Moves Editor's Item to Owner's Private Folder:**
   - Using `service_client` (matching Backend FastAPI behavior, since `guard_item_ownership` blocks non-item-owner moves via direct authenticated PostgREST), update `editor_item_private_move` → `folder_id = private_folder_id` (keeping `owner_id = editor_id` intentionally to prove RLS does NOT leak via `owner_id`!).
   - Also insert a comment & reaction on `editor_item_private_move` beforehand.
   - Verify IMMEDIATELY as `client_editor`:
     - `items` SELECT → **0 rows**
     - `items` UPDATE → **0 rows**
     - `items` DELETE → **0 rows**
     - `item_comments` SELECT → **0 rows**; INSERT → **MUST FAIL**
     - `item_reactions` SELECT → **0 rows**; INSERT → **MUST FAIL**
   - Verify `service_client.rpc("search_user_items_for_user", {"p_user_id": editor_id})` does **NOT** include `editor_item_private_move`.
   - Verify `client_owner` CAN still SELECT `editor_item_private_move`.
2. **Owner Removes Editor & Viewer from `folder_members`:**
   - `client_owner.table("folder_members").delete().eq("folder_id", shared_folder_id).eq("user_id", editor_id).execute()`
   - `client_owner.table("folder_members").delete().eq("folder_id", shared_folder_id).eq("user_id", viewer_id).execute()`
   - Verify IMMEDIATELY for `editor_item_member_kick` (still inside `shared_folder`, still `owner_id = editor_id`!):
     - `client_editor`: `items` SELECT/UPDATE/DELETE → **0 rows**; `item_comments`/`item_reactions` SELECT → **0 rows**, INSERT → **MUST FAIL**; `search_user_items_for_user` → excludes `editor_item_member_kick`.
     - `client_viewer`: `items` SELECT → **0 rows**; `item_comments`/`item_reactions` SELECT → **0 rows**; `search_user_items_for_user` → excludes `shared_folder` items.
     - `client_owner`: STILL sees `editor_item_member_kick` (1 row).

##### Group F — `0014` Atomic `delete_user_account_data` RPC & Cleanup Verification
- [ ] `client_outsider.rpc("delete_user_account_data", {"p_user_id": outsider_id})` → **MUST FAIL** (`service_role` only).
- [ ] Give `outsider` a folder, an inbox item, a comment, and a reaction, then call `service_client.rpc("delete_user_account_data", {"p_user_id": outsider_id})` → returns `True`.
- [ ] Verify via `service_client`: `profiles`, `folders`, `items`, `item_comments`, `item_reactions` for `outsider_id` are all **0 rows**, while `owner`'s data is completely intact.
- [ ] `finally:` block calls `delete_user_account_data` + `service_client.auth.admin.delete_user(uid)` for all 4 test users (`owner`, `editor`, `viewer`, `outsider`) and prints cleanup confirmation (0 leftover rows/users).

### 5.3 Run the New Smoke Test
```powershell
Push-Location C:\Projects\Just-Save-It-\backend; python scripts/verify_supabase_rls_0010_0014.py; Pop-Location
```
- **Pass Proof:** Exit code `0`, every `[PASS]` printed across Groups A–F, and `[PASS] All 4 ephemeral test users cleaned up`.

---

## 6. Phase 5 — Final Checks & CEO Report

1. **Supabase Auth Settings Check (Note for CEO if Dashboard-only):**
   - Remind CEO (or verify via Supabase MCP if available) that `Authentication → Settings` has Refresh Token Reuse Interval `>= 10s` and Redirect URLs include `sharely://auth-callback` and `https://just-save-it-web.onrender.com/**`.
2. **Verification & Hygiene:**
   - Check `git status --short` — ensure ONLY `backend/scripts/verify_supabase_rls_0010_0014.py` (and optional doc status updates if agreed) are touched. Zero changes to `frontend/`, `mobile/`, `extension/`, or `.env`.
   - Update `.nous/STATUS.md` (mark Supabase Cloud checklist items 1–4 done with verification date) and `HANDOVER_REPORT.md` Item #3 as completed.
   - Do **NOT** `git push` unless CEO approves.
3. **CEO Briefing (Thai, concise, evidence-based):**
   - Which migrations (`0010`–`0014`) were already applied vs newly applied.
   - Summary table of live RLS smoke-test results (`Owner`, `Editor`, `Viewer`, `Outsider`, Private-Move Revocation, Member-Removal Revocation, `delete_user_account_data` RPC).
   - Confirmation that all ephemeral test users and rows were deleted cleanly.
   - Any pre-0014 orphaned folder items count (if SQL check ran).
