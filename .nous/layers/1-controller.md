# Layer 1: Controller (HTTP Routes, MCP Entrypoints, Web/Mobile/Extension Views)

- **Responsibility:** Request parsing, auth dependency extraction, view rendering, event handling, and calling Brain/Data public interfaces.
- **Forbidden:** Direct SQL/Supabase table queries inside UI screens or raw secret/token bypasses.

## Active Entrypoints & Views
- **Backend FastAPI (`backend/main.py`):**
  - Health: `GET`/`HEAD /health` (zero-DB liveness for Render/UptimeRobot)
  - Auth (`backend/Login/router.py` + `auth_dep.py`): `/api/auth/register`, `/login`, `/magic-link`, `/native`, `/extension-session`, `/oauth/{provider}`, `/oauth/callback`, `/refresh`, `/logout`, `/me`, `/profile`, `/tokens`
  - Items/Folders/Tags (`backend/Database/router.py`): `/api/workspace`, `/api/items*`, `/api/items/duplicates`, `/api/items/{id}/engagement`, `/api/items/{id}/comments*`, `/api/items/{id}/reactions/toggle`, `/api/folders*`, `/api/invites*`, `/api/tags*`, `/api/devices`, `/api/export`, `/api/feedback`
  - Unfurl (`backend/Unfurl/router.py`): `/api/preview`, `/api/items/{id}/refresh-preview`, `/api/items/{id}/video`, `/hooks/item-created`, `/cron/retry-enrich`
  - Reminders (`backend/Reminders/router.py`): `/api/reminders*`, `/api/devices/deactivate`, `/cron/reminders`
  - AI & MCP (`backend/Ai/router.py`, `mcp_oauth_router.py`, `mcp_server.py`): `/api/ai/summarize`, `/.well-known/oauth-protected-resource*`, `/.well-known/oauth-authorization-server`, `/oauth/register`, `/oauth/authorize`, `/oauth/authorize/decision`, `/oauth/requests/{id}`, `/oauth/token`, `/oauth/revoke`, `/api/mcp/connections*`, `/api/mcp/oauth-clients*`, `/mcp` (22 user-parity tools; dual auth `jsi_oat_` OAuth 2.1 + `jsi_live_` PAT)
- **Web/PC PWA (`frontend/src/main.js`, `frontend/src/screens/*.js`):**
  - Mobile-width & Desktop PC 2-column views (`webExtension.js`), dedicated MCP screen + OAuth Consent (`mcp.js`, cleanly separated from `profile.js` Account & Security), Folder Detail + shared engagement card badges (`folders.js`, `common.js`), Link Detail + Edit Title modal + Pre-save Duplicate Banner + Shared Comments & IG-Style Emoji Reactions (`links.js`), 2-item Post Menu (`common.js`), Display Light/Dark selector (`profile.js`).
- **Mobile & iOS Share Extension (`mobile/app/**/*.tsx`, `mobile/ios/SherlinkShareExtension/ShareSheetView.swift`):**
  - Home + Quick Save pre/post duplicate warning (`(tabs)/index.tsx`), Folders & Folder Detail with Pin button + shared engagement badges + Watch Later (`(tabs)/folders.tsx`, `folder/[id].tsx`), Link Detail with 2-mode Safari Sheet + Edit Title modal + Pin + Shared Comments & Emoji Picker + Scoped Realtime WebSocket (`item/[id].tsx`, `realtimeEngagement.ts`), dedicated `/mcp-integrations` screen (`mcp-integrations.tsx`), Profile & Auth (`(tabs)/profile.tsx` Account & Security email-only, `login.tsx`, `auth-callback.tsx`).
- **Chrome Extension (`extension/popup.html`, `popup.js`, `i18n.js`, `background.js`, `content_assist.js`, `web_bridge.js`):**
  - Figma `319:541` popup with full TH/EN i18n (`SherlinkExtI18n` + Web `SHERLINK_EXTENSION_LANG` sync + context menu/notification localization), `⋯` submenu `openMcpBtn` launching `${webOrigin}/?section=mcp`, pre-save duplicate warning banner (`existing_count`) + post-save separate copy feedback (`total_copies`), dialog-first DOM assist, and context menu quick save.
