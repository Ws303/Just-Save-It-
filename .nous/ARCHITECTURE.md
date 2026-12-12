# Architecture — Sherlink (Just-Save-It-)

## Stage 0: Build vs. Borrow Audit
- **Backend API & MCP:** FastAPI + Pydantic v2 + FastMCP (`/mcp` SSE & Streamable HTTP), Selectolax Lexbor + `httpx` SSRF-safe unfurler, `LocalDevDatabase` zero-config PostgREST emulator.
- **Managed Vendors (Auth / DB / Storage / Hosting):** Supabase (PostgreSQL 15+, GoTrue Auth, RLS, Storage `thumbnails`, Realtime, `pg_cron` + `pg_net`), Render (`render.yaml` for `just-save-it-api` and `just-save-it-web`), Expo EAS + Expo Router `5.1.11`.
- **Client Stacks:** Vanilla ES Modules + Figma CSS (`frontend/`), React Native + Expo SDK 53 (`mobile/`), SwiftUI iOS Share Extension (`mobile/ios/SherlinkShareExtension/`), Chrome Manifest V3 (`extension/`).

## Feature Map (CEO <-> Project Lead Shared Names)
1. **Auth & Session Longevity (`FIX-05`, `FIX-07`, `W14`):** Mobile/Desktop Cream Figma Login, Google OAuth + PKCE, transient-safe session refresh (`30d` web storage persistence, single-attempt SDK reuse, extension offline cache fallback, Mobile Web SecureStore bypass + `<1500B` slim session), pure-JS JWT expiry check.
2. **Save, Canonical URL & Separate-Row Duplicates (`FEAT-04`, `W13`, `W16`, `W17`):** `0015_canonicalize_url_c_collation.sql` (`COLLATE "C"`) + `0016_allow_duplicate_user_items.sql` dropping `uniq_owner_url` so every `POST /api/items` creates a separate item row while pre/post duplicate warnings (`POST /api/preview` `existing_count`/`existing_items`, `GET /api/items/duplicates`) inform users across Web, Mobile, Extension, and iOS Share Extension; offline queues preserve duplicate URLs.
3. **Home Full Scroll, Folders, Watch Later & Pinning (`FIX-03`, `FEAT-03`, `W15`):** Home screen renders all saved items in bounded scroll without `.slice(0, 6)` truncation (Web `home.js`, Mobile `index.tsx` `FlatList` memoized header), folder grid, Watch Later (`รวมไว้ดูทีหลัง` / `Watch Later` EN), Discord-style invites (`0010`), and editor/owner pinning (`0011`).
4. **Rich Unfurl, IG Carousel Hardening & Edit Title (`FIX-01`, `FIX-02`, `FIX-08`, `FEAT-01`, `W18`):** Lemon8 hydration extraction, IG carousel slide 2+ non-destructive healing (`_resolve_media_with_existing`, 7-day Meta storage mirroring, viewer media-only repair), stale preview request sequence guards across Web/Mobile/Extension, clean Case 3 single-cover fallback, and DOM `[role="dialog"]` priority in Extension.
5. **AI Summary, Reminders & Remote MCP + OAuth 2.1 (`22` Tools, `W20`–`W24`):** On-demand 3-tier AI summarization (`save_to_note: false` default), DST-safe Thai calendar + iOS 64-slot local reminder sync, 22-tool Remote MCP (`Ai/mcp_server.py`) with dual bearer auth (`jsi_oat_` OAuth 2.1 PKCE `S256` tokens + backward-compatible `jsi_live_` PATs), RFC 9728/8414/7591 Discovery & DCR (`Ai/mcp_oauth_router.py`, `Ai/mcp_oauth_brain.py`), Web OAuth Consent (`mcp.js`), and dedicated cross-device MCP screens separated cleanly from Account & Security across Web (`mcp.js`), Mobile (`mcp-integrations.tsx`), and Chrome Extension (`openMcpBtn` -> `/?section=mcp`).
6. **Shared Folder Comments & IG-Style Reactions (`F20`):** Enforced rate limits (`30/min` comments, `60/min` reactions), Web delta-scoped optimistic rollback & targeted Realtime delta refresh, and Mobile item-scoped Phoenix WebSocket (`mobile/src/realtimeEngagement.ts`).

## Non-Breaking 3-Layer Mapping (`controller -> brain -> data`)

We preserve the existing production layout (`backend/`, `frontend/`, `mobile/`, `extension/`) without moving files, while enforcing strict 3-layer separation inside each platform:

| Platform | Layer 1: Controller | Layer 2: Brain | Layer 3: Data |
| :--- | :--- | :--- | :--- |
| **Backend (`backend/`)** | `main.py`, `*/router.py`, `Ai/mcp_oauth_router.py`, `Ai/mcp_server.py` (22 tools) | `*/schemas.py`, `Database/text_hygiene.py`, `Unfurl/extractors.py`, `Unfurl/security.py`, `Reminders/unroller.py`, `Ai/summarizer_service.py`, `Ai/mcp_oauth_brain.py` | `Database/repository.py`, `Database/client.py`, `Database/local_db.py`, `Database/supabase_client.py`, `supabase/migrations/0001..0017` |
| **Web/PC (`frontend/`)** | `src/main.js`, `src/screens/*.js` (incl. `mcp.js`), `styles/*.css` | `src/i18n/index.js`, `src/state/store.js`, `src/services/routeGuard.js`, `src/screens/links.js` pure helpers, `src/data/emojiCatalog.js` | `src/services/apiClient.js`, `src/services/supabaseAuth.js`, `src/services/realtimeClient.js`, `src/services/pushClient.js` |
| **Mobile (`mobile/`)** | `app/**/*.tsx` (incl. `mcp-integrations.tsx`), `src/components/*.tsx`, `ios/SherlinkShareExtension/ShareSheetView.swift` | `src/i18n.ts`, `src/itemHelpers.ts`, `src/emojiCatalog.ts`, `src/actionGuards.ts`, `src/notifications.ts`, `src/figmaTheme.ts` | `src/api.ts`, `src/engagementApi.ts`, `src/realtimeEngagement.ts`, `src/storage.ts`, `ios/SherlinkShareExtension/ShareApiClient.swift` |
| **Extension (`extension/`)** | `popup.html`, `popup.js`, `background.js`, `content_assist.js`, `web_bridge.js` | `extension/i18n.js` (`SherlinkExtI18n`), URL/social/duplicate & reminder builders in `popup.js` / `api.js` | `api.js` (`chrome.storage.local`, offline queue, auth FIFO queue) |

```mermaid
stateDiagram-v2
    [*] --> SignedOut
    SignedOut --> Authenticated : Login / OAuth PKCE / Refresh
    Authenticated --> SaveChecking : Paste or Open URL
    SaveChecking --> DuplicateWarned : Canonical URL Match (FEAT-04)
    SaveChecking --> Saving : Submit POST /api/items
    DuplicateWarned --> Saving : Confirm Save (New Separate Row)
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
