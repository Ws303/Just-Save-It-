# Layer 2: Brain (Domain Rules, Normalization, Validation & Security Guards)

- **Responsibility:** Pure domain logic, canonical URL normalization, permission checks, sorting, SSRF/XSS sanitization, and state transition fencing.
- **Forbidden:** Direct HTTP server/UI DOM rendering or unvalidated external URL execution.

## Core Domain Modules & Invariants
- **URL Hygiene, Duplicate Matching & Language Symmetry (`W13`–`W19`):**
  - Backend: `backend/Database/text_hygiene.py` (`canonicalize_url`, `compute_url_hash`, `clean_text_field`, `normalize_unicode_text`, `normalize_and_validate_reaction_emoji`).
  - Web: `frontend/src/i18n/index.js` (`t`, `pickLang`, `localizeSystemFolderName`), `frontend/src/state/store.js` (`normalizeUrlForDuplicateCheck`, `findDuplicateLinkInCollection`, `sortFolderLinksPinnedFirst`) + `frontend/src/data/emojiCatalog.js` (`QUICK_REACTION_EMOJIS`, `EMOJI_PICKER_CATEGORIES`, `extractFirstStandardEmoji`).
  - Mobile: `mobile/src/i18n.ts` (`tr`, `t`, `pickMobileLang`), `mobile/src/itemHelpers.ts` (`normalizeUrlForDuplicateCheck`, `findDuplicateLinkItem`, `sortFolderItemsPinnedFirst`, `canPinMobileItem`, `canEditMobileItemTitle`) + `mobile/src/emojiCatalog.ts`.
  - Extension: `extension/i18n.js` (`SherlinkExtI18n`), `extension/popup.js` (`normalizeUrlForDuplicateCheck`, `findDuplicateRecentItem`).
- **Permission & Input Invariants:**
  - `ItemUpdateRequest` (`backend/Database/schemas.py`) rejects blank/whitespace-only `title` (HTTP `422`).
  - Folder pinning (`is_pinned`) requires a non-null `folder_id` (HTTP `422`) and `owner`/`editor` folder role (HTTP `403`); moving folders clears `is_pinned` & `pinned_at`.
  - Shared-folder `viewer` cannot see or invoke Edit Title (`canEditItemTitle` / `canEditMobileItemTitle`) or Pin (`canPinItemInFolder` / `canPinMobileItem`), while still seeing the read-only `"ปักหมุด"` badge.
  - Shared-folder Comments & Reactions (`F20`): enabled ONLY on items inside `folders.is_shared = true`; `viewer` can read (`200`) but is blocked (`403` + RLS) on comment/reaction writes; `editor`/`owner` can comment, edit own, and toggle standard Unicode emojis (capped at 10 per user / 24 types per item, keycap `1️⃣` & heart/thumbs-up variants canonicalized identically across Backend/Web/Mobile); `owner` can moderate/delete any comment in their shared folder. Rate-limited via `comment_rate_limiter.enforce` (30/min) and `reaction_rate_limiter.enforce` (60/min), returning newest 500 comments with `has_more_comments`.
  - MCP Tenant, OAuth 2.1 & Security Boundary (`backend/Ai/mcp_oauth_brain.py`, `backend/Ai/mcp_oauth_router.py`, `backend/Ai/mcp_server.py`): PKCE `S256` verifier/challenge validation, DCR SSRF/scheme `redirect_uri` validation & rightmost-IP rate limit (20/hr), RFC 8707 resource canonicalization, opaque `jsi_oat_` SHA-256 access/refresh tokens with `family_id` rotation replay revocation, dual auth (`jsi_oat_` OAuth + `jsi_live_` PAT), 22 tools with `comment_rate_limiter`/`reaction_rate_limiter`/`preview_rate_limiter`/`refresh_rate_limiter` & role checks, `save_to_note=False` & `timezone="Asia/Bangkok"` defaults, and Auth/PAT/Account-Deletion tool exclusion.
- **Unfurl & SSRF/Embed Security:**
  - `backend/Unfurl/security.py` (`sanitize_external_url`, `validate_embed_url`, `verify_internal_secret`, `redact_secrets_in_text`).
  - `backend/Unfurl/extractors.py` (`extract_unfurl_metadata`, `_extract_lemon8_hydration_images` filtering `share_card`, bilingual synthetic fallback titles/descriptions).
  - `backend/Unfurl/service.py` (`_resolve_media_with_existing` preserving slide 2+ carousel media on force refresh, 7-day Meta storage mirroring, viewer media-only repair when `preserve_title=True`).
- **Auth & AI Isolation:**
  - `backend/Login/auth_dep.py` (`verify_supabase_jwt`, `mark_user_deleted` fail-closed cache eviction).
  - `save_to_note: false` default across Web, Mobile, and Extension so `item.note` is never overwritten by `item.ai_summary`.
