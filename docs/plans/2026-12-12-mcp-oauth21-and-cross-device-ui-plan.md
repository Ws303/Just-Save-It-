# Sherlink (`Just-Save-It-`) MCP OAuth 2.1 & Dedicated Cross-Device MCP UI Plan

- **Date:** 2026-12-12
- **Repo:** `C:\Projects\Just-Save-It-`
- **Base Branch:** `comment-react` (clean working tree; branch off or continue on `comment-react` per CEO instruction)
- **Governance:** `project-lead` (5-Point Pre-Run CEO Lock, 3-layer black boxes `controller -> brain -> data`, test-first, deterministic `verify.py`, `ui_eye.py` Desktop & Mobile Light/Dark/EN inspection, Independent Read-Only Auditor `EnableWriteTools: false`, 3 CEO Checkpoints)
- **Dispatch Mode:** `model-dispatch` Mode A/B (`AGY Hydrogen` as dispatcher & security/UI author, `my-models/muse-glimmer-30b` & `my-models/qwen3.8-27b#fast` for well-scoped test suites, `AGY Neon` reserved for 2-Strike escalation or architectural review)
- **Zero-Touch Rule in Planning Chat:** Application code is NOT modified during planning; this plan is ready to execute cleanly in a fresh chat.

---

## 1. 5-Point Pre-Run CEO Lock

### 1.1 Data Model & Schema (`.nous/layers/3-data.md`)

1. **New Migration `supabase/migrations/0017_mcp_oauth21.sql`** (100% synced into `backend/Database/schema.sql` and `backend/Database/local_db.py`):
   - **`public.mcp_oauth_clients`**:
     - `client_id text primary key` (format `jsi_cli_<24hex>`)
     - `client_secret_hash text` (nullable for public PKCE clients; SHA-256 hex for confidential clients)
     - `client_name text not null`
     - `redirect_uris jsonb not null` (validated array of 1–10 HTTPS or loopback URIs)
     - `token_endpoint_auth_method text not null default 'none'` (`none` | `client_secret_post` | `client_secret_basic`)
     - `grant_types jsonb not null default '["authorization_code","refresh_token"]'::jsonb`
     - `scope text not null default 'mcp:tools'`
     - `is_dynamic boolean not null default true` (`true` = RFC 7591 DCR; `false` = user-created manual OAuth client for clients like Gemini Web manual mode)
     - `owner_user_id uuid references public.profiles(id) on delete cascade` (nullable for DCR; non-null for user-created manual clients)
     - `created_at timestamptz not null default now()`
     - `revoked_at timestamptz`
   - **`public.mcp_oauth_requests`** (short-lived 10-minute pending consent handoff):
     - `id uuid primary key default gen_random_uuid()`
     - `client_id text not null references public.mcp_oauth_clients(client_id) on delete cascade`
     - `redirect_uri text not null`
     - `scope text not null default 'mcp:tools'`
     - `state text`
     - `code_challenge text not null`
     - `code_challenge_method text not null default 'S256'`
     - `resource text` (RFC 8707 canonical MCP resource URI)
     - `expires_at timestamptz not null`
     - `consumed_at timestamptz`
     - `created_at timestamptz not null default now()`
   - **`public.mcp_oauth_codes`** (single-use 60-second authorization codes, SHA-256 hashed):
     - `code_hash text primary key`
     - `client_id text not null references public.mcp_oauth_clients(client_id) on delete cascade`
     - `user_id uuid not null references public.profiles(id) on delete cascade`
     - `redirect_uri text not null`
     - `scope text not null default 'mcp:tools'`
     - `code_challenge text not null`
     - `code_challenge_method text not null default 'S256'`
     - `resource text`
     - `expires_at timestamptz not null`
     - `used_at timestamptz`
     - `created_at timestamptz not null default now()`
   - **`public.mcp_oauth_tokens`** (OAuth 2.1 access/refresh grants with rotation family replay protection):
     - `id uuid primary key default gen_random_uuid()`
     - `family_id uuid not null default gen_random_uuid()`
     - `client_id text not null references public.mcp_oauth_clients(client_id) on delete cascade`
     - `client_name text not null`
     - `user_id uuid not null references public.profiles(id) on delete cascade`
     - `access_token_hash text not null unique` (prefix `jsi_oat_`, 1-hour TTL)
     - `refresh_token_hash text unique` (prefix `jsi_ort_`, 30-day sliding TTL)
     - `scope text not null default 'mcp:tools'`
     - `resource text`
     - `access_expires_at timestamptz not null`
     - `refresh_expires_at timestamptz`
     - `last_used_at timestamptz`
     - `rotated_at timestamptz` (non-null once refreshed; replay triggers entire `family_id` revocation)
     - `revoked_at timestamptz`
     - `created_at timestamptz not null default now()`
   - **Indexes:**
     - `mcp_oauth_clients_owner_idx` on `(owner_user_id)`
     - `mcp_oauth_codes_user_idx` on `(user_id)`
     - `mcp_oauth_tokens_user_active_idx` on `(user_id, revoked_at)`
     - `mcp_oauth_tokens_family_idx` on `(family_id)`
   - **RLS Policies:**
     - `mcp_oauth_requests` & `mcp_oauth_codes`: RLS enabled with zero `anon`/`authenticated` policies (backend service-role only).
     - `mcp_oauth_clients`: owner `SELECT`/`UPDATE` where `owner_user_id = (select auth.uid())`.
     - `mcp_oauth_tokens`: owner `SELECT`/`UPDATE` where `user_id = (select auth.uid())`.
   - **Account Deletion Cleanup:**
     - Update `public.delete_user_account_data(p_user_id uuid)` in `0017_mcp_oauth21.sql` & `schema.sql` AND `DELETE /api/auth/me` in `backend/Login/router.py` to delete `mcp_oauth_codes`, `mcp_oauth_tokens`, and user-owned `mcp_oauth_clients`.
   - **`backend/Database/local_db.py`:**
     - Register all 4 tables in `ALL_TABLES` and `TIMESTAMPED_TABLES`.

2. **API Payloads (All New / Backward-Compatible):**
   - `GET /.well-known/oauth-protected-resource` & `GET /.well-known/oauth-protected-resource/mcp` (RFC 9728)
   - `GET /.well-known/oauth-authorization-server` & `GET /.well-known/openid-configuration` (RFC 8414)
   - `POST /oauth/register` (RFC 7591 DCR; rate-limited 20/hr per IP)
   - `GET /oauth/authorize` -> validates PKCE S256 + exact `redirect_uri` -> creates `mcp_oauth_requests` row -> `302` to `<APP_URL>/?mcp_oauth=<request_id>`
   - `GET /oauth/requests/{request_id}` -> returns sanitized preview `{ request_id, client_name, redirect_host, scope, expires_at }` (no user PII)
   - `POST /oauth/authorize/decision` (`Depends(get_current_user)`) -> `{ request_id, approved: bool }` -> returns `{ redirect_url }`
   - `POST /oauth/token` (`application/x-www-form-urlencoded` or JSON) -> supports `authorization_code` (PKCE S256) and `refresh_token` (with rotation + reuse detection)
   - `POST /oauth/revoke` (RFC 7009) -> revokes `family_id`, always returns `200`
   - `GET /api/mcp/connections` (`Depends(get_current_user)`) -> `{ connections: [...], oauth_clients: [...], mcp_url: "<api_origin>/mcp" }`
   - `DELETE /api/mcp/connections/{family_id}` (`Depends(get_current_user)`) -> revokes OAuth grant family
   - `POST /api/mcp/oauth-clients` (`Depends(get_current_user)`) -> `{ name, redirect_uri }` -> creates manual confidential OAuth client, returns `{ client_id, client_secret, name, redirect_uris }` (secret shown once)
   - `DELETE /api/mcp/oauth-clients/{client_id}` (`Depends(get_current_user)`) -> revokes manual client + all its tokens

---

### 1.2 Module Boundaries & Public Interfaces

```mermaid
sequenceDiagram
    participant AI as Gemini Web / Claude Web
    participant API as Sherlink FastAPI (/mcp + /oauth/*)
    participant Web as Sherlink Web SPA (/?mcp_oauth=...)
    participant DB as Supabase / LocalDev DB

    AI->>API: POST /mcp (no token)
    API-->>AI: 401 + WWW-Authenticate: Bearer resource_metadata=".../.well-known/oauth-protected-resource"
    AI->>API: GET /.well-known/oauth-protected-resource & /.well-known/oauth-authorization-server
    API-->>AI: OAuth 2.1 metadata (authorization_endpoint, token_endpoint, registration_endpoint, PKCE S256)
    opt Auto DCR (no manual Client ID/Secret)
        AI->>API: POST /oauth/register (redirect_uris, client_name)
        API->>DB: Insert mcp_oauth_clients
        API-->>AI: 201 { client_id, [client_secret] }
    end
    AI->>API: Browser GET /oauth/authorize?client_id&redirect_uri&code_challenge(S256)&state&resource
    API->>DB: Insert mcp_oauth_requests (10m TTL)
    API-->>Web: 302 Redirect -> https://just-save-it-web.onrender.com/?mcp_oauth=<request_id>
    Web->>API: GET /oauth/requests/<request_id>
    Note over Web: If signed out -> normal Login (incl. Google OAuth) -> return to Consent Card
    Web->>API: POST /oauth/authorize/decision (Supabase Bearer JWT, approved=true)
    API->>DB: Consume request + insert SHA-256 mcp_oauth_codes (60s TTL)
    API-->>Web: { redirect_url: "<redirect_uri>?code=...&state=..." }
    Web-->>AI: Browser redirect with code + state
    AI->>API: POST /oauth/token (grant_type=authorization_code, code, code_verifier)
    API->>DB: Verify PKCE S256 + mark code used + insert SHA-256 mcp_oauth_tokens
    API-->>AI: { access_token: "jsi_oat_...", refresh_token: "jsi_ort_...", expires_in: 3600 }
    AI->>API: POST /mcp (Authorization: Bearer jsi_oat_...)
    API-->>AI: 200 MCP Tools (22 tools, user_id bound strictly to grant)
```

| Layer | File | Public Interface / Responsibility |
| :--- | :--- | :--- |
| **Backend Brain** | `backend/Ai/mcp_oauth_brain.py` *(NEW)* | `validate_oauth_redirect_uri(uri)`, `verify_pkce_s256(verifier, challenge)`, `normalize_mcp_resource(uri, api_origin)`, `hash_oauth_secret(raw)`, `mint_oauth_token_pair()`, `resolve_public_api_origin(request)`, `verify_mcp_oauth_access_token(raw_token, db, expected_resource)` |
| **Backend Controller** | `backend/Ai/mcp_oauth_router.py` *(NEW)* | FastAPI routers: `well_known_router`, `oauth_router` (`/oauth/*`), `mcp_management_router` (`/api/mcp/*`) |
| **Backend Controller** | `backend/Ai/mcp_server.py` | Upgrade `MCPAuthMiddleware`: emit RFC 9728 `WWW-Authenticate` on `401`; route `jsi_oat_*` -> `verify_mcp_oauth_access_token` and `jsi_live_*` -> existing `verify_mcp_token`; pass through `OPTIONS` preflight cleanly |
| **Backend Controller** | `backend/main.py` & `render.yaml` | Mount `well_known_router`, `oauth_router`, `mcp_management_router`; expose `WWW-Authenticate` and `Mcp-Session-Id` in CORS `expose_headers`; add `PUBLIC_API_URL` in `render.yaml` |
| **Backend Controller** | `backend/Login/router.py` | Extend `DELETE /api/auth/me` to clean up `mcp_oauth_codes`, `mcp_oauth_tokens`, and user-owned `mcp_oauth_clients` |
| **Web Controller** | `frontend/src/screens/mcp.js` *(NEW)* | `renderMcpBody(state)`, `renderMcpScreen(state)`, `renderMcpConsentScreen(state)` — 4 clean sections: (1) 1-Click OAuth URL & Guide, (2) Connected AI Apps + Disconnect, (3) Personal Access Tokens (`jsi_live_`) + Copy JSON Config, (4) Collapsible Manual OAuth Client ID/Secret generator |
| **Web Controller** | `frontend/src/screens/profile.js`, `ai.js`, `webExtension.js` | Add Profile row `เชื่อมต่อ AI ภายนอก (MCP)` right under `เชื่อมต่อ AI` (`data-go-screen="mcp"` / `data-pc-section="mcp"`); remove ALL MCP UI from `renderSecurityBody`; point `ai.js` shortcut card to `mcp`; add `section === "mcp"` in `webExtension.js` + `profileGroupActive` |
| **Web Brain & Data** | `frontend/src/services/routeGuard.js`, `state/store.js`, `services/apiClient.js`, `main.js`, `i18n/index.js` | Add `"mcp"` to `PROTECTED_SCREENS` & `"mcpConsent"` handling; parse `/?mcp_oauth=<req_id>` (persist across Login/Google OAuth via `sessionStorage`) and `/?section=mcp` deep link; add `listMcpConnections`, `revokeMcpConnection`, `createManualMcpOAuthClient`, `revokeManualMcpOAuthClient`, `fetchMcpOAuthRequest`, `submitMcpOAuthDecision` |
| **Mobile Controller** | `mobile/app/mcp-integrations.tsx` *(NEW)* | Dedicated full screen with back header, `useAppColors()` Light/Dark styles, `useI18n()` TH/EN, 44x44px touch targets, exact 4-section parity with Web (`1-Click OAuth URL`, `Connected AI Apps`, `Personal Access Tokens`, `Collapsible Manual OAuth Client`) |
| **Mobile Controller** | `mobile/app/(tabs)/profile.tsx`, `mobile/app/(tabs)/ai.tsx`, `mobile/app/_layout.tsx` | Add Profile row `เชื่อมต่อ AI ภายนอก (MCP)` -> `router.push("/mcp-integrations")`; remove ALL MCP state/refs/JSX from `securityModalOpen`; point `ai.tsx` shortcut card to `/mcp-integrations`; register `mcp-integrations` route cleanly |
| **Mobile Data & Brain** | `mobile/src/api.ts`, `mobile/src/i18n.ts` | Add typed `McpOAuthConnection`, `McpOAuthClientRecord`, `listMcpConnections`, `revokeMcpConnection`, `createManualMcpOAuthClient`, `revokeManualMcpOAuthClient` (zero `Buffer`, zero `: any` / `as any`) |
| **Extension Controller** | `extension/popup.html`, `extension/popup.js`, `extension/i18n.js` | Add lightweight shortcut button in `settingsPanel` (`⋯` overflow menu) opening `${webOrigin}/?section=mcp` with TH/EN i18n without altering Figma `319:541` ShareSheet main card |

---

### 1.3 Invariants & Negative Constraints (`DO NOT WANT` & `AI Blind-Spots`)

- **DO NOT** break existing Static Personal Access Tokens (`jsi_live_...`) — Cursor, Antigravity, VS Code, and CLI users MUST keep working with zero breaking changes.
- **DO NOT** store raw `client_secret`, authorization `code`, `access_token`, or `refresh_token` in Postgres or `LocalDevDatabase` — SHA-256 hashes ONLY.
- **DO NOT** allow `code_challenge_method=plain` or missing PKCE on `/oauth/authorize` or `/oauth/token` — enforce `S256` with constant-time `hmac.compare_digest`.
- **DO NOT** redirect to an unvalidated `redirect_uri` (open-redirect trap) — reject invalid `client_id` or mismatched `redirect_uri` with `400` directly, never `302`.
- **DO NOT** allow `javascript:`, `data:`, non-loopback `http://`, userinfo (`user@host`), fragments (`#`), or private RFC1918/metadata IPs (`169.254.*`, `10.*`, `192.168.*`) in `redirect_uris`.
- **DO NOT** accept an access token bound to another resource or skip `rotated_at` replay checks — replaying a rotated/revoked `refresh_token` MUST revoke the entire `family_id`.
- **DO NOT** leave ANY MCP UI inside `Account & Security` (`renderSecurityBody` on Web/PC or `securityModalOpen` on Mobile) — MCP MUST live exclusively on its own dedicated screen across all devices.
- **DO NOT** introduce `as any`, `: any`, `except: pass`, `HACK`/`WORKAROUND`, runtime `Buffer` in Mobile/Extension, static `FIGMA_INK.` in `mobile/app/`, or modify `"query-string": "7.1.3"` in `mobile/package.json`.
- **DO NOT** `git push` or run live Supabase migrations without explicit CEO approval.

**AI Blind-Spots & Edge Cases to Guard Explicitly:**
1. **Render Reverse Proxy `X-Forwarded-Proto`:** Render terminates TLS at the proxy and forwards `http://` internally to uvicorn. `resolve_public_api_origin()` MUST check `PUBLIC_API_URL` env first, then `X-Forwarded-Proto` + `Host`, so `/.well-known/*` NEVER advertises `http://just-save-it-api.onrender.com` in production!
2. **Gemini Web Dual Path (DCR + Manual Fallback):** Gemini Web attempts DCR first; if Google rejects or a user opens *"การตั้งค่าเพิ่มเติม"*, Gemini shows `รหัสไคลเอ็นต์ OAuth`, `รหัสลับไคลเอ็นต์ OAuth`, and `คัดลอก URL การเปลี่ยนเส้นทาง`. Supporting BOTH RFC 7591 DCR AND Section 4 manual client creation guarantees Gemini Web connects under every Google rollout path!
3. **Google OAuth Login During MCP Consent:** Users who sign into Sherlink with Google OAuth leave the SPA to Google and return to `https://just-save-it-web.onrender.com/#access_token=...` (or `?code=...`). `frontend/src/main.js` MUST persist `pending_mcp_oauth_req_id` in `sessionStorage` before starting Google OAuth and restore `mcpConsent` immediately after `completeAuthSession()` finishes!
4. **Cross-Account `authGeneration` Fencing on Mobile:** `mobile/app/mcp-integrations.tsx` MUST inherit the same `getAuthGeneration()` + `seqRef` + `mountedRef` guards that `profile.tsx` previously used for MCP tokens so account switching never leaks tokens or connections across accounts.
5. **Existing Regression Tests Expecting Old `security` Screen:** Update tests in `frontend/tests/` and `mobile/src/__tests__/mobile_core.test.mjs` that previously asserted MCP controls lived inside `security` / `profile.tsx`, replacing them with positive assertions for the dedicated MCP screen AND negative assertions proving `security` no longer renders MCP controls.

---

### 1.4 Acceptance Proof (`WANT` Matrix)

| ID | Want (Measurable Outcome) | How to Verify (Pass Proof) | Target Slice |
| :--- | :--- | :--- | :--- |
| **W20** | **MCP OAuth 2.1 Discovery & DCR (`RFC 9728 / 8414 / 7591`):** Unauthenticated `/mcp` returns `401` with `WWW-Authenticate: Bearer ... resource_metadata="..."`; `/.well-known/oauth-protected-resource`, `/.well-known/oauth-protected-resource/mcp`, `/.well-known/oauth-authorization-server`, and `POST /oauth/register` work with strict `redirect_uri` SSRF/scheme validation and IP rate limiting. | Failing-first tests in `backend/tests/test_mcp_oauth21.py` covering `401` header, discovery JSON fields, `X-Forwarded-Proto` HTTPS origin, DCR public & confidential clients, bad `redirect_uri` rejections (`http://evil`, `javascript:`, `169.254.169.254`), and `429` rate limit. | S1, S2 |
| **W21** | **PKCE S256 Handshake, Refresh Rotation & Dual-Token MCP Auth:** Full `/oauth/authorize` -> `/oauth/authorize/decision` -> `/oauth/token` (`authorization_code` + `refresh_token`) -> `/mcp` tool call (`jsi_oat_`) + replay attack family revocation + `/oauth/revoke` + backward-compatible `jsi_live_` PATs + account-deletion cleanup. | `backend/tests/test_mcp_oauth21.py` + `test_mcp_full_parity.py` + `test_ai_module.py` + `test_db_and_auth.py` (0 failed), including PKCE mismatch `400`, code replay revocation, refresh token replay family revocation, tenant isolation (User A token never sees User B), and `0017` `schema.sql` parity test. | S1, S2 |
| **W22** | **Web & PC Dedicated MCP Page + OAuth Consent Screen + Clean Security Separation:** Profile menu has dedicated `เชื่อมต่อ AI ภายนอก (MCP)` row; `renderMcpScreen` / PC `section === "mcp"` has all 4 sections (1-Click URL, Connected Apps, PATs, Manual OAuth Client); `renderSecurityBody` has ZERO MCP markup; `ai.js` links to `mcp`; `/?mcp_oauth=<id>` renders Consent Card and survives login/Google OAuth round-trip; full TH/EN i18n. | `frontend/tests/mcp_ui_and_oauth.test.mjs` + full `node --test frontend/tests/*.mjs` (0 failed) + `ui_eye.py` Desktop (`1440x900`) & Mobile (`390x844`) Light/Dark/EN screenshots inspected via `read_file`. | S3, S4 |
| **W23** | **Chrome Extension Quick Shortcut to MCP Page:** Extension `⋯` settings submenu shows localized `เชื่อมต่อ AI ภายนอก (MCP) ↗` button opening `${webOrigin}/?section=mcp` while preserving Figma `319:541` ShareSheet layout. | `node --check extension/*.js` Exit `0` + Extension DOM/i18n test in `frontend/tests/mcp_ui_and_oauth.test.mjs`. | S3, S4 |
| **W24** | **Mobile (iOS & Android) Dedicated MCP Screen & Clean Security Separation:** `mobile/app/mcp-integrations.tsx` provides exact 4-section parity (1-Click URL copy/share, Connected AI Apps + Disconnect, PATs + Copy/Share JSON, Collapsible Manual OAuth Client); Profile adds dedicated MCP row under `เชื่อมต่อ AI`; `securityModalOpen` has ZERO MCP UI; `ai.tsx` links to `/mcp-integrations`; 0 `Buffer`, 0 `FIGMA_INK.`, 44px touch targets, full TH/EN. | `npx tsc --noEmit` Exit `0` + `node --test mobile/src/__tests__/mobile_core.test.mjs` (0 failed) + `npx expo export --platform android --output-dir .tmp_dist --clear` Exit `0`. | S5, S6 |
| **W25** | **Full Deterministic Verification, Read-Only Audit, Cloud Migration & Living Map Sync:** `verify.py` Exit `0`, Independent Read-Only Auditor (`EnableWriteTools: false`) `VERDICT: PASS (0 BLOCKER / 0 CRITICAL / 0 HIGH)`, `0017_mcp_oauth21.sql` applied on Supabase Cloud (with CEO approval), and `.nous/` synced. | `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It-` Exit `0` + Auditor report `VERDICT: PASS` + `.nous/STATUS.md`, `.nous/ARCHITECTURE.md`, `.nous/layers/*.md` updated. | S7 |

---

## 2. Slice & Checkpoint Execution Plan (Routed via `model-dispatch`)

| Checkpoint | Slice | Title | Executor | Reasoning | Est. LOC | Status |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **CP1** | **S1** | DB `0017_mcp_oauth21.sql` + Backend OAuth 2.1 Engine, Discovery, DCR, Token Rotation & MCP Dual-Auth | `AGY Hydrogen` *(Security/Auth — never route to 27B–30B)* | Native | ~480 | `[ ]` |
| **CP1** | **S2** | Backend OAuth 2.1, PKCE, Replay, Dual-Auth & `0017` Schema Parity Test Suite + CP1 Audit Gate | `my-models/muse-glimmer-30b` *(verified by `AGY Hydrogen`)* | `default` | ~380 | `[ ]` |
| **CP2** | **S3** | Web/PC Dedicated MCP Page (`mcp.js`), OAuth Consent Screen, Clean Security Separation & Chrome Extension Shortcut | `AGY Hydrogen` *(Cross-surface UI + Auth state)* | Native | ~460 | `[ ]` |
| **CP2** | **S4** | Web/PC/Extension MCP UI, Separation & Consent Regression Tests + `ui_eye.py` Visual QA Gate | `my-models/qwen3.8-27b` *(verified by `AGY Hydrogen`)* | `#fast` | ~280 | `[ ]` |
| **CP3** | **S5** | Mobile Dedicated `/mcp-integrations` Screen, Clean Security Modal Separation & Typed API Client | `AGY Hydrogen` *(Mobile UI + Auth-Gen fencing)* | Native | ~420 | `[ ]` |
| **CP3** | **S6** | Mobile MCP Parity, Security Separation & i18n Regression Tests | `my-models/muse-glimmer-30b` *(verified by `AGY Hydrogen`)* | `default` | ~220 | `[ ]` |
| **CP3** | **S7** | Full `verify.py`, Android Expo Export, Independent Read-Only Audit, Supabase `0017` Apply & `.nous/` Sync | `AGY Hydrogen` + Read-Only Auditor *(Escalate to `AGY Neon` only on 2-Strike/Arch blocker)* | Native | ~100 | `[ ]` |

*(Total external model switches: 3 clean test-generation slices; zero security/architecture routed to 27B–30B.)*

---

## 3. Detailed Slice Specifications (Ready for Mode B Execution)

### Slice S1 — Backend MCP OAuth 2.1 Core & Schema (`0017`)
- **Executor:** `AGY Hydrogen`
- **Reasoning:** Native (security/auth/DB schema — NEVER delegate to 27B–30B)
- **Target Files:**
  - `supabase/migrations/0017_mcp_oauth21.sql` *(NEW)*
  - `backend/Database/schema.sql`
  - `backend/Database/local_db.py`
  - `backend/Ai/mcp_oauth_brain.py` *(NEW)*
  - `backend/Ai/mcp_oauth_router.py` *(NEW)*
  - `backend/Ai/mcp_server.py`
  - `backend/Login/router.py`
  - `backend/main.py`
  - `render.yaml`
- **Instructions:**
  1. Author `0017_mcp_oauth21.sql` with the 4 tables (`mcp_oauth_clients`, `mcp_oauth_requests`, `mcp_oauth_codes`, `mcp_oauth_tokens`), indexes, RLS policies, and updated `delete_user_account_data(p_user_id uuid)`. Sync identically into `backend/Database/schema.sql` and register the 4 tables in `backend/Database/local_db.py`.
  2. Implement pure brain helpers in `backend/Ai/mcp_oauth_brain.py` (no FastAPI request mutations):
     - `validate_oauth_redirect_uri(uri: str) -> str` (HTTPS or loopback `http://localhost` / `http://127.0.0.1` / `http://[::1]`; reject userinfo, fragments, non-HTTP(S) schemes, private/metadata IPs).
     - `verify_pkce_s256(code_verifier: str, code_challenge: str) -> bool` (constant-time `hmac.compare_digest` over unpadded base64url SHA-256).
     - `normalize_mcp_resource(resource: Optional[str], api_origin: str) -> str` (validates resource matches `<api_origin>/mcp` or `<api_origin>/mcp/sse` when supplied).
     - `hash_oauth_secret(raw: str) -> str` (SHA-256 hex) & `mint_oauth_token_pair()` (`jsi_oat_` + `jsi_ort_`).
     - `resolve_public_api_origin(request: Request) -> str` (honors `PUBLIC_API_URL`, then `X-Forwarded-Proto` + `Host`).
     - `verify_mcp_oauth_access_token(raw_token: str, db: Any, expected_resource: Optional[str] = None) -> str` (checks hash, not revoked, not rotated, not expired, resource match, updates `last_used_at`).
  3. Implement `backend/Ai/mcp_oauth_router.py`:
     - `well_known_router`: `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-protected-resource/mcp`, `GET /.well-known/oauth-authorization-server`, `GET /.well-known/openid-configuration`.
     - `oauth_router`: `POST /oauth/register` (IP rate-limited 20/hr, supports `none`, `client_secret_post`, `client_secret_basic`), `GET /oauth/authorize` (PKCE `S256` mandatory, redirects `302` to `<APP_URL>/?mcp_oauth=<request_id>`), `GET /oauth/requests/{request_id}`, `POST /oauth/authorize/decision` (`Depends(get_current_user)`), `POST /oauth/token` (`authorization_code` + `refresh_token` with rotation & family replay revocation, accepting both form-encoded and JSON bodies), `POST /oauth/revoke` (RFC 7009).
     - `mcp_management_router`: `GET /api/mcp/connections`, `DELETE /api/mcp/connections/{family_id}`, `POST /api/mcp/oauth-clients`, `DELETE /api/mcp/oauth-clients/{client_id}` (all authenticated via `get_current_user`).
  4. Upgrade `MCPAuthMiddleware` in `backend/Ai/mcp_server.py`:
     - Allow `OPTIONS` preflight without 401.
     - On `401`, always include `WWW-Authenticate: Bearer realm="sherlink-mcp", resource_metadata="<api_origin>/.well-known/oauth-protected-resource"`.
     - Route `jsi_oat_` tokens to `verify_mcp_oauth_access_token` and all other Bearer/`X-API-Token` values to existing `verify_mcp_token`.
  5. Mount routers in `backend/main.py`, add `expose_headers=["WWW-Authenticate", "Mcp-Session-Id"]` in CORS middleware, add `PUBLIC_API_URL: "https://just-save-it-api.onrender.com"` in `render.yaml`, and clean up OAuth tables inside `DELETE /api/auth/me` in `backend/Login/router.py`.
- **Verify Command:**
  ```powershell
  Set-Location C:\Projects\Just-Save-It-\backend ; python -m pytest -q ; C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --fast
  ```
- **Escalation:** 2-Strike Hydrogen fail -> pause and hand off to `AGY Neon`.

---

### Slice S2 — Backend MCP OAuth 2.1 Test Suite & CP1 Gate
- **Executor:** `my-models/muse-glimmer-30b`
- **Reasoning:** `default`
- **Target Files:**
  - `backend/tests/test_mcp_oauth21.py` *(NEW)*
- **Reference Examples:**
  - `backend/tests/test_mcp_full_parity.py` (TestClient + `set_override_db` + MCP middleware testing pattern)
  - `backend/tests/test_db_and_auth.py` (schema.sql migration parity & `DELETE /api/auth/me` cleanup test pattern)
- **Instructions:**
  Write comprehensive pytest tests covering:
  1. `GET /mcp` and `POST /mcp` without auth return `401` with `WWW-Authenticate` containing `resource_metadata=` and `/.well-known/oauth-protected-resource`.
  2. `GET /.well-known/oauth-protected-resource`, `GET /.well-known/oauth-protected-resource/mcp`, `GET /.well-known/oauth-authorization-server`, and `GET /.well-known/openid-configuration` return HTTPS URLs when `X-Forwarded-Proto: https` or `PUBLIC_API_URL` is set.
  3. `POST /oauth/register` succeeds for HTTPS & `http://127.0.0.1:3000/cb` redirect URIs (both `none` and `client_secret_post`); rejects `http://evil.com/cb`, `javascript:alert(1)`, `https://user:pass@evil.com/cb`, `https://169.254.169.254/cb`, fragment `#x`, and returns `429` past IP rate limit.
  4. Full end-to-end OAuth 2.1 PKCE `S256` flow: register -> `GET /oauth/authorize` -> `302` to `APP_URL/?mcp_oauth=<id>` -> `GET /oauth/requests/<id>` -> `POST /oauth/authorize/decision` (`approved=true`) -> `POST /oauth/token` (`authorization_code` + `code_verifier`) -> call MCP endpoint with `Authorization: Bearer jsi_oat_...` -> verifies tenant isolation (cannot access another user's items).
  5. Negative security tests: `code_challenge_method=plain` rejected (`400`), bad `redirect_uri` returns `400` (NOT `302`), wrong `code_verifier` rejected (`400`), authorization code reuse rejected (`400`), `approved=false` returns `error=access_denied`, expired access token rejected (`401`).
  6. Refresh token rotation & replay attack: valid `refresh_token` issues rotated pair and marks old row rotated; replaying old `refresh_token` returns `400 invalid_grant` AND immediately revokes the newly issued active token in the same `family_id` (`401` on `/mcp`).
  7. Backward compatibility: existing `jsi_live_...` PAT in `api_tokens` continues authenticating `/mcp` unchanged.
  8. Management APIs (`GET/DELETE /api/mcp/connections`, `POST/DELETE /api/mcp/oauth-clients`) + `POST /oauth/revoke` + `DELETE /api/auth/me` deletes user's OAuth tokens/codes/clients + `0017_mcp_oauth21.sql` parity with `backend/Database/schema.sql`.
  9. Strict rules: zero `except: pass`, zero `HACK`/`WORKAROUND`, zero network calls.
- **OpenCode Dispatch Command (PowerShell 5.1):**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-"
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new()
  if (-not $env:MY_LLM_API_KEY) { $env:MY_LLM_API_KEY = [Environment]::GetEnvironmentVariable("MY_LLM_API_KEY", "User") }
  $null | opencode run --standalone --auto --archived --model "my-models/muse-glimmer-30b" -f "C:\Projects\Just-Save-It-\docs\plans\2026-12-12-mcp-oauth21-and-cross-device-ui-plan.md" "Execute Slice S2 strictly per the attached plan. Only create backend/tests/test_mcp_oauth21.py."
  ```
- **Verify Command (Hydrogen Gate):**
  ```powershell
  git -C C:\Projects\Just-Save-It- status --short ; Set-Location C:\Projects\Just-Save-It-\backend ; python -m pytest -q ; C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --fast
  ```
- **Escalation:** 2-Strike fail by `muse-glimmer-30b` -> `AGY Hydrogen` implements/fixes `test_mcp_oauth21.py` directly.
- **CP1 Gate:** Run Independent Read-Only Auditor (`EnableWriteTools: false`) on S1+S2 security/OAuth diff -> **PAUSE AT CEO CHECKPOINT 1**.

---

### Slice S3 — Web/PC Dedicated MCP Page, OAuth Consent Screen, Clean Security & Extension Shortcut
- **Executor:** `AGY Hydrogen`
- **Reasoning:** Native (novel UI layout, cross-viewport parity, OAuth login persistence)
- **Target Files:**
  - `frontend/src/screens/mcp.js` *(NEW)*
  - `frontend/src/screens/profile.js`
  - `frontend/src/screens/ai.js`
  - `frontend/src/screens/webExtension.js`
  - `frontend/src/services/routeGuard.js`
  - `frontend/src/state/store.js`
  - `frontend/src/services/apiClient.js`
  - `frontend/src/main.js`
  - `frontend/src/i18n/index.js`
  - `extension/popup.html`
  - `extension/popup.js`
  - `extension/i18n.js`
- **Instructions:**
  1. Create `frontend/src/screens/mcp.js` exporting:
     - `renderMcpBody(state)`:
       - **Card 1 — 1-Click AI Connection (OAuth 2.1):** Displays canonical `<apiBaseUrl>/mcp` with Copy URL button + concise TH/EN 3-step guide for Gemini Web / Claude Web / ChatGPT.
       - **Card 2 — Connected AI Apps (OAuth 2.1):** Lists `state.ui.mcpConnections` (app name, connected/last-used timestamp) with Refresh & Disconnect (`data-action="revoke-mcp-connection"`) buttons.
       - **Card 3 — Personal Access Tokens (`jsi_live_...`):** Token name input + Create Token, one-time raw token box with Copy Token & Copy Config (JSON), and active tokens list with Revoke.
       - **Card 4 — Advanced: Manual OAuth Client ID & Secret (`<details>` collapsible):** App name + Redirect URL input (e.g. from Gemini Web *"คัดลอก URL การเปลี่ยนเส้นทาง"*) -> Create OAuth Client -> one-time reveal of `client_id` & `client_secret` with Copy buttons + list of active manual clients with Revoke.
     - `renderMcpScreen(state)`: Mobile-width screen with `sub-topbar` back button (`data-nav="profile"`).
     - `renderMcpConsentScreen(state)`: Clean Sherlink Light/Dark consent card showing requesting app name, redirect host, permission scope summary (read/search/save/summarize/manage links, folders, tags, reminders — NO password/account deletion), and `[อนุญาต / Allow]` + `[ปฏิเสธ / Deny]` buttons.
  2. Update `frontend/src/screens/profile.js`:
     - Insert dedicated Settings row **`เชื่อมต่อ AI ภายนอก (MCP)` / `External AI (MCP)`** immediately below `เชื่อมต่อ AI` (`data-pc-section="mcp"` on Web Desktop, `data-go-screen="mcp"` on Mobile-width).
     - Remove the entire `External AI Integrations (MCP Tokens)` block and its divider from `renderSecurityBody(state)` so `Account & Security` contains ONLY Security Status, Account Email, Password Reset, Chrome Extension Sync, and Delete Account.
  3. Update `frontend/src/screens/ai.js`: change MCP shortcut card target from `security` -> `mcp`.
  4. Update `frontend/src/screens/webExtension.js`: add `else if (section === "mcp")` rendering back-to-profile button + `renderMcpBody(state)`; add `"mcp"` to `profileGroupActive`.
  5. Update `frontend/src/services/routeGuard.js`, `store.js`, `apiClient.js`, `main.js`, `i18n/index.js`:
     - Add `"mcp"` to `PROTECTED_SCREENS` and `"mcpConsent"` handling.
     - On boot, detect `?mcp_oauth=<request_id>`: fetch `GET /oauth/requests/<id>`, save `pendingMcpOAuthId` in `sessionStorage` so if user logs in via Email or Google OAuth they land right back on `mcpConsent` after sign-in; on Allow/Deny call `POST /oauth/authorize/decision` and `window.location.replace(res.redirect_url)`.
     - On boot, detect `?section=mcp` (from Chrome Extension shortcut) and open `mcp` screen/PC section once authenticated.
     - Load both `listMcpTokens()` and `listMcpConnections()` whenever navigating to `mcp` (NOT `security`).
     - Add full TH/EN i18n keys in `frontend/src/i18n/index.js`.
  6. Update `extension/popup.html`, `extension/popup.js`, `extension/i18n.js`:
     - Add lightweight `openMcpBtn` row in `settingsPanel` (`⋯` submenu) opening `${webOrigin}/?section=mcp` in a new tab with TH/EN labels. Preserve Figma `319:541` main sheet untouched.
- **Verify Command:**
  ```powershell
  Set-Location C:\Projects\Just-Save-It-\frontend ; node --test tests/*.mjs ; node --check ..\extension\popup.js ; node --check ..\extension\i18n.js ; C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --fast
  ```
- **Escalation:** 2-Strike Hydrogen fail -> pause and hand off to `AGY Neon`.

---

### Slice S4 — Web/PC/Extension MCP UI & Separation Tests + Visual QA
- **Executor:** `my-models/qwen3.8-27b`
- **Reasoning:** `#fast` *(mandatory on KMUTT vLLM for agentic loops)*
- **Target Files:**
  - `frontend/tests/mcp_ui_and_oauth.test.mjs` *(NEW)*
  - `frontend/tests/ui_parity_and_fixes.test.mjs` *(only if existing assertions referenced MCP inside `security`)*
- **Reference Examples:**
  - `frontend/tests/ui_parity_and_fixes.test.mjs` (Node `node:test` DOM/render test & TH/EN zero-Thai-leak scanner pattern)
  - `frontend/tests/wave1_auth_and_roles.test.mjs` (`routeGuard` & auth flow test pattern)
- **Instructions:**
  1. Create `frontend/tests/mcp_ui_and_oauth.test.mjs` verifying:
     - `renderProfileBody` renders dedicated `mcp` entry row below `ai` on both Mobile-width (`data-go-screen="mcp"`) and PC (`data-pc-section="mcp"`).
     - `renderSecurityBody` contains email/password reset/delete account and **does NOT contain** `create-mcp-token`, `mcpTokenNameInput`, or `MCP Tokens`.
     - `renderAiPanelBody` shortcut points to `mcp` (NOT `security`).
     - `renderMcpScreen` & `renderMcpBody` render all 4 sections (1-Click URL, Connected Apps + Disconnect, PATs + Copy JSON, Collapsible Manual OAuth Client) cleanly in BOTH `th` and `en` with zero Thai characters leaked in `en` mode.
     - `renderMcpConsentScreen` renders client name, redirect host, Allow & Deny actions in both `th` and `en`.
     - `isProtectedScreen("mcp") === true` in `routeGuard.js`.
     - `extension/popup.html` + `extension/i18n.js` include `openMcpBtn` with both TH and EN translations.
  2. If any existing assertion in `frontend/tests/ui_parity_and_fixes.test.mjs` expects MCP inside `renderSecurityBody`, update that assertion to target `renderMcpScreen`/`renderMcpBody`.
- **OpenCode Dispatch Command (PowerShell 5.1):**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-"
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new()
  if (-not $env:MY_LLM_API_KEY) { $env:MY_LLM_API_KEY = [Environment]::GetEnvironmentVariable("MY_LLM_API_KEY", "User") }
  $null | opencode run --standalone --auto --archived --model "my-models/qwen3.8-27b#fast" -f "C:\Projects\Just-Save-It-\docs\plans\2026-12-12-mcp-oauth21-and-cross-device-ui-plan.md" "Execute Slice S4 strictly per the attached plan. Only edit Target Files."
  ```
- **Verify Command (Hydrogen Gate + Visual QA):**
  ```powershell
  git -C C:\Projects\Just-Save-It- status --short ; Set-Location C:\Projects\Just-Save-It-\frontend ; node --test tests/*.mjs ; C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --fast
  ```
  Plus `AGY Hydrogen` runs `tools/ui_eye.py` on Desktop (`1440x900`) and Mobile (`390x844`) for the new MCP page, cleaned Security page, and Consent Card (Light & Dark, TH & EN) and inspects PNGs via `read_file` -> **PAUSE AT CEO CHECKPOINT 2**.
- **Escalation:** 2-Strike fail by `qwen3.8-27b#fast` -> `AGY Hydrogen` implements/fixes directly.

---

### Slice S5 — Mobile Dedicated `/mcp-integrations` Screen & Clean Security Modal
- **Executor:** `AGY Hydrogen`
- **Reasoning:** Native (React Native theme/touch-target/auth-generation safety)
- **Target Files:**
  - `mobile/app/mcp-integrations.tsx` *(NEW)*
  - `mobile/app/(tabs)/profile.tsx`
  - `mobile/app/(tabs)/ai.tsx`
  - `mobile/app/_layout.tsx` *(only if explicit `<Stack.Screen name="mcp-integrations" />` is needed)*
  - `mobile/src/api.ts`
  - `mobile/src/i18n.ts`
- **Instructions:**
  1. Add typed interfaces (`McpOAuthConnection`, `McpOAuthClientRecord`, `McpConnectionsPayload`) and API helpers (`listMcpConnections`, `revokeMcpConnection`, `createManualMcpOAuthClient`, `revokeManualMcpOAuthClient`) to `mobile/src/api.ts` (zero `Buffer`, zero `: any` / `as any`).
  2. Add missing TH/EN i18n keys to `mobile/src/i18n.ts`.
  3. Create `mobile/app/mcp-integrations.tsx`:
     - Uses `useAppColors()` + `createStyles(ink, theme, isDark)` (ZERO static `FIGMA_INK.`), `useI18n()`, `useSafeAreaInsets()`, `getAuthGeneration()` + isolated `seqRef` + `mountedRef` guards.
     - Minimum `44x44px` touch targets on all buttons/pills.
     - Exact 4-section parity with Web:
       1. **1-Click AI Connection (OAuth 2.1):** Canonical MCP URL + Copy/Share URL button + 3-step TH/EN guide.
       2. **Connected AI Apps (OAuth 2.1):** List + Refresh + Disconnect confirmation alert.
       3. **Personal Access Tokens (`jsi_live_...`):** Migrated cleanly from `profile.tsx` with Create, one-time Copy/Share Token & Copy/Share Config (JSON), and Revoke.
       4. **Advanced: Manual OAuth Client ID & Secret (collapsible accordion):** Name + Redirect URL -> Create -> one-time reveal & Copy/Share Client ID & Secret + active manual clients list with Revoke.
  4. Update `mobile/app/(tabs)/profile.tsx`:
     - Add dedicated row **`เชื่อมต่อ AI ภายนอก (MCP)` / `External AI (MCP)`** right below `เชื่อมต่อ AI` navigating to `router.push("/mcp-integrations")`.
     - Remove ALL MCP token state, `mcpCreateSeqRef`, `mcpLoadSeqRef`, `revokeInFlightRef`, handlers, styles, and JSX from `securityModalOpen` so `Account & Security` contains ONLY Change Email, Password Reset, Offline Queue Sync, Debug Banner, and Delete Account.
  5. Update `mobile/app/(tabs)/ai.tsx`: change MCP shortcut card from `/(tabs)/profile?openSecurity=1` to `router.push("/mcp-integrations")`.
- **Verify Command:**
  ```powershell
  Set-Location C:\Projects\Just-Save-It-\mobile ; npx tsc --noEmit --pretty false ; node --test src/__tests__/mobile_core.test.mjs ; C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It- --fast
  ```
- **Escalation:** 2-Strike Hydrogen fail -> pause and hand off to `AGY Neon`.

---

### Slice S6 — Mobile MCP Parity & Separation Regression Tests
- **Executor:** `my-models/muse-glimmer-30b`
- **Reasoning:** `default`
- **Target Files:**
  - `mobile/src/__tests__/mobile_core.test.mjs`
- **Reference Examples:**
  - `mobile/src/__tests__/mobile_core.test.mjs` (lines 3796–4010 S1–S6 parity test block)
- **Instructions:**
  1. Update existing S4 assertions in `mobile_core.test.mjs` that previously checked `listMcpTokens`/`createMcpToken`/`revokeMcpToken`/`mcpCreateSeqRef` inside `profile.tsx` so they now assert those live in `mobile/app/mcp-integrations.tsx`, AND assert `profile.tsx` no longer renders `MCP Tokens` inside `securityModalOpen`.
  2. Add new regression assertions verifying:
     - `profile.tsx` routes to `/mcp-integrations` and `ai.tsx` routes to `/mcp-integrations` (NOT `openSecurity=1`).
     - `mcp-integrations.tsx` has 0 static `FIGMA_INK.`, 0 `Buffer`, uses `useAppColors`, `getAuthGeneration`, and covers all 4 sections (1-Click URL, Connected Apps, PATs, Manual OAuth Client).
     - `mobile/src/api.ts` exports `listMcpConnections`, `revokeMcpConnection`, `createManualMcpOAuthClient`, `revokeManualMcpOAuthClient`.
- **OpenCode Dispatch Command (PowerShell 5.1):**
  ```powershell
  Set-Location "C:\Projects\Just-Save-It-"
  [Console]::OutputEncoding = [Text.UTF8Encoding]::new()
  if (-not $env:MY_LLM_API_KEY) { $env:MY_LLM_API_KEY = [Environment]::GetEnvironmentVariable("MY_LLM_API_KEY", "User") }
  $null | opencode run --standalone --auto --archived --model "my-models/muse-glimmer-30b" -f "C:\Projects\Just-Save-It-\docs\plans\2026-12-12-mcp-oauth21-and-cross-device-ui-plan.md" "Execute Slice S6 strictly per the attached plan. Only edit mobile/src/__tests__/mobile_core.test.mjs."
  ```
- **Verify Command (Hydrogen Gate):**
  ```powershell
  git -C C:\Projects\Just-Save-It- status --short ; Set-Location C:\Projects\Just-Save-It-\mobile ; npx tsc --noEmit --pretty false ; node --test src/__tests__/mobile_core.test.mjs
  ```
- **Escalation:** 2-Strike fail by `muse-glimmer-30b` -> `AGY Hydrogen` updates `mobile_core.test.mjs` directly.

---

### Slice S7 — Full Verification, Android Bundle, Independent Read-Only Audit, Cloud `0017` & `.nous/` Sync
- **Executor:** `AGY Hydrogen` + Independent Read-Only Auditor (`EnableWriteTools: false`)
- **Reasoning:** Native (escalate to `AGY Neon` only if Auditor reports architectural blocker)
- **Target Files:**
  - `.nous/STATUS.md`
  - `.nous/ARCHITECTURE.md`
  - `.nous/layers/1-controller.md`
  - `.nous/layers/2-brain.md`
  - `.nous/layers/3-data.md`
  - `DEVELOPER_GUIDE.md` *(if MCP setup docs changed)*
- **Instructions:**
  1. Run full deterministic verification:
     - `C:\Projects\Nous\.venv\Scripts\python.exe C:\Projects\Nous\tools\verify.py --project C:\Projects\Just-Save-It-` (Exit `0`)
     - `Set-Location C:\Projects\Just-Save-It-\mobile ; npx expo export --platform android --output-dir .tmp_dist --clear` (Exit `0`, then remove `.tmp_dist`)
     - `git -C C:\Projects\Just-Save-It- grep -n "\bBuffer\b" -- mobile/app mobile/src ":!mobile/src/__tests__" extension/` (0 matches)
     - `git -C C:\Projects\Just-Save-It- grep -n "FIGMA_INK\." -- "mobile/app/"` (0 matches)
  2. Invoke Independent Read-Only Auditor (`EnableWriteTools: false`) armed with `C:\Projects\Nous\.agents\skills\project-lead\references\auditor-rubric.md` covering OAuth 2.1 security invariants (PKCE S256, redirect URI validation, replay family revocation, RLS, tenant isolation) and cross-device UI parity. Fix any `BLOCKER`/`CRITICAL`/`HIGH` findings and re-audit until `VERDICT: PASS`.
  3. Ask CEO confirmation before applying `0017_mcp_oauth21.sql` live to Supabase Cloud (`pnqjamwhgzqzvpiytcln`) via Supabase MCP and before any `git push` / Render deploy.
  4. Sync `.nous/STATUS.md` (`W20`–`W25`), `.nous/ARCHITECTURE.md`, and `.nous/layers/1-3.md` -> **FINAL CEO SIGN-OFF + Auto-Nudge `explain-diff`** (since Auth/OAuth + SQL/RLS touches `Deep First-Principles` domains).

---

## 4. Copy-Paste Handover Prompt for Next Chat

```text
เริ่มทำแผน MCP OAuth 2.1 และแยกหน้า MCP ออกจากหน้าบัญชีและความปลอดภัยให้เหมือนกันทุกอุปกรณ์
ตามแผนใน C:\Projects\Just-Save-It-\docs\plans\2026-12-12-mcp-oauth21-and-cross-device-ui-plan.md
ใช้ /project-lead + /model-dispatch (Mode B) โดยรันทีละ Checkpoint (เริ่มจาก CP1: S1 -> S2 + Read-Only Auditor แล้วหยุดรอตรวจก่อนขึ้น CP2)
ห้าม git push และให้ถามยืนยันก่อนยิง migration 0017 ขึ้น Supabase Cloud
```
