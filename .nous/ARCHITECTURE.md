# Architecture — Sherlink (Just-Save-It-)

## Stage 0: Build vs. Borrow Audit
- **Backend API & MCP:** FastAPI + Pydantic v2 + FastMCP (`/mcp` SSE & Streamable HTTP), Selectolax Lexbor + `httpx` SSRF-safe unfurler, `LocalDevDatabase` zero-config PostgREST emulator.
- **Managed Vendors (Auth / DB / Storage / Hosting):** Supabase (PostgreSQL 15+, GoTrue Auth, RLS, Storage `thumbnails`, Realtime, `pg_cron` + `pg_net`), Render (`render.yaml` for `just-save-it-api` and `just-save-it-web`), Expo EAS + Expo Router `5.1.11`.
- **Client Stacks:** Vanilla ES Modules + Figma CSS (`frontend/`), React Native + Expo SDK 53 (`mobile/`), SwiftUI iOS Share Extension (`mobile/ios/SherlinkShareExtension/`), Chrome Manifest V3 (`extension/`).

## Feature Map (CEO <-> Project Lead Shared Names)
1. **Auth & Session Longevity (`FIX-05`, `FIX-07`):** Mobile/Desktop Cream Figma Login, Google OAuth + PKCE, transient-safe session refresh, pure-JS JWT expiry check.
2. **Save & Duplicate Warning (`FEAT-04`):** Pre-save canonical URL warning banner + post-save `deduplicated: true` feedback across Web, Mobile, Chrome Extension, and iOS Share Extension.
3. **Folders, Watch Later & Pinning (`FIX-03`, `FEAT-03`):** Folder grid, virtual/real Watch Later (`รวมไว้ดูทีหลัง`) matching Figma `401:2715`/`404:2952`, Discord-style invites (`0010`), and editor/owner pinning (`0011`).
4. **Rich Unfurl, Link Detail & Edit Title (`FIX-01`, `FIX-02`, `FIX-02B`, `FIX-06`, `FIX-08`, `FEAT-01`):** Lemon8 hydration image extraction, 2-col `.pc-link-grid`, sticky `.pc-detail-arrow`, 2-item post menu, Mobile 2-mode Safari Sheet, and inline/modal title editing.
5. **AI Summary, Reminders & Remote MCP (`22` Tools):** On-demand 3-tier AI summarization (`save_to_note: false` default), DST-safe Thai calendar + iOS 64-slot local reminder sync, and 22-tool Remote MCP (`Ai/mcp_server.py`) with full user data parity (including F20 comments/reactions, pin/favorite, folder members/invites, reminders/snooze, preview/refresh, profile/export; excluding auth/token/account-deletion).
6. **Shared Folder Comments & IG-Style Reactions (`F20`):** Enforced rate limits (`30/min` comments, `60/min` reactions), Web delta-scoped optimistic rollback & targeted Realtime delta refresh, and Mobile item-scoped Phoenix WebSocket (`mobile/src/realtimeEngagement.ts`).

## Non-Breaking 3-Layer Mapping (`controller -> brain -> data`)

We preserve the existing production layout (`backend/`, `frontend/`, `mobile/`, `extension/`) without moving files, while enforcing strict 3-layer separation inside each platform:

| Platform | Layer 1: Controller | Layer 2: Brain | Layer 3: Data |
| :--- | :--- | :--- | :--- |
| **Backend (`backend/`)** | `main.py`, `*/router.py`, `Ai/mcp_server.py` (22 tools) | `*/schemas.py`, `Database/text_hygiene.py`, `Unfurl/extractors.py`, `Unfurl/security.py`, `Reminders/unroller.py`, `Ai/summarizer_service.py` | `Database/repository.py`, `Database/client.py`, `Database/local_db.py`, `Database/supabase_client.py`, `supabase/migrations/0001..0012` |
| **Web/PC (`frontend/`)** | `src/main.js`, `src/screens/*.js`, `styles/*.css` | `src/state/store.js`, `src/services/routeGuard.js`, `src/screens/links.js` pure helpers, `src/data/emojiCatalog.js` | `src/services/apiClient.js`, `src/services/supabaseAuth.js`, `src/services/realtimeClient.js`, `src/services/pushClient.js` |
| **Mobile (`mobile/`)** | `app/**/*.tsx`, `src/components/*.tsx`, `ios/SherlinkShareExtension/ShareSheetView.swift` | `src/itemHelpers.ts`, `src/emojiCatalog.ts`, `src/actionGuards.ts`, `src/notifications.ts`, `src/figmaTheme.ts` | `src/api.ts`, `src/engagementApi.ts`, `src/realtimeEngagement.ts`, `src/storage.ts`, `ios/SherlinkShareExtension/ShareApiClient.swift` |
| **Extension (`extension/`)** | `popup.html`, `popup.css`, `popup.js`, `background.js`, `content_assist.js` | URL/social/duplicate & reminder builders in `popup.js` / `api.js` | `api.js` (`chrome.storage.local`, offline queue, auth FIFO queue) |

```mermaid
stateDiagram-v2
    [*] --> SignedOut
    SignedOut --> Authenticated : Login / OAuth PKCE / Refresh
    Authenticated --> SaveChecking : Paste or Open URL
    SaveChecking --> DuplicateWarned : Canonical URL Match (FEAT-04)
    SaveChecking --> Saving : Submit POST /api/items
    DuplicateWarned --> Saving : Confirm Save (Bump Top)
    Saving --> Enriching : Background Unfurl (201)
    Enriching --> ViewingDetail : Open Link Detail
    ViewingDetail --> EditingTitle : Pencil Button if Editor/Owner (FEAT-01)
    ViewingDetail --> TogglingPin : Pin Button in Folder if Editor/Owner (FEAT-03)
    EditingTitle --> ViewingDetail : PATCH /api/items/:id
    TogglingPin --> ViewingDetail : PATCH is_pinned + Re-sort
    ViewingDetail --> SharedEngagement : If Shared Folder (F20 Realtime)
    SharedEngagement --> ViewingDetail : Comment / IG Reaction Toggle
    Authenticated --> SignedOut : Logout / Revoked 401
```

## Mechanical Guardrails
- `.nous/rules.json` enforces zero `as any` / `: any`, zero `except: pass`, zero `HACK`/`WORKAROUND`, zero runtime `Buffer`, zero static `FIGMA_INK.`, zero hardcoded secrets, and runs `tsc`, `extension` + `board-data.js` syntax checks, `pytest`, `frontend` tests, and `mobile` tests via `tools/verify.py`.
- `ruff.toml` enforces syntax/runtime/bare-except checks (`E9, F63, F7, F82, E722`) across `backend/`.
